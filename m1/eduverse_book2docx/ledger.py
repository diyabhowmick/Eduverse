"""Drop ledger. The invariant detected == emitted + dropped is the only thing
that catches silent loss, so every discard goes through here with a reason.

A reviewer can put a dropped item back (backend/app/routers/reviewtools.py).
That is neither a new drop nor a lost one: the drop entry stays as it was, a
restore entry is written after it, and the item counts as emitted instead of
dropped, so the sum is unchanged. "Remove again" writes an unrestore entry and
moves it back. Both are replayed from the file, so the summary line can always
be checked against the entries below it.

A super admin can delete a book that was never published (backend/app/routers/
books.py). That writes a deleted entry, the last one, and changes no count: the
items M1 found were neither emitted nor dropped by the delete, the whole book
went. The ledger is kept, with that entry, when the book's files are removed."""

from __future__ import annotations

import json
import time
from dataclasses import dataclass, field
from typing import List, Dict, Any, Optional

REASONS = {
    "furniture_header": "running header or footer",
    "furniture_pageno": "page number",
    "furniture_printmark": "printing or InDesign production mark",
    "decorative": "decorative image with no content",
    "machine_code": "QR code or barcode, left out of the book",
    "empty": "no text and no pixels",
    "duplicate": "same content already emitted",
    "below_min_area": "image region under the minimum area",
    "unsupported": "no writer for this block type",
    "ocr_empty": "OCR returned nothing for this region",
    "watermark": "logo or watermark repeated across pages",
    "outside_page": "bbox falls outside the page box",
    "joined_into_figure": "part of a figure: joined into it (a piece, or a label beside it)",
}


@dataclass
class Ledger:
    detected: int = 0
    emitted: int = 0
    entries: List[Dict[str, Any]] = field(default_factory=list)
    events: List[Dict[str, Any]] = field(default_factory=list)   # restore / unrestore / deleted, in order
    _started: float = field(default_factory=time.time)
    _elapsed: Optional[float] = None

    def detect(self, n: int = 1) -> None:
        self.detected += n

    def emit(self, n: int = 1) -> None:
        self.emitted += n

    def drop(self, block_id: str, page: int, reason: str,
             detail: str = "", bbox: Optional[list] = None) -> None:
        self.entries.append({
            "id": block_id,
            "page": page,
            "reason": reason,
            "reason_text": REASONS.get(reason, reason),
            "detail": detail,
            "bbox": bbox,
        })

    def restored(self) -> Dict[int, Dict[str, Any]]:
        """The drops that are back in the book now: entry index -> its restore entry."""
        out: Dict[int, Dict[str, Any]] = {}
        for e in self.events:
            if "restore" in e:
                out[e["restore"]] = e
            elif "unrestore" in e:
                out.pop(e["unrestore"], None)
        return out

    def restore(self, index: int, block_id: str, by: str, at: str) -> Dict[str, Any]:
        """Drop `index` is back in the book as `block_id`: one fewer dropped, one more emitted."""
        if not 0 <= index < len(self.entries):
            raise IndexError(index)
        if index in self.restored():
            raise ValueError("already restored")
        e = {"restore": index, "id": self.entries[index]["id"], "page": self.entries[index]["page"],
             "block": block_id, "by": by, "at": at}
        self.events.append(e)
        self.emitted += 1
        return e

    def unrestore(self, index: int, by: str, at: str) -> Dict[str, Any]:
        """A restored item taken out again: dropped once more, as the converter had it."""
        was = self.restored().get(index)
        if not was:
            raise ValueError("not restored")
        e = {"unrestore": index, "id": was["id"], "page": was["page"], "block": was["block"], "by": by, "at": at}
        self.events.append(e)
        self.emitted -= 1
        return e

    def delete_book(self, book_id: int, title: str, by: str, at: str, removed: int = 0) -> Dict[str, Any]:
        """The whole book was deleted. Recorded, never counted: detected, emitted and dropped stay as they were."""
        e = {"deleted": book_id, "title": title, "by": by, "at": at, "files_removed": removed,
             "detected": self.detected, "emitted": self.emitted, "dropped": self.dropped}
        self.events.append(e)
        return e

    @property
    def dropped(self) -> int:
        return len(self.entries) - len(self.restored())

    def balanced(self) -> bool:
        return self.detected == self.emitted + self.dropped

    def imbalance(self) -> int:
        return self.detected - (self.emitted + self.dropped)

    def by_reason(self) -> Dict[str, int]:
        out: Dict[str, int] = {}
        for e in self.entries:
            out[e["reason"]] = out.get(e["reason"], 0) + 1
        return out

    def dumps(self) -> str:
        summary = {
            "detected": self.detected,
            "emitted": self.emitted,
            "dropped": self.dropped,
            "balanced": self.balanced(),
            "imbalance": self.imbalance(),
            "by_reason": self.by_reason(),
            "elapsed_s": self._elapsed if self._elapsed is not None else round(time.time() - self._started, 1),
        }
        if self.events:
            summary["restored"] = len(self.restored())
        deleted = [e for e in self.events if "deleted" in e]
        if deleted:
            summary["deleted"] = {k: deleted[-1][k] for k in ("deleted", "by", "at")}
        return "".join(json.dumps(x, ensure_ascii=False) + "\n"
                       for x in [{"_summary": summary}, *self.entries, *self.events])

    def save(self, path) -> None:
        with open(path, "w", encoding="utf-8") as fh:
            fh.write(self.dumps())

    @classmethod
    def loads(cls, text: str) -> "Ledger":
        """A saved ledger, to add restore entries to. The counts come from the summary line, which already
        includes earlier restores; the entries and events are read as written."""
        led = cls()
        for line in text.splitlines():
            if not line.strip():
                continue
            x = json.loads(line)
            if "_summary" in x:
                led.detected, led.emitted = x["_summary"]["detected"], x["_summary"]["emitted"]
                led._elapsed = x["_summary"].get("elapsed_s")   # how long M1 took, not how long ago
            elif "restore" in x or "unrestore" in x or "deleted" in x:
                led.events.append(x)
            else:
                led.entries.append(x)
        return led

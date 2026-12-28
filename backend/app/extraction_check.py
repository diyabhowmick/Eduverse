"""M1's own extraction check, carried to the reviewer.

M1 checks every book it extracts and writes the verdict to the run's summary.json. Nothing read it, so a book whose
check failed ("no page issues: expected 0, found 49") reached a reviewer and was approved page by page while broken:
the reviewer is not the person who ran the job and had no way to know.

Here the verdict becomes a row (models.ExtractionCheck) per run. A failed run is shown to the reviewer with the checks
and the pages, and approval waits until somebody acknowledges it with a reason. A passing run, or a book with no M1
run at all, is untouched.
"""
from __future__ import annotations

import json
import re
import threading
from datetime import datetime

from fastapi import HTTPException
from sqlalchemy.orm import Session

from .models import Book, ExtractionCheck, Job


# ---------------------------------------------------------------------------
# rows
# ---------------------------------------------------------------------------

def record(db: Session, book: Book, job_id: int | None, passed: bool, failures, page_issues,
           pages_source: str = "run") -> ExtractionCheck:
    """The check for one run, for the version of the book that run produced. A run already recorded is updated."""
    row = db.query(ExtractionCheck).filter(ExtractionCheck.job_id == job_id).first() if job_id else None
    if row is None:
        row = ExtractionCheck(book_id=book.id, job_id=job_id)
        db.add(row)
    row.content_key = book.content_key or ""
    row.passed = bool(passed)
    row.failures = [str(f) for f in (failures or [])][:50]
    row.page_issues = {str(p): [str(m) for m in v] for p, v in (page_issues or {}).items()}
    row.pages_source = pages_source
    db.flush()
    return row


def record_from_summary(db: Session, job: Job, store) -> ExtractionCheck | None:
    """After a run: read the summary.json the run wrote and keep its verdict with the version it produced."""
    if not job.extras_key or not job.book:
        return None
    s = json.loads(store.get(f"{job.extras_key}/summary.json"))
    pages = s.get("page_issues")
    return record(db, job.book, job.id, s.get("passed", True), s.get("failures", []), pages or {},
                  "run" if pages is not None else "none")


def current(db: Session, book: Book) -> ExtractionCheck | None:
    """The check for the version of the book under review, the newest if a version was checked more than once."""
    if not book or not book.content_key:
        return None
    return (db.query(ExtractionCheck)
            .filter(ExtractionCheck.book_id == book.id, ExtractionCheck.content_key == book.content_key)
            .order_by(ExtractionCheck.id.desc()).first())


def blocking(db: Session, book: Book) -> ExtractionCheck | None:
    """The failed, unacknowledged check that holds back approval, if there is one."""
    row = current(db, book)
    if row and not row.passed and not row.acknowledged_at:
        return row
    return None


def require_clear(db: Session, book: Book) -> None:
    """Approving waits for a failed check to be acknowledged. Rejecting, editing and sending back never wait."""
    row = blocking(db, book)
    if row:
        what = "; ".join(plain_check(f)["text"] for f in row.failures[:3]) or "the check failed"
        raise HTTPException(409, f"This book failed its extraction check ({what}). "
                                 "Look at what is listed and acknowledge it before approving.")


def acknowledge(db: Session, book: Book, me, reason: str) -> ExtractionCheck:
    reason = (reason or "").strip()
    if not reason:
        raise HTTPException(422, "Say why the book is fine to approve")
    row = current(db, book)
    if not row or row.passed:
        raise HTTPException(404, "This book has no failed extraction check to acknowledge")
    if row.acknowledged_at:
        raise HTTPException(409, f"Already acknowledged by {row.acknowledged_by}")
    row.acknowledged_by_id, row.acknowledged_by = me.id, me.email
    row.acknowledged_at, row.acknowledgement = datetime.utcnow(), reason[:500]
    db.flush()
    return row


def failed_job_ids(db: Session) -> set:
    """Jobs whose run failed its check: the super admin sees these when assigning the book."""
    return {j for (j,) in db.query(ExtractionCheck.job_id)
            .filter(ExtractionCheck.passed.is_(False), ExtractionCheck.job_id.isnot(None))}


# ---------------------------------------------------------------------------
# what the reviewer reads
# ---------------------------------------------------------------------------

# M1's messages name blocks by id and speak in pipeline terms. The reviewer gets a plain sentence; the original stays
# alongside it (raw) so the message is still traceable.
_PLAIN = [
    (re.compile(r"figure with no image file"), "A picture has no image"),
    (re.compile(r"figure with no description"), "A picture has no description"),
    (re.compile(r"heading with no level"), "A heading may show as plain text"),
    (re.compile(r"equation not verified"), "An equation could not be checked"),
    (re.compile(r"bbox outside the page"), "Something is placed outside the page"),
    (re.compile(r"^layout uncertain"), "The page layout was hard to read"),
    (re.compile(r"reading order not monotonic"), "The reading order may be jumbled"),
    (re.compile(r"^low block coverage"), "Very little of this page was read"),
    (re.compile(r"overlapping block pairs"), "Some text overlaps other text"),
]
_BLOCK_ID = re.compile(r"^p\d+_[a-z]+\d+[a-z]?\s+")


def plain_problem(msg: str) -> dict:
    for rx, text in _PLAIN:
        if rx.search(msg):
            return {"text": text, "raw": msg}
    rest = _BLOCK_ID.sub("", msg).strip()
    return {"text": (rest[:1].upper() + rest[1:]) if rest else msg, "raw": msg}


_CHECK_NAMES = {
    "ledger balanced": "Every piece of every page is accounted for",
    "no page issues": "No page has a problem",
}


def plain_check(msg: str) -> dict:
    name, _, rest = msg.partition(":")
    m = re.match(r"\s*expected (.*), found (.*)$", rest)
    if name.strip() == "no page issues" and m:
        n = m.group(2).strip()
        return {"text": f"{n} problem{'' if n == '1' else 's'} found on the pages", "raw": msg}
    label = _CHECK_NAMES.get(name.strip())
    if label and m:
        return {"text": f"{label}: expected {m.group(1).strip()}, found {m.group(2).strip()}", "raw": msg}
    return {"text": msg, "raw": msg}


def public(row: ExtractionCheck | None) -> dict | None:
    if row is None:
        return None
    pages = sorted(((int(p), v) for p, v in (row.page_issues or {}).items()), key=lambda x: x[0])
    return {
        "passed": row.passed,
        "job_id": row.job_id,
        "failures": [plain_check(f) for f in row.failures or []],
        "pages": [{"page": p, "problems": [plain_problem(m) for m in v]} for p, v in pages],
        "pages_source": row.pages_source,
        "acknowledged": bool(row.acknowledged_at),
        "acknowledged_by": row.acknowledged_by,
        "acknowledged_at": row.acknowledged_at,
        "acknowledgement": row.acknowledgement,
    }


# ---------------------------------------------------------------------------
# runs made before the verdict was kept
# ---------------------------------------------------------------------------

def recompute_pages(store, extras_key: str) -> dict | None:
    """The page issues of an earlier run, worked out again from what the run saved: its book, its ledger and the
    settings it ran with. The same check M1 ran, so it names the same pages. None when the files are not there."""
    try:
        from . import m1 as m1app   # puts M1 on the import path
        from eduverse_book2docx.schema import Book as M1Book
        from eduverse_book2docx.ledger import Ledger
        from eduverse_book2docx import verify
        book = M1Book.from_dict(json.loads(store.get(f"{extras_key}/book.json")))
        ledger = Ledger.loads(store.get(f"{extras_key}/ledger.jsonl").decode())
        try:
            values = json.loads(store.get(f"{extras_key}/m1_settings.json"))
        except Exception:
            values = {}
        cfg = m1app.to_config(values)
        return {p: list(v) for p, v in verify.check_book(book, ledger, cfg).page_issues.items()}
    except Exception as e:
        print(f"[EV CHECK] could not recompute the pages for {extras_key}: {e}", flush=True)
        return None


def backfill(db: Session, store) -> int:
    """Books in review or processing whose run finished before checks were recorded: record them from the run's
    summary.json, with the pages worked out again. Without this the book a reviewer is about to open shows nothing."""
    made = 0
    for book in db.query(Book).filter(Book.status.in_(("in_review", "processing"))):
        if not book.content_key or current(db, book):
            continue
        job = (db.query(Job).filter(Job.book_id == book.id, Job.extras_key != "", Job.status == "done")
               .order_by(Job.id.desc()).first())
        if not job:
            continue
        try:
            s = json.loads(store.get(f"{job.extras_key}/summary.json"))
        except Exception:
            continue          # a run with no summary has no verdict to show
        pages = s.get("page_issues")
        source = "run"
        if pages is None:
            pages = recompute_pages(store, job.extras_key)
            source = "recomputed" if pages is not None else "none"
        record(db, book, job.id, s.get("passed", True), s.get("failures", []), pages or {}, source)
        made += 1
    db.commit()
    return made


def backfill_later(session_factory) -> None:
    def run():
        from .storage import get_storage
        with session_factory() as db:
            try:
                n = backfill(db, get_storage())
                if n:
                    print(f"[EV CHECK] extraction checks recorded for {n} book(s) already in review", flush=True)
            except Exception as e:
                db.rollback()
                print(f"[EV CHECK] backfill failed: {e}", flush=True)
    threading.Thread(target=run, daemon=True, name="extraction-check-backfill").start()

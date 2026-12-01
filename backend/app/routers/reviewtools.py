"""Reviewer tools for what the pipeline got wrong, fixed on the original page in one step, with no re-processing.

Crop on the original page:
    replace   the picture is cut off, too tight or has the wrong part: draw the right box
    join      a figure came out in pieces: draw one box round the whole thing, the other pieces are removed
    add       a picture is missing, or one picture should be two (split): draw a box, a new figure is added after
              the block you choose
Move a block up or down: text in the wrong order (columns, side boxes) is put right.
Put back what the converter removed: the item is cut from its box on the printed page (below).

The crop is cut from the uploaded PDF at 200 DPI, so it is sharp whatever M1 did.
"""
import hashlib
import uuid
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..audit import log
from ..db import get_db
from .. import content as C
from .review import get_book, editable, reviewer

router = APIRouter(prefix="/api/review", tags=["review tools"])
CROP_DPI = 200


class CropIn(BaseModel):
    box: list[float]                 # x0, y0, x1, y1 as fractions of the page, 0 to 1
    mode: str = "replace"            # replace | add
    block_id: str | None = None      # replace: the figure; add: the block the new picture goes after (none: end of page)
    remove: list[str] = []           # replace: other figures on this page that are pieces of this one
    caption: str = ""


def _crop(b, page: int, box: list[float]) -> tuple[bytes, int, int]:
    if not (b.original_key or "").lower().endswith(".pdf"):
        raise HTTPException(409, "Cropping needs the original PDF, and this book was uploaded in another format")
    if len(box) != 4 or not all(0 <= v <= 1 for v in box) or box[2] - box[0] < 0.02 or box[3] - box[1] < 0.02:
        raise HTTPException(422, "Draw a box round the picture first")
    import pymupdf
    with pymupdf.open(stream=C._store().get(b.original_key), filetype="pdf") as doc:
        if not 1 <= page <= doc.page_count:
            raise HTTPException(404, "No such page")
        pg = doc[page - 1]
        r = pg.rect
        clip = pymupdf.Rect(r.x0 + box[0] * r.width, r.y0 + box[1] * r.height, r.x0 + box[2] * r.width, r.y0 + box[3] * r.height)
        pix = pg.get_pixmap(dpi=CROP_DPI, clip=clip)
        return pix.tobytes("png"), pix.width, pix.height


def _blocks_of_page(data, page):
    """(chapter, parent list, block) for every block on this page, in order."""
    out = []
    for ch in data["chapters"]:
        def walk(lst):
            for blk in lst:
                if blk.get("type") == "box":
                    walk(blk["children"])
                if blk.get("page") == page or blk.get("page_end") == page:
                    out.append((ch, lst, blk))
        walk(ch["blocks"])
    return out


def _new_figure(page, key, w, h, box, me, caption=""):
    return {"type": "figure", "image": key, "width": w, "height": h, "number": "", "caption": caption, "desc": None,
            "page": page, "id": "r" + uuid.uuid4().hex[:8], "crop": {"page": page, "box": [round(v, 4) for v in box], "by": me.email}}


def _insert(data, page, new, anchor, before=False):
    """Put a new block next to `anchor` (chapter, list, block): after it, or before it. With no anchor the page has
    nothing on it yet, and the block goes to the unit whose pages surround it."""
    if anchor:
        ch, lst, blk = anchor
        new["section"] = blk.get("section", "")
        lst.insert(lst.index(blk) + (0 if before else 1), new)
    else:
        ch = next((c for c in data["chapters"] if (c.get("page_start") or 0) <= page <= (c.get("page_end") or 0)), data["chapters"][-1])
        new["section"] = (ch.get("sections") or [{"id": ""}])[0]["id"]
        ch["blocks"].append(new)


@router.post("/books/{bid}/pages/{page}/crop")
def crop(bid: int, page: int, body: CropIn, db: Session = Depends(get_db), me=Depends(reviewer)):
    b = get_book(db, bid, me); editable(b)
    png, w, h = _crop(b, page, body.box)
    key = f"images/crop_p{page}_{hashlib.sha1(png).hexdigest()[:12]}.png"
    C._store().put(f"{b.content_key}/{key}", png)
    data = C.load(b)
    on_page = _blocks_of_page(data, page)
    if body.mode == "replace":
        hit = next(((ch, lst, blk) for ch, lst, blk in on_page if blk.get("id") == body.block_id and blk.get("type") == "figure"), None)
        if not hit:
            raise HTTPException(404, "That picture is not on this page")
        blk = hit[2]
        before = blk.get("image")
        blk["image"], blk["width"], blk["height"] = key, w, h
        blk["crop"] = {"page": page, "box": [round(v, 4) for v in body.box], "by": me.email}
        blk.pop("m2", None)          # a redrawn version of the old crop no longer matches
        if body.caption.strip():
            blk["caption"] = body.caption.strip()
        removed = []
        for ch, lst, other in on_page:
            if other.get("id") in body.remove and other is not blk and other.get("type") == "figure":
                lst.remove(other); removed.append(other["id"])
                forget_restore(db, b, other, me)
        C.save(b, data)
        log(db, me, "review.figure_recrop", "book", bid, block=blk["id"], page=page, before=before, joined=removed)
        db.commit()
        return {"id": blk["id"], "image": key, "removed": removed}
    if body.mode == "add":
        new = _new_figure(page, key, w, h, body.box, me, body.caption.strip())
        anchor = next(((ch, lst, blk) for ch, lst, blk in on_page if blk.get("id") == body.block_id), None) if body.block_id else None
        _insert(data, page, new, anchor or (on_page[-1] if on_page else None))
        C.save(b, data)
        log(db, me, "review.figure_add", "book", bid, block=new["id"], page=page)
        db.commit()
        return {"id": new["id"], "image": key}
    raise HTTPException(422, "Unknown crop mode")


class MoveIn(BaseModel):
    dir: str   # up | down


@router.post("/books/{bid}/blocks/{block_id}/move")
def move(bid: int, block_id: str, body: MoveIn, db: Session = Depends(get_db), me=Depends(reviewer)):
    """Put text back in the printed order: swap a block with the one before or after it."""
    b = get_book(db, bid, me); editable(b)
    data = C.load(b)
    ch, blk, parent = C.find_block(data, block_id)
    if not blk:
        raise HTTPException(404, "Block not found")
    lst = parent["children"] if parent else ch["blocks"]
    i = lst.index(blk); j = i - 1 if body.dir == "up" else i + 1
    if body.dir not in ("up", "down"):
        raise HTTPException(422, "Move up or down")
    if not 0 <= j < len(lst):
        raise HTTPException(409, "It is already at the " + ("top" if body.dir == "up" else "bottom"))
    lst[i], lst[j] = lst[j], lst[i]
    if lst[i].get("section") != blk.get("section") and lst[i].get("type") == "heading":
        blk["section"] = lst[i]["section"] if body.dir == "up" else blk.get("section")
    C.save(b, data)
    log(db, me, "review.block_move", "book", bid, block=block_id, dir=body.dir)
    db.commit()
    return {"ok": True}


# ---- What the converter removed from a page, and putting an item back ----
#
# Two ledgers reach the review screen. M1's (m1/eduverse_book2docx/ledger.py) records every drop with its reason and
# its box on the printed page; it is kept with the job that read the book (Job.extras_key). The converter's
# (eduverse_convert, <content_key>/ledger.jsonl) records what it changed in the flow document, {page, what, text},
# with no position. An M1 drop with a box can be cut from the printed page and put back where it was printed; a
# converter removal cannot, and says so.
#
# Six reasons are almost always right, so they are listed quietly under one line; the other six are judgement calls
# and each gets a button.
QUIET = {"furniture_header", "furniture_pageno", "furniture_printmark", "empty", "duplicate", "outside_page"}
CV_QUIET = "figure label text removed"   # the converter's: labels that stay inside their figure
PAD_PT = 3                               # a little room round the box, so the crop is not shaved at its edge


def may_review(db, me):
    """The review_books permission, as Platform settings have it (merged over the defaults, as features are)."""
    from ..defaults import PERMISSIONS
    from ..models import Setting
    s = db.get(Setting, "permissions")
    perms = {**PERMISSIONS, **((s.value if s else None) or {})}
    if me.role not in perms.get("review_books", []):
        raise HTTPException(403, "Your role is not allowed to review books")


def _m1_ledger(db, b):
    """(ledger, storage key) of M1's ledger from this book's latest finished M1 run, or (None, None)."""
    from .. import m1  # noqa: F401  puts M1 on the path
    from eduverse_book2docx.ledger import Ledger
    from ..models import Job
    j = (db.query(Job).filter(Job.book_id == b.id, Job.status == "done", Job.extras_key != "")
         .order_by(Job.id.desc()).first())
    if not j:
        return None, None
    key = f"{j.extras_key}/ledger.jsonl"
    try:
        return Ledger.loads(C._store().get(key).decode()), key
    except Exception:
        return None, None


def _page_size(b, page):
    """The printed page in points, and its text lines, from the page view's own record of it (pagelayer.py)."""
    lay = C.load_extra(b, f"layout/p{page:04d}.json") or {}
    return lay.get("w"), lay.get("h"), lay.get("lines") or []


def _fraction(bbox, w, h):
    if not bbox or not w or not h:
        return None
    x0, y0, x1, y1 = (min(1.0, max(0.0, v)) for v in (bbox[0] / w, bbox[1] / h, bbox[2] / w, bbox[3] / h))
    return [round(v, 4) for v in (x0, y0, x1, y1)] if x1 > x0 and y1 > y0 else None


def _live(data, rec):
    """A restore counts while its block is still in the book."""
    return rec if rec and C.find_block(data, rec["block"])[1] else None


def removed_on_page(db, b, page: int, data) -> list:
    """Everything taken off this page, M1's drops first, each with what a reviewer can do about it."""
    pdf = (b.original_key or "").lower().endswith(".pdf")
    w, h, _ = _page_size(b, page)
    led, _ = _m1_ledger(db, b)
    out = []
    if led:
        back = led.restored()
        for i, e in enumerate(led.entries):
            if e.get("page") != page:
                continue
            box = _fraction(e.get("bbox"), w, h) if pdf else None
            why = None if box else (
                "The original is not a PDF, so there is no printed page to cut it from." if not pdf else
                "No position on the printed page was recorded for it, so it cannot be put back from here." if not e.get("bbox") else
                "It lies outside the printed page." if w else "The printed page has no page view, so it cannot be cut from it.")
            rec = _live(data, back.get(i))
            out.append({"ref": f"m1:{i}", "index": i, "reason": e.get("reason", ""), "label": e.get("reason_text") or e.get("reason", ""),
                        "detail": e.get("detail", ""), "box": box, "aspect": round(w / h, 4) if box else None,
                        "quiet": e.get("reason") in QUIET, "why_not": why,
                        "restored": {"block": rec["block"], "by": rec["by"], "at": rec["at"]} if rec else None})
    for i, l in enumerate(C.ledger(b)):
        if l.get("page") == page and "removed" in l.get("what", ""):
            out.append({"ref": f"cv:{i}", "index": None, "reason": "converter", "label": l["what"], "detail": l.get("text", ""),
                        "box": None, "aspect": None, "quiet": l["what"].startswith(CV_QUIET), "restored": None,
                        "why_not": "Removed after M1, with no position on the printed page. If it belongs here, use Add a picture from this page."})
    return out


def forget_restore(db, b, blk, me):
    """A restored block is leaving the book (Remove again, or joined into another crop): write the unrestore entry,
    so the ledger counts it as dropped again. Returns the ledger entry, or None for any other block."""
    rec = blk.get("restored")
    if not rec or rec.get("ledger") is None:
        return None
    led, key = _m1_ledger(db, b)
    if not led or rec["ledger"] not in led.restored():
        return None
    led.unrestore(rec["ledger"], me.email, datetime.utcnow().isoformat(timespec="seconds"))
    C._store().put(key, led.dumps().encode())
    return rec["ledger"]


@router.post("/books/{bid}/removed/{index}/restore")
def restore_removed(bid: int, index: int, db: Session = Depends(get_db), me=Depends(reviewer)):
    """Put back something M1 dropped: cut its box from the printed page, as the crop tool does, and add it as a
    figure where it was printed. The ledger gets a restore entry, so detected == emitted + dropped still holds."""
    may_review(db, me)
    b = get_book(db, bid, me); editable(b)
    led, key = _m1_ledger(db, b)
    if not led or not 0 <= index < len(led.entries):
        raise HTTPException(404, "That removal is not in this book's ledger")
    e = led.entries[index]; page = e["page"]
    data = C.load(b)
    at = datetime.utcnow().isoformat(timespec="seconds")
    if index in led.restored():
        if _live(data, led.restored()[index]):
            raise HTTPException(409, "This is already back in the book")
        led.unrestore(index, "(its block had already left the book)", at)   # gone some other way: square the ledger first
    w, h, lines = _page_size(b, page)
    if not _fraction(e.get("bbox"), w, h):
        raise HTTPException(422, "No position on the printed page was recorded for this, so it cannot be put back")
    x0, y0, x1, y1 = e["bbox"]
    box = _fraction([x0 - PAD_PT, y0 - PAD_PT, x1 + PAD_PT, y1 + PAD_PT], w, h)
    for a, z in ((0, 2), (1, 3)):          # the crop tool's smallest box, round the centre: a page number, a dot
        if box[z] - box[a] < 0.021:
            c = (box[a] + box[z]) / 2
            box[a], box[z] = max(0.0, c - 0.0105), min(1.0, c + 0.0105)
    png, pw, ph = _crop(b, page, box)
    img = f"images/restored_p{page}_{hashlib.sha1(png).hexdigest()[:12]}.png"
    C._store().put(f"{b.content_key}/{img}", png)
    new = _new_figure(page, img, pw, ph, box, me)
    new["restored"] = {"ledger": index, "reason": e.get("reason", ""), "by": me.email, "at": at}
    anchor, before = _where_printed(data, page, lines, y0)
    _insert(data, page, new, anchor, before)
    led.restore(index, new["id"], me.email, at)
    C.save(b, data)
    C._store().put(key, led.dumps().encode())
    log(db, me, "review.restore_removed", "book", bid, page=page, entry=index, reason=e.get("reason", ""),
        detail=str(e.get("detail", ""))[:200], block=new["id"])
    db.commit()
    return {"id": new["id"], "page": page, "restored": {"block": new["id"], "by": me.email, "at": at},
            "ledger": {"detected": led.detected, "emitted": led.emitted, "dropped": led.dropped, "balanced": led.balanced()}}


def _where_printed(data, page, lines, top):
    """Where something printed `top` points down the page goes in the digital page: after the last block printed
    above it, or before the page's first block. A block's printed position is the first printed line that carries
    its opening words (a figure's, its caption's); blocks that cannot be found are passed over. This is reading down
    the page, so on a two-column page an item at the top of the right column lands before the left column's lower
    blocks."""
    from ..pagelayer import _norm_words
    printed = [(" ".join(_norm_words(l[4])), l[1]) for l in lines if not (len(l) > 5 and l[5])]

    def y_of(blk):
        t = blk.get("text") or blk.get("title") or blk.get("caption") or ((blk.get("items") or [{}])[0].get("text")) or ""
        w = " ".join(_norm_words(t)[:4])
        return next((y for s, y in printed if w in s), None) if len(w.split()) >= 2 else None

    on_page = [(ch, ch["blocks"], blk) for ch in data["chapters"] for blk in ch["blocks"]
               if blk.get("page") == page or blk.get("page_end") == page]
    above = [a for a in on_page if (y := y_of(a[2])) is not None and y <= top + 1]
    if above:
        return above[-1], False
    return (on_page[0], True) if on_page else (None, False)

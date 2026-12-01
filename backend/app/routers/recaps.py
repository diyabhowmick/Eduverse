"""Reviewing recaps, the key points of a section (recaps.py). The same queue as drawings (routers/drawings.py):
pending (passed the gate, waiting for a reviewer), gate (the gate refused it after its retry; nobody has decided),
rejected (a reviewer rejected it), approved. Approve, reject with a note, reopen; each records who and when and goes
to the audit log. Nothing is deleted.

A reviewer sees the bullets beside the section's own text and can edit them as plain text. An edit goes through the
same gate as the model's answer, on the server, before it is accepted: an edit cannot bring in a number or a term the
section does not have. The model's own bullets are kept on the first edit. No model is called anywhere here.
"""
import re
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from .. import recaps as R
from ..audit import log
from ..db import get_db
from ..models import Book, ChapterExtra
from ..security import require

router = APIRouter(prefix="/api/review/recaps", tags=["recaps"])
reviewer = require("reviewer", "super_admin")      # the same check review.py's and drawings.py's routes use

VIEWS = {
    "pending": lambda q: q.filter(ChapterExtra.status == "pending"),
    "gate": lambda q: q.filter(ChapterExtra.status == "rejected", ChapterExtra.reviewed_by == ""),
    "rejected": lambda q: q.filter(ChapterExtra.status == "rejected", ChapterExtra.reviewed_by != ""),
    "approved": lambda q: q.filter(ChapterExtra.status == "approved"),
}


def pending_for_book(db, book: Book) -> int:
    """Recaps of the version being published still waiting for a reviewer."""
    return db.query(ChapterExtra).filter(ChapterExtra.book_id == book.id, ChapterExtra.kind == "recap",
                                         ChapterExtra.version == (book.content_key or ""), ChapterExtra.status == "pending").count()


def publish_block(db, book: Book) -> str | None:
    """Why a textbook cannot go live because of its recaps, or None. Only when recaps are written during writing ahead
    (feature recaps_in_prepare): with it off there are none, and nobody is held up by them."""
    from .student import feature
    if book.track == "exam" or not feature(db, "recaps_in_prepare"):
        return None
    n = pending_for_book(db, book)
    if not n:
        return None
    return (f"{n} recap{'s are' if n != 1 else ' is'} still waiting for a reviewer. Open Recaps, approve or reject "
            f"{'them' if n != 1 else 'it'}, then publish.")


class CheckIn(BaseModel):
    bullets: list[str]


class DecisionIn(BaseModel):
    note: str = ""
    bullets: list[str] | None = None       # approve only: the bullets as the reviewer last edited them


class _Sources:
    """The section texts and the book's terms, loaded once per book version for one request."""
    def __init__(self, db):
        self.db, self.cache = db, {}

    def get(self, row: ChapterExtra):
        key = (row.book_id, row.version)
        if key not in self.cache:
            b = self.db.get(Book, row.book_id)
            try:
                data = R.book_data(b, row.version)
            except Exception:
                data = {"chapters": []}
            secs = {s["id"]: s for ch in data.get("chapters", []) for s in R.numbered_sections(ch)}
            self.cache[key] = (b, secs, R.book_terms(data))
        b, secs, terms = self.cache[key]
        return b, secs.get(row.subtopic_key), terms


def _clean(bullets: list[str]) -> list[str]:
    return [" ".join(str(x).split()) for x in bullets if str(x).strip()]


def out(r: ChapterExtra, src: _Sources) -> dict:
    b, sec, _ = src.get(r)
    d = r.data or {}
    return {"id": r.id, "book": {"id": b.id, "title": b.title} if b else None, "chapter": r.chapter, "status": r.status,
            "section": {"id": r.subtopic_key, "number": sec["number"] if sec else "", "title": sec["title"] if sec else r.subtopic_key},
            "text": sec["text"] if sec else "", "bullets": d.get("bullets", []), "checks": d.get("checks", []), "first_checks": d.get("first_checks", []),
            "attempts": d.get("attempts", 0), "model": d.get("model", ""), "edited": bool(d.get("original")), "original": d.get("original", []),
            "reviewed_by": r.reviewed_by, "reviewed_at": r.reviewed_at, "review_note": r.review_note, "created_at": r.created_at}


@router.get("")
def queue(view: str = "pending", book: int | None = None, db: Session = Depends(get_db), _=Depends(reviewer)):
    """One view of the queue, with counts for every view. book narrows it to one textbook, as the publish blocker
    links to it."""
    if view not in VIEWS:
        raise HTTPException(404, "Unknown view")
    def base():
        q = db.query(ChapterExtra).filter(ChapterExtra.kind == "recap")
        return q.filter(ChapterExtra.book_id == book) if book is not None else q
    counts = {k: f(base()).count() for k, f in VIEWS.items()}
    rows = VIEWS[view](base()).all()
    src, b = _Sources(db), db.get(Book, book) if book is not None else None
    items = [out(r, src) for r in rows]
    # In the book's order, as a reviewer reads it: by book, then section number as numbers (1.10 after 1.9).
    items.sort(key=lambda x: ((x["book"] or {}).get("id", 0), x["chapter"], [int(n) for n in re.findall(r"\d+", x["section"]["number"])], x["id"]))
    return {"counts": counts, "book": {"id": b.id, "title": b.title} if b else None, "recaps": items}


@router.post("/{rid}/check")
def check(rid: int, body: CheckIn, db: Session = Depends(get_db), _=Depends(reviewer)):
    """The gate on a reviewer's edit, against that section's text: nothing saved."""
    r = db.get(ChapterExtra, rid)
    if not r or r.kind != "recap":
        raise HTTPException(404, "Recap not found")
    _, sec, terms = _Sources(db).get(r)
    if not sec:
        raise HTTPException(409, "This section is no longer in the book")
    findings = R.check(_clean(body.bullets), sec["text"], terms)
    return {"ok": not R.blocks(findings), "findings": findings}


@router.post("/{rid}/{decision}")
def decide(rid: int, decision: str, body: DecisionIn, db: Session = Depends(get_db), me=Depends(reviewer)):
    r = db.get(ChapterExtra, rid)
    if not r or r.kind != "recap":
        raise HTTPException(404, "Recap not found")
    if decision not in ("approve", "reject", "reopen"):
        raise HTTPException(404, "Unknown decision")
    note, edited, d = body.note.strip(), False, dict(r.data or {})
    if decision == "approve":
        _, sec, terms = _Sources(db).get(r)
        if not sec:
            raise HTTPException(409, "This section is no longer in the book, so its recap cannot be approved")
        bullets = _clean(body.bullets) if body.bullets is not None else d.get("bullets", [])
        findings = R.check(bullets, sec["text"], terms)
        if R.blocks(findings):
            errors = [f["message"] for f in findings if f["severity"] == "error"]
            raise HTTPException(409, "The gate still finds a problem, so this cannot be approved: " + " ".join(errors[:3]))
        edited = bullets != d.get("bullets", [])
        if edited:
            d.setdefault("original", d.get("bullets", []))     # the model's own bullets, kept on the first edit only
            d["source"] = "edited"
        d["bullets"], d["checks"] = bullets, findings
        r.data = d
    if decision == "reject" and not note:
        raise HTTPException(422, "Say what is wrong with this recap")
    if decision == "reopen":
        if r.status == "pending":
            raise HTTPException(409, "This recap is already waiting for a decision")
        if not r.reviewed_by:
            raise HTTPException(409, "The gate refused this recap and nobody has decided on it. Edit it until the gate passes, then approve it.")
    r.status = {"approve": "approved", "reject": "rejected", "reopen": "pending"}[decision]
    r.reviewed_by, r.reviewed_at, r.review_note = me.email, datetime.now(timezone.utc).replace(tzinfo=None), note
    if decision == "reopen" and R.blocks(d.get("checks")):
        # Rejected by a reviewer after the gate had refused it: reopening goes back to the gate's verdict, never to
        # pending, which means a recap that passed the gate. Who reopened it is in the audit log.
        r.status, r.reviewed_by, r.reviewed_at, r.review_note = "rejected", "", None, ""
    log(db, me, f"recap.{decision}", "recap", r.id, section=r.subtopic_key, book=r.book_id, edited=edited or None, note=note[:200] or None)
    db.commit()
    return out(r, _Sources(db))

from datetime import datetime
from pathlib import Path
from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel
from sqlalchemy.orm import Session
from ..db import get_db
from ..models import Book, QuestionPaper
from ..schemas import BookIn, BookPatch
from ..security import super_admin
from ..audit import log
from ..storage import get_storage

router = APIRouter(prefix="/api/books", tags=["catalogue"])

# Super Admin may only move a book along these edges. in_review -> approved is the Reviewer's job.
TRANSITIONS = {
    "go_live": ("approved", "live"),
    "retire":  ("live", "retired"),
    "restore": ("retired", "live"),
    # A mistake found after publishing used to leave only one option: retire
    # the book and process it again. This sends it back with every approved
    # page intact, so only what changed is checked and nothing is reprocessed.
    "pull_back": ("live", "in_review"),
}


COVER_TYPES = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp"}


def save_cover(b: Book, name: str, data: bytes):
    ext = Path(name).suffix.lower()
    if ext not in COVER_TYPES:
        raise HTTPException(422, "The cover must be a PNG, JPG or WEBP picture")
    if len(data) > 5 * 1024 * 1024:
        raise HTTPException(422, "The cover must be under 5 MB")
    from .. import hardening as H
    H.check_upload(name, data[:64], len(data), tuple(COVER_TYPES))
    b.cover_key = f"covers/{b.id}/cover{ext}"
    get_storage().put(b.cover_key, data)


def out(b: Book):
    d = {c: getattr(b, c) for c in ("id", "title", "subject", "board", "grade", "medium", "edition",
                                    "pages", "price", "status", "created_at", "live_at", "assigned_reviewer_id", "review_note", "reviewed_by",
                                    "track", "level", "exam", "university", "course", "semester", "content_type")}
    d["cover"] = f"/api/books/{b.id}/cover" if b.cover_key else ""
    d["linked_book_ids"] = b.linked_book_ids or []
    d["track"] = d["track"] or "textbook"
    d["live_for_students"] = b.status == "live" or (bool(b.live_key) and b.status in ("processing", "in_review", "rejected"))
    return d


@router.get("")
def list_books(status: str = "", board: str = "", track: str = "", db: Session = Depends(get_db), _=Depends(super_admin)):
    q = db.query(Book)
    if track:
        q = q.filter(Book.track == track)
    if status:
        q = q.filter(Book.status == status)
    if board:
        q = q.filter(Book.board == board)
    return [out(b) for b in q.order_by(Book.board, Book.grade, Book.subject).all()]


@router.post("")
def create_book(body: BookIn, db: Session = Depends(get_db), me=Depends(super_admin)):
    if body.status not in ("upcoming",):
        raise HTTPException(422, "New catalogue entries start as upcoming. Upload the book in Processing to digitise it.")
    if not body.title.strip():
        raise HTTPException(422, "Give it a title")
    if body.track == "exam" and not body.exam.strip():
        raise HTTPException(422, "Choose which exam this pack is for")
    b = Book(**body.model_dump()); db.add(b); db.flush()
    log(db, me, "book.create", "book", b.id, title=b.title)
    db.commit()
    return out(b)


@router.get("/{bid}/cover")
def cover(bid: int, db: Session = Depends(get_db)):
    """Public: covers show in the store."""
    b = db.get(Book, bid)
    if not b or not b.cover_key:
        raise HTTPException(404, "No cover")
    return Response(get_storage().get(b.cover_key), media_type=COVER_TYPES.get(Path(b.cover_key).suffix, "image/png"))


@router.patch("/{bid}")
def update_book(bid: int, body: BookPatch, db: Session = Depends(get_db), me=Depends(super_admin)):
    b = db.get(Book, bid)
    if not b:
        raise HTTPException(404, "Book not found")
    ch = body.model_dump(exclude_none=True)
    for k, v in ch.items():
        setattr(b, k, v)
    log(db, me, "book.update", "book", bid, **ch)
    db.commit()
    return out(b)


@router.post("/{bid}/{action}")
def transition(bid: int, action: str, db: Session = Depends(get_db), me=Depends(super_admin)):
    if action not in TRANSITIONS:
        raise HTTPException(404, "Unknown action")
    b = db.get(Book, bid)
    if not b:
        raise HTTPException(404, "Book not found")
    src, dst = TRANSITIONS[action]
    if b.track == "exam" and action == "go_live":
        # An exam pack is not page-reviewed as a whole. Each paper is approved on its own,
        # and the pack can go live once at least one approved paper is in it.
        if not db.query(QuestionPaper).filter(QuestionPaper.book_id == bid, QuestionPaper.status == "approved").count():
            raise HTTPException(409, "Approve at least one question paper before this exam pack goes live")
        src = b.status if b.status in ("upcoming", "approved", "in_review", "processing") else src
    if action == "go_live" and b.track != "exam" and b.status == src:
        from .learn import explain_gate
        block = explain_gate(db, b, me)
        if block:
            raise HTTPException(409, block)
    if b.status != src:
        msg = ("Only reviewer approved books can go live" if action == "go_live"
               else "Only a live book can be pulled back" if action == "pull_back"
               else f"Book must be {src} first")
        raise HTTPException(409, msg)
    b.status = dst
    if dst == "live":
        b.live_at = datetime.utcnow()
        b.live_key = b.content_key or b.live_key
        if b.track != "exam":
            from .tests import draft_on_publish
            draft_on_publish(db, b)
    if action == "pull_back":
        b.live_key = ""                       # pulled back on purpose: students stop seeing it
        b.assigned_at = datetime.utcnow()     # the clock restarts
        b.last_opened_at = None
    log(db, me, f"book.{action}", "book", bid, title=b.title)
    db.commit()
    return out(b)



# ---------------- deleting a book ----------------
# Only a book no student could ever have read. Notes, highlights, revision cards, mistakes and progress are keyed to a
# book's sections, and nothing would error if the book under them went: they would just quietly point at nothing. So a
# book that was ever published is never deleted (retire it, or pull it back), and the student tables are counted as
# well, in case something reached a student some other way. One book at a time, each confirmed: there is no bulk delete.

def _student_rows(db, bid: int) -> dict:
    """Rows that belong to students or schools and name this book. Any at all and the book stays."""
    from .. import models as M
    found = {}
    for label, model in (("reading progress", M.StudentProgress), ("notes and highlights", M.Note), ("revision cards", M.ReviewCard),
                         ("mistakes", M.Mistake), ("topic scores", M.TopicStat), ("chapter test attempts", M.ChapterAttempt),
                         ("chapter question memory", M.QuestionMemory), ("mock tests", M.MockAttempt), ("past paper progress", M.QuestionProgress),
                         ("saved explanations", M.SavedExplanation), ("student questions to Eddie", M.Misconception),
                         ("daily activity", M.UsageEvent), ("purchases", M.Purchase), ("class assignments", M.ClassBook),
                         ("school requests", M.SchoolRequest)):
        n = db.query(model).filter(model.book_id == bid).count()
        if n:
            found[label] = n
    ex = [i for (i,) in db.query(M.Explanation.id).filter(M.Explanation.book_id == bid)]
    if ex:
        for label, model, where in (("votes on its explanations", M.ExplanationVote, M.ExplanationVote.explanation_id.in_(ex)),
                                    ("saved explanations", M.SavedExplanation, M.SavedExplanation.explanation_id.in_(ex)),
                                    ("student questions to Eddie", M.Misconception,
                                     M.Misconception.explanation_id.in_(ex) | M.Misconception.root_id.in_(ex))):
            n = db.query(model).filter(where).count()
            if n:
                found[label] = found.get(label, 0) + n
    return found


def ever_published(b: Book) -> bool:
    return b.status in ("live", "retired") or bool(b.live_at) or bool(b.live_key)


def delete_check(db, b: Book) -> dict:
    """What deleting this book would do, or why it cannot be deleted. The same check guards the delete itself."""
    from ..models import Job, PrepJob, ReviewPage
    pages = db.query(ReviewPage).filter(ReviewPage.book_id == b.id)
    out = {"id": b.id, "title": b.title, "status": b.status, "pages": pages.count(),
           "approved_pages": pages.filter(ReviewPage.status == "approved").count(), "deletable": False, "why": ""}
    if ever_published(b):
        out["why"] = ("This book has been published, so it cannot be deleted. Students' notes, highlights, revision cards, mistakes "
                      "and progress are tied to its sections and would be left pointing at nothing. "
                      + ("Retire it to take it off the shelf, or pull it back to fix it." if b.status == "live"
                         else "It is retired already: students and schools no longer see it." if b.status == "retired"
                         else "Retire it once this version is published, or leave it out of the store."))
        return out
    students = _student_rows(db, b.id)
    if students:
        out["students"] = students
        out["why"] = "Students or schools already have something tied to this book (" + ", ".join(f"{n} {k}" for k, n in students.items()) + "), so it cannot be deleted."
        return out
    if db.query(Job).filter(Job.book_id == b.id, Job.status.in_(("queued", "running"))).count() or \
            db.query(PrepJob).filter(PrepJob.book_id == b.id, PrepJob.status.in_(("queued", "running"))).count():
        out["why"] = "It is being converted or prepared right now. Stop the job on the Processing screen first, then delete it."
        return out
    if b.track == "exam" and db.query(QuestionPaper).filter(QuestionPaper.book_id == b.id).count():
        out["why"] = "This exam pack still has question papers. Delete them one at a time first."
        return out
    out["deletable"] = True
    return out


def _others_keys(db, bid: int) -> list[str]:
    """Every storage key or folder another book, its jobs or any exam paper points at. Demo data and some old uploads
    share files between books, so a key is only this book's to remove if nothing else names it."""
    from ..models import Job
    out = []
    for o in db.query(Book).filter(Book.id != bid):
        out += [o.content_key, o.live_key, o.original_key, o.flow_key, o.cover_key]
    for j in db.query(Job).filter((Job.book_id != bid) | (Job.book_id.is_(None))):
        out += [j.storage_key, j.extras_key]
    out += [k for (k,) in db.query(QuestionPaper.source_key)]
    return [k.rstrip("/") for k in out if k]


def _storage_plan(db, b: Book) -> tuple[list[str], list[str], list[str]]:
    """Folders and single files that hold this book: the uploaded original, every converted version, M1's working files
    and the cover. Single keys are listed too in case one was stored outside its book's folder. Anything another book,
    job or paper also points at is left where it is and listed as shared."""
    from ..models import Job
    folders = [f"books/{b.id}/", f"originals/{b.id}/", f"m1/{b.id}/", f"covers/{b.id}/"]
    keys = {k for k in (b.original_key, b.flow_key, b.cover_key) if k}
    for j in db.query(Job).filter(Job.book_id == b.id):
        if j.storage_key:
            keys.add(j.storage_key)
        if j.extras_key and not any(j.extras_key.startswith(f) for f in folders):
            folders.append(j.extras_key.rstrip("/") + "/")
    for k in (b.content_key, b.live_key):
        if k and not any((k + "/").startswith(f) for f in folders):
            folders.append(k.rstrip("/") + "/")
    others = _others_keys(db, b.id)
    def shared(k: str) -> bool:      # another record names this key, a file inside this folder, or a folder holding it
        k = k.rstrip("/")
        return any(o == k or o.startswith(k + "/") or k.startswith(o + "/") for o in others)
    kept = sorted({x for x in [*folders, *keys] if shared(x)})
    folders = [f for f in folders if not shared(f)]
    keys = sorted(k for k in keys if not shared(k) and not any(k.startswith(f) for f in folders))
    return folders, keys, kept


def _ledger_tombstone(db, b: Book, me, at: str, removed: int) -> tuple[str, dict]:
    """M1's ledger for the book's latest run, with a deleted entry, kept at deleted/books/<id>/ledger.jsonl after the
    book's own files go. A book M1 never finished gets a ledger of its own: nothing detected, nothing lost."""
    from .. import m1  # noqa: F401  puts M1 on the path
    from eduverse_book2docx.ledger import Ledger
    from ..models import Job
    store = get_storage(); led = Ledger(); src = ""
    j = (db.query(Job).filter(Job.book_id == b.id, Job.extras_key != "").order_by(Job.id.desc()).first())
    if j:
        try:
            led = Ledger.loads(store.get(f"{j.extras_key}/ledger.jsonl").decode()); src = f"{j.extras_key}/ledger.jsonl"
        except Exception:
            pass
    e = led.delete_book(b.id, b.title, me.email, at, removed)
    key = f"deleted/books/{b.id}/ledger.jsonl"
    store.put(key, led.dumps().encode())
    return key, {"from": src, "detected": led.detected, "emitted": led.emitted, "dropped": led.dropped, "balanced": led.balanced(), "entry": e}


@router.get("/{bid}/delete-check")
def check_delete(bid: int, db: Session = Depends(get_db), _=Depends(super_admin)):
    b = db.get(Book, bid)
    if not b:
        raise HTTPException(404, "Book not found")
    return delete_check(db, b)


@router.delete("/{bid}")
def delete_book(bid: int, db: Session = Depends(get_db), me=Depends(super_admin)):
    """Delete a book that was never published: its rows, its files in storage, with a ledger entry and an audit entry."""
    from .. import models as M
    b = db.get(Book, bid)
    if not b:
        raise HTTPException(404, "Book not found")
    chk = delete_check(db, b)
    if not chk["deletable"]:
        log(db, me, "book.delete_refused", "book", bid, title=b.title, status=b.status, why=chk["why"][:300])
        db.commit()
        raise HTTPException(409, chk["why"])
    folders, keys, shared = _storage_plan(db, b)
    at = datetime.utcnow().isoformat(timespec="seconds")
    # The ledger first, while the job that points at it is still there. Written before anything is removed.
    ledger_key, ledger = _ledger_tombstone(db, b, me, at, 0)

    # The rows the pipeline and the reviewers made for it. Student and school tables were checked empty above.
    ex = [i for (i,) in db.query(M.Explanation.id).filter(M.Explanation.book_id == bid)]
    rows = {}
    def gone(label, q):
        n = q.delete(synchronize_session=False)
        if n:
            rows[label] = rows.get(label, 0) + n
    if ex:
        gone("drawings", db.query(M.Drawing).filter(M.Drawing.explanation_id.in_(ex)))
        gone("explanation links", db.query(M.ExplainLink).filter(M.ExplainLink.parent_id.in_(ex)))
        gone("explanation vectors", db.query(M.ExplainVec).filter(M.ExplainVec.explanation_id.in_(ex)))
    gone("explanation links", db.query(M.ExplainLink).filter(M.ExplainLink.book_id == bid))
    gone("explanation vectors", db.query(M.ExplainVec).filter(M.ExplainVec.book_id == bid))
    if ex:
        db.query(M.Explanation).filter(M.Explanation.id.in_(ex)).update({M.Explanation.parent_id: None}, synchronize_session=False)
        gone("explanations", db.query(M.Explanation).filter(M.Explanation.id.in_(ex)))
    gone("past paper section matches", db.query(M.QuestionTopic).filter((M.QuestionTopic.book_id == bid) | (M.QuestionTopic.pack_id == bid)))
    gone("chapter questions", db.query(M.ChapterQuestion).filter(M.ChapterQuestion.book_id == bid))
    gone("recaps and drawings", db.query(M.ChapterExtra).filter(M.ChapterExtra.book_id == bid))
    gone("review pages", db.query(M.ReviewPage).filter(M.ReviewPage.book_id == bid))
    gone("preparation jobs", db.query(M.PrepJob).filter(M.PrepJob.book_id == bid))
    gone("extraction checks", db.query(M.ExtractionCheck).filter(M.ExtractionCheck.book_id == bid))   # before the jobs they name
    gone("conversion jobs", db.query(M.Job).filter(M.Job.book_id == bid))
    kept = db.query(M.AiUsage).filter(M.AiUsage.book_id == bid).update({M.AiUsage.book_id: None}, synchronize_session=False)
    for pack in db.query(Book).filter(Book.track == "exam"):
        if bid in (pack.linked_book_ids or []):
            pack.linked_book_ids = [x for x in pack.linked_book_ids if x != bid]
            rows["exam packs unlinked"] = rows.get("exam packs unlinked", 0) + 1

    # Files: every folder the book had, then any of its keys stored outside them. The ledger entry then says how many went.
    store = get_storage(); removed, failed = 0, []
    for f in folders:
        try:
            removed += store.delete_prefix(f)
        except Exception as e:
            failed.append(f"{f}: {str(e)[:120]}")
    for k in keys:
        try:
            if store.exists(k):
                store.delete(k); removed += 1
        except Exception as e:
            failed.append(f"{k}: {str(e)[:120]}")
    ledger_key, ledger = _ledger_tombstone_update(ledger_key, removed)

    info = {"title": b.title, "status": b.status, "pages": chk["pages"], "approved_pages": chk["approved_pages"],
            "rows": rows, "ai_usage_kept": kept, "folders": folders, "files": keys, "shared_kept": shared, "files_removed": removed,
            "storage_failed": failed, "ledger": ledger_key}
    db.delete(b)
    log(db, me, "book.delete", "book", bid, **info)
    db.commit()
    return {"deleted": bid, **info, "ledger_summary": {k: ledger[k] for k in ("detected", "emitted", "dropped", "balanced")}}


def _ledger_tombstone_update(key: str, removed: int) -> tuple[str, dict]:
    """The deleted entry was written before the files went; put the number that actually went into it."""
    from .. import m1  # noqa: F401
    from eduverse_book2docx.ledger import Ledger
    store = get_storage()
    led = Ledger.loads(store.get(key).decode())
    led.events[-1]["files_removed"] = removed
    store.put(key, led.dumps().encode())
    return key, {"detected": led.detected, "emitted": led.emitted, "dropped": led.dropped, "balanced": led.balanced()}

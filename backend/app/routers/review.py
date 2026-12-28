"""Reviewer API. A converted book waits here; only a reviewer's approval of every page publishes it."""
from datetime import datetime
from fastapi import Request, APIRouter, Depends, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel
from sqlalchemy.orm import Session
from ..db import get_db
from ..models import Book, ReviewPage
from ..security import require
from ..audit import log
from .. import content as C
from .. import extraction_check as EC

router = APIRouter(prefix="/api/review", tags=["review"])
reviewer = require("reviewer", "super_admin")


def progress(db, bid):
    rows = db.query(ReviewPage).filter(ReviewPage.book_id == bid).all()
    c = {"pending": 0, "approved": 0, "rejected": 0}
    for r in rows:
        c[r.status] += 1
    return {**c, "total": len(rows)}


def get_book(db, bid, me=None) -> Book:
    b = db.get(Book, bid)
    if not b:
        raise HTTPException(404, "Book not found")
    if me is not None and me.role == "reviewer" and b.assigned_reviewer_id and b.assigned_reviewer_id != me.id:
        raise HTTPException(403, "This book is assigned to another reviewer")
    if not b.content_key:
        raise HTTPException(409, "This book has no converted content yet")
    return b


def editable(b: Book):
    if b.status != "in_review":
        raise HTTPException(409, "Only books in review can be changed")


def page_editable(db, b: Book, page: int):
    """Looser than editable(), and only for one page's own review state.

    A live book with one bad page used to leave only one move: pull the whole
    book back, which takes it away from every student over a single page. A
    page that somebody has flagged can be fixed and re-approved while the book
    stays live, so a typo on page 30 no longer costs the class its textbook.

    Everything else - editing blocks, publishing, sending back - still needs
    the whole book to be in review.
    """
    if b.status == "in_review":
        return
    r = db.get(ReviewPage, (b.id, page))
    if b.status == "live" and r and r.category:
        return
    raise HTTPException(409, "Only books in review, or a flagged page of a live book, can be changed")


def reviewer_name(db, uid):
    from ..models import User
    u = db.get(User, uid) if uid else None
    return u.name if u else ""


@router.get("/queue")
def queue(db: Session = Depends(get_db), me=Depends(reviewer)):
    out = []
    for b in db.query(Book).filter(Book.status.in_(("in_review", "processing", "rejected"))).order_by(Book.created_at):
        if me.role == "reviewer" and b.assigned_reviewer_id and b.assigned_reviewer_id != me.id:
            continue  # assigned to another reviewer
        rep = C.load_extra(b, "report.json") if b.content_key else None
        out.append({"id": b.id, "title": b.title, "subject": b.subject, "board": b.board, "grade": b.grade, "status": b.status,
                    "has_content": bool(b.content_key), "progress": progress(db, b.id), "review_note": b.review_note,
                    "flags": len(rep["needs_review"]) if rep else 0, "assigned_to": reviewer_name(db, b.assigned_reviewer_id),
                    "assigned_to_me": b.assigned_reviewer_id == me.id, "chapters": rep["chapters_in_file"] if rep else [],
                    "figures": rep["figures"]["kept"] if rep else 0})
    return out


@router.get("/history")
def history(db: Session = Depends(get_db), _=Depends(reviewer)):
    return [{"id": b.id, "title": b.title, "board": b.board, "grade": b.grade, "status": b.status, "reviewed_by": b.reviewed_by,
             "reviewed_at": b.reviewed_at, "review_note": b.review_note, "has_content": bool(b.content_key)}
            for b in db.query(Book).filter(Book.reviewed_at.isnot(None)).order_by(Book.reviewed_at.desc())]


@router.get("/books/{bid}")
def book(bid: int, db: Session = Depends(get_db), me=Depends(reviewer)):
    b = get_book(db, bid, me)
    # so a super admin can tell "never started" from "started and stuck"
    b.last_opened_at = datetime.utcnow()
    db.commit()
    data = C.load(b); rep = C.load_extra(b, "report.json") or {}
    flags = {}
    for f in rep.get("needs_review", []):
        flags.setdefault(f["page"], []).append(f)
    chap_of = {}
    for ch in data["chapters"]:
        for blk, _ in C.walk(ch["blocks"]):
            chap_of.setdefault(blk.get("page"), ch["number"])
    from .. import m2
    choose = {}
    for f in m2.figures(data):
        if (f.get("m2") or {}).get("status") == "generated" and f["m2"].get("choice") == "pending":
            choose[f.get("page")] = choose.get(f.get("page"), 0) + 1
    pages = [{"page": r.page, "status": r.status, "comment": r.comment, "reviewer": r.reviewer, "flags": len(flags.get(r.page, [])),
              "category": r.category, "rerun": r.rerun, "fixed_by": r.fixed_by,
              "chapter": chap_of.get(r.page), "choose": choose.get(r.page, 0)} for r in db.query(ReviewPage).filter(ReviewPage.book_id == bid).order_by(ReviewPage.page)]
    return {"id": b.id, "title": b.title, "subject": b.subject, "board": b.board, "grade": b.grade, "status": b.status,
            "detected": data["book"], "has_original_pdf": bool(b.original_key.lower().endswith(".pdf")) if b.original_key else False,
            "chapters": [{"number": c["number"], "title": c["title"], "partial": c.get("partial", False), "keywords": len(c["keywords"])} for c in data["chapters"]],
            "toc": data["toc"], "pages": pages, "progress": progress(db, bid), "report": {k: rep.get(k) for k in ("blocks", "figures", "sections", "ledger")},
            "flags": rep.get("needs_review", []), "m2": C.load_extra(b, "m2_report.json"), "to_choose": sum(choose.values()),
            "flag_options": flag_options(), "missing_pages": missing_pages(db, b), "updating_live": bool(b.live_key) and b.status != "live",
            **_drawings_waiting(db, b),
            "review_note": b.review_note, "reviewed_by": b.reviewed_by, "reviewed_at": b.reviewed_at,
            "extraction_check": EC.public(EC.current(db, b))}


def _has_pdf_page(b, page: int) -> bool:
    """The printed page is shown whenever the upload is a PDF. A render that fails once (two
    requests drawing the same page at the same moment) is tried again rather than quietly
    falling back to the M1 text."""
    if not (b.original_key or "").lower().endswith(".pdf"):
        return False
    for _ in range(2):
        try:
            return bool(C.original_page_png(b, page))
        except Exception:
            continue
    return False


@router.get("/books/{bid}/pages/{page}")
def page(bid: int, page: int, db: Session = Depends(get_db), me=Depends(reviewer)):
    b = get_book(db, bid, me)
    data = C.load(b)
    flow = C.load_extra(b, "flow_pages.json") or {}
    rep = C.load_extra(b, "report.json") or {}
    r = db.get(ReviewPage, (bid, page))
    from .reviewtools import removed_on_page
    return {**C.page_view(data, page), "original": {"pdf": _has_pdf_page(b, page),
                                                   "flow": flow.get(str(page), [])},
            "flags": [f for f in rep.get("needs_review", []) if f["page"] == page],
            "removed": removed_on_page(db, b, page, data),
            "status": r.status if r else "pending", "comment": r.comment if r else "",
            "category": r.category if r else "", "rerun": r.rerun if r else "",
            "fixed_by": r.fixed_by if r else ""}


@router.get("/books/{bid}/pages/{page}/original.png")
def original_png(bid: int, page: int, request: Request, db: Session = Depends(get_db)):
    """A page of the uploaded original, for the review screen. Staff only: it is the whole printed page.
    It used to answer anyone, signed in or not."""
    from ..security import user_from_token, COOKIE
    auth = request.headers.get("authorization", "")
    tok = auth[7:] if auth.lower().startswith("bearer ") else request.cookies.get(COOKIE, "")
    if not tok:
        raise HTTPException(401, "Sign in required")
    if user_from_token(tok, db).role not in ("reviewer", "super_admin"):
        raise HTTPException(403, "Not allowed for your role")
    png = C.original_page_png(get_book(db, bid), page)
    if not png:
        raise HTTPException(404, "No original PDF page")
    return Response(png, media_type="image/png")


class BlockEdit(BaseModel):
    text: str | None = None
    caption: str | None = None
    item: int | None = None        # list item index
    cell: list[int] | None = None  # [row, col] for tables
    latex: list[str] | None = None


@router.patch("/books/{bid}/blocks/{block_id}")
def edit_block(bid: int, block_id: str, body: BlockEdit, db: Session = Depends(get_db), me=Depends(reviewer)):
    b = get_book(db, bid, me); editable(b)
    data = C.load(b)
    ch, blk, _ = C.find_block(data, block_id)
    if not blk:
        raise HTTPException(404, "Block not found")
    before = None
    if body.caption is not None and blk["type"] in ("figure", "table"):
        before, blk["caption"] = blk.get("caption"), body.caption.strip()
    elif body.latex is not None and blk["type"] == "equation":
        before, blk["latex"] = blk["latex"], [x.strip() for x in body.latex if x.strip()]
    elif body.cell is not None and blk["type"] == "table":
        r, c = body.cell
        before, blk["rows"][r][c] = blk["rows"][r][c], (body.text or "").strip()
    elif body.text is not None:
        text = body.text.strip()
        if not text:
            raise HTTPException(422, "Text cannot be empty. Remove the block instead.")
        obj = blk["items"][body.item] if (blk["type"] == "list" and body.item is not None) else blk
        if "text" not in obj:
            raise HTTPException(422, "This block has no text to edit")
        before = obj["text"]; keep = {m[2] for m in obj.get("marks", [])}
        obj["text"] = text
        if blk["type"] in ("paragraph", "list"):
            C.remark(obj, ch["keywords"], keep)
    else:
        raise HTTPException(422, "Nothing to change")
    blk.setdefault("edits", []).append({"by": me.email, "at": datetime.utcnow().isoformat(timespec="seconds")})
    C.save(b, data)
    log(db, me, "review.edit", "book", bid, block=block_id, page=blk.get("page"), before=str(before)[:200])
    db.commit()
    return blk


@router.delete("/books/{bid}/blocks/{block_id}")
def delete_block(bid: int, block_id: str, db: Session = Depends(get_db), me=Depends(reviewer)):
    b = get_book(db, bid, me); editable(b)
    data = C.load(b)
    ch, blk, parent = C.find_block(data, block_id)
    if not blk:
        raise HTTPException(404, "Block not found")
    (parent["children"] if parent else ch["blocks"]).remove(blk)
    C.save(b, data)
    from .reviewtools import forget_restore
    entry = forget_restore(db, b, blk, me)   # a block put back from the ledger: Remove again counts it as dropped once more
    log(db, me, "review.remove_block", "book", bid, block=block_id, type=blk["type"], page=blk.get("page"), text=str(blk.get("text", blk.get("caption", "")))[:200],
        **({"restored_entry": entry} if entry is not None else {}))
    db.commit()
    return {"ok": True}


class KeywordIn(BaseModel):
    chapter: int
    term: str


@router.post("/books/{bid}/keywords")
def add_keyword(bid: int, body: KeywordIn, db: Session = Depends(get_db), me=Depends(reviewer)):
    b = get_book(db, bid, me); editable(b)
    data = C.load(b)
    ch = next((c for c in data["chapters"] if c["number"] == body.chapter), None)
    if not ch:
        raise HTTPException(404, "Chapter not found")
    term = body.term.strip(); key = " ".join(term.lower().split())
    if len(key) < 2:
        raise HTTPException(422, "Type the word to highlight")
    if any(k["key"] == key for k in ch["keywords"]):
        raise HTTPException(409, "This word is already highlighted")
    kw = {"term": term, "key": key, "id": f"k{ch['number']}-{key.replace(' ', '-')}", "score": 0, "signals": ["reviewer"], "count": 0,
          "definition": "", "prerequisite": False, "source": "reviewer", "first_block": None}
    if not C.mark_first(ch, kw):
        raise HTTPException(422, "This word does not appear in the unit's reading text")
    ch["keywords"].append(kw)
    C.save(b, data)
    log(db, me, "review.add_keyword", "book", bid, chapter=ch["number"], term=term)
    db.commit()
    return kw


@router.delete("/books/{bid}/keywords/{kid}")
def remove_keyword(bid: int, kid: str, db: Session = Depends(get_db), me=Depends(reviewer)):
    b = get_book(db, bid, me); editable(b)
    data = C.load(b)
    for ch in data["chapters"]:
        kw = next((k for k in ch["keywords"] if k["id"] == kid), None)
        if kw:
            ch["keywords"].remove(kw); C.unmark(ch, kid)
            C.save(b, data)
            log(db, me, "review.remove_keyword", "book", bid, chapter=ch["number"], term=kw["term"])
            db.commit()
            return {"ok": True}
    raise HTTPException(404, "Word not found")


class FigureChoice(BaseModel):
    choice: str  # generated | original


class Regenerate(BaseModel):
    summary: str | None = None  # the edited description to draw from
    use_model: bool = False     # skip the SVG redraw and ask the image model


def figure_block(data, block_id):
    ch, blk, _ = C.find_block(data, block_id)
    if not blk or blk["type"] != "figure":
        raise HTTPException(404, "Figure not found")
    return blk


@router.post("/books/{bid}/figures/{block_id}/choice")
def choose_figure(bid: int, block_id: str, body: FigureChoice, db: Session = Depends(get_db), me=Depends(reviewer)):
    """Which picture students see: the new one M2 made, or the original from the book."""
    b = get_book(db, bid, me); editable(b)
    if body.choice not in ("generated", "original"):
        raise HTTPException(422, "Choose generated or original")
    data = C.load(b); blk = figure_block(data, block_id)
    rec = blk.get("m2") or {}
    if body.choice == "generated" and rec.get("status") != "generated":
        raise HTTPException(409, "There is no new picture for this figure")
    rec["choice"] = body.choice
    blk["image"] = rec["image"] if body.choice == "generated" else rec.get("original", blk["image"])
    blk["m2"] = rec
    C.save(b, data)
    log(db, me, "review.figure_choice", "book", bid, block=block_id, choice=body.choice)
    db.commit()
    return {"id": block_id, "image": blk["image"], "m2": rec}


class KeepOriginals(BaseModel):
    page: int | None = None   # one page; none: the whole book


@router.post("/books/{bid}/figures/keep-originals")
def keep_originals(bid: int, body: KeepOriginals, db: Session = Depends(get_db), me=Depends(reviewer)):
    """Keep the printed picture for every figure still waiting for a choice, on one page or the whole book.

    Only "pending" choices change. A figure a reviewer already chose, either way, is left as it is, and every
    figure this touches can still be switched to the new picture one at a time, exactly as before.
    There is deliberately no bulk "use the new pictures": that is a judgement made per picture."""
    from .. import m2
    b = get_book(db, bid, me); editable(b)
    data = C.load(b)
    applied, left = [], 0
    for blk in m2.figures(data):
        rec = blk.get("m2") or {}
        if body.page is not None and blk.get("page") != body.page:
            continue
        if rec.get("status") != "generated":
            continue                     # no new picture, so nothing to choose
        if rec.get("choice") != "pending":
            left += 1; continue          # a reviewer's own choice stands
        rec["choice"] = "original"
        blk["image"] = rec.get("original", blk["image"])
        applied.append(blk["id"])
    if applied:
        C.save(b, data)
    log(db, me, "review.keep_originals", "book", bid, page=body.page, applied=len(applied), left=left, blocks=applied[:500])
    db.commit()
    return {"applied": len(applied), "left": left, "page": body.page}


@router.post("/books/{bid}/figures/{block_id}/enhance")
def enhance_figure(bid: int, block_id: str, db: Session = Depends(get_db), me=Depends(reviewer)):
    """Clean up the printed picture itself, with no AI: colour, contrast, sharpness and size. Offered for every figure."""
    from .. import m2
    b = get_book(db, bid, me); editable(b)
    data = C.load(b); blk = figure_block(data, block_id)
    prev = blk.get("m2") or {}
    original = prev.get("original") or blk["image"]
    n = int(prev.get("version", 0)) + 1
    src = C._store().get(f"{b.content_key}/{original}")
    key = f"images/m2/{m2._stem(blk)}_v{n}_clean.png"
    C._store().put(f"{b.content_key}/{key}", m2.enhance(src, photo=((blk.get("desc") or {}).get("type") or "photo") != "diagram"))
    rec = {"original": original, "choice": "pending", "at": datetime.utcnow().isoformat(timespec="seconds"), "kind": (blk.get("desc") or {}).get("type", ""),
           "status": "generated", "method": "enhance", "image": key, "error": "", "prompt": "", "version": n,
           "note": "The printed picture, cleaned up with no AI: colour, contrast, sharpness and size."}
    m2.apply(blk, rec); blk["image"] = original
    C.save(b, data)
    log(db, me, "review.figure_enhance", "book", bid, block=block_id)
    db.commit()
    return {"id": block_id, "m2": rec}


@router.post("/books/{bid}/figures/{block_id}/regenerate")
def regenerate_figure(bid: int, block_id: str, body: Regenerate, db: Session = Depends(get_db), me=Depends(reviewer)):
    """Draw the figure again, from the description as the reviewer left it."""
    from .. import m2
    b = get_book(db, bid, me); editable(b)
    data = C.load(b); blk = figure_block(data, block_id)
    if body.summary is not None and body.summary.strip():
        d = blk.get("desc") or {"kind": "image", "type": "photo", "parts": [], "relations": [], "data": [], "text_in_figure": []}
        d["summary"] = body.summary.strip()
        blk["desc"] = d
    cfg = m2.with_env(m2.settings_of(db))
    report = C.load_extra(b, "m2_report.json") or {}
    specs = C.load_extra(b, "m1_specs.json") or {}
    rec = m2.redo_figure(b, blk, specs, cfg, report, allow_svg=not body.use_model and body.summary is None)
    m2.apply(blk, rec)
    C.save(b, data)
    C._store().put(f"{b.content_key}/m2_report.json", __import__("json").dumps(report).encode())
    for r in db.query(ReviewPage).filter(ReviewPage.book_id == bid, ReviewPage.page == blk.get("page"), ReviewPage.status == "approved"):
        r.status = "pending"  # the page changed, so it needs a fresh look
    log(db, me, "review.figure_regenerate", "book", bid, block=block_id, status=rec["status"], method=rec.get("method", ""))
    db.commit()
    if rec["status"] != "generated":
        raise HTTPException(422, rec.get("error") or "No new picture was made")
    return {"id": block_id, "m2": rec, "desc": blk.get("desc")}


# What goes wrong on a page, and what would put it right.
#
# A category is the point of this: "Figure 1.2 is cut off" is one reviewer's
# sentence, but "figure" counted 40 times across the catalogue is a fact about
# the pipeline. `fix` is the honest next step rather than a human having to
# triage every flag — a cut-off figure is M2's job, garbled text is M1's.
#
# Kept short deliberately. Twenty categories and people pick "other".
FLAGS = [
    ("text",    "Text is wrong or missing",            "m1"),
    ("figure",  "Figure is wrong, cut off or missing", "m2"),
    ("maths",   "Formula or equation is wrong",        "m1"),
    ("table",   "Table is wrong",                      "m1"),
    ("order",   "Content is out of order or on the wrong page", "converter"),
    ("extra",   "Something is here that should not be", "manual"),
    ("other",   "Something else",                      "manual"),
]
FLAG_KEYS = {k for k, _, _ in FLAGS}
FLAG_FIX = {k: f for k, _, f in FLAGS}
RERUNS = [("m1", "Read the pages again (M1)"), ("m2", "Draw the figures again (M2)"),
          ("converter", "Build the book again (converter)"), ("manual", "Fix by hand")]
RERUN_KEYS = {k for k, _ in RERUNS}


def flag_options() -> dict:
    """Sent with the book so the screens never hard-code this list twice."""
    return {"categories": [{"key": k, "label": l, "fix": f} for k, l, f in FLAGS],
            "reruns": [{"key": k, "label": l} for k, l in RERUNS]}


class Decision(BaseModel):
    comment: str = ""
    category: str = ""
    rerun: str = ""


@router.post("/books/{bid}/pages/{page}/{decision}")
def decide_page(bid: int, page: int, decision: str, body: Decision, db: Session = Depends(get_db), me=Depends(reviewer)):
    b = get_book(db, bid, me); page_editable(db, b, page)
    if decision not in ("approve", "reject", "reopen"):
        raise HTTPException(404, "Unknown decision")
    r = db.get(ReviewPage, (bid, page))
    if not r:
        raise HTTPException(404, "Page not found")
    if decision == "approve":
        EC.require_clear(db, b)       # a failed extraction check is acknowledged before anything is approved
        from .. import m2
        waiting = m2.pending_on_page(C.load(b), page)
        if waiting:
            raise HTTPException(409, f"Choose the original or the new picture for {', '.join(waiting)} first")
    if decision == "reject":
        if not body.comment.strip():
            raise HTTPException(422, "Say what is wrong on this page")
        if body.category and body.category not in FLAG_KEYS:
            raise HTTPException(422, "Unknown issue category")
        if body.rerun and body.rerun not in RERUN_KEYS:
            raise HTTPException(422, "Unknown fix")
        r.category = body.category or "other"
        # The category knows its usual fix, so a reviewer who does not care
        # about pipelines can leave it alone and still file something useful.
        r.rerun = body.rerun or FLAG_FIX.get(r.category, "manual")
        r.fixed_at, r.fixed_by = None, ""
    r.status = {"approve": "approved", "reject": "rejected", "reopen": "pending"}[decision]
    if decision == "approve":
        # Approving closes whatever was flagged here. Keep the category so the
        # counts stay honest, but it is no longer open.
        r.fixed_at = r.fixed_at or datetime.utcnow()
    r.comment, r.reviewer, r.updated_at = body.comment.strip(), me.email, datetime.utcnow()
    log(db, me, f"review.page_{decision}", "book", bid, page=page,
        category=r.category or None, comment=r.comment[:200])
    db.commit()
    return {"page": page, "status": r.status, "progress": progress(db, bid)}


@router.post("/books/{bid}/approve-all-remaining")
def approve_remaining(bid: int, db: Session = Depends(get_db), me=Depends(reviewer)):
    """Approve every page still pending (after looking through them). Rejected pages stay rejected."""
    from .. import m2
    b = get_book(db, bid, me); editable(b)
    EC.require_clear(db, b)
    data = C.load(b)
    n, held = 0, []
    for r in db.query(ReviewPage).filter(ReviewPage.book_id == bid, ReviewPage.status == "pending"):
        if m2.pending_on_page(data, r.page):
            held.append(r.page); continue  # a picture still needs a choice
        r.status, r.reviewer, r.updated_at = "approved", me.email, datetime.utcnow(); n += 1
    log(db, me, "review.approve_remaining", "book", bid, pages=n, held=held[:50])
    db.commit()
    return {"approved": n, "held": held, "progress": progress(db, bid)}


def _drawings_waiting(db, b: Book) -> dict:
    """The pending drawings and recaps that hold up publishing, shown with the other blockers. Each is absent with
    its feature off."""
    from .drawings import publish_block, pending_for_book
    from .recaps import publish_block as recap_block, pending_for_book as recaps_pending
    return {**({"pending_drawings": pending_for_book(db, b.id)} if publish_block(db, b) else {}),
            **({"pending_recaps": recaps_pending(db, b)} if recap_block(db, b) else {})}


def missing_pages(db, b: Book) -> list[int]:
    """Pages of the original that had content but never made it into the review list."""
    flow = C.load_extra(b, "flow_pages.json") or {}
    have = {r.page for r in db.query(ReviewPage).filter(ReviewPage.book_id == b.id)}
    return sorted(int(p) for p, items in flow.items() if str(p).isdigit() and items and int(p) not in have)


def page_list(pages: list[int]) -> str:
    out, i = [], 0
    while i < len(pages):
        j = i
        while j + 1 < len(pages) and pages[j + 1] == pages[j] + 1:
            j += 1
        out.append(str(pages[i]) if i == j else f"{pages[i]}, {pages[j]}" if j == i + 1 else f"{pages[i]} to {pages[j]}"); i = j + 1
    return ", ".join(out)


class Acknowledge(BaseModel):
    reason: str = ""


@router.post("/books/{bid}/extraction-check/acknowledge")
def acknowledge_check(bid: int, body: Acknowledge, db: Session = Depends(get_db), me=Depends(reviewer)):
    """The reviewer has seen what M1's check reported and says why the book is fine to approve. Recorded with who
    and when; approving is open from here on. Never needed for a passing run."""
    b = get_book(db, bid, me); editable(b)
    row = EC.acknowledge(db, b, me, body.reason)
    log(db, me, "review.extraction_check_acknowledged", "book", bid, job=row.job_id,
        failures=row.failures[:10], pages=sorted(int(p) for p in (row.page_issues or {}))[:100],
        reason=row.acknowledgement[:300])
    db.commit()
    return EC.public(row)


@router.post("/books/{bid}/publish")
def publish(bid: int, body: Decision, db: Session = Depends(get_db), me=Depends(reviewer)):
    b = get_book(db, bid, me); editable(b)
    EC.require_clear(db, b)
    p = progress(db, bid)
    if p["total"] == 0 or p["approved"] != p["total"]:
        raise HTTPException(409, f"Every page must be approved first: {p['approved']} of {p['total']} approved, {p['rejected']} rejected")
    missing = missing_pages(db, b)
    if missing:
        raise HTTPException(409, f"Pages {page_list(missing)} of the uploaded book are not in the digital book, so nobody has reviewed them. Send the book back so it can be converted again.")
    from .learn import explain_gate
    block = explain_gate(db, b, me)
    if block:
        raise HTTPException(409, block)
    from .drawings import publish_block
    from .recaps import publish_block as recap_block
    block = publish_block(db, b) or recap_block(db, b)   # each only with its feature on (drawings_in_prepare, recaps_in_prepare)
    if block:
        raise HTTPException(409, block)
    b.status, b.live_at, b.live_key = "live", datetime.utcnow(), b.content_key
    b.reviewed_by, b.reviewed_at, b.review_note = me.email, datetime.utcnow(), body.comment.strip()
    from .tests import draft_on_publish
    drafted = draft_on_publish(db, b)
    from ..past_topics import refresh_book
    refresh_book(db, b)              # this version's section ids may differ: match the linked packs' papers again
    log(db, me, "review.publish", "book", bid, title=b.title, pages=p["total"], test_drafts=drafted)
    db.commit()
    return {"status": b.status}


@router.post("/books/{bid}/send-back")
def send_back(bid: int, body: Decision, db: Session = Depends(get_db), me=Depends(reviewer)):
    b = get_book(db, bid, me); editable(b)
    if not body.comment.strip():
        raise HTTPException(422, "Say why the book is going back")
    b.status, b.review_note, b.reviewed_by, b.reviewed_at = "rejected", body.comment.strip(), me.email, datetime.utcnow()
    log(db, me, "review.send_back", "book", bid, title=b.title, comment=b.review_note[:200])
    db.commit()
    return {"status": b.status}


public = APIRouter(tags=["content"])


def may_see_content(db, u, b) -> bool:
    """Staff see every book. A student sees what they own. An organisation's admin or teacher sees what is assigned to its classes."""
    if u.role in ("super_admin", "reviewer"):
        return True
    if u.role == "student":
        from .student import owned_ids
        return b.id in owned_ids(db, u)
    if u.role in ("admin", "teacher") and u.school_id:
        from ..models import ClassBook, ClassRoom
        return db.query(ClassBook).join(ClassRoom, ClassBook.class_id == ClassRoom.id).filter(
            ClassRoom.school_id == u.school_id, ClassBook.book_id == b.id).first() is not None
    return False


@public.get("/api/content/{bid}/{path:path}")
def content_file(bid: int, path: str, request: Request, t: str = "", db: Session = Depends(get_db)):
    """Images of a converted book (figure crops and the M1 page images). Paid content: the caller must be signed in
    (session cookie or Authorization header) and allowed to see this book, or carry a signed link from the server."""
    from .. import hardening as H
    from ..security import user_from_token, COOKIE
    if not (path.startswith("images/") or path.startswith("flow_images/") or path.startswith("layout/")) or ".." in path:
        raise HTTPException(404, "Not found")
    b = db.get(Book, bid)
    if not b or not b.content_key:
        raise HTTPException(404, "Not found")
    if not (t and H.content_ok(bid, t)):
        auth = request.headers.get("authorization", "")
        tok = auth[7:] if auth.lower().startswith("bearer ") else request.cookies.get(COOKIE, "")
        if not tok:
            raise HTTPException(401, "Sign in required")
        if not may_see_content(db, user_from_token(tok, db), b):
            raise HTTPException(403, "Get this book first")
    store = C._store()
    if hasattr(store, "signed_url"):      # S3: send the browser straight to a short-lived signed link
        from fastapi.responses import RedirectResponse
        for key in dict.fromkeys(k for k in (b.content_key, b.live_key) if k):
            url = store.signed_url(f"{key}/{path}")
            if url:
                return RedirectResponse(url, status_code=302, headers={"Cache-Control": "private, max-age=600"})
        raise HTTPException(404, "Not found")
    data, found = None, None
    for key in dict.fromkeys(k for k in (b.content_key, b.live_key) if k):  # the version in review, then the live one
        try:
            data = C._store().get(f"{key}/{path}"); found = f"{key}/{path}"; break
        except Exception:
            continue
    if data is None:
        raise HTTPException(404, "Not found")
    if path.startswith("layout/"):   # Page view: the page image and the text positions, as stored
        mt = "application/json" if path.endswith(".json") else "image/webp" if path.endswith(".webp") else "application/octet-stream"
        return Response(data, media_type=mt, headers={"Cache-Control": "private, max-age=86400"})
    from eduverse_convert.webimage import sniff, to_web
    kind = sniff(data)
    if kind not in ("png", "jpg", "gif", "webp", "svg"):
        # Books converted before v47 kept TIFF, BMP, EMF and WMF pictures under a .png name, which no browser draws.
        # Convert once and store the PNG in its place, so the next request is a plain read.
        data, kind, _problem = to_web(data)
        try:
            C._store().put(found, data)
        except Exception:
            pass
    return Response(data, media_type={"png": "image/png", "jpg": "image/jpeg", "gif": "image/gif", "webp": "image/webp", "svg": "image/svg+xml"}.get(kind, "application/octet-stream"),
                    headers={"Cache-Control": "private, max-age=3600"})



@public.get("/api/sketch/{bid}/{path:path}")
def content_sketch(bid: int, path: str, request: Request, t: str = "", db: Session = Depends(get_db)):
    """A book picture as pencil strokes, for the screen to sketch it before showing it (sketch.py, no AI). The same
    rules as the picture itself: signed in and allowed to see this book. Worked out once per picture and kept."""
    import hashlib
    import json as _json
    from .. import hardening as H
    from ..security import user_from_token, COOKIE
    if not path.startswith("images/") or ".." in path:
        raise HTTPException(404, "Not found")
    b = db.get(Book, bid)
    if not b or not b.content_key:
        raise HTTPException(404, "Not found")
    if not (t and H.content_ok(bid, t)):
        auth = request.headers.get("authorization", "")
        tok = auth[7:] if auth.lower().startswith("bearer ") else request.cookies.get(COOKIE, "")
        if not tok:
            raise HTTPException(401, "Sign in required")
        if not may_see_content(db, user_from_token(tok, db), b):
            raise HTTPException(403, "Get this book first")
    store = C._store()
    name = "v2-" + hashlib.sha1(path.encode()).hexdigest()[:16]       # v2: with the pencil picture and the grid
    for key in dict.fromkeys(k for k in (b.content_key, b.live_key) if k):
        try:
            return Response(store.get(f"{key}/sketch/{name}.json"), media_type="application/json", headers={"Cache-Control": "private, max-age=86400"})
        except Exception:
            pass
    data, home = None, None
    for key in dict.fromkeys(k for k in (b.content_key, b.live_key) if k):
        try:
            data = store.get(f"{key}/{path}"); home = key; break
        except Exception:
            continue
    if data is None:
        raise HTTPException(404, "Not found")
    from ..sketch import sketch
    try:
        out = sketch(data)
    except Exception:
        out = {"v": 2, "w": 0, "h": 0, "strokes": [], "points": 0}       # a picture that will not open: the screen just shows it
    body = _json.dumps(out, separators=(",", ":")).encode()
    try:
        store.put(f"{home}/sketch/{name}.json", body)
    except Exception:
        pass
    return Response(body, media_type="application/json", headers={"Cache-Control": "private, max-age=86400"})

"""Knowledge Universe API (spec section 11).

Learner:  GET /api/universe/graph, /graph/diff, /me, /concepts/{id}, /me/review/today; POST /evidence (reading only:
          assessment evidence is recorded on the server where the answer is checked, never sent by the client).
          POST /concepts/{id}/teachback: an explanation in the learner's own words, judged on the server (app/teachback.py).
Reviewer: /api/universe/review/... run the content pipeline on a book, approve, edit, merge or reject stars, moons and
          links, and publish a graph version.
"""
import re
import threading
from datetime import datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import or_
from sqlalchemy.orm import Session

from ..db import get_db, SessionLocal
from ..models import (Book, UStarNote, UDomain, UArea, UConcept, UAlias, UItem, UOccurrence, UEdge, URun, ULearnerConcept, UEvidence,
                      EDGE_TYPES, UNDERSTOOD, STRONG, FADING)
from ..security import require
from ..audit import log
from .. import universe as U
from .. import universe_pipeline as P
from ..universe_seed import norm, SUBJECT_DOMAIN

router = APIRouter(prefix="/api/universe", tags=["universe"])
learner = require("student")
reviewer = require("reviewer", "super_admin")


# ================= learner =================
@router.get("/graph")
def graph(request: Request, response: Response, db: Session = Depends(get_db), me=Depends(require("student", "reviewer", "super_admin"))):
    b = U.bundle(db)
    tag = f'"u{b["version"]}"'
    if request.headers.get("if-none-match") == tag:
        return Response(status_code=304, headers={"ETag": tag})
    response.headers["ETag"] = tag
    response.headers["Cache-Control"] = "private, max-age=60"
    return b


@router.get("/graph/diff")
def graph_diff(since: int = 0, db: Session = Depends(get_db), me=Depends(learner)):
    return U.diff(db, since)


@router.get("/me")
def me_universe(db: Session = Depends(get_db), me=Depends(learner)):
    return U.learner_view(db, me.id)


@router.get("/concepts/{cid}")
def concept(cid: int, db: Session = Depends(get_db), me=Depends(learner)):
    from .student import owned_ids
    d = U.concept_detail(db, me.id, cid, owned=set(owned_ids(db, me)))
    if not d:
        raise HTTPException(404, "This star is not on the map")
    return d


class EvidenceIn(BaseModel):
    concept_id: int
    kind: str = "read"
    context: dict = {}


@router.post("/evidence")
def evidence(body: EvidenceIn, db: Session = Depends(get_db), me=Depends(learner)):
    """Only reading can be reported by the client. Checks, practice and reviews are recorded where they are marked."""
    if body.kind != "read":
        raise HTTPException(422, "Only reading is recorded here; answers are recorded where they are checked")
    r = U.apply_evidence(db, me.id, body.concept_id, "read", context={k: v for k, v in (body.context or {}).items() if k in ("book", "section")})
    if not r:
        raise HTTPException(404, "This star is not on the map")
    db.commit()
    return {**r, "ideas_understood": db.query(ULearnerConcept).filter(ULearnerConcept.user_id == me.id,
                                                                     ULearnerConcept.state.in_((UNDERSTOOD, STRONG))).count()}


@router.get("/me/review/today")
def review_today(db: Session = Depends(get_db), me=Depends(learner)):
    """Fading stars, each with one check question that brings it back, and the next stars worth lighting."""
    from .student import owned_ids
    return U.review_today(db, me.id, owned=set(owned_ids(db, me)))


class StarNoteIn(BaseModel):
    kind: str = "text"
    body: str = Field("", max_length=4000)
    url: str = Field("", max_length=500)
    title: str = Field("", max_length=200)
    transcript: str = Field("", max_length=40000)


def _note_out(n: UStarNote) -> dict:
    return {"id": n.id, "kind": n.kind, "body": n.body, "url": n.url, "title": n.title, "transcript": n.transcript,
            "at": n.created_at.isoformat() + "Z"}


@router.get("/concepts/{cid}/notes")
def star_notes(cid: int, db: Session = Depends(get_db), me=Depends(learner)):
    c = U.resolve(db, cid)
    return [_note_out(n) for n in db.query(UStarNote).filter_by(user_id=me.id, concept_id=c.id if c else cid).order_by(UStarNote.id.desc())]


@router.post("/concepts/{cid}/notes")
def add_star_note(cid: int, body: StarNoteIn, db: Session = Depends(get_db), me=Depends(learner)):
    """A note or a video on a star, private to the learner. A video keeps its transcript, so Eddy and search can use it."""
    c = U.published(db, cid)
    if not c:
        raise HTTPException(404, "This star is not on the map")
    kind = "video" if body.kind == "video" else "text"
    url = body.url.strip()
    if kind == "video" and not re.match(r"^https?://[^\s]+$", url):
        raise HTTPException(422, "Paste the video's web address, starting with https://")
    if kind == "text" and not body.body.strip():
        raise HTTPException(422, "Write the note first")
    if db.query(UStarNote).filter_by(user_id=me.id).count() >= 2000:
        raise HTTPException(422, "You have 2,000 notes on your stars. Delete some to add more")
    n = UStarNote(user_id=me.id, concept_id=c.id, kind=kind, body=body.body.strip(), url=url if kind == "video" else "",
                  title=body.title.strip(), transcript=body.transcript.strip() if kind == "video" else "")
    db.add(n); db.commit()
    return _note_out(n)


class TeachbackIn(BaseModel):
    text: str = Field("", max_length=4000)


TEACHBACK_MIN_WORDS = 15
TEACHBACK_COOLDOWN = timedelta(minutes=10)
TEACHBACK_FLOOR = 0.2      # below this an answer is judged and shown, but not recorded as evidence


@router.post("/concepts/{cid}/teachback")
def teachback(cid: int, body: TeachbackIn, db: Session = Depends(get_db), me=Depends(learner)):
    """The student explains the star in their own words; it is judged against the star's reviewed content, no model.
    One judged attempt per star per 10 minutes, so the key words cannot be found by guessing. Kept in the profile JSON."""
    from .. import teachback as T
    c = U.published(db, cid)
    if not c:
        raise HTTPException(404, "This star is not on the map")
    text = body.text.strip()
    words = len(re.findall(r"[A-Za-z0-9]+", text))
    if words < TEACHBACK_MIN_WORDS:
        raise HTTPException(422, f"Tell me a little more: explain it in at least {TEACHBACK_MIN_WORDS} words, as if to a friend who missed the class")
    if not T.reference(db, c):
        raise HTTPException(409, "There is nothing to compare against yet: this star has no reviewed explanation. Try another star for now")
    nowt = datetime.utcnow()
    prof = dict(me.profile or {})
    tries = {k: v for k, v in (prof.get("teachback") or {}).items() if _since(v, nowt) < TEACHBACK_COOLDOWN}
    last = tries.get(str(c.id))
    if last:
        mins = max(1, -(-int((TEACHBACK_COOLDOWN - _since(last, nowt)).total_seconds()) // 60))
        raise HTTPException(429, f"Give it a little while before you try this star again: about {mins} minute{'s' if mins != 1 else ''}. Read it once more meanwhile")
    r = T.judge(db, c, text)
    tries[str(c.id)] = nowt.isoformat()
    prof["teachback"] = tries
    me.profile = prof
    moved = None
    if not r["copied"] and r["score"] > TEACHBACK_FLOOR:
        # the star moves in proportion to how good the explanation was; the base weight stays in the config
        w = U.config(db)["evidence"]["teachback"] * r["score"]
        moved = U.apply_evidence(db, me.id, c.id, "teachback", score=r["score"], weight=w, context={"words": words})
    note = None
    if db.query(UStarNote).filter_by(user_id=me.id).count() < 2000:
        note = UStarNote(user_id=me.id, concept_id=c.id, kind="text", body=text, title="In my own words")
        db.add(note)
    db.commit()
    return {**r, "recorded": moved is not None, "eddie": T.feedback(r), "words": words,
            "star": moved["concept"] if moved else None, "lit": bool(moved and moved["lit"]),
            "new_links": moved["new_links"] if moved else [], "note": _note_out(note) if note else None,
            "retry_at": (nowt + TEACHBACK_COOLDOWN).isoformat() + "Z"}


def _since(iso: str, nowt: datetime) -> timedelta:
    try:
        return nowt - datetime.fromisoformat(iso)
    except (TypeError, ValueError):
        return TEACHBACK_COOLDOWN


@router.delete("/notes/{nid}")
def delete_star_note(nid: int, db: Session = Depends(get_db), me=Depends(learner)):
    n = db.get(UStarNote, nid)
    if not n or n.user_id != me.id:
        raise HTTPException(404, "No such note")
    db.delete(n); db.commit()
    return {"ok": True}


# ================= reviewer =================
rv = APIRouter(prefix="/api/universe/review", tags=["universe-review"])


def _concept_row(db, c: UConcept, items=None, sec=None) -> dict:
    a = db.get(UArea, c.area_id)
    return {"id": c.id, "name": c.name, "tier": c.tier, "score": round(c.score or 0, 2), "signals": c.signals or {}, "status": c.status,
            "core": c.core, "origin": c.origin, "area_id": c.area_id, "area": a.name if a else "", "summary": c.summary, "checks": c.checks,
            "published": c.graph_version > 0, "changed": c.changed, "merged_into": c.merged_into,
            "items": items if items is not None else db.query(UItem).filter(UItem.concept_id == c.id, UItem.status != "rejected").count()}


@rv.get("/status")
def status(db: Session = Depends(get_db), me=Depends(reviewer)):
    cyc = U.find_cycles(db)
    return {"version": U.current_version(db), **U.pending(db),
            "cycles": [[db.get(UConcept, i).name for i in c] for c in cyc],
            "published_stars": db.query(UConcept).filter(UConcept.status == "approved", UConcept.graph_version > 0).count()}


@rv.get("/books")
def books(db: Session = Depends(get_db), me=Depends(reviewer)):
    out = []
    for b in db.query(Book).filter(Book.track == "textbook", Book.content_key != "").order_by(Book.title):
        r = db.query(URun).filter_by(book_id=b.id).order_by(URun.id.desc()).first()
        cids = {o.concept_id for o in db.query(UOccurrence.concept_id).filter_by(book_id=b.id)}
        cs = db.query(UConcept).filter(UConcept.id.in_(cids or [0])).all()
        out.append({"id": b.id, "title": b.title, "subject": b.subject, "grade": b.grade, "board": b.board, "status": b.status,
                    "galaxy": SUBJECT_DOMAIN.get((b.subject or "").lower(), "science"),
                    "run": {"id": r.id, "status": r.status, "mode": r.mode, "progress": r.progress, "error": r.error,
                            "finished_at": r.finished_at.isoformat() + "Z" if r.finished_at else None, "stats": r.stats} if r else None,
                    "stars": sum(1 for c in cs if c.status in ("draft", "approved")),
                    "drafts": sum(1 for c in cs if c.status == "draft"),
                    "approved": sum(1 for c in cs if c.status == "approved")})
    return out


class ExtractIn(BaseModel):
    rules_only: bool = False


_RUNNING: set = set()


@rv.post("/books/{bid}/extract")
def extract(bid: int, body: ExtractIn, db: Session = Depends(get_db), me=Depends(reviewer)):
    b = db.get(Book, bid)
    if not b or not b.content_key:
        raise HTTPException(404, "This book has no extracted content yet")
    if bid in _RUNNING:
        raise HTTPException(409, "Already finding concepts in this book")
    r = URun(book_id=bid, by=me.email); db.add(r); db.commit()
    rid = r.id
    log(db, me, "universe.extract", "book", bid, **{"run": rid, "rules_only": body.rules_only}); db.commit()

    def work():
        _RUNNING.add(bid)
        try:
            with SessionLocal() as s:
                P.run(s, bid, by=me.email, force_rules=body.rules_only, run_id=rid)
        finally:
            _RUNNING.discard(bid)
    threading.Thread(target=work, daemon=True, name=f"universe-{bid}").start()
    return {"run": rid}


@rv.get("/runs/{rid}")
def run_status(rid: int, db: Session = Depends(get_db), me=Depends(reviewer)):
    r = db.get(URun, rid)
    if not r:
        raise HTTPException(404, "No such run")
    return {"id": r.id, "status": r.status, "mode": r.mode, "progress": r.progress, "stats": r.stats, "flags": r.flags, "error": r.error}


@rv.get("/books/{bid}")
def book_map(bid: int, db: Session = Depends(get_db), me=Depends(reviewer)):
    """A book's proposed stars by chapter and section, their links and the budget flags: the reviewer's mini map."""
    from .. import content as C
    b = db.get(Book, bid)
    if not b:
        raise HTTPException(404, "No such book")
    try:
        data = C.load(b)
    except Exception:
        raise HTTPException(404, "This book has no extracted content yet")
    occ = db.query(UOccurrence).filter_by(book_id=bid).all()
    ids = {o.concept_id for o in occ}
    concepts = {c.id: c for c in db.query(UConcept).filter(UConcept.id.in_(ids or [0]))}
    counts = {}
    for cid in concepts:
        counts[cid] = db.query(UItem).filter(UItem.concept_id == cid, UItem.status != "rejected").count()
    by_sec = {}
    for o in occ:
        by_sec.setdefault(o.section, []).append(o.concept_id)
    chapters = []
    for ch in data.get("chapters", []):
        if not ch.get("number"):
            continue
        secs = []
        for s in ch.get("sections") or []:
            if not s.get("number"):
                continue
            cs = [concepts[i] for i in by_sec.get(s["id"], []) if i in concepts]
            cs.sort(key=lambda c: (c.tier != "major", -(c.score or 0)))
            secs.append({"id": s["id"], "number": s["number"], "title": s["title"], "concepts": [_concept_row(db, c, counts[c.id]) for c in cs]})
        chapters.append({"number": ch["number"], "title": ch.get("title", ""), "sections": secs})
    live_ids = set(concepts)
    edges = db.query(UEdge).filter(or_(UEdge.src_id.in_(live_ids or [0]), UEdge.dst_id.in_(live_ids or [0])), UEdge.status != "rejected").all()
    others = {i for e in edges for i in (e.src_id, e.dst_id)} - live_ids
    outside = {c.id: c for c in db.query(UConcept).filter(UConcept.id.in_(others or [0]))}
    dkey = SUBJECT_DOMAIN.get((b.subject or "").lower(), "science")
    dom = db.query(UDomain).filter_by(key=dkey).first()
    r = db.query(URun).filter_by(book_id=bid).order_by(URun.id.desc()).first()
    return {"book": {"id": b.id, "title": b.title, "subject": b.subject, "grade": b.grade, "board": b.board},
            "galaxy": {"key": dom.key, "name": dom.name, "colour": dom.colour} if dom else None,
            "areas": [{"id": a.id, "name": a.name, "domain": a.domain_id} for a in db.query(UArea).order_by(UArea.domain_id, UArea.order)],
            "chapters": chapters,
            "outside": [_concept_row(db, c) for c in outside.values()],
            "edges": [{"id": e.id, "src": e.src_id, "dst": e.dst_id, "type": e.type, "weight": e.weight, "origin": e.origin, "reason": e.reason,
                       "confidence": e.confidence, "status": e.status, "published": e.graph_version > 0} for e in edges],
            "flags": (r.flags if r else []) or [], "run": {"id": r.id, "status": r.status, "mode": r.mode, "stats": r.stats} if r else None,
            "status": status(db, me)}


@rv.get("/concepts/{cid}")
def concept_review(cid: int, db: Session = Depends(get_db), me=Depends(reviewer)):
    c = db.get(UConcept, cid)
    if not c:
        raise HTTPException(404, "No such concept")
    occ = []
    for o in db.query(UOccurrence).filter_by(concept_id=cid):
        b = db.get(Book, o.book_id)
        occ.append({"book_id": o.book_id, "book": b.title if b else "", "grade": o.grade, "chapter": o.chapter, "section": o.section,
                    "section_title": o.section_title, "pages": [o.page_from, o.page_to], "depth": o.depth})
    return {**_concept_row(db, c), "note": c.note, "aliases": [a.alias for a in db.query(UAlias).filter_by(concept_id=cid)],
            "moons": [{"id": i.id, "kind": i.kind, "body": i.body, "status": i.status, "ref": i.source_ref}
                      for i in db.query(UItem).filter(UItem.concept_id == cid).order_by(UItem.kind, UItem.id)],
            "occurrences": occ,
            "links": [{"id": e.id, "src": e.src_id, "dst": e.dst_id, "type": e.type, "status": e.status, "reason": e.reason, "origin": e.origin,
                       "other": {"id": o.id, "name": o.name} if (o := db.get(UConcept, e.dst_id if e.src_id == cid else e.src_id)) else None}
                      for e in db.query(UEdge).filter(or_(UEdge.src_id == cid, UEdge.dst_id == cid)).order_by(UEdge.status, UEdge.type)],
            "areas": [{"id": a.id, "name": a.name} for a in db.query(UArea).filter_by(domain_id=db.get(UArea, c.area_id).domain_id).order_by(UArea.order)],
            "learners": db.query(ULearnerConcept).filter_by(concept_id=cid).count()}


class ActIn(BaseModel):
    action: str
    value: str | int | bool | None = None


def merge(db: Session, src: UConcept, dst: UConcept):
    """Merge src into dst: names become aliases, moons, pages and links move, and every learner's evidence and lit state
    moves too, so no lit star is lost. src keeps a redirect."""
    if src.id == dst.id:
        raise HTTPException(422, "A star cannot be merged into itself")
    U.add_alias(db, dst, src.name)
    for a in db.query(UAlias).filter_by(concept_id=src.id).all():
        if db.query(UAlias).filter_by(concept_id=dst.id, key=a.key).first():
            db.delete(a)
        else:
            a.concept_id = dst.id
    for i in db.query(UItem).filter_by(concept_id=src.id):
        i.concept_id = dst.id
    for o in db.query(UOccurrence).filter_by(concept_id=src.id).all():
        if db.query(UOccurrence).filter_by(concept_id=dst.id, book_id=o.book_id, section=o.section).first():
            db.delete(o)
        else:
            o.concept_id = dst.id
    db.flush()
    for e in db.query(UEdge).filter(or_(UEdge.src_id == src.id, UEdge.dst_id == src.id)).all():
        s2 = dst.id if e.src_id == src.id else e.src_id
        d2 = dst.id if e.dst_id == src.id else e.dst_id
        if s2 == d2 or db.query(UEdge).filter_by(src_id=s2, dst_id=d2, type=e.type).first() or \
                (e.type in U.DAG_TYPES and U.would_cycle(db, s2, d2, ("approved",))):
            e.status, e.changed = "rejected", True
        else:
            e.src_id, e.dst_id, e.changed = s2, d2, True
    for lc in db.query(ULearnerConcept).filter_by(concept_id=src.id).all():
        have = db.get(ULearnerConcept, (lc.user_id, dst.id))
        if have:
            if (lc.mastery or 0) > (have.mastery or 0):
                for f in ("state", "mastery", "stability_days", "assessed", "reviews", "first_lit_at", "last_evidence_at", "last_assess_at", "review_due_at"):
                    setattr(have, f, getattr(lc, f))
            db.delete(lc)
        else:
            db.add(ULearnerConcept(**{f: getattr(lc, f) for f in ("user_id", "state", "mastery", "stability_days", "assessed", "reviews", "first_lit_at",
                                                                     "last_evidence_at", "last_assess_at", "review_due_at", "source")}, concept_id=dst.id))
            db.delete(lc)
    db.query(UEvidence).filter_by(concept_id=src.id).update({"concept_id": dst.id})
    src.status, src.merged_into, src.changed = "retired", dst.id, True
    dst.changed = True


@rv.post("/concepts/{cid}")
def act(cid: int, body: ActIn, db: Session = Depends(get_db), me=Depends(reviewer)):
    c = db.get(UConcept, cid)
    if not c:
        raise HTTPException(404, "No such concept")
    a, v = body.action, body.value
    if a == "approve":
        if c.status == "retired":
            raise HTTPException(422, "A merged or retired star cannot be approved; restore the one it went into")
        c.status = "approved"
    elif a == "reject":
        if c.graph_version > 0 and db.query(ULearnerConcept).filter_by(concept_id=c.id).first():
            raise HTTPException(422, "Learners have this star. Merge it into its parent instead, so their progress moves with it")
        c.status = "rejected"
    elif a == "reopen":
        c.status = "draft"
    elif a == "restore":                       # a moon promoted back to a star
        c.status, c.merged_into = "draft", None
    elif a == "tier":
        if v not in ("major", "sub"):
            raise HTTPException(422, "tier is major or sub")
        c.tier = v
    elif a == "core":
        c.core = bool(v)
        if c.core:
            c.tier = "major"                   # spec: a reviewer's core concept is always a star
    elif a == "rename":
        name = str(v or "").strip()
        if not name:
            raise HTTPException(422, "Give the new name")
        U.add_alias(db, c, c.name); U.add_alias(db, c, name)
        c.name = name[:160]
    elif a == "alias":
        U.add_alias(db, c, str(v or ""))
    elif a == "area":
        if not db.get(UArea, int(v or 0)):
            raise HTTPException(422, "No such constellation")
        if c.graph_version > 0:
            raise HTTPException(422, "A published star keeps its place on the map; merge or retire it instead")
        c.area_id = int(v)
    elif a == "summary":
        c.summary = str(v or "")[:600]
    elif a == "note":
        c.note = str(v or "")[:1000]
    elif a == "merge":
        dst = U.resolve(db, int(v or 0))
        if not dst or dst.status not in ("draft", "approved"):
            raise HTTPException(422, "Merge into a draft or approved star")
        merge(db, c, dst)
    else:
        raise HTTPException(422, "Unknown action")
    c.changed = True
    if a in ("approve", "reject", "tier", "core", "rename", "merge"):
        c.reviewed_by = me.email
    log(db, me, f"universe.concept.{a}", "concept", c.id, **{"value": v})
    db.commit()
    return _concept_row(db, db.get(UConcept, cid))


@rv.post("/items/{iid}")
def item_act(iid: int, body: ActIn, db: Session = Depends(get_db), me=Depends(reviewer)):
    i = db.get(UItem, iid)
    if not i:
        raise HTTPException(404, "No such moon")
    if body.action not in ("approve", "reject", "reopen"):
        raise HTTPException(422, "Unknown action")
    i.status = {"approve": "approved", "reject": "rejected", "reopen": "draft"}[body.action]
    db.commit()
    return {"id": i.id, "status": i.status}


@rv.post("/edges/{eid}")
def edge_act(eid: int, body: ActIn, db: Session = Depends(get_db), me=Depends(reviewer)):
    e = db.get(UEdge, eid)
    if not e:
        raise HTTPException(404, "No such link")
    if body.action == "approve":
        if e.type in U.DAG_TYPES and U.reaches(U._dag(db), e.dst_id, e.src_id):
            raise HTTPException(422, "Approving this link would make a cycle: learn A before B before A")
        e.status = "approved"
    elif body.action == "reject":
        e.status = "rejected"
    elif body.action == "reopen":
        e.status = "draft"
    elif body.action == "weight":
        e.weight = max(0.05, min(1.0, float(body.value or 0.5)))
    else:
        raise HTTPException(422, "Unknown action")
    e.changed = True
    log(db, me, f"universe.edge.{body.action}", "edge", e.id, **{})
    db.commit()
    return {"id": e.id, "status": e.status, "weight": e.weight}


class EdgeIn(BaseModel):
    src: int
    dst: int
    type: str
    reason: str = Field("", max_length=300)


@rv.post("/edges")
def edge_add(body: EdgeIn, db: Session = Depends(get_db), me=Depends(reviewer)):
    if body.type not in EDGE_TYPES:
        raise HTTPException(422, "Unknown link type")
    s, d = db.get(UConcept, body.src), db.get(UConcept, body.dst)
    if not s or not d or s.id == d.id:
        raise HTTPException(422, "Pick two different stars")
    if db.query(UEdge).filter_by(src_id=s.id, dst_id=d.id, type=body.type).first():
        raise HTTPException(409, "That link already exists")
    if body.type in U.DAG_TYPES and U.would_cycle(db, s.id, d.id, ("approved",)):
        raise HTTPException(422, "That link would make a cycle")
    e = UEdge(src_id=s.id, dst_id=d.id, type=body.type, weight=0.6, origin="reviewer", reason=body.reason, status="approved")
    db.add(e); db.commit()
    return {"id": e.id}


@rv.get("/search")
def search(q: str = "", db: Session = Depends(get_db), me=Depends(reviewer)):
    k = norm(q)
    if len(k) < 2:
        return []
    hits = {}
    for a in db.query(UAlias).filter(UAlias.key.like(f"%{k}%")).limit(40):
        c = U.resolve(db, a.concept_id)
        if c and c.status in ("draft", "approved"):
            hits[c.id] = c
    return [_concept_row(db, c) for c in list(hits.values())[:20]]


@rv.post("/books/{bid}/approve_all")
def approve_all(bid: int, db: Session = Depends(get_db), me=Depends(reviewer)):
    """Approve every draft star, moon and link this book proposed. Links that would close a cycle stay drafts."""
    r = U.approve_book(db, bid, me.email)
    log(db, me, "universe.approve_all", "book", bid, **r)
    db.commit()
    return r


class PublishIn(BaseModel):
    note: str = ""


@rv.post("/publish")
def publish(body: PublishIn, db: Session = Depends(get_db), me=Depends(reviewer)):
    try:
        r = U.publish(db, by=me.email, note=body.note)
    except U.PublishBlocked as e:
        db.rollback()
        raise HTTPException(409, {"message": "Publishing is blocked", "problems": e.problems})
    log(db, me, "universe.publish", "graph", r["version"], **r); db.commit()
    return r

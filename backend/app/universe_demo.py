"""Demo data for the Knowledge Universe, run by `python -m app.seed --demo` after the demo books exist.

It does exactly what a reviewer and a learner would do, through the same code paths:
  1. loads the curated starter registry (Class 8 Science and Maths)
  2. writes the chapter check questions for the demo book from its own text, and approves them
  3. runs the content pipeline on the demo book (book headings and keywords, no model needed) and approves the result
  4. publishes one graph version
  5. answers the demo learner's questions over the last few weeks, so some stars are lit, one is fading and some are
     still learning. Nothing is written straight into the learner tables.
"""
from datetime import datetime, timedelta

from sqlalchemy.orm import Session

from .models import Book, User, ChapterQuestion, QuestionMemory
from . import universe as U
from . import universe_pipeline as P
from .universe_seed import load_starter


# The demo book is a three-page test edition, too small to give every major star three approved check questions.
# This demo database only lowers that rule; a real database keeps the spec's 3 (universe.DEFAULTS).
DEMO_RULES = {"min_checks_major": 0, "note": "Demo database: the sample book is too small for 3 check questions per major star"}

# A believable few weeks for the demo learner on stars of the starter registry: (name, [(days ago, right?)...])
HISTORY = [
    ("Cell", [(30, 1), (30, 1), (29, 1), (29, 1), (20, 1), (9, 1), (2, 1)]),            # strong: reviewed twice
    ("Parts of a plant", [(26, 1), (26, 1), (25, 1), (25, 1), (12, 1), (3, 1), (0, 1)]),
    ("Light", [(24, 1), (24, 1), (23, 1), (23, 1), (23, 1)]),                             # fading: not reviewed since
    ("Sources of light", [(22, 1), (22, 1), (21, 1), (21, 1), (1, 1)]),
    ("Matter", [(19, 1), (19, 1), (18, 1), (18, 1), (5, 1), (1, 1)]),
    ("Atoms and molecules", [(16, 1), (16, 1), (15, 1), (15, 1), (15, 1)]),               # fading
    ("Rational numbers", [(14, 1), (14, 1), (14, 1), (13, 1), (3, 1), (0, 1)]),
    ("Ratios", [(11, 1), (11, 1), (10, 1), (10, 1), (2, 1), (0, 1)]),
    ("Percentage", [(1, 1), (1, 1), (1, 1), (0, 1)]),
    ("Squares and square roots", [(2, 1), (2, 1), (1, 1), (1, 0), (0, 1), (0, 1)]),
    ("Algebraic expressions", [(1, 1), (1, 1), (0, 1), (0, 1)]),
    ("Exponents and powers", [(1, 1), (1, 1), (0, 1)]),
    ("Triangles", [(2, 1), (2, 1), (1, 1), (0, 1), (0, 1)]),
    ("Right-angled triangle", [(1, 1), (1, 1), (0, 1), (0, 1)]),
    ("Force", [(1, 1), (1, 0), (0, 1)]),
    ("Friction", [(0, 1), (0, 1)]),
    ("Elements and compounds", [(0, 1), (0, 1)]),
    ("Data handling", [(0, 1)]),
    ("Parts of speech", [(18, 1), (18, 1), (17, 1), (17, 1), (4, 1), (1, 1)]),
    ("Tenses", [(2, 1), (2, 1), (1, 1)]),
    ("Reading comprehension", [(6, 1), (6, 1), (5, 1), (5, 1), (1, 1)]),
    ("Indian freedom struggle", [(9, 1), (9, 1), (8, 1), (8, 1), (2, 1)]),
    ("Fundamental rights", [(3, 1), (3, 1), (2, 1), (2, 1)]),
    ("Indian Constitution", [(1, 1), (1, 1), (0, 1)]),
    ("Algorithms", [(5, 1), (5, 1), (4, 1), (4, 1), (1, 1)]),
    ("Internet safety", [(12, 1), (12, 1), (11, 1), (11, 1), (2, 1), (0, 1)]),
    ("Saving", [(1, 1), (1, 1), (0, 1), (0, 1)]),
    ("Critical thinking", [(0, 1), (0, 1)]),
]


def run(db: Session):
    from .models import Setting
    if not db.get(Setting, "universe"):
        db.add(Setting(key="universe", value=DEMO_RULES)); db.commit()
    load_starter(db)
    U.publish(db, by="EduVerse starter registry", note="Starter registry, Class 8 Science and Maths")
    book = db.query(Book).filter(Book.status == "live", Book.content_key != "", Book.subject == "Science").order_by(Book.id).first()
    if not book:
        return
    from . import content as C
    from . import chapter_tests as T
    data = C.load(book)
    for ch in data.get("chapters", []):
        if not ch.get("number") or db.query(ChapterQuestion).filter_by(book_id=book.id, chapter=ch["number"]).first():
            continue
        for q in T.rules(data, ch["number"]):
            db.add(ChapterQuestion(book_id=book.id, chapter=ch["number"], origin="rules", status="approved", reviewed_by="reviewer@eduverse.local",
                                   **{k: q.get(k, d) for k, d in (("section", ""), ("section_title", ""), ("qtype", "mcq"), ("level", "easy"),
                                                                  ("text", ""), ("options", []), ("answer", ""), ("explanation", ""), ("source", ""),
                                                                  ("figure", {}))}))
    db.commit()
    r = P.run(db, book.id, by="reviewer@eduverse.local", force_rules=True)
    U.approve_book(db, book.id, "reviewer@eduverse.local")
    db.commit()
    U.publish(db, by="reviewer@eduverse.local", note=f"{book.title}: stars approved")
    kavya = db.query(User).filter_by(email="student@eduverse.local").first()
    if not kavya:
        return
    qs = db.query(ChapterQuestion).filter_by(book_id=book.id, status="approved").order_by(ChapterQuestion.chapter, ChapterQuestion.id).all()
    nowt = datetime.utcnow()
    # chapter 1 answered well three weeks ago and once more last week; chapter 2 partly, today
    for days, chapter, right_every in ((21, 1, 1), (8, 1, 1), (1, 2, 2), (0, 2, 3)):
        for i, q in enumerate([q for q in qs if q.chapter == chapter]):
            ok = i % right_every == 0
            at = nowt - timedelta(days=days, minutes=len(qs) - i)
            for c in U._named(db, U.section_concepts(db, book.id, q.section), " ".join([q.text or "", q.source or ""])) or U.section_concepts(db, book.id, q.section):
                U.apply_evidence(db, kavya.id, c.id, "practice" if ok else "wrong", score=1.0 if ok else 0.0, at=at,
                                 context={"book": book.id, "section": q.section, "question": q.id, "origin": "Demo"})
            mem = db.get(QuestionMemory, (kavya.id, q.id))
            if not mem:
                db.add(QuestionMemory(user_id=kavya.id, question_id=q.id, book_id=book.id, right=int(ok), wrong=int(not ok)))
    for name, tries in HISTORY:
        c = U.by_alias(db, name, statuses=("approved",))
        for n, (days, ok) in enumerate(tries):
            if c:
                U.apply_evidence(db, kavya.id, c.id, "practice" if ok else "wrong", score=float(ok),
                                 at=nowt - timedelta(days=days, hours=2, minutes=-n), context={"origin": "Demo"})
    for sec in ("c1-s1.1", "c1-s1.2", "c1-s1.3", "c2-s2.1", "c2-s2.2"):
        U.on_read(db, kavya.id, book.id, sec)
    db.commit()
    return r


# ---------------------------------------------------------------- demo journeys (EDUVERSE_DEMO=1)
# Two short paths for a live demo: each step is one star a learner reaches, in the order a class would. A step does what
# the learner would do (read, ask Eddy, answer checks) through apply_evidence, so the star lights by the real rules and
# the links it makes are the real links on the map.
JOURNEYS = {
    "plant-food": {"title": "How a plant makes its food", "steps": [
        ("Cell", "read"), ("Parts of a plant", "answer"), ("Light", "read"), ("Chlorophyll", "ask"), ("Photosynthesis", "answer")]},
    "numbers-equations": {"title": "From numbers to equations", "steps": [
        ("Rational numbers", "read"), ("Exponents and powers", "answer"), ("Algebraic expressions", "ask"), ("Algebraic identities", "answer"),
        ("Linear equations", "answer")]},
    "how-ai-reads": {"title": "How AI reads a sentence", "steps": [
        ("Neural networks", "read"), ("Word embeddings", "read"), ("Softmax", "answer"), ("Attention", "ask"), ("Self-attention", "answer"),
        ("Multi-head attention", "answer"), ("Positional encoding", "ask"), ("Transformer", "answer")]},
}
STEP_WORDS = {"read": "Read the topic in the book", "answer": "Answered the check questions", "ask": "Asked Eddy, then answered a check"}


def journey_state(db: Session, uid: int, key: str) -> dict:
    from .models_universe import ULearnerConcept
    j = JOURNEYS[key]
    steps, nxt = [], None
    for i, (name, kind) in enumerate(j["steps"]):
        c = U.by_alias(db, name, statuses=("approved",))
        lc = db.get(ULearnerConcept, (uid, c.id)) if c else None
        st = U.STATE_NAMES.get(lc.state) if lc and lc.state is not None else "unseen"
        lit = st in ("understood", "strong")
        if not lit and nxt is None and c:
            nxt = i
        steps.append({"i": i, "name": name, "concept_id": c.id if c else None, "kind": kind, "does": STEP_WORDS[kind], "state": st, "lit": lit, "on_map": bool(c)})
    ids = [x["concept_id"] for x in steps if x["concept_id"] and x["lit"]]
    links = 0
    if ids:
        from .models_universe import UEdge
        lit = {r.concept_id for r in db.query(ULearnerConcept).filter(ULearnerConcept.user_id == uid, ULearnerConcept.state.in_(U.LIT))}
        links = sum(1 for e in db.query(UEdge).filter(UEdge.status == "approved", UEdge.graph_version > 0)
                    if (e.src_id in ids or e.dst_id in ids) and e.src_id in lit and e.dst_id in lit)
    return {"key": key, "title": j["title"], "steps": steps, "next": nxt, "done": nxt is None, "ideas": len(ids), "links": links}


def _subject(db, cid):
    from .models_universe import UArea, UConcept, UDomain
    c = db.get(UConcept, cid)
    a = db.get(UArea, c.area_id) if c else None
    d = db.get(UDomain, a.domain_id) if a else None
    return c, (d.name if d else "")


def explain_links(db: Session, cid: int, links: list) -> list:
    """Each new link with both names, the reason it exists, and whether it crosses into another subject."""
    from .models_universe import UEdge
    from sqlalchemy import or_, and_
    me, mine = _subject(db, cid)
    out = []
    for l in links:
        o, theirs = _subject(db, l["to"])
        e = db.query(UEdge).filter(UEdge.status == "approved", or_(and_(UEdge.src_id == cid, UEdge.dst_id == l["to"]),
                                                                    and_(UEdge.src_id == l["to"], UEdge.dst_id == cid))).first()
        src, dst = (me, o) if not e or e.src_id == cid else (o, me)
        out.append({**l, "from_name": src.name if src else "", "to_name": dst.name if dst else "", "why": (e.reason if e else "") or "",
                    "subject": mine, "other_subject": theirs, "cross": bool(mine and theirs and mine != theirs)})
    return sorted(out, key=lambda x: not x["cross"])


# A star lit before the journeys, so the maths journey can jump into Computers (seeded for the demo student)
ALREADY_LIT = ["Programming basics", "Algorithms", "Probability", "Parts of speech"]


def seed_already_lit(db: Session, uid: int):
    from .models_universe import ULearnerConcept
    from datetime import timedelta
    for name in ALREADY_LIT:
        c = U.by_alias(db, name, statuses=("approved",))
        if not c or db.get(ULearnerConcept, (uid, c.id)):
            continue
        at = datetime.utcnow() - timedelta(days=6)
        for _ in range(10):
            r = U.apply_evidence(db, uid, c.id, "quick_check", score=1.0, context={"demo": "earlier"}, at=at)
            if r and r["concept"]["state"] in ("understood", "strong"):
                break
    db.commit()


def journey_step(db: Session, uid: int, key: str) -> dict:
    """Light the next star of the journey. Returns the step, the star and the links it lit."""
    s = journey_state(db, uid, key)
    if s["next"] is None:
        return {**s, "step": None}
    step = s["steps"][s["next"]]
    cid, ctx = step["concept_id"], {"demo_journey": key}
    U.apply_evidence(db, uid, cid, "read", context=ctx)
    if step["kind"] == "ask":
        U.apply_evidence(db, uid, cid, "explain", context=ctx)
    r = None
    for _ in range(10):                      # right answers on check questions, until the star lights
        r = U.apply_evidence(db, uid, cid, "quick_check", score=1.0, context=ctx)
        if r and r["concept"]["state"] in ("understood", "strong"):
            break
    db.commit()
    out = journey_state(db, uid, key)
    return {**out, "step": {**step, "state": r["concept"]["state"] if r else step["state"], "lit": bool(r and r["concept"]["state"] in ("understood", "strong")),
                            "new_links": explain_links(db, cid, (r or {}).get("new_links") or U.lit_links(db, uid, cid))}}


def journey_reset(db: Session, uid: int, key: str) -> dict:
    from .models_universe import ULearnerConcept, UEvidence
    ids = [x["concept_id"] for x in journey_state(db, uid, key)["steps"] if x["concept_id"]]
    db.query(UEvidence).filter(UEvidence.user_id == uid, UEvidence.concept_id.in_(ids)).delete(synchronize_session=False)
    db.query(ULearnerConcept).filter(ULearnerConcept.user_id == uid, ULearnerConcept.concept_id.in_(ids)).delete(synchronize_session=False)
    db.commit()
    return journey_state(db, uid, key)

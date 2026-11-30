"""Writes explanations ahead of students, for one book or exam pack, in its own process:
python -m app.prepare <job id>. Several requests run at once; one failing does not stop the rest.

Pass 1: a level 1 explanation for every highlighted word (or exam question).
Pass 2, textbooks only: the model picks the hard words inside each level 1 answer and writes one line tying
each back to it (one request per answer). Pass 3: each of those words is explained once for the whole book.
Pass 4, textbooks only and only with the drawings_in_prepare feature on: a drawing for each level 1 place
(drawings(), below). Pass 5, textbooks only and only with recaps_in_prepare on: the key points of each section
(recaps(), below).
After this a student's taps are served from storage; the model is only asked for something nobody prepared."""
import json, re, sys
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime
from .db import SessionLocal
from .models import Book, ChapterExtra, Drawing, Explanation, ExplainLink, PrepJob
from . import explain_store as X

WORKERS = 6


def _who(book) -> str:
    return f"a Class {book.grade} {book.subject} student ({book.board})"


def _budget_ok(db):
    left = X.budget_left(db)
    if left is not None and left <= 0:
        raise RuntimeError("Monthly AI budget used up")


def _run_pool(db, j, items, ask, save):
    """ask(item) runs in a worker and only talks to the model; save(item, result) writes, on this thread."""
    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        jobs = {pool.submit(ask, it): it for it in items}
        for job in as_completed(jobs):
            it = jobs[job]
            try:
                _budget_ok(db)
                result, usage = job.result()
                save(it, result, usage)
                j.done += 1; j.tokens += usage.get("prompt", 0) + usage.get("completion", 0)
            except Exception as e:
                j.failed += 1; j.error = str(e)[:400]
            db.commit()


def _sentence_with(text: str, term: str) -> str:
    for s in re.split(r"(?<=[.!?])\s+", text):
        if term.lower() in s.lower():
            return s.strip()
    return text[:200]


def level1(db, j, book, ai, pv):
    from .routers.learn import prep_items
    items = prep_items(db, book, j.styles)
    j.total = len(items); db.commit()

    def ask(it):
        usage = {}
        return X.check(X.ask(ai, it["prompt"], usage=usage)), usage

    def save(it, text, usage):
        db.add(Explanation(scope=it["scope"], anchor=it["anchor"], level=1, style=it["style"], lang=book.medium or "English", book_id=book.id,
                           question_id=it["question_id"], term=it["term"][:200], text=text, model=pv["model"], source="prepared"))
        X.record(db, "prepare", pv["model"], usage, None, book.id, False, it["term"], it["where"])
    _run_pool(db, j, items, ask, save)


def mark_terms(db, j, book, ai, pv):
    pc = X.pconf(ai)
    n = max(1, min(int(pc.get("terms_per_explanation") or 4), 8))
    parents = db.query(Explanation).filter(Explanation.book_id == book.id, Explanation.scope == "book", Explanation.level == 1,
                                           Explanation.status.in_(X.LIVE), Explanation.marked.is_not(True), Explanation.style.in_(j.styles)).all()
    j.total += len(parents); db.commit()

    def ask(e):
        usage = {}
        return X.parse_json(X.ask(ai, X.mark_prompt(e, _who(book), n), json_mode=True, max_tokens=600, usage=usage)), usage

    def save(e, data, usage):
        own, seen = X.norm(e.term), set()
        for t in (data.get("terms") or [])[:n]:
            term = str((t or {}).get("term") or "").strip().strip(".,;:")
            key = X.norm(term)
            # Only words really in the text, so the reader can underline them, and never the word being explained.
            if not (2 <= len(term) <= 60) or key == own or key in seen or term.lower() not in e.text.lower():
                continue
            seen.add(key)
            db.add(ExplainLink(parent_id=e.id, book_id=book.id, term=term, key=key, bridge=str(t.get("bridge") or "").strip()[:300]))
        e.marked = True
        X.record(db, "prepare", pv["model"], usage, None, book.id, False, e.term, "level 2 words")
    _run_pool(db, j, parents, ask, save)


def level2(db, j, book, ai, pv):
    rows = db.query(ExplainLink, Explanation).join(Explanation, ExplainLink.parent_id == Explanation.id).filter(ExplainLink.book_id == book.id,
                                                                                                             Explanation.style.in_(j.styles)).all()
    groups: "OrderedDict[tuple, dict]" = OrderedDict()
    for link, parent in rows:
        g = groups.setdefault((link.key, parent.style), {"term": link.term, "style": parent.style, "uses": []})
        g["uses"].append(_sentence_with(parent.text, link.term))
    have = {(a, s) for a, s in db.query(Explanation.anchor, Explanation.style).filter(Explanation.book_id == book.id, Explanation.level == 2,
                                                                                    Explanation.status.in_(X.LIVE))}
    todo = [g | {"anchor": X.l2_anchor(book, g["term"])} for g in groups.values()]
    todo = [g for g in todo if (g["anchor"], g["style"]) not in have]
    j.total += len(todo); db.commit()

    def ask(g):
        usage = {}
        return X.check(X.ask(ai, X.core_prompt(book, g["term"], g["uses"], _who(book), g["style"], ai), usage=usage)), usage

    def save(g, text, usage):
        db.add(Explanation(scope="book", anchor=g["anchor"], level=2, style=g["style"], lang=book.medium or "English", book_id=book.id,
                           term=g["term"][:200], text=text, model=pv["model"], source="prepared"))
        X.record(db, "prepare", pv["model"], usage, None, book.id, False, g["term"], "level 2")
    _run_pool(db, j, todo, ask, save)


# Tokens one drawing costs, for the estimate before a job starts. The drawing prompt measured 861 to 864 tokens on
# the mock provider with its 20-word stand-in explanation; a real explanation of about 120 words makes it about
# 1,000. A real script is 300 to 600 tokens (the mock's canned one is 85), and about one term in three needs the
# one retry, which sends the prompt, the first answer and the findings again (about 2,000). So about
# 1,000 + 450 + 2,000 / 3 = 2,100. The script size and the retry share are judgement until a real run is
# measured with backend/tools/eval_drawings.py.
DRAW_TOKENS = 2100


def drawing_plan(db, book, items) -> int:
    """How many drawings a job would ask the model for: level 1 places with no drawing yet (those being written in
    this job and those already written), up to what is left of drawing_calls_per_book. 0 when pass 4 is off. An upper
    bound: copies of the same or an approved concept cost nothing, and skips are not known in advance."""
    if not want_drawings(db, book):
        return 0
    anchors = {i["anchor"] for i in items if i.get("scope") == "book"} | set(drawing_places(db, book))
    todo = len(anchors - drawn_anchors(db, book))
    return min(todo, max(0, int(X.pconf(db).get("drawing_calls_per_book") or 0) - drawings_spent(db, book)))


def want_drawings(db, book) -> bool:
    """Pass 4 runs only for textbooks, and only when the drawings_in_prepare feature is on. Off is today's behaviour."""
    from .routers.student import feature
    return book.track != "exam" and feature(db, "drawings_in_prepare")


def drawing_places(db, book) -> "OrderedDict[str, Explanation]":
    """One explanation per level 1 place (anchor) of a textbook: the concept_clarity one when there is one. A term
    written in two styles is still one picture, so it is drawn once and attached to that explanation."""
    places: "OrderedDict[str, Explanation]" = OrderedDict()
    rows = db.query(Explanation).filter(Explanation.book_id == book.id, Explanation.scope == "book", Explanation.level == 1,
                                        Explanation.status.in_(X.LIVE)).all()
    for e in sorted(rows, key=lambda e: (e.style != "concept_clarity", e.id)):
        places.setdefault(e.anchor, e)
    return OrderedDict(sorted(places.items(), key=lambda kv: kv[1].id))


def drawn_anchors(db, book) -> set:
    """Places that already have a drawing in any status, skipped included: a rerun never asks again for these."""
    return {a for (a,) in db.query(Explanation.anchor).join(Drawing, Drawing.explanation_id == Explanation.id)
            .filter(Explanation.book_id == book.id)}


def drawings_spent(db, book) -> int:
    """Drawings of this book that cost a model call, over every run, a declined term ("skipped") included: the cap is
    there to control spend, and a skip is a call. Copies (source "reused") cost none."""
    return db.query(Drawing).join(Explanation, Drawing.explanation_id == Explanation.id).filter(
        Explanation.book_id == book.id, Drawing.source != "reused").count()


def _chapter(anchor: str) -> str:
    m = re.search(r":ch([^:]*):kw:", anchor or "")
    return m.group(1) if m else ""


def spread(groups: "OrderedDict[str, list]") -> "OrderedDict[str, list]":
    """The order concepts are asked in, so that a cap below the number of concepts still reaches the whole book: one
    concept from each chapter in turn, and within a chapter the terms the schema can draw (draw_ai.drawable) first,
    then reading order. Reading order alone spent the whole cap on the first chapter or two. A concept in several
    chapters belongs to the first, where it is read first."""
    from . import draw_ai as D
    chapters: "OrderedDict[str, list]" = OrderedDict()
    for key, members in groups.items():
        chapters.setdefault(_chapter(members[0].anchor), []).append((key, members))
    for row in chapters.values():
        row.sort(key=lambda km: not D.drawable(km[1][0].term))      # stable, so reading order within each rank
    out: "OrderedDict[str, list]" = OrderedDict()
    for i in range(max((len(r) for r in chapters.values()), default=0)):
        for row in chapters.values():
            if i < len(row):
                out[row[i][0]] = row[i][1]
    return out


def _copy(src: Drawing, e: Explanation, status: str) -> Drawing:
    return Drawing(explanation_id=e.id, term=e.term[:200], kind=src.kind, script=src.script, svg=src.svg, width=src.width,
                   height=src.height, status=status, checks=src.checks, model=src.model, source="reused", attempts=0,
                   concept_key=src.concept_key)    # source "reused" says it; review_note is the reviewer's own


def drawings(db, j, book, ai, pv, session=SessionLocal, ask=None):
    """Pass 4: a drawing for each level 1 place, through draw_ai.draw() (model, then the gate), attached to its
    explanation. One call per term: the model decides whether a drawing helps by answering {"skip": ...}, so
    there is no separate yes/no request. The model sees the explanation's text, which the drawing will sit beside.

    No model call when it can be avoided: an approved drawing of the same concept (draw_ai.concept_key) in any
    book is copied, and the same concept in several chapters of this book is drawn once and copied. A copy is
    pending, never approved: it was judged for another place, and relevance is what a reviewer is for.

    Resumable: a place with a drawing in any status is skipped, and a skip is kept as a row with status
    "skipped", so a rerun pays for nothing twice. A gate-rejected concept is not copied; its other places are
    asked again on the next run. At most drawing_calls_per_book model calls per book over every run, a declined
    term included; past that it stops and says so in j.drawings. Which concepts get the calls: spread()."""
    from . import draw_ai as D
    cap = int(X.pconf(ai).get("drawing_calls_per_book") or 0)
    name, model = D.provider(ai)
    base = ask or (D.mock_ask if name == "mock" else X.ask)
    rep = {"places": 0, "attempted": 0, "drawn": 0, "skipped": 0, "gate_rejected": 0, "reused": 0, "failed": 0,
           "cap": cap, "cap_stopped": 0, "note": ""}
    places = drawing_places(db, book)
    rep["places"] = len(places)
    done = drawn_anchors(db, book)
    groups: "OrderedDict[str, list]" = OrderedDict()
    for anchor, e in places.items():
        if anchor not in done:
            groups.setdefault(D.concept_key(e.term, book.subject) or "place:" + anchor, []).append(e)
    groups = spread(groups)
    in_book = {}
    for d in db.query(Drawing).join(Explanation, Drawing.explanation_id == Explanation.id).filter(
            Explanation.book_id == book.id, Drawing.status.in_(("pending", "approved", "skipped"))):
        if d.concept_key:
            in_book.setdefault(d.concept_key, d)
    left = max(0, cap - drawings_spent(db, book))
    todo, stopped = [], 0
    for key, members in groups.items():
        src = None
        if not key.startswith("place:"):
            src = db.query(Drawing).filter(Drawing.concept_key == key, Drawing.status == "approved").order_by(Drawing.id.desc()).first()
            src = src or in_book.get(key)
        if src:                                            # no model call: a copy for every place of this concept
            for e in members:
                db.add(_copy(src, e, "skipped" if src.status == "skipped" else "pending"))
                rep["reused"] += 1
        elif len(todo) < left:
            # Plain values for the worker threads: an ORM object belongs to this session, and reading one from another
            # thread after a commit reloads it through this session, which is not thread-safe.
            first = members[0]
            todo.append((key, [e.id for e in members], {"id": first.id, "term": first.term, "text": first.text}))
        else:
            stopped += len(members)
    if stopped:
        rep["cap_stopped"] = stopped
        rep["note"] = (f"Stopped at the limit of {cap} model calls for drawings in this book: {stopped} place{'s' if stopped != 1 else ''} not drawn. "
                       "Raise Model calls for drawings, per book in AI settings to draw more, then write ahead again.")
    j.total += len(todo)
    subject, grade, book_id = book.subject, book.grade, book.id
    db.commit()

    def work(item):
        key, _ids, e = item
        usage = {"prompt": 0, "completion": 0}

        def counted(*a, **k):                              # the job's token count, as the other passes keep it
            out = base(*a, **k)
            u = k.get("usage") or {}
            usage["prompt"] += u.get("prompt", 0)
            usage["completion"] += u.get("completion", 0)
            return out
        concept = "" if key.startswith("place:") else key
        s = session()                                      # a worker thread never shares the job's session
        try:
            r = D.draw(s, e["term"], subject=subject, grade=grade, paragraph=e["text"], book_id=book_id,
                       explanation_id=e["id"], ai=ai, ask=counted, concept=concept)
            if r.verdict == "skipped":
                s.add(Drawing(explanation_id=e["id"], term=e["term"][:200], script=json.dumps({"skip": r.skip_reason}), status="skipped",
                              model=model, source="generated", attempts=r.attempts, concept_key=concept))
            s.commit()
            return r.verdict, usage
        finally:
            s.close()

    def save(item, verdict, usage):                         # on this thread, with this session
        key, ids, _e = item
        rep["attempted"] += 1
        rep[{"final": "drawn", "skipped": "skipped", "rejected": "gate_rejected"}.get(verdict, "failed")] += 1
        if verdict in ("final", "skipped") and len(ids) > 1:
            first = db.query(Drawing).filter(Drawing.explanation_id == ids[0]).order_by(Drawing.id.desc()).first()
            for eid in ids[1:]:
                db.add(_copy(first, db.get(Explanation, eid), first.status))
                rep["reused"] += 1
    _run_pool(db, j, todo, work, save)
    from sqlalchemy.orm.attributes import flag_modified
    j.drawings = rep
    flag_modified(j, "drawings")
    db.commit()
    return rep


# Tokens one recap costs, for the estimate before a job starts. Measured on the mock provider: the prompt is about
# 150 tokens of instructions plus the section, and a demo section of 225 words came to 455 tokens. A real Class 10
# section runs 300 to 500 words, about 400 to 650 tokens of text, so a prompt of about 700. Five bullets of 25
# words is about 170 tokens of answer. One recap in four is assumed to need the retry, which sends the prompt, the
# first answer and the findings again (about 950 more). So about 700 + 170 + (950 + 170) / 4 = 1,150. The retry
# share is judgement until real runs are counted (the job report says how many were retried).
RECAP_TOKENS = 1150


def want_recaps(db, book) -> bool:
    """Pass 5 runs only for textbooks, and only when the recaps_in_prepare feature is on. Off is today's behaviour."""
    from .routers.student import feature
    return book.track != "exam" and feature(db, "recaps_in_prepare")


def recap_sections(db, book) -> tuple[list[dict], dict]:
    """(the sections pass 5 would ask about now, in the order it asks, and the counts behind that list). A section
    is left out when it already has a recap of this version in any status (a rerun pays for nothing twice), or when
    its text is too short to recap. The rest go one chapter at a time in turn, so a cap below the number of sections
    still reaches the whole book: reading order would spend it all on the first chapters (pass 4's lesson)."""
    from . import recaps as R
    data = R.book_data(book)
    have = {k for (k,) in db.query(ChapterExtra.subtopic_key).filter(ChapterExtra.book_id == book.id, ChapterExtra.kind == "recap",
                                                                      ChapterExtra.version == (book.content_key or ""))}
    rows, counts = [], {"sections": 0, "short": 0, "done": 0}
    for ch in data.get("chapters", []):
        row = []
        for s in R.numbered_sections(ch):
            counts["sections"] += 1
            if s["id"] in have:
                counts["done"] += 1
            elif s["words"] < R.MIN_SOURCE_WORDS:
                counts["short"] += 1
            else:
                row.append({**s, "chapter": ch.get("number") or 0})
        rows.append(row)
    order = [r[i] for i in range(max((len(r) for r in rows), default=0)) for r in rows if i < len(r)]
    return order, counts


def recaps_spent(db, book) -> int:
    """Sections of this version recapped so far, over every run: each was at least one model call, and one the gate
    refused counts too, since the cap is there to control spend."""
    return db.query(ChapterExtra).filter(ChapterExtra.book_id == book.id, ChapterExtra.kind == "recap",
                                         ChapterExtra.version == (book.content_key or "")).count()


def recap_plan(db, book) -> int:
    """How many sections a job would recap: 0 when pass 5 is off. Each is one call, or two after a retry."""
    if not want_recaps(db, book) or not book.content_key:
        return 0
    order, _ = recap_sections(db, book)
    return min(len(order), max(0, int(X.pconf(db).get("recaps_per_book") or 0) - recaps_spent(db, book)))


def recaps(db, j, book, ai, pv, ask=None):
    """Pass 5: the key points of each numbered section, from that section's own text, three to five bullets. One
    call per section, through recaps.write(): the model, the gate, and one retry with the findings quoted back if
    the gate refuses the first answer. A recap that passes waits as pending for a reviewer; one that never passes is
    kept as rejected with no reviewer, so nobody sees it and a rerun does not pay for it again.

    As _run_pool says: write() runs on a worker and only talks to the model (the gate is plain Python); every row
    is written in save(), on this thread. Workers get plain values, never ORM objects. At most recaps_per_book
    sections per version of the book over every run; past that it stops and says so in j.recaps."""
    from . import recaps as R
    from .draw_ai import provider
    cap = int(X.pconf(ai).get("recaps_per_book") or 0)
    name, model = provider(ai)
    base = ask or (R.mock_ask if name == "mock" else X.ask)
    version = book.content_key or ""
    order, counts = recap_sections(db, book)
    rep = {"sections": counts["sections"], "already": counts["done"], "short": counts["short"], "attempted": 0, "written": 0,
           "gate_rejected": 0, "retried": 0, "warned": 0, "failed": 0, "cap": cap, "cap_stopped": 0, "note": ""}
    left = max(0, cap - recaps_spent(db, book))
    todo, stopped = order[:left], order[left:]
    if stopped:
        rep["cap_stopped"] = len(stopped)
        rep["note"] = (f"Stopped at the limit of {cap} recaps for this book: {len(stopped)} section{'s' if len(stopped) != 1 else ''} not recapped. "
                       "Raise Recaps per book in AI settings, then write ahead again.")
    terms = R.book_terms(R.book_data(book))
    meta = {"grade": book.grade, "subject": book.subject, "board": book.board}
    j.total += len(todo); db.commit()

    def work(sec):
        r = R.write(sec, meta, terms, ai, base)
        return r, r.pop("usage")

    def save(sec, r, usage):
        rep["attempted"] += 1
        if db.query(ChapterExtra.id).filter(ChapterExtra.book_id == book.id, ChapterExtra.kind == "recap", ChapterExtra.version == version,
                                            ChapterExtra.subtopic_key == sec["id"]).first():
            return                                          # written meanwhile by another run: never a second row
        rep["written" if r["status"] == "pending" else "gate_rejected"] += 1
        rep["retried"] += r["attempts"] > 1
        rep["warned"] += r["status"] == "pending" and any(f["severity"] == "warning" for f in r["checks"])
        db.add(ChapterExtra(book_id=book.id, chapter=sec["chapter"], subtopic_key=sec["id"], kind="recap", status=r["status"], version=version,
                            data={"bullets": r["bullets"], "checks": r["checks"], "first_checks": r["first_checks"], "attempts": r["attempts"],
                                  "model": model, "source": "generated"}))
        X.record(db, "prepare", model, usage, None, book.id, False, f"{sec['number']} {sec['title']}", "recap")
    before = j.failed
    _run_pool(db, j, todo, work, save)
    rep["failed"] = j.failed - before
    from sqlalchemy.orm.attributes import flag_modified
    j.recaps = rep
    flag_modified(j, "recaps")
    db.commit()
    return rep


def run(job_id: int):
    db = SessionLocal()
    try:
        j = db.get(PrepJob, job_id)
        book = db.get(Book, j.book_id)
        ai = X.ai_conf(db)
        pv = ai["providers"].get(ai["provider"], {"model": "test"})
        j.status, j.total, j.done, j.failed = "running", 0, 0, 0; db.commit()
        level1(db, j, book, ai, pv)
        if book.track != "exam" and X.pconf(ai).get("level2"):
            mark_terms(db, j, book, ai, pv)
            level2(db, j, book, ai, pv)
        if want_drawings(db, book):
            drawings(db, j, book, ai, pv)
        if want_recaps(db, book):
            recaps(db, j, book, ai, pv)
        j.status = "failed" if j.total and j.failed == j.total else "done"
        j.finished_at = datetime.utcnow(); db.commit()
    except Exception as e:
        db.rollback(); j = db.get(PrepJob, job_id)
        j.status, j.error, j.finished_at = "failed", str(e)[:800], datetime.utcnow(); db.commit()
    finally:
        db.close()


if __name__ == "__main__":
    run(int(sys.argv[1]))

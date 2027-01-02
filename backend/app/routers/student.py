"""Student API: home, store, the book reader and reading progress. Only published (live) books with content can be opened."""
from datetime import datetime, timedelta, date
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy.orm import Session
from ..db import get_db
from ..models import User, Book, QuestionPaper, ClassBook, Purchase, StudentProgress, StudentDay, UsageEvent, Setting, School
from ..security import require
from ..audit import log
from ..defaults import FEATURES, AI
from .. import content as C

router = APIRouter(prefix="/api/student", tags=["student"])
student = require("student")
DEPTHS = ["exam", "concept_clarity", "curiosity", "research"]


def owned_ids(db, me: User) -> dict:
    ids = {}
    if me.class_id:
        for cb in db.query(ClassBook).filter(ClassBook.class_id == me.class_id):
            ids[cb.book_id] = "school"
    for p in db.query(Purchase).filter(Purchase.user_id == me.id, Purchase.status.in_(("demo", "paid"))):
        ids.setdefault(p.book_id, "bought")
    return ids


def feature(db, key):
    """Is this feature switched on?

    The saved row used to be read instead of the defaults, not on top of them.
    A row written before a feature existed, or saved with one key missing, then
    turned that feature off for everybody — and the Platform screen lists only
    eight of the flags, so there was nothing to see and nothing to put right.
    `exam_track` is the one this caught. Merging over the defaults is how
    /api/taxonomy has always read these, so this just makes the rest agree.
    """
    s = db.get(Setting, "features")
    saved = s.value if s and isinstance(s.value, dict) else {}
    return {**FEATURES, **saved}.get(key, False)


def book_card(b: Book, prog=None, how=None):
    track = b.track or "textbook"
    return {"id": b.id, "title": b.title, "subject": b.subject, "board": b.board, "grade": b.grade, "medium": b.medium,
            "track": track, "level": b.level or "school", "exam": b.exam, "university": b.university, "course": b.course, "semester": b.semester,
            "edition": b.edition, "price": b.price, "status": "live" if C.serving(b) else b.status, "content_type": b.content_type or "book",
            "cover": f"/api/books/{b.id}/cover" if b.cover_key else "",
            "readable": C.serving(b) and (track == "exam" or bool(C.reader_key(b))),
            "owned": how, "progress": round(prog.percent) if prog else 0, "minutes": prog.minutes if prog else 0,
            "last_read": prog.last_read if prog else None, "position": prog.position if prog else {}}


def rules_for(db, me: User):
    ai = (db.get(Setting, "ai").value if db.get(Setting, "ai") else AI)
    school = db.get(School, me.school_id) if me.school_id else None
    r = (school.rules or {}) if school else {}
    allowed = r.get("allowed_depths") or DEPTHS
    cap = min(r.get("daily_explanations", ai.get("daily_explanations_per_student", 100)), ai.get("daily_explanations_per_student", 100))
    today = date.today().isoformat()
    exam = None
    for w in r.get("exam_windows", []):
        if w.get("start", "") <= today <= w.get("end", "") and (not w.get("class_ids") or me.class_id in w["class_ids"]):
            exam = w.get("name") or "Exam"
    return {"allowed_depths": ["exam"] if exam else allowed, "daily_limit": cap, "exam_mode": exam}


def day_row(db, uid):
    k = date.today().isoformat()
    r = db.get(StudentDay, (uid, k))
    if not r:
        r = StudentDay(user_id=uid, day=k, seconds=0, explanations=0); db.add(r); db.flush()
    return r


@router.get("/home")
def home(db: Session = Depends(get_db), me=Depends(student)):
    ids = owned_ids(db, me)
    prog = {p.book_id: p for p in db.query(StudentProgress).filter(StudentProgress.user_id == me.id)}
    books = db.query(Book).filter(Book.id.in_(list(ids))).all() if ids else []
    mine = [book_card(b, prog.get(b.id), ids[b.id]) for b in books if C.serving(b)]
    mine.sort(key=lambda x: (x["last_read"] is None, -(x["last_read"].timestamp() if x["last_read"] else 0), x["title"]))
    days = {r.day: r for r in db.query(StudentDay).filter(StudentDay.user_id == me.id, StudentDay.day >= (date.today() - timedelta(days=13)).isoformat())}
    week = [(date.today() - timedelta(days=6 - i)).isoformat() for i in range(7)]
    streak, d = 0, date.today()
    while days.get(d.isoformat()) and days[d.isoformat()].seconds > 0:
        streak += 1; d -= timedelta(days=1)
    prof = me.profile or {}
    grade = me.klass.grade if me.klass else prof.get("grade", "")
    uq = db.query(Book).filter(Book.status == "upcoming")
    if grade:
        uq = uq.filter(Book.grade == grade)
    upcoming = uq.limit(6).all() if feature(db, "upcoming_books") else []
    tests = _tests_home(db, me, mine, prog)
    return {"me": {"name": me.name, "school": me.school.name if me.school else "", "individual": not me.school_id,
                   "class": (f"Class {me.klass.grade}{(' ' + me.klass.section) if me.klass.section else ''}" if me.klass else (f"Class {grade}" if grade else "")),
                   "board": (me.school.board if me.school else prof.get("board", "")), "grade": grade, "profile": prof},
            "books": mine, "continue": next((b for b in mine if b["last_read"] and b["readable"]), None),
            "week": [{"day": k, "minutes": round((days[k].seconds if k in days else 0) / 60), "explanations": days[k].explanations if k in days else 0} for k in week],
            "streak": streak, "total_minutes": sum(p.minutes for p in prog.values()),
            "upcoming": [book_card(b) for b in upcoming], "rules": rules_for(db, me), "store_on": feature(db, "student_store"),
            "goal_minutes": int(prof.get("goal_minutes") or 20), "exam_date": prof.get("exam_date") or "",
            "today_minutes": round((days[date.today().isoformat()].seconds if date.today().isoformat() in days else 0) / 60),
            "today_questions": _today_questions(db, me), "practice": weak_chapters(db, me), "last_exam": _last_exam(db, me, mine),
            "nudge": _nudge(db, me), "reading": _reading(db, me, mine, prog, ids, tests["memory"]["weak"]), "worst": _worst(db, me),
            **tests}


# The reader's pace: its "about N min left" is a unit's words at this many a minute (Reader.jsx, WPM).
WPM = 130
_WORDS = {}


def _section_words(key, data) -> dict:
    """{section id: words} for a whole book, counted as the reader counts them (a box's words go to the sections of
    its own blocks). Kept per book.json while content.load_ro keeps the same copy, so a page load counts nothing."""
    hit = _WORDS.get(key)
    if hit and hit[0] is data:
        return hit[1]
    out = {}

    def walk(blocks):
        for b in blocks:
            if b.get("type") == "box":
                walk(b.get("children") or []); continue
            t = " ".join((i.get("text") or "") if isinstance(i, dict) else str(i) for i in b.get("items") or []) if b.get("type") == "list" else (b.get("text") or "")
            out[b.get("section")] = out.get(b.get("section"), 0) + len(t.split())
    for ch in data.get("chapters", []):
        walk(ch.get("blocks") or [])
    if len(_WORDS) >= 12:
        _WORDS.clear()
    _WORDS[key] = (data, out)
    return out


def _reading(db, me, mine, prog, owned, weak):
    """The book Home's hero carries on with (the one read last, else a half-read one: the same choice Home.jsx makes)
    and, for a textbook, what Home says about it:
    section: the section the reader last saved, {id, number, title}. The reader saves a section's id ("c2-s2.3");
    a unit's opening ("c2-intro") has no number, and that, or an id the book no longer has, is None.
    left: the numbered sections not yet read (the ones the book's percent counts) and their minutes at the reader's
    pace, in the book and in the unit being read.
    past_papers: how many of the last papers of an exam pack the student owns asked about this unit (past_topics).
    untested: the first unit up to the one being read that has approved chapter-test questions and no finished test
    (Daily 5 aside), {chapter, title, questions}: two grouped queries.
    hard: the topic of this book the student's tests found hardest (memory.summary's weak list, the unit being read
    first), {chapter, section_id, name, title, open, wrong}; title is the topic as the tests name it (what Home
    compares with worst's topics so the strip and Worth fixing first never name the same one); section_id is the reader's id for it when the book has it."""
    b = next((x for x in mine if x["last_read"] and x["readable"]), None) \
        or next((x for x in mine if x["track"] != "exam" and x["readable"] and x["owned"] and 0 < x["progress"] < 100), None)
    if not b:
        return None
    out = {"book_id": b["id"], "chapter": None, "section": None, "left": None, "past_papers": None, "hard": None, "untested": None}
    if b["track"] == "exam":
        return out
    bk = db.get(Book, b["id"])
    try:
        data = C.load_ro(bk, C.reader_key(bk))
    except Exception:
        return out
    pos = b["position"] or {}
    chs = data.get("chapters", [])
    ch = next((c for c in chs if c.get("number") == pos.get("chapter")), None)
    out["chapter"] = ch.get("number") if ch else None
    sid = str(pos.get("section") or "")
    s = ch and sid and next((x for x in ch.get("sections", []) if x.get("id") == sid or (x.get("number") and x.get("number") == sid)), None)
    if s and s.get("number"):
        out["section"] = {"id": s["id"], "number": s["number"], "title": s.get("title") or ""}
    seen = set((prog.get(b["id"]).sections if prog.get(b["id"]) else None) or [])
    words = _section_words(C.reader_key(bk), data)
    todo = [(c.get("number"), x["id"]) for c in chs for x in c.get("sections", []) if x.get("number") and x["id"] not in seen]
    mins = lambda ids: max(1, round(sum(words.get(i, 0) for i in ids) / WPM)) if ids else 0
    unit = [i for n, i in todo if ch and n == ch.get("number")]
    out["left"] = {"sections": len(todo), "minutes": mins([i for _, i in todo]), "unit_sections": len(unit), "unit_minutes": mins(unit)}
    here = [w for w in weak if w["book_id"] == b["id"]]
    h = next((w for w in here if ch and w["chapter"] == ch.get("number")), None) or (here[0] if here else None)
    if h:
        hc = next((c for c in chs if c.get("number") == h["chapter"]), None)
        hs = hc and h.get("section") and next((x for x in hc.get("sections", []) if x.get("number") == h["section"]), None)
        name = f"{hs['number']} {hs.get('title') or ''}".strip() if hs else h["title"]
        out["hard"] = {"chapter": h["chapter"] if hc else None, "section_id": hs["id"] if hs else None, "name": name, "title": h["title"], "open": h["open"], "wrong": h["wrong"]}
    if ch:
        from sqlalchemy import func
        from ..models import ChapterQuestion, ChapterAttempt
        have = dict(db.query(ChapterQuestion.chapter, func.count(ChapterQuestion.id)).filter(
            ChapterQuestion.book_id == b["id"], ChapterQuestion.status == "approved", ChapterQuestion.chapter <= ch.get("number")).group_by(ChapterQuestion.chapter).all())
        done = {c for (c,) in db.query(ChapterAttempt.chapter).filter(ChapterAttempt.user_id == me.id, ChapterAttempt.book_id == b["id"],
                                                                      ChapterAttempt.finished_at.isnot(None), ChapterAttempt.level != "daily").distinct()}
        titles = {c.get("number"): c.get("title") or "" for c in chs}
        u = next((c for c in sorted(have) if c not in done and c in titles), None)
        if u is not None:
            out["untested"] = {"chapter": u, "title": titles[u], "questions": have[u]}
        from .. import past_topics
        out["past_papers"] = past_topics.unit_papers(db, me, bk, ch.get("number"), owned=owned)
    return out


def _mistake_topics(opened) -> dict:
    """Open mistakes per topic, the count the Progress page's "most mistakes" uses: {topic: mistakes}."""
    by_topic = {}
    for m in opened:
        by_topic[m.topic or m.chapter or ""] = by_topic.get(m.topic or m.chapter or "", 0) + 1
    return by_topic


def _worst(db, me):
    """The topics with the most open mistakes, Progress's top_topic first and the runner-up after it (Home's strip may
    already name the first). Each with its count and where to go: the section in the book for a chapter-test question
    the reader can find, else the exam pack's practice on that chapter, else Revise's weak topics."""
    from ..models import Mistake, ChapterQuestion
    opened = db.query(Mistake).filter(Mistake.user_id == me.id, Mistake.status == "open").all()
    counts = _mistake_topics(opened)
    out = []
    for t in sorted((t for t in counts if t), key=lambda t: -counts[t])[:2]:
        rows = [m for m in opened if (m.topic or m.chapter or "") == t]
        books = {}
        for m in rows:
            books[m.book_id] = books.get(m.book_id, 0) + 1
        bid = max(books, key=books.get)
        m = next(m for m in rows if m.book_id == bid)
        to = "/student/revise?tab=weak"
        if m.qsource == "chapter":
            q = db.get(ChapterQuestion, m.question_id)
            bk = db.get(Book, bid) if q else None
            if bk and C.serving(bk) and C.reader_key(bk):
                try:
                    ch = next((c for c in C.load_ro(bk, C.reader_key(bk))["chapters"] if c.get("number") == q.chapter), None)
                except Exception:
                    ch = None
                if ch:
                    sec = next((s for s in ch.get("sections", []) if q.section and s.get("number") == q.section), None)
                    to = f"/student/read/{bid}?ch={q.chapter}" + (f"&sec={sec['id']}" if sec else "")
        elif m.qsource == "exam" and bid:
            from urllib.parse import quote
            to = f"/student/exam/{bid}?tab=practice&chapter={quote(m.chapter or t)}"
        out.append({"topic": t, "count": counts[t], "book_id": bid, "to": to})
    return out


def _nudge(db, me):
    """The latest nudge from a teacher in the last 7 days, shown on Home. Before this a teacher was told the
    student had been nudged, but nothing ever reached the student."""
    from ..models import AuditLog
    a = db.query(AuditLog).filter(AuditLog.action == "student.nudge", AuditLog.target_type == "user", AuditLog.target_id == str(me.id),
                                  AuditLog.at >= datetime.utcnow() - timedelta(days=7)).order_by(AuditLog.id.desc()).first()
    if not a:
        return None
    t = db.query(User).filter(User.email == a.actor_email).first()
    return {"from": t.name if t else "Your teacher", "at": a.at}


def _tests_home(db, me, mine, prog):
    """The chapter test Eddie suggests next, and the last one taken, for the Home plan."""
    from ..models import ChapterAttempt
    from .tests import counts
    last = db.query(ChapterAttempt).filter(ChapterAttempt.user_id == me.id, ChapterAttempt.finished_at.isnot(None), ChapterAttempt.level != "daily").order_by(ChapterAttempt.finished_at.desc()).first()
    nxt = None
    for b in mine:
        if b["track"] == "exam" or not b["readable"]:
            continue
        n = counts(db, b["id"])
        ch = ((prog.get(b["id"]).position or {}) if prog.get(b["id"]) else {}).get("chapter")
        ch = ch if ch in n else next(iter(sorted(n)), None)
        if ch is None:
            continue
        done = db.query(ChapterAttempt).filter(ChapterAttempt.user_id == me.id, ChapterAttempt.book_id == b["id"], ChapterAttempt.chapter == ch,
                                              ChapterAttempt.finished_at >= datetime.utcnow().replace(hour=0, minute=0, second=0, microsecond=0)).first()
        try:
            bk = db.get(Book, b["id"]); title = next((c["title"] for c in C.load_ro(bk, C.reader_key(bk))["chapters"] if c["number"] == ch), "")
        except Exception:
            title = ""
        nxt = {"book_id": b["id"], "book_title": b["title"], "chapter": ch, "chapter_title": title, "count": n[ch], "done_today": bool(done)}
        break
    from .tests import daily_status
    from .. import memory as M
    mem = M.summary(db, me.id)
    from .study import summary as _rev
    return {"revise": _rev(db, me.id, groups=True, first=3), "daily": daily_status(db, me), "memory": {**mem, "for_eddie": M.for_eddie(mem)}, "test_next": nxt, "last_test": {"id": last.id, "score": last.score, "total": last.total, "chapter": last.chapter, "book_id": last.book_id,
                                            "untaught": len([q for q in (last.wrong or []) if q not in (last.taught or [])])} if last else None}


def _today_questions(db, me):
    from ..models import QuestionProgress
    start = datetime.utcnow().replace(hour=0, minute=0, second=0, microsecond=0)
    return db.query(QuestionProgress).filter(QuestionProgress.user_id == me.id, QuestionProgress.updated >= start, QuestionProgress.status != "").count()


def _last_exam(db, me, mine):
    """The exam pack the student worked on most recently, for the Continue card."""
    from ..models import QuestionProgress, MockAttempt
    packs = {b["id"]: b for b in mine if b["track"] == "exam"}
    if not packs:
        return None
    p = db.query(QuestionProgress).filter(QuestionProgress.user_id == me.id, QuestionProgress.book_id.in_(list(packs))).order_by(QuestionProgress.updated.desc()).first()
    a = db.query(MockAttempt).filter(MockAttempt.user_id == me.id, MockAttempt.book_id.in_(list(packs))).order_by(MockAttempt.started_at.desc()).first()
    when = [(x.updated, x.book_id) for x in [p] if x] + [(x.started_at, x.book_id) for x in [a] if x]
    bid = max(when)[1] if when else next(iter(packs))
    done = lambda ids: db.query(QuestionProgress).filter(QuestionProgress.user_id == me.id, QuestionProgress.book_id == bid,
                                                         QuestionProgress.status != "", *([QuestionProgress.question_id.in_(ids)] if ids is not None else [])).count()
    # What Home's hero continues: the chapter of the question practised last in this pack, and how far through that
    # chapter's approved questions the student is (the pack as a whole when the question has no chapter)
    from ..models import Question
    from .exams import approved_qs
    last = db.query(QuestionProgress).filter(QuestionProgress.user_id == me.id, QuestionProgress.book_id == bid).order_by(QuestionProgress.updated.desc()).first()
    q = db.get(Question, last.question_id) if last else None
    ch = (q.chapter or "") if q else ""
    ids = [x.id for x, _ in approved_qs(db, bid, chapter=ch or None)]
    return {**packs[bid], "practised": done(None), "chapter": ch, "done": done(ids if ch else None), "total": len(ids)}


RANGES = {"30d": 30, "12w": 84, "year": 364}   # "All year" is the last 52 weeks


@router.get("/progress")
def progress_page(period: str = Query("12w", alias="range"), db: Session = Depends(get_db), me=Depends(student)):
    """Everything the Progress page shows: reading time, books, tests, and strong and weak chapters. range picks the
    window for the time-based figures (time studied, the days, questions practised, tests taken); accuracy by subject
    and chapter is every question's latest answer, whenever it was given."""
    from ..models import QuestionProgress, Question, MockAttempt, Mistake
    span = RANGES.get(period, RANGES["12w"])
    start = date.today() - timedelta(days=span - 1)
    secs = {r.day: r.seconds or 0 for r in db.query(StudentDay).filter(StudentDay.user_id == me.id)}
    window = [(start + timedelta(days=i)).isoformat() for i in range(span)]
    ids = owned_ids(db, me)
    prog = {p.book_id: p for p in db.query(StudentProgress).filter(StudentProgress.user_id == me.id)}
    books = [book_card(b, prog.get(b.id), ids[b.id]) for b in db.query(Book).filter(Book.id.in_(list(ids) or [0]), C.serving_filter())]
    tests = db.query(MockAttempt).filter(MockAttempt.user_id == me.id, MockAttempt.submitted_at.isnot(None)).order_by(MockAttempt.submitted_at.desc()).limit(20).all()
    since = datetime.combine(start, datetime.min.time())
    tests_in_range = db.query(MockAttempt).filter(MockAttempt.user_id == me.id, MockAttempt.submitted_at >= since).count()
    rows = db.query(QuestionProgress, Question).join(Question, Question.id == QuestionProgress.question_id).filter(QuestionProgress.user_id == me.id).all()
    from .exams import subject_of
    chap, subj, links = {}, {}, {}
    for p, q in rows:
        if p.status not in ("correct", "wrong"):
            continue
        s = subject_of(q.section)
        for agg, k in ((chap, (p.book_id, q.chapter or "Not tagged")), (subj, s)):
            a = agg.setdefault(k, [0, 0]); a[0] += p.status == "correct"; a[1] += 1
        ref = q.chapter_ref or {}
        lk = links.setdefault(s, {"packs": {}, "books": {}})
        lk["packs"][p.book_id] = lk["packs"].get(p.book_id, 0) + 1
        if ref.get("book_id") in ids:
            lk["books"][ref["book_id"]] = lk["books"].get(ref["book_id"], 0) + 1
    # A question practised in the window has its latest answer in it, so this count is exact. How right those answers
    # were four weeks ago is not: each row keeps only its latest answer, so there is no earlier figure to compare with.
    recent = [p for p, _ in rows if p.status in ("correct", "wrong") and p.updated and p.updated >= since]
    titles = {b["id"]: b["title"] for b in books}
    chapters = sorted([{"pack": titles.get(b, ""), "book_id": b, "chapter": c, "right": r, "tried": n, "accuracy": round(r / n * 100)} for (b, c), (r, n) in chap.items()],
                      key=lambda x: (x["accuracy"], -x["tried"]))

    def next_unit(book_id):
        """The first unit of a textbook with no section opened yet."""
        bk = db.get(Book, book_id)
        try:
            chs = C.load_ro(bk, C.reader_key(bk)).get("chapters", []) if bk and C.reader_key(bk) else []
        except Exception:
            return None
        seen = set((prog.get(book_id).sections if prog.get(book_id) else None) or [])
        ch = next((c for c in chs if c.get("number") and not any(s["id"] in seen for s in c.get("sections", []))), None)
        return {"book_id": book_id, "book": bk.title, "chapter": ch["number"], "title": ch["title"]} if ch else None

    subjects = []
    for s, (r, n) in sorted(subj.items()):
        lk = links.get(s, {"packs": {}, "books": {}})
        pack = max(lk["packs"], key=lk["packs"].get) if lk["packs"] else None
        text = max(lk["books"], key=lk["books"].get) if lk["books"] else None
        subjects.append({"subject": s, "right": r, "tried": n, "accuracy": round(r / n * 100), "book_id": pack,
                         "next_unit": next_unit(text) if text else None})
    streak, d = 0, date.today()
    while secs.get(d.isoformat(), 0) > 0:
        streak += 1; d -= timedelta(days=1)
    best, best_end, run, prev = 0, None, 0, None
    for k in sorted(k for k, v in secs.items() if v > 0):
        dd = date.fromisoformat(k)
        run = run + 1 if prev and dd - prev == timedelta(days=1) else 1
        prev = dd
        if run >= best:
            best, best_end = run, k   # a tie goes to the later run
    opened = db.query(Mistake).filter(Mistake.user_id == me.id, Mistake.status == "open").all()
    by_topic = _mistake_topics(opened)
    top = max((t for t in by_topic if t), key=lambda t: by_topic[t], default="")
    studied = sum(secs.get(k, 0) for k in window)
    return {"range": period if period in RANGES else "12w", "since": start.isoformat(),
            "days": [{"day": k, "minutes": round(secs.get(k, 0) / 60)} for k in window], "streak": streak,
            "best_streak": {"days": best, "ended": best_end},
            "studied_minutes": round(studied / 60), "study_days": sum(1 for k in window if secs.get(k, 0) > 0),
            "total_minutes": sum(p.minutes or 0 for p in prog.values()), "books": books,
            "tests": [{"id": a.id, "title": a.title, "when": a.submitted_at, "score": a.score, "total": a.total, "pct": round(max(0, a.score) / a.total * 100) if a.total else None,
                       "questions": len(a.question_ids), "time_taken": a.time_taken} for a in tests],
            "tests_in_range": tests_in_range,
            "chapters": chapters, "subjects": subjects,
            "practised": sum(1 for p, _ in rows if p.status), "correct": sum(1 for p, _ in rows if p.status == "correct"), "saved": sum(1 for p, _ in rows if p.bookmarked),
            "practised_in_range": len(recent), "correct_in_range": sum(1 for p in recent if p.status == "correct"),
            "mistakes": {"open": len(opened), "top_topic": top, "top_count": by_topic.get(top, 0)}}


@router.get("/store")
def store(track: str = "textbook", level: str = "", board: str = "", grade: str = "", exam: str = "", university: str = "",
          db: Session = Depends(get_db), me=Depends(student)):
    """The store has two shelves. Textbooks: by board (CBSE, ICSE, each state) and class, or by university for degree.
    Exam preparation: board exams, degree exams and competitive exams such as JEE and NEET."""
    if not feature(db, "student_store"):
        raise HTTPException(403, "The store is turned off")
    if track == "exam" and not feature(db, "exam_track"):
        raise HTTPException(403, "Exam preparation is turned off")
    ids = owned_ids(db, me)
    from sqlalchemy import or_
    base = db.query(Book).filter(or_(C.serving_filter(), Book.status == "upcoming"))
    base = base.filter(Book.track == track) if track == "exam" else base.filter((Book.track == "textbook") | (Book.track.is_(None)))
    shelf = base.filter(Book.level == level) if level else base
    def vals(col, q=shelf):
        return sorted({v for (v,) in q.with_entities(col).distinct() if v})
    q = shelf
    if board: q = q.filter(Book.board == board)
    if grade: q = q.filter(Book.grade == grade)
    if exam: q = q.filter(Book.exam == exam)
    if university: q = q.filter(Book.university == university)
    grades = sorted(vals(Book.grade), key=lambda g: (not g.isdigit(), int(g) if g.isdigit() else 0, g))
    return {"track": track, "levels": vals(Book.level, base), "boards": vals(Book.board), "grades": grades, "exams": vals(Book.exam),
            "universities": vals(Book.university),
            "books": [book_card(b, how=ids.get(b.id)) for b in q.order_by(Book.level, Book.board, Book.grade, Book.subject).all()]}


@router.get("/store/segments")
def store_segments(db: Session = Depends(get_db), me=Depends(student)):
    """The store's first screen: every board, exam and university that has something on its shelf, with counts."""
    if not feature(db, "student_store"):
        raise HTTPException(403, "The store is turned off")
    from sqlalchemy import or_
    from collections import defaultdict
    rows = db.query(Book).filter(or_(C.serving_filter(), Book.status == "upcoming")).all()
    boards, exams, unis = defaultdict(lambda: {"books": 0, "grades": set(), "subjects": set(), "upcoming": 0}), defaultdict(lambda: {"packs": 0, "level": "", "upcoming": 0}), defaultdict(int)
    for b in rows:
        track, level = b.track or "textbook", b.level or "school"
        if track == "exam":
            if feature(db, "exam_track") and b.exam:
                exams[b.exam]["packs"] += 1; exams[b.exam]["level"] = level; exams[b.exam]["upcoming"] += b.status == "upcoming"
        elif level == "degree" and b.university:
            unis[b.university] += 1
        elif b.board:
            g = boards[b.board]
            g["books"] += 1; g["upcoming"] += b.status == "upcoming"
            if b.grade: g["grades"].add(b.grade)
            if b.subject: g["subjects"].add(b.subject)
    key = lambda g: (not g.isdigit(), int(g) if g.isdigit() else 0, g)
    return {"boards": [{"board": k, "books": v["books"], "upcoming": v["upcoming"], "grades": sorted(v["grades"], key=key), "subjects": sorted(v["subjects"])[:6]}
                       for k, v in sorted(boards.items(), key=lambda kv: -kv[1]["books"])],
            "exams": [{"exam": k, **v} for k, v in sorted(exams.items(), key=lambda kv: -kv[1]["packs"])],
            "universities": [{"university": k, "books": n} for k, n in sorted(unis.items(), key=lambda kv: -kv[1])]}


@router.get("/store/books/{bid}")
def store_book(bid: int, db: Session = Depends(get_db), me=Depends(student)):
    """What the back of a book shows: its chapters, or for an exam pack the years of papers inside."""
    b = db.get(Book, bid)
    if not b or not (C.serving(b) or b.status == "upcoming"):
        raise HTTPException(404, "Book not found")
    out = book_card(b, how=owned_ids(db, me).get(b.id))
    out["pages"] = b.pages
    if (b.track or "textbook") == "exam":
        papers = db.query(QuestionPaper).filter(QuestionPaper.book_id == b.id, QuestionPaper.status == "approved").order_by(QuestionPaper.year.desc()).all()
        out["years"] = sorted({p.year for p in papers if p.year}, reverse=True)
        out["papers"] = len(papers)
    else:
        try:
            chs = C.load_ro(b, C.reader_key(b)).get("chapters", []) if C.reader_key(b) else []
        except Exception:
            chs = []
        out["chapters"] = [{"number": c.get("number"), "title": c.get("title", "")} for c in chs][:40]
    return out


# ---------------- the learner's own data: a copy on request, and a way to ask for it to be deleted ----------------
@router.get("/me/data")
def my_data(db: Session = Depends(get_db), me=Depends(student)):
    """Everything EduVerse holds about this learner, as one file they can keep."""
    from ..models import ExplanationVote, StudentDay, Note, SavedExplanation, Mistake, Board
    from ..brain import export as brain_export
    log(db, me, "student.data_export", "user", me.id); db.commit()
    return {"account": {"name": me.name, "email": me.email, "phone": me.phone, "created_at": me.created_at, "last_login": me.last_login,
                        "organisation": me.school.name if me.school else "", "profile": me.profile or {}},
            "purchases": [{"book_id": p.book_id, "price": p.price, "status": p.status, "at": p.created_at} for p in db.query(Purchase).filter(Purchase.user_id == me.id)],
            "progress": [{"book_id": p.book_id, "percent": p.percent, "minutes": p.minutes, "last_read": p.last_read} for p in db.query(StudentProgress).filter(StudentProgress.user_id == me.id)],
            "study_days": [{"day": d.day, "minutes": round((d.seconds or 0) / 60), "explanations": d.explanations} for d in db.query(StudentDay).filter(StudentDay.user_id == me.id)],
            "votes": [{"explanation_id": v.explanation_id, "value": v.value, "at": v.at} for v in db.query(ExplanationVote).filter(ExplanationVote.user_id == me.id)],
            "notes": [{"kind": n.kind, "book_id": n.book_id, "chapter": n.chapter, "quote": n.quote, "body": n.body, "tags": n.tags, "transcript": n.transcript,
                       "voice_note": bool(n.audio_key), "at": n.created_at} for n in db.query(Note).filter(Note.user_id == me.id)],
            "saved_explanations": [{"explanation_id": x.explanation_id, "path": x.path, "at": x.created_at} for x in db.query(SavedExplanation).filter(SavedExplanation.user_id == me.id)],
            "mistakes": [{"question": f"{m.qsource}:{m.question_id}", "topic": m.topic, "my_answer": m.my_answer, "wrong": m.wrong_count, "not_sure": m.not_sure,
                          "status": m.status} for m in db.query(Mistake).filter(Mistake.user_id == me.id)],
            "boards": [{"title": b.title, "book_id": b.book_id, "chapter": b.chapter, "paper": b.paper, "pages": b.pages, "at": b.updated_at}
                       for b in db.query(Board).filter(Board.user_id == me.id)],
            "second_brain": brain_export(db, me.id)}


@router.post("/me/delete-request")
def delete_request(db: Session = Depends(get_db), me=Depends(student)):
    """Records the request. The Super Admin completes it from the audit log; an organisation's student is
    handled with their organisation, which owns that account."""
    prof = dict(me.profile or {}); prof["deletion_requested_at"] = datetime.utcnow().isoformat(timespec="seconds")
    me.profile = prof
    log(db, me, "student.delete_request", "user", me.id, organisation=me.school.name if me.school else "")
    db.commit()
    return {"ok": True, "message": "Your request is recorded. Your account and data will be deleted within 30 days, and you will get an email when it is done."}


class ProfileIn(BaseModel):
    track: str | None = None
    level: str | None = None
    board: str | None = None
    grade: str | None = None
    exam: str | None = None
    university: str | None = None
    course: str | None = None
    goal_minutes: int | None = None   # daily reading or practice goal
    nickname: str | None = None       # what Eddie calls the student
    exam_date: str | None = None      # YYYY-MM-DD, for the countdown on Home
    avatar: str | None = None         # a picture id from avatars.py, the student's own pick


@router.get("/avatars")
def my_avatars(db: Session = Depends(get_db), me=Depends(student)):
    """The picture this student shows, which pictures they may pick, and what earns the rest: per rule, whether it
    is earned (for keeps, once met) and where the student stands on it, so a locked picture is a goal with a distance."""
    from .. import avatars as A
    now = A.progress(db, me)
    have = A.earned(db, me, now)
    open_ids = A.unlocked(db, me, have)
    db.commit()                       # a rule met for the first time is kept
    from ..portrait import avatar_id
    own = avatar_id(me)
    return {"avatar": A.current(db, me, open_ids), "chosen": (me.profile or {}).get("avatar"), "unlocked": open_ids + ([own] if own else []), "own": own,
            "rules": {k: {"words": w, "earned": k in have, **now[k]} for k, w in A.RULES.items()}}


@router.put("/profile")
def set_profile(body: ProfileIn, db: Session = Depends(get_db), me=Depends(student)):
    """What an individual learner is studying, their daily goal and exam date. Only the fields sent are changed."""
    ch = body.model_dump(exclude_unset=True)
    if "goal_minutes" in ch and ch["goal_minutes"] is not None and not 5 <= ch["goal_minutes"] <= 600:
        raise HTTPException(422, "Pick a goal between 5 and 600 minutes")
    if ch.get("exam_date"):
        try:
            date.fromisoformat(ch["exam_date"])
        except ValueError:
            raise HTTPException(422, "Exam date must look like 2027-01-24")
    if ch.get("nickname") is not None:
        ch["nickname"] = " ".join(ch["nickname"].split())[:30]
    if "avatar" in ch and (ch["avatar"] or "").startswith("p-"):
        from ..portrait import avatar_id
        if ch["avatar"] != avatar_id(me):
            raise HTTPException(422, "There is no such avatar")
    elif "avatar" in ch:
        from .. import avatars as A
        if ch["avatar"] not in A.CATALOGUE:
            raise HTTPException(422, "There is no such avatar")
        rule = A.CATALOGUE[ch["avatar"]]
        if rule and rule not in A.earned(db, me):
            raise HTTPException(403, f"Not unlocked yet: {A.RULES[rule].lower()} to earn this avatar")
    me.profile = {**(me.profile or {}), **{k: (v.strip() if isinstance(v, str) else v) for k, v in ch.items()}}
    db.commit()
    return me.profile


def weak_chapters(db, me, limit=3):
    """Chapters where this student's practice and test answers are weakest, from at least three tries."""
    from ..models import QuestionProgress, Question
    rows = db.query(QuestionProgress, Question).join(Question, Question.id == QuestionProgress.question_id) \
        .filter(QuestionProgress.user_id == me.id, QuestionProgress.status.in_(("correct", "wrong"))).all()
    agg = {}
    for p, q in rows:
        k = (p.book_id, q.chapter or "")
        a = agg.setdefault(k, [0, 0]); a[0] += p.status == "correct"; a[1] += 1
    titles = {b.id: b.title for b in db.query(Book).filter(Book.id.in_({k[0] for k in agg} or {0}))}
    out = [{"book_id": b, "pack": titles.get(b, ""), "chapter": ch, "right": r, "tried": n, "accuracy": round(r / n * 100)} for (b, ch), (r, n) in agg.items() if n >= 3 and ch]
    return sorted(out, key=lambda x: (x["accuracy"], -x["tried"]))[:limit]


class BuyIn(BaseModel):
    book_id: int


@router.post("/purchase")
def purchase(body: BuyIn, db: Session = Depends(get_db), me=Depends(student)):
    b = db.get(Book, body.book_id)
    if not b or not C.serving(b):
        raise HTTPException(409, "This book is not available to buy yet")
    if body.book_id in owned_ids(db, me):
        raise HTTPException(409, "You already have this book")
    db.add(Purchase(user_id=me.id, book_id=b.id, price=b.price, status="demo"))
    log(db, me, "student.purchase", "book", b.id, title=b.title, price=b.price, status="demo")
    db.commit()
    return {"ok": True, "note": "Added to My books. Payments open soon, so no money was taken."}


def test_counts(db, bid):
    from .tests import counts
    return counts(db, bid)


def readable_book(db, me, bid) -> Book:
    b = db.get(Book, bid)
    if not b or not C.serving(b):
        raise HTTPException(404, "Book not available")
    if b.track == "exam":
        raise HTTPException(409, "This is an exam pack. Open it from My books.")
    if bid not in owned_ids(db, me):
        raise HTTPException(403, "Get this book from the store first")
    if not C.reader_key(b):
        raise HTTPException(409, "This book is still being prepared")
    return b


@router.get("/books/{bid}")
def read_book(bid: int, db: Session = Depends(get_db), me=Depends(student)):
    b = readable_book(db, me, bid)
    data = C.load_ro(b, C.reader_key(b))
    p = db.get(StudentProgress, (me.id, bid))
    packs = [x for x in db.query(Book).filter(Book.track == "exam", Book.status == "live") if bid in (x.linked_book_ids or [])]
    return {"practice_packs": [{"id": x.id, "title": x.title, "owned": x.id in owned_ids(db, me)} for x in packs],
            "id": b.id, "title": b.title, "board": b.board, "grade": b.grade, "subject": b.subject, "book": data["book"], "toc": data["toc"],
            "chapters": data["chapters"], "progress": {"percent": round(p.percent) if p else 0, "sections": p.sections if p else [], "position": p.position if p else {}},
            "rules": rules_for(db, me), "tests": test_counts(db, bid), "layout": _layout(b),
            **({"past_topics": True} if feature(db, "past_paper_topics") else {}),
            **({"recaps": True} if feature(db, "recaps_to_students") else {}),
            **({"drawings": True} if feature(db, "drawings_to_students") else {})}


@router.get("/books/{bid}/past-topics")
def past_topics(bid: int, chapter: int, db: Session = Depends(get_db), me=Depends(student)):
    """How many past paper questions match each section of one chapter, in packs this student owns (past_topics.py).
    Precomputed: one grouped count, no matching on a page load."""
    if not feature(db, "past_paper_topics"):
        raise HTTPException(404, "Not found")
    from ..past_topics import section_counts
    return section_counts(db, me, readable_book(db, me, bid), chapter)


@router.get("/books/{bid}/recaps")
def book_recaps(bid: int, db: Session = Depends(get_db), me=Depends(student)):
    """The approved key points of every section of the version this student reads, and which sections each printed
    page holds (recaps.page_sections, by content.page_view): Reading view shows a section's own at its end, Page view
    the union for the page. Only with recaps_to_students on; only what a reviewer approved."""
    if not feature(db, "recaps_to_students"):
        raise HTTPException(404, "Not found")
    from ..models import ChapterExtra
    from .. import recaps as R
    b = readable_book(db, me, bid)
    rows = db.query(ChapterExtra).filter(ChapterExtra.book_id == b.id, ChapterExtra.kind == "recap", ChapterExtra.version == C.reader_key(b),
                                         ChapterExtra.status == "approved").all()
    if not rows:
        return {"sections": {}, "pages": {}}
    data = C.load_ro(b, C.reader_key(b))
    titles = {s["id"]: (s.get("number", ""), s.get("title", "")) for ch in data["chapters"] for s in ch["sections"]}
    sections = {r.subtopic_key: {"chapter": r.chapter, "number": titles.get(r.subtopic_key, ("", ""))[0], "title": titles.get(r.subtopic_key, ("", ""))[1],
                                 "bullets": (r.data or {}).get("bullets", [])} for r in rows if r.subtopic_key in titles}
    return {"sections": sections, "pages": R.page_sections(data, set(sections))}


@router.get("/explanations/{eid}/drawing")
def explanation_drawing(eid: int, db: Session = Depends(get_db), me=Depends(student)):
    """The drawing that goes with an explanation, shown beneath it in the reader. As for recaps: only with
    drawings_to_students on, and only what a reviewer approved. A pending, rejected or skipped drawing is never sent,
    whoever asks, and only for an explanation of a book this student reads."""
    if not feature(db, "drawings_to_students"):
        raise HTTPException(404, "Not found")
    from ..models import Drawing, Explanation
    e = db.get(Explanation, eid)
    if not e or e.scope != "book" or not e.book_id:
        raise HTTPException(404, "Not found")
    readable_book(db, me, e.book_id)
    d = (db.query(Drawing).filter(Drawing.explanation_id == eid, Drawing.status == "approved")
         .order_by(Drawing.reviewed_at.desc(), Drawing.id.desc()).first())
    if not d:
        return {"drawing": None}
    svg = d.svg
    if "data-step" not in svg:   # approved before drawings carried their teaching order: the same script compiled again, not saved
        try:
            from ..draw_ai import judge
            kind, _spec, _solved, again, findings = judge(d.script)
            if kind == "script" and again and not any(f["severity"] == "error" for f in findings):
                svg = again
        except Exception:
            pass
    return {"drawing": {"id": d.id, "svg": svg, "width": d.width, "height": d.height}}


def _layout(b):
    """Page view pages of the version this student reads, or available False."""
    try:
        import json as _j
        return _j.loads(C._store().get(f"{C.reader_key(b)}/layout/index.json"))
    except Exception:
        return {"available": False}


def streak_days(db, uid: int) -> int:
    """Days in a row with some reading, counting back from today."""
    days = {r.day for r in db.query(StudentDay).filter(
        StudentDay.user_id == uid, StudentDay.seconds > 0,
        StudentDay.day >= (date.today() - timedelta(days=400)).isoformat())}
    n, d = 0, date.today()
    while d.isoformat() in days:
        n += 1
        d -= timedelta(days=1)
    return n


def _test_stars(score: int, out_of: int) -> int:
    """How well a unit test went, as 0-3 stars."""
    if not out_of:
        return 0
    pct = score / out_of
    return 3 if pct >= 0.9 else 2 if pct >= 0.7 else 1 if pct >= 0.5 else 0


def topbar_status(db, me) -> dict:
    """What the student's topbar shows: the book they are in and its unit, their reading streak, and their stars from
    unit tests. It rides on /study/due, which the student shell asks on every page change, so it stays a few indexed
    queries and never opens a book's content: the unit is the number the reader saved, not its title."""
    from ..models import ChapterAttempt
    reading, ids = None, owned_ids(db, me)
    if ids:
        for p in db.query(StudentProgress).filter(StudentProgress.user_id == me.id, StudentProgress.book_id.in_(list(ids)),
                                                  StudentProgress.last_read.isnot(None)).order_by(StudentProgress.last_read.desc()):
            b = db.get(Book, p.book_id)
            if b and C.serving(b) and C.reader_key(b):         # what Home's "continue" would open
                reading = {"book_id": b.id, "title": b.title, "unit": (p.position or {}).get("chapter")}
                break
    best = {}                                                   # the map's rule: each unit's best finished test
    for a in db.query(ChapterAttempt).filter(ChapterAttempt.user_id == me.id, ChapterAttempt.finished_at.isnot(None),
                                             ChapterAttempt.level != "daily"):
        k = (a.book_id, a.chapter)
        if k not in best or a.score > best[k].score:
            best[k] = a
    return {"reading": reading, "streak": streak_days(db, me.id), "stars": sum(_test_stars(a.score, a.total) for a in best.values())}


@router.get("/books/{bid}/map")
def learning_map(bid: int, db: Session = Depends(get_db), me=Depends(student)):
    """The book as a road: one stretch per chapter, one stop per section.

    Everything here is read from what the platform already records — the
    sections this student has opened, their chapter-test attempts and their
    daily rows. Nothing new is stored, so the map is simply another way of
    looking at the progress the reader has always been writing.
    """
    from ..models import ChapterAttempt
    from .tests import counts
    b = readable_book(db, me, bid)
    data = C.load_ro(b, C.reader_key(b))
    p = db.get(StudentProgress, (me.id, bid))
    seen = set((p.sections if p else None) or [])

    best: dict[int, ChapterAttempt] = {}
    for a in db.query(ChapterAttempt).filter(ChapterAttempt.user_id == me.id, ChapterAttempt.book_id == bid):
        if not a.finished_at or a.level == "daily":
            continue                      # Daily 5 spans the book; it is not a unit's own test
        cur = best.get(a.chapter)
        if cur is None or a.score > cur.score:
            best[a.chapter] = a
    per_chapter = counts(db, bid)

    chapters, current = [], None
    for ch in data["chapters"]:
        # A section with no number is front matter (an introduction, a cover
        # page). The reader already leaves those out of the percentage, so the
        # road leaves them out too and the two agree.
        secs = [s for s in ch["sections"] if s.get("number")]
        if not secs:
            continue
        out = [{"id": s["id"], "number": s["number"], "title": s["title"], "done": s["id"] in seen} for s in secs]
        if current is None:
            nxt = next((s for s in out if not s["done"]), None)
            if nxt:
                current = {"chapter": ch["number"], "section": nxt["id"]}
        a = best.get(ch["number"])
        done = sum(1 for s in out if s["done"])
        chapters.append({
            "number": ch["number"], "title": ch["title"], "sections": out,
            "done": done, "total": len(out), "complete": done == len(out),
            "test": {"questions": per_chapter.get(ch["number"], 0),
                     "taken": a is not None,
                     "score": a.score if a else 0,
                     "out_of": a.total if a else 0,
                     "stars": _test_stars(a.score, a.total) if a else 0},
        })

    total = sum(c["total"] for c in chapters)
    done = sum(c["done"] for c in chapters)
    # Every stop finished, and every unit test cleared: the end of the road.
    if current is None and chapters:
        last = chapters[-1]
        current = {"chapter": last["number"], "section": last["sections"][-1]["id"]}
    return {
        "book": {"id": b.id, "title": b.title, "subject": b.subject, "grade": b.grade, "board": b.board},
        "chapters": chapters, "current": current,
        "done": done, "total": total,
        "percent": round(done / total * 100) if total else 0,
        "stars": sum(c["test"]["stars"] for c in chapters),
        "streak": streak_days(db, me.id),
        "position": (p.position if p else None) or {},
    }


class ProgressIn(BaseModel):
    chapter: int
    section: str
    seconds: int = 0


@router.post("/books/{bid}/progress")
def progress(bid: int, body: ProgressIn, db: Session = Depends(get_db), me=Depends(student)):
    b = readable_book(db, me, bid)
    secs = max(0, min(body.seconds, 300))  # at most 5 minutes per ping
    data = C.load_ro(b, C.reader_key(b))
    total = sum(1 for ch in data["chapters"] for s in ch["sections"] if s["number"])
    p = db.get(StudentProgress, (me.id, bid))
    first_today = not p or not p.last_read or p.last_read.date() != datetime.utcnow().date()
    if not p:
        p = StudentProgress(user_id=me.id, book_id=bid, percent=0, minutes=0, explanations=0, sections=[], position={}); db.add(p)
    seen = set(p.sections or [])
    if body.section and "-s" in body.section:
        seen.add(body.section)
    p.sections = sorted(seen)
    if body.section and "-s" in body.section:
        from .. import universe as U
        U.safe(U.on_read, db, me.id, bid, body.section)   # reading is weak evidence for the stars this section teaches
    p.percent = min(100.0, len(seen) / max(1, total) * 100)
    d = day_row(db, me.id); d.seconds += secs
    total_secs = (p.position or {}).get("seconds", (p.minutes or 0) * 60) + secs
    p.minutes = total_secs // 60
    p.last_read, p.position = datetime.utcnow(), {"chapter": body.chapter, "section": body.section, "seconds": total_secs}
    # school analytics roll up
    today = datetime.utcnow().replace(hour=0, minute=0, second=0, microsecond=0)
    ev = db.query(UsageEvent).filter(UsageEvent.day == today, UsageEvent.school_id == me.school_id, UsageEvent.book_id == bid).first()
    if not ev:
        ev = UsageEvent(day=today, school_id=me.school_id, book_id=bid, active_students=0, reading_minutes=0, explanations=0, llm_tokens=0); db.add(ev)
    if first_today:
        ev.active_students += 1
    ev.reading_minutes += round(secs / 60)
    db.commit()
    return {"percent": round(p.percent), "sections": p.sections}


def count_explanation(db, me, book_id=None, tokens=0):
    d = day_row(db, me.id); d.explanations += 1
    if book_id:
        p = db.get(StudentProgress, (me.id, book_id))
        if p: p.explanations = (p.explanations or 0) + 1
        today = datetime.utcnow().replace(hour=0, minute=0, second=0, microsecond=0)
        ev = db.query(UsageEvent).filter(UsageEvent.day == today, UsageEvent.school_id == me.school_id, UsageEvent.book_id == book_id).first()
        if ev:
            ev.explanations += 1; ev.llm_tokens += tokens


@router.get("/assignments")
def my_assignments(db: Session = Depends(get_db), me=Depends(student)):
    """What this student's teacher has set for their class and they have not done yet, soonest due first: Home's To do.
    Done is worked out by the teacher's own helper (teacher.assignment_done), so both sides always agree. A book that is
    not being served right now is left out: its row would lead nowhere."""
    from ..models import Assignment
    from .teacher import assignment_done, _chapter
    if not me.class_id:
        return []
    out = []
    for a in db.query(Assignment).filter(Assignment.class_id == me.class_id).order_by(Assignment.due_on, Assignment.id):
        b = db.get(Book, a.book_id)
        if not b or not C.serving(b) or me.id in assignment_done(db, a, [me]):
            continue
        out.append({"id": a.id, "book_id": b.id, "book_title": b.title, "chapter": a.chapter,
                    "chapter_title": (_chapter(b, a.chapter) or {}).get("title", ""), "kind": a.kind,
                    "due_on": a.due_on.isoformat(), "note": a.note, "overdue": a.due_on < date.today()})
    return out

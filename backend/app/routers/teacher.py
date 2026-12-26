"""What a class teacher sees: their own classes, and nothing else.

A teacher cannot add, remove or suspend a student — that is the school admin's
job, and it is exactly why a teacher could not simply be given an admin
account. The only thing a teacher can do here is record that they nudged a
student who has fallen behind.

The numbers come from the same helpers the school admin screens use, so a class
reads the same on both sides.
"""
from collections import defaultdict
from datetime import date, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..audit import log
from ..db import get_db
from ..models import Assignment, Book, ChapterAttempt, ClassBook, ClassRoom, StudentProgress, User, UsageEvent
from .. import content as C
from ..security import require
from .school import progress_map, student_out

router = APIRouter(prefix="/api/teacher", tags=["teacher"])
teacher = require("teacher")


def my_classes(db: Session, me: User):
    return db.query(ClassRoom).filter(ClassRoom.teacher_id == me.id).order_by(
        ClassRoom.grade, ClassRoom.section).all()


def class_name(c: ClassRoom) -> str:
    return f"{c.grade}{(' ' + c.section) if c.section else ''}"


def class_row(db: Session, c: ClassRoom) -> dict:
    studs = db.query(User).filter(User.class_id == c.id,
                                  User.role == "student").all()
    pm = progress_map(db, [u.id for u in studs])
    week = datetime.utcnow() - timedelta(days=7)

    read_week = sum(1 for u in studs
                    if (pm.get(u.id) or {}).get("last_read")
                    and pm[u.id]["last_read"] >= week)
    pcts = [pm[u.id]["percent"] for u in studs if u.id in pm]
    books = db.query(Book).join(ClassBook, ClassBook.book_id == Book.id).filter(
        ClassBook.class_id == c.id).all()

    return {
        "id": c.id,
        "name": class_name(c),
        "students": len(studs),
        "books": [{"id": b.id, "title": b.title} for b in books],
        "avg_progress": round(sum(pcts) / len(pcts)) if pcts else 0,
        "active_week": read_week,
        "behind": len(studs) - read_week,
        "hours": round(sum((pm.get(u.id) or {}).get("minutes", 0)
                           for u in studs) / 60),
    }


@router.get("/overview")
def overview(db: Session = Depends(get_db), me=Depends(teacher)):
    classes = [class_row(db, c) for c in my_classes(db, me)]
    students = sum(c["students"] for c in classes)
    weighted = sum(c["avg_progress"] * c["students"] for c in classes)
    return {
        "teacher": me.name,
        "school": me.school.name if me.school else "",
        "classes": classes,
        "students": students,
        "behind": sum(c["behind"] for c in classes),
        "hours": sum(c["hours"] for c in classes),
        "avg_progress": round(weighted / students) if students else 0,
    }


@router.get("/classes")
def classes(db: Session = Depends(get_db), me=Depends(teacher)):
    return [class_row(db, c) for c in my_classes(db, me)]


@router.get("/classes/{cid}")
def one_class(cid: int, db: Session = Depends(get_db), me=Depends(teacher)):
    c = db.get(ClassRoom, cid)
    if not c or c.teacher_id != me.id:
        raise HTTPException(404, "That is not one of your classes")
    studs = db.query(User).filter(User.class_id == cid,
                                  User.role == "student").order_by(User.name).all()
    pm = progress_map(db, [u.id for u in studs])
    week = datetime.utcnow() - timedelta(days=7)
    # each book on its own: an average over books hid which book a student had not opened
    from ..models import StudentProgress
    book_ids = [cb.book_id for cb in db.query(ClassBook).filter(ClassBook.class_id == cid)]
    per = defaultdict(dict)
    if studs and book_ids:
        for p in db.query(StudentProgress).filter(StudentProgress.user_id.in_([u.id for u in studs]),
                                                  StudentProgress.book_id.in_(book_ids)):
            per[p.user_id][p.book_id] = round(p.percent)
    rows = []
    for u in studs:
        d = student_out(u, pm.get(u.id))
        d["behind"] = not d["last_read"] or d["last_read"] < week
        d["by_book"] = {str(b): per[u.id].get(b, 0) for b in book_ids}
        rows.append(d)
    by_book = []
    for b in db.query(Book).filter(Book.id.in_(book_ids)).all() if book_ids else []:
        vals = [per[u.id].get(b.id, 0) for u in studs]
        by_book.append({"id": b.id, "title": b.title, "avg": round(sum(vals) / len(vals)) if vals else 0,
                        "not_started": sum(1 for v in vals if v == 0)})
    return {"class": class_row(db, c), "students": rows, "by_book": by_book}


@router.get("/analytics")
def analytics(days: int = 30, db: Session = Depends(get_db), me=Depends(teacher)):
    """The same shape the school admin's analytics returns, but only this
    teacher's classes, so the chart component is shared."""
    mine = my_classes(db, me)
    since = datetime.utcnow() - timedelta(days=days)
    ids = [u.id for u in db.query(User).filter(
        User.class_id.in_([c.id for c in mine]), User.role == "student")] if mine else []

    daily = defaultdict(lambda: {"active": 0, "minutes": 0, "explanations": 0})
    if me.school_id:
        for e in db.query(UsageEvent).filter(UsageEvent.school_id == me.school_id,
                                             UsageEvent.day >= since):
            d = daily[e.day.date().isoformat()]
            d["active"] += e.active_students
            d["minutes"] += e.reading_minutes
            d["explanations"] += e.explanations

    pm = progress_map(db, ids)
    ranked = sorted(
        [student_out(u, pm.get(u.id)) for u in db.query(User).filter(User.id.in_(ids))],
        key=lambda x: -x["progress"]) if ids else []

    return {
        "daily": [{"day": k, **v} for k, v in sorted(daily.items())],
        "classes": [class_row(db, c) for c in mine],
        "top": ranked[:8],
        "needs_help": [r for r in ranked if r["status"] == "active"][-8:][::-1],
    }


@router.post("/students/{sid}/nudge")
def nudge(sid: int, db: Session = Depends(get_db), me=Depends(teacher)):
    """The one action a teacher has. It records the nudge and changes nothing
    else — a teacher's job here is to notice, not to administer."""
    s = db.get(User, sid)
    if not s or s.role != "student":
        raise HTTPException(404, "Student not found")
    c = db.get(ClassRoom, s.class_id) if s.class_id else None
    if not c or c.teacher_id != me.id:
        raise HTTPException(403, "That student is not in your class")
    log(db, me, "student.nudge", "user", s.id, name=s.name, klass=class_name(c))
    db.commit()
    return {"ok": True, "student": s.name}


# ---- Assignments: a chapter to read, or its chapter test, set for one class by a date ----

def _own_class(db: Session, me: User, cid: int) -> ClassRoom:
    c = db.get(ClassRoom, cid)
    if not c or c.teacher_id != me.id:
        raise HTTPException(404, "That is not one of your classes")
    return c


def _own_assignment(db: Session, me: User, aid: int) -> tuple[Assignment, ClassRoom]:
    a = db.get(Assignment, aid)
    c = db.get(ClassRoom, a.class_id) if a else None
    if not a or not c or c.teacher_id != me.id:
        raise HTTPException(404, "Assignment not found")
    return a, c


def _students(db: Session, cid: int) -> list[User]:
    return db.query(User).filter(User.class_id == cid, User.role == "student").order_by(User.name).all()


def _chapter(b: Book | None, number: int) -> dict | None:
    """The chapter with that number in the version students read, or None (no such chapter, or no content yet)."""
    if not b or not C.reader_key(b):
        return None
    try:
        data = C.load_ro(b, C.reader_key(b))
    except C.ContentMissing:
        return None
    return next((ch for ch in data.get("chapters", []) if ch.get("number") == number), None)


def test_check(approved: int) -> tuple[str, str]:
    """(error, warning) for setting a chapter's test with this many approved questions (tests.counts). None approved:
    the test would be empty, so it cannot be set. Too few for the reader to offer the chapter test (it offers it only
    above the quick check's size, tests.LEVELS["quick"]): it can be set, with a warning, and the To do row is then the
    only way in."""
    from .tests import LEVELS
    if approved <= 0:
        return ("This chapter's questions have not been approved yet, so its test would be empty. "
                "Set it once a reviewer has approved them, or set the chapter to read."), ""
    if approved <= LEVELS["quick"]:
        return "", (f"Only {approved} approved {'question' if approved == 1 else 'questions'} in this chapter. "
                    f"The reader offers a chapter test from {LEVELS['quick'] + 1}, so students can take it only from their To do.")
    return "", ""


def assignment_done(db: Session, a: Assignment, students: list[User]) -> dict[int, dict]:
    """Which of these students have done the assignment: {user_id: {"score", "total"} for a test, {} for reading}.
    A student not in the result has not done it. Worked out from what they did every time, never stored or cached,
    by the same rules as the student's own learning map, so the teacher and the student see the same thing:
      read: every numbered section of the chapter is in their reading progress for the book (a section with no
            number is front matter, which the reader leaves out of the percentage too)
      test: a finished chapter-level test of that chapter; the score is their best one."""
    ids = [u.id for u in students]
    if not ids:
        return {}
    if a.kind == "test":
        best: dict[int, dict] = {}
        for t in db.query(ChapterAttempt).filter(ChapterAttempt.user_id.in_(ids), ChapterAttempt.book_id == a.book_id,
                                                 ChapterAttempt.chapter == a.chapter, ChapterAttempt.level == "chapter",
                                                 ChapterAttempt.finished_at.isnot(None)):
            if t.user_id not in best or t.score > best[t.user_id]["score"]:
                best[t.user_id] = {"score": t.score, "total": t.total}
        return best
    ch = _chapter(db.get(Book, a.book_id), a.chapter)
    secs = ch.get("sections", []) if ch else []
    need = {s["id"] for s in secs if s.get("number")} or {s["id"] for s in secs}
    if not need:
        return {}
    return {p.user_id: {} for p in db.query(StudentProgress).filter(StudentProgress.user_id.in_(ids),
                                                                     StudentProgress.book_id == a.book_id)
            if need <= set(p.sections or [])}


def assignment_out(db: Session, a: Assignment, c: ClassRoom, students: list[User]) -> dict:
    b = db.get(Book, a.book_id)
    ch = _chapter(b, a.chapter)
    return {
        "id": a.id, "class_id": c.id, "class_name": class_name(c),
        "book_id": a.book_id, "book_title": b.title if b else "",
        "chapter": a.chapter, "chapter_title": (ch or {}).get("title", ""),
        "kind": a.kind, "due_on": a.due_on.isoformat(), "note": a.note,
        "overdue": a.due_on < date.today(),
        # a book students cannot open now (retired, or withdrawn): they do not see the assignment at all
        "available": bool(b) and C.serving(b),
        "done_count": len(assignment_done(db, a, students)), "total_count": len(students),
        "created_at": a.created_at,
    }



@router.get("/books/{bid}/chapters")
def book_chapters(bid: int, db: Session = Depends(get_db), me=Depends(teacher)):
    """A book's chapters, number and title, for the assignment form. Only a book assigned to one of this teacher's
    classes; 404 otherwise."""
    mine = [c.id for c in my_classes(db, me)]
    b = db.get(Book, bid)
    if not b or not mine or not db.query(ClassBook).filter(ClassBook.book_id == bid, ClassBook.class_id.in_(mine)).first():
        raise HTTPException(404, "That book is not assigned to any of your classes")
    if not C.reader_key(b):
        return []
    try:
        data = C.load_ro(b, C.reader_key(b))
    except C.ContentMissing:
        return []
    from .tests import counts
    approved = counts(db, bid)
    out = []
    for ch in data.get("chapters", []):
        if isinstance(ch.get("number"), int):
            err, warn = test_check(approved.get(ch["number"], 0))
            out.append({"number": ch["number"], "title": ch.get("title", ""), "questions": approved.get(ch["number"], 0),
                        "test_error": err, "test_warning": warn})
    return out


@router.get("/assignments")
def assignments(db: Session = Depends(get_db), me=Depends(teacher)):
    mine = {c.id: c for c in my_classes(db, me)}
    if not mine:
        return []
    studs = {cid: _students(db, cid) for cid in mine}
    rows = db.query(Assignment).filter(Assignment.class_id.in_(list(mine))).order_by(Assignment.due_on, Assignment.id).all()
    return [assignment_out(db, a, mine[a.class_id], studs[a.class_id]) for a in rows]


class AssignmentIn(BaseModel):
    class_id: int
    book_id: int
    chapter: int
    kind: str
    due_on: date
    note: str = ""


@router.post("/assignments")
def create_assignment(body: AssignmentIn, db: Session = Depends(get_db), me=Depends(teacher)):
    c = _own_class(db, me, body.class_id)
    if body.kind not in ("read", "test"):
        raise HTTPException(400, "Choose read or test")
    if not db.get(ClassBook, (c.id, body.book_id)):
        raise HTTPException(400, "That book is not assigned to this class")
    if not _chapter(db.get(Book, body.book_id), body.chapter):
        raise HTTPException(400, "That book has no such chapter")
    warning = ""
    if body.kind == "test":
        from .tests import counts
        err, warning = test_check(counts(db, body.book_id).get(body.chapter, 0))
        if err:
            raise HTTPException(400, err)
    note = " ".join(body.note.split())[:200]     # one line
    a = Assignment(class_id=c.id, book_id=body.book_id, chapter=body.chapter, kind=body.kind, due_on=body.due_on,
                   note=note, created_by=me.id)
    db.add(a); db.flush()
    log(db, me, "assignment.create", "assignment", a.id, klass=class_name(c), book_id=a.book_id, chapter=a.chapter,
        kind=a.kind, due_on=a.due_on.isoformat())
    db.commit()
    return {**assignment_out(db, a, c, _students(db, c.id)), "warning": warning}


@router.get("/assignments/{aid}")
def one_assignment(aid: int, db: Session = Depends(get_db), me=Depends(teacher)):
    a, c = _own_assignment(db, me, aid)
    studs = _students(db, c.id)
    done = assignment_done(db, a, studs)
    return {**assignment_out(db, a, c, studs),
            "students": [{"id": u.id, "name": u.name, "roll_no": u.roll_no, "done": u.id in done,
                          "score": done[u.id]["score"] if a.kind == "test" and u.id in done else None,
                          "total": done[u.id]["total"] if a.kind == "test" and u.id in done else None}
                         for u in studs]}


@router.delete("/assignments/{aid}")
def delete_assignment(aid: int, db: Session = Depends(get_db), me=Depends(teacher)):
    a, c = _own_assignment(db, me, aid)
    log(db, me, "assignment.delete", "assignment", a.id, klass=class_name(c), book_id=a.book_id, chapter=a.chapter,
        kind=a.kind)
    db.delete(a)
    db.commit()
    return {"ok": True}

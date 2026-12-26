"""Teacher assignments (routers/teacher.py): a chapter to read or its chapter test, set for one class by a date.
Whether a student has done one is derived (assignment_done), never stored. Real app over HTTP, throwaway in-memory
database, book content stubbed.

Run either way, from the repository root or from backend/:
    python backend/tests/test_assignments.py
    python -m pytest backend/tests/test_assignments.py
"""
import os
import sys
from datetime import date, timedelta

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))   # backend/, so "app" imports

from fastapi.testclient import TestClient                  # noqa: E402
from sqlalchemy import create_engine                       # noqa: E402
from sqlalchemy.orm import sessionmaker                    # noqa: E402
from sqlalchemy.pool import StaticPool                     # noqa: E402

from app import content as C                               # noqa: E402
from app.db import get_db                                  # noqa: E402
from app.main import app                                   # noqa: E402
from app.models import (Assignment, Base, Book, ChapterAttempt, ChapterQuestion, ClassBook, ClassRoom, School, StudentProgress,   # noqa: E402
                        User, now)
from app.security import current_user                      # noqa: E402

# Chapter 1 has an unnumbered introduction, which reading does not need; chapter 2 is all numbered.
CHAPTERS = [
    {"number": 1, "title": "Cells", "sections": [{"id": "intro", "number": "", "title": "Introduction"},
                                                 {"id": "1.1", "number": "1.1", "title": "What is a cell"},
                                                 {"id": "1.2", "number": "1.2", "title": "Parts of a cell"}]},
    {"number": 2, "title": "Tissues", "sections": [{"id": "2.1", "number": "2.1", "title": "Plant tissues"}]},
    {"number": 3, "title": "Cell division", "sections": [{"id": "3.1", "number": "3.1", "title": "Mitosis"}]},
]
# Approved test questions: chapter 2 has enough for the reader to offer its chapter test, chapter 1 has a few (drafts do
# not count), chapter 3 none.
QUESTIONS = {1: (3, 2), 2: (6, 0), 3: (0, 1)}    # chapter: (approved, draft)


class World:
    def __init__(self):
        engine = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
        Base.metadata.create_all(engine)
        self.db = db = sessionmaker(bind=engine)()
        school = School(name="Test School", board="TN"); db.add(school); db.flush()
        self.teacher = User(email="t@x", name="Meena", password_hash="-", role="teacher", school_id=school.id)
        self.other = User(email="o@x", name="Ravi", password_hash="-", role="teacher", school_id=school.id)
        db.add_all([self.teacher, self.other]); db.flush()
        self.klass = ClassRoom(school_id=school.id, grade="8", section="A", teacher_id=self.teacher.id)
        self.theirs = ClassRoom(school_id=school.id, grade="8", section="B", teacher_id=self.other.id)
        db.add_all([self.klass, self.theirs]); db.flush()
        self.book = Book(title="Science 8", subject="Science", board="TN", grade="8", status="live", content_key="k-sci")
        self.unassigned = Book(title="Maths 8", subject="Maths", board="TN", grade="8", status="live", content_key="k-maths")
        db.add_all([self.book, self.unassigned]); db.flush()
        db.add_all([ClassBook(class_id=self.klass.id, book_id=self.book.id), ClassBook(class_id=self.theirs.id, book_id=self.book.id)])
        self.kids = {}
        for name, roll in (("Asha", "1"), ("Bala", "2"), ("Chitra", "3")):
            u = User(email=name + "@x", name=name, password_hash="-", role="student", class_id=self.klass.id, roll_no=roll)
            db.add(u); db.flush(); self.kids[name] = u
        # in the class but not a student, and a student in another class: neither counts
        db.add(User(email="helper@x", name="Helper", password_hash="-", role="teacher", class_id=self.klass.id))
        db.add(User(email="dev@x", name="Dev", password_hash="-", role="student", class_id=self.theirs.id))
        for ch, (ok, draft) in QUESTIONS.items():
            db.add_all([ChapterQuestion(book_id=self.book.id, chapter=ch, text=f"Q{i}", status="approved" if i < ok else "draft")
                        for i in range(ok + draft)])
        db.commit()
        self._load_ro = C.load_ro
        C.load_ro = lambda book, key=None: {"chapters": CHAPTERS}
        self.me = self.teacher
        app.dependency_overrides[get_db] = lambda: self.db
        app.dependency_overrides[current_user] = lambda: self.me
        self.http = TestClient(app)

    def close(self):
        C.load_ro = self._load_ro
        app.dependency_overrides.clear()

    def create(self, **kw):
        body = {"class_id": self.klass.id, "book_id": self.book.id, "chapter": 1, "kind": "read",
                "due_on": (date.today() + timedelta(days=3)).isoformat(), **kw}
        return self.http.post("/api/teacher/assignments", json=body)

    def detail(self, aid):
        r = self.http.get(f"/api/teacher/assignments/{aid}"); assert r.status_code == 200, r.text
        return r.json()


def world(fn):
    def run():
        w = World()
        try:
            fn(w)
        finally:
            w.close()
    run.__name__ = fn.__name__
    return run


@world
def test_reading_is_done_when_every_numbered_section_of_the_chapter_is_read(w):
    r = w.create(note="  Read it\n before Friday  "); assert r.status_code == 200, r.text
    a = r.json()
    assert (a["done_count"], a["total_count"], a["chapter_title"], a["note"]) == (0, 3, "Cells", "Read it before Friday"), a
    k = w.kids
    w.db.add_all([StudentProgress(user_id=k["Asha"].id, book_id=w.book.id, sections=["1.1", "1.2"], last_read=now()),   # no intro: still done
                  StudentProgress(user_id=k["Bala"].id, book_id=w.book.id, sections=["intro", "1.1"], last_read=now())])  # 1.2 missing
    w.db.commit()
    d = w.detail(a["id"])
    assert [(s["name"], s["roll_no"], s["done"], s["score"]) for s in d["students"]] == [
        ("Asha", "1", True, None), ("Bala", "2", False, None), ("Chitra", "3", False, None)], d["students"]
    assert w.http.get("/api/teacher/assignments").json()[0]["done_count"] == 1


@world
def test_a_test_is_done_by_a_finished_chapter_test_and_shows_the_best_score(w):
    a = w.create(kind="test", chapter=2).json()
    k, b = w.kids, w.book.id
    w.db.add_all([
        ChapterAttempt(user_id=k["Asha"].id, book_id=b, chapter=2, level="chapter", score=6, total=10, finished_at=now()),
        ChapterAttempt(user_id=k["Asha"].id, book_id=b, chapter=2, level="chapter", score=8, total=10, finished_at=now()),
        ChapterAttempt(user_id=k["Bala"].id, book_id=b, chapter=2, level="chapter", score=0, total=10),                     # started, never finished
        ChapterAttempt(user_id=k["Chitra"].id, book_id=b, chapter=2, level="quick", score=5, total=5, finished_at=now()),   # a quick check, not the test
        ChapterAttempt(user_id=k["Chitra"].id, book_id=b, chapter=1, level="chapter", score=9, total=10, finished_at=now()),  # another chapter
    ])
    w.db.commit()
    d = w.detail(a["id"])
    assert [(s["name"], s["done"], s["score"], s["total"]) for s in d["students"]] == [
        ("Asha", True, 8, 10), ("Bala", False, None, None), ("Chitra", False, None, None)], d["students"]
    assert (d["done_count"], d["total_count"]) == (1, 3)


@world
def test_soonest_due_first_and_overdue_marked(w):
    later = w.create(due_on=(date.today() + timedelta(days=9)).isoformat()).json()
    late = w.create(due_on=(date.today() - timedelta(days=1)).isoformat()).json()
    soon = w.create(due_on=date.today().isoformat()).json()
    rows = w.http.get("/api/teacher/assignments").json()
    assert [r["id"] for r in rows] == [late["id"], soon["id"], later["id"]]
    assert [r["overdue"] for r in rows] == [True, False, False]


@world
def test_create_rejects_what_the_class_cannot_do(w):
    assert w.create(book_id=w.unassigned.id).status_code == 400          # not one of the class's books
    assert w.create(chapter=7).status_code == 400                         # no such chapter
    assert w.create(kind="essay").status_code == 400
    assert w.db.query(Assignment).count() == 0


@world
def test_another_teachers_class_is_404_everywhere(w):
    assert w.create(class_id=w.theirs.id).status_code == 404
    assert w.create(class_id=99999).status_code == 404
    theirs = Assignment(class_id=w.theirs.id, book_id=w.book.id, chapter=1, kind="read", due_on=date.today(), created_by=w.other.id)
    w.db.add(theirs); w.db.commit()
    assert w.http.get("/api/teacher/assignments").json() == []
    assert w.http.get(f"/api/teacher/assignments/{theirs.id}").status_code == 404
    assert w.http.delete(f"/api/teacher/assignments/{theirs.id}").status_code == 404
    assert w.http.get("/api/teacher/assignments/99999").status_code == 404
    assert w.db.get(Assignment, theirs.id) is not None


@world
def test_delete(w):
    a = w.create().json()
    assert w.http.delete(f"/api/teacher/assignments/{a['id']}").status_code == 200
    assert w.http.get("/api/teacher/assignments").json() == []
    assert w.http.get(f"/api/teacher/assignments/{a['id']}").status_code == 404


@world
def test_students_only_teachers_only(w):
    w.me = w.kids["Asha"]
    assert w.http.get("/api/teacher/assignments").status_code in (401, 403)


@world
def test_chapters_of_a_book_in_one_of_her_classes(w):
    r = w.http.get(f"/api/teacher/books/{w.book.id}/chapters"); assert r.status_code == 200, r.text
    assert [(c["number"], c["title"], c["questions"], bool(c["test_error"]), bool(c["test_warning"])) for c in r.json()] == [
        (1, "Cells", 3, False, True), (2, "Tissues", 6, False, False), (3, "Cell division", 0, True, False)]
    assert w.http.get(f"/api/teacher/books/{w.unassigned.id}/chapters").status_code == 404   # not in any of her classes
    assert w.http.get("/api/teacher/books/99999/chapters").status_code == 404
    only_theirs = Book(title="History 8", subject="History", board="TN", grade="8", status="live", content_key="k-h")
    w.db.add(only_theirs); w.db.flush(); w.db.add(ClassBook(class_id=w.theirs.id, book_id=only_theirs.id)); w.db.commit()
    assert w.http.get(f"/api/teacher/books/{only_theirs.id}/chapters").status_code == 404     # another teacher's class's book


@world
def test_the_student_sees_what_is_set_for_their_class_and_not_done(w):
    read1 = w.create(chapter=1, due_on=(date.today() + timedelta(days=5)).isoformat(), note="Before Friday").json()
    test2 = w.create(chapter=2, kind="test", due_on=(date.today() - timedelta(days=1)).isoformat()).json()
    read2 = w.create(chapter=2, due_on=(date.today() + timedelta(days=2)).isoformat()).json()
    w.db.add(Assignment(class_id=w.theirs.id, book_id=w.book.id, chapter=1, kind="read", due_on=date.today(), created_by=w.other.id))
    asha = w.kids["Asha"]
    w.db.add(StudentProgress(user_id=asha.id, book_id=w.book.id, sections=["2.1"], last_read=now()))   # chapter 2 read
    w.db.commit()
    w.me = asha
    r = w.http.get("/api/student/assignments"); assert r.status_code == 200, r.text
    rows = r.json()
    assert [x["id"] for x in rows] == [test2["id"], read1["id"]], rows                   # read2 done; soonest due first
    assert rows[0] == {"id": test2["id"], "book_id": w.book.id, "book_title": "Science 8", "chapter": 2, "chapter_title": "Tissues",
                       "kind": "test", "due_on": test2["due_on"], "note": "", "overdue": True}
    assert (rows[1]["note"], rows[1]["overdue"]) == ("Before Friday", False)
    w.db.add(ChapterAttempt(user_id=asha.id, book_id=w.book.id, chapter=2, level="chapter", score=4, total=10, finished_at=now()))
    w.db.commit()
    assert [x["id"] for x in w.http.get("/api/student/assignments").json()] == [read1["id"]]
    w.book.status = "retired"; w.db.commit()                                              # a book not being served: nothing to open
    assert w.http.get("/api/student/assignments").json() == []


@world
def test_a_student_with_no_class_has_nothing_to_do(w):
    w.create()
    loner = User(email="l@x", name="Lone", password_hash="-", role="student"); w.db.add(loner); w.db.commit()
    w.me = loner
    assert w.http.get("/api/student/assignments").json() == []


@world
def test_a_chapter_test_needs_approved_questions(w):
    r = w.create(kind="test", chapter=3)                                   # none approved: an empty test
    assert r.status_code == 400 and "not been approved" in r.json()["detail"], r.text
    assert w.create(kind="read", chapter=3).status_code == 200             # reading it is fine
    r = w.create(kind="test", chapter=1); assert r.status_code == 200, r.text   # 3 approved: allowed, with a warning
    assert "Only 3 approved questions" in r.json()["warning"] and "from 6" in r.json()["warning"], r.json()
    r = w.create(kind="test", chapter=2); assert r.status_code == 200 and r.json()["warning"] == ""
    assert w.create(kind="read", chapter=1).json()["warning"] == ""        # reading never warns
    assert w.db.query(Assignment).count() == 4


@world
def test_an_assignment_on_a_book_students_cannot_open_is_marked_unavailable(w):
    a = w.create().json()
    assert a["available"] is True
    w.book.status = "retired"; w.db.commit()
    assert w.http.get("/api/teacher/assignments").json()[0]["available"] is False
    assert w.detail(a["id"])["available"] is False


if __name__ == "__main__":
    tests = [v for k, v in dict(globals()).items() if k.startswith("test_")]
    for t in tests:
        t(); print("ok ", t.__name__)
    print(f"{len(tests)} passed")

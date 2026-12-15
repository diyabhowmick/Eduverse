"""The student topbar's status, carried on /api/student/study/due (routers/student.topbar_status): the book the
student is in and its unit, their streak and their stars. Real app over HTTP, throwaway in-memory database.

Run either way, from the repository root or from backend/:
    python backend/tests/test_student_status.py
    python -m pytest backend/tests/test_student_status.py
"""
import os
import sys
from datetime import date, timedelta

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))   # backend/, so "app" imports

from fastapi.testclient import TestClient                  # noqa: E402
from sqlalchemy import create_engine                       # noqa: E402
from sqlalchemy.orm import sessionmaker                    # noqa: E402
from sqlalchemy.pool import StaticPool                     # noqa: E402

from app.db import get_db                                  # noqa: E402
from app.main import app                                   # noqa: E402
from app.models import Base, Book, ChapterAttempt, Purchase, StudentDay, StudentProgress, User, now   # noqa: E402
from app.security import current_user                      # noqa: E402


class World:
    def __init__(self):
        engine = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
        Base.metadata.create_all(engine)
        self.db = sessionmaker(bind=engine)()
        self.me = User(email="s@x", name="Kavya", password_hash="-", role="student")
        self.db.add(self.me); self.db.flush()
        self.books = {}
        for title, status in (("Science Standard 8", "live"), ("Maths Standard 8", "live"), ("Not mine", "live"), ("Withdrawn", "in_review")):
            b = Book(title=title, subject="x", board="TN", grade="8", status=status, content_key="k-" + title)
            self.db.add(b); self.db.flush(); self.books[title] = b
            if title != "Not mine":
                self.db.add(Purchase(user_id=self.me.id, book_id=b.id, status="paid"))
        self.db.commit()
        app.dependency_overrides[get_db] = lambda: self.db
        app.dependency_overrides[current_user] = lambda: self.me
        self.http = TestClient(app)

    def close(self):
        app.dependency_overrides.clear()

    def read(self, title, hours_ago, chapter):
        self.db.add(StudentProgress(user_id=self.me.id, book_id=self.books[title].id, sections=[], position={"chapter": chapter, "section": "x"},
                                    last_read=now() - timedelta(hours=hours_ago)))
        self.db.commit()

    def status(self):
        r = self.http.get("/api/student/study/due"); assert r.status_code == 200, r.text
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
def test_nothing_read_yet(w):
    s = w.status()
    assert s == {"due": 0, "reading": None, "streak": 0, "stars": 0, "videos": True}, s


@world
def test_the_book_is_the_last_one_read_that_the_student_can_still_open(w):
    w.read("Maths Standard 8", hours_ago=5, chapter=2)
    w.read("Science Standard 8", hours_ago=1, chapter=3)
    w.read("Not mine", hours_ago=0, chapter=1)          # read once, no longer theirs
    w.read("Withdrawn", hours_ago=0, chapter=1)         # theirs, but not being served
    s = w.status()["reading"]
    assert s == {"book_id": w.books["Science Standard 8"].id, "title": "Science Standard 8", "unit": 3}, s


@world
def test_streak_counts_days_in_a_row(w):
    for n in (0, 1, 2, 4):                               # a gap on day 3
        w.db.add(StudentDay(user_id=w.me.id, day=(date.today() - timedelta(days=n)).isoformat(), seconds=60))
    w.db.commit()
    assert w.status()["streak"] == 3


@world
def test_stars_are_each_units_best_test_as_the_map_counts_them(w):
    sci, maths, done = w.books["Science Standard 8"].id, w.books["Maths Standard 8"].id, now()
    w.db.add_all([
        ChapterAttempt(user_id=w.me.id, book_id=sci, chapter=1, level="quick", score=6, total=10, finished_at=done),    # 1 star
        ChapterAttempt(user_id=w.me.id, book_id=sci, chapter=1, level="chapter", score=9, total=10, finished_at=done),  # 3: best of unit 1
        ChapterAttempt(user_id=w.me.id, book_id=sci, chapter=2, level="quick", score=7, total=10, finished_at=done),    # 2
        ChapterAttempt(user_id=w.me.id, book_id=maths, chapter=1, level="quick", score=5, total=10, finished_at=done),  # 1, another book
        ChapterAttempt(user_id=w.me.id, book_id=sci, chapter=3, level="daily", score=5, total=5, finished_at=done),     # Daily 5: not a unit test
        ChapterAttempt(user_id=w.me.id, book_id=sci, chapter=4, level="quick", score=10, total=10),                     # not finished
    ])
    w.db.commit()
    assert w.status()["stars"] == 3 + 2 + 1


if __name__ == "__main__":
    tests = [v for k, v in dict(globals()).items() if k.startswith("test_")]
    for t in tests:
        t(); print("ok ", t.__name__)
    print(f"{len(tests)} passed")

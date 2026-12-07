"""The Progress sheet, carried on /api/student/progress (routers/student.progress_page): the range, time studied and
days studied in it, the best streak and when it ended, questions practised in the range, open mistakes by topic, and
each subject's practice pack and next unread unit. Real app over HTTP, throwaway in-memory database.

Run either way, from the repository root or from backend/:
    python backend/tests/test_progress_sheet.py
    python -m pytest backend/tests/test_progress_sheet.py
"""
import os
import sys
from datetime import date, datetime, timedelta

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))   # backend/, so "app" imports

from fastapi.testclient import TestClient                  # noqa: E402
from sqlalchemy import create_engine                       # noqa: E402
from sqlalchemy.orm import sessionmaker                    # noqa: E402
from sqlalchemy.pool import StaticPool                     # noqa: E402

from app import content as C                               # noqa: E402
from app.db import get_db                                  # noqa: E402
from app.main import app                                   # noqa: E402
from app.models import (Base, Book, Mistake, MockAttempt, Purchase, Question, QuestionPaper, QuestionProgress,   # noqa: E402
                        StudentDay, StudentProgress, User)
from app.security import current_user                      # noqa: E402

CHAPTERS = [{"number": 1, "title": "Cells", "sections": [{"id": "c1-s1.1", "number": "1.1", "title": "Cell"}]},
            {"number": 2, "title": "Tissues", "sections": [{"id": "c2-s2.1", "number": "2.1", "title": "Plant tissue"}]}]


class World:
    def __init__(self):
        engine = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
        Base.metadata.create_all(engine)
        self.db = sessionmaker(bind=engine)()
        self.me = User(email="s@x", name="Kavya", password_hash="-", role="student")
        self.db.add(self.me); self.db.flush()
        self.text = Book(title="Biology 9", subject="Biology", board="TN", grade="9", status="live", content_key="k-bio")
        self.pack = Book(title="NTSE pack", subject="", board="TN", grade="9", status="live", content_key="k-ntse", track="exam")
        self.db.add_all([self.text, self.pack]); self.db.flush()
        for b in (self.text, self.pack):
            self.db.add(Purchase(user_id=self.me.id, book_id=b.id, status="paid"))
        self.paper = QuestionPaper(book_id=self.pack.id, year=2024, title="2024")
        self.db.add(self.paper); self.db.commit()
        self._load_ro = C.load_ro
        C.load_ro = lambda book, key=None: {"chapters": CHAPTERS}
        app.dependency_overrides[get_db] = lambda: self.db
        app.dependency_overrides[current_user] = lambda: self.me
        self.http = TestClient(app)
        self.n = 0

    def close(self):
        C.load_ro = self._load_ro
        app.dependency_overrides.clear()

    def studied(self, days_ago, minutes):
        self.db.add(StudentDay(user_id=self.me.id, day=(date.today() - timedelta(days=days_ago)).isoformat(), seconds=minutes * 60)); self.db.commit()

    def answer(self, section, right, days_ago=0, linked=False):
        self.n += 1
        q = Question(paper_id=self.paper.id, number=str(self.n), section=section, text="q", chapter_ref={"book_id": self.text.id, "chapter": 1} if linked else {})
        self.db.add(q); self.db.flush()
        self.db.add(QuestionProgress(user_id=self.me.id, question_id=q.id, book_id=self.pack.id, status="correct" if right else "wrong", tries=1,
                                     updated=datetime.utcnow() - timedelta(days=days_ago)))
        self.db.commit()

    def get(self, **params):
        r = self.http.get("/api/student/progress", params=params); assert r.status_code == 200, r.text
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
def test_the_range_sets_the_window(w):
    w.studied(0, 30); w.studied(40, 60); w.studied(200, 90)
    for rng, n, minutes, days in (("30d", 30, 30, 1), ("12w", 84, 90, 2), ("year", 364, 180, 3)):
        p = w.get(range=rng)
        assert p["range"] == rng and len(p["days"]) == n and p["days"][-1]["day"] == date.today().isoformat(), rng
        assert (p["studied_minutes"], p["study_days"]) == (minutes, days), (rng, p["studied_minutes"], p["study_days"])
    assert w.get(range="nonsense")["range"] == "12w"


@world
def test_best_streak_and_when_it_ended(w):
    for k in (2, 1, 0):          # the current run: 3 days
        w.studied(k, 10)
    for k in range(30, 35):      # an older run of 5, ending 30 days ago
        w.studied(k, 10)
    p = w.get()
    assert p["streak"] == 3
    assert p["best_streak"] == {"days": 5, "ended": (date.today() - timedelta(days=30)).isoformat()}, p["best_streak"]


@world
def test_no_study_no_streak(w):
    p = w.get()
    assert p["best_streak"] == {"days": 0, "ended": None} and p["studied_minutes"] == 0 and p["study_days"] == 0


@world
def test_questions_practised_in_the_range_by_their_latest_answer(w):
    w.answer("Biology", True, 1); w.answer("Biology", False, 2); w.answer("Mathematics", True, 50)
    p = w.get(range="30d")
    assert (p["practised_in_range"], p["correct_in_range"]) == (2, 1)
    assert (p["practised"], p["correct"]) == (3, 2)   # all of them, as before
    assert w.get(range="12w")["practised_in_range"] == 3


@world
def test_subjects_carry_their_pack_and_next_unread_unit(w):
    w.answer("Biology", True, linked=True); w.answer("Biology", True, linked=True); w.answer("Mathematics", False)
    w.db.add(StudentProgress(user_id=w.me.id, book_id=w.text.id, sections=["c1-s1.1"], position={})); w.db.commit()
    subj = {s["subject"]: s for s in w.get()["subjects"]}
    assert subj["Biology"]["book_id"] == w.pack.id and subj["Biology"]["accuracy"] == 100
    assert subj["Biology"]["next_unit"] == {"book_id": w.text.id, "book": "Biology 9", "chapter": 2, "title": "Tissues"}
    assert subj["Mathematics"]["next_unit"] is None   # no textbook linked: nothing to point at


@world
def test_open_mistakes_and_their_commonest_topic(w):
    for topic, status in (("Distance and displacement", "open"), ("Distance and displacement", "open"), ("Speed", "open"), ("Speed", "cleared")):
        w.db.add(Mistake(user_id=w.me.id, qsource="chapter", question_id=1, topic=topic, status=status))
    w.db.commit()
    assert w.get()["mistakes"] == {"open": 3, "top_topic": "Distance and displacement", "top_count": 2}


@world
def test_tests_taken_in_the_range(w):
    for ago in (3, 60):
        w.db.add(MockAttempt(user_id=w.me.id, book_id=w.pack.id, score=5, total=10, submitted_at=datetime.utcnow() - timedelta(days=ago)))
    w.db.commit()
    assert w.get(range="30d")["tests_in_range"] == 1 and w.get(range="12w")["tests_in_range"] == 2
    assert len(w.get(range="30d")["tests"]) == 2   # the list of recent tests is not cut by the range


if __name__ == "__main__":
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for t in tests:
        t(); print("PASS", t.__name__)

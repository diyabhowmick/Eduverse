"""Student avatars (avatars.py and the profile endpoint), through the real app over HTTP, on a throwaway in-memory
database. The book a unit is read from is stood in for, so no book files are needed.

Run either way, from the repository root or from backend/:
    python backend/tests/test_avatars.py
    python -m pytest backend/tests/test_avatars.py
"""
import os
import re
import sys
from datetime import date, timedelta

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))   # backend/, so "app" imports

from fastapi.testclient import TestClient                  # noqa: E402
from sqlalchemy import create_engine                       # noqa: E402
from sqlalchemy.orm import sessionmaker                    # noqa: E402
from sqlalchemy.pool import StaticPool                     # noqa: E402

from app import avatars as A                               # noqa: E402
from app.db import get_db                                  # noqa: E402
from app.main import app                                   # noqa: E402
from app.models import Base, ChapterAttempt, StudentDay, StudentProgress, User, now   # noqa: E402
from app.security import current_user                      # noqa: E402

CATALOGUE_JSX = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "frontend", "src", "avatars.jsx")
CHAPTERS = [{"number": 1, "sections": [{"id": "intro", "number": ""}, {"id": "1.1", "number": "1.1"}, {"id": "1.2", "number": "1.2"}]},
            {"number": 2, "sections": [{"id": "2.1", "number": "2.1"}]}]


class World:
    def __init__(self):
        engine = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
        Base.metadata.create_all(engine)
        self.db = sessionmaker(bind=engine)()
        self.me = User(email="s@x", name="Kavya", password_hash="-", role="student")
        self.db.add(self.me); self.db.commit()
        self._real = A._chapters_of
        A._chapters_of = lambda db, book_id: CHAPTERS
        app.dependency_overrides[get_db] = lambda: self.db
        app.dependency_overrides[current_user] = lambda: self.me
        self.http = TestClient(app)

    def close(self):
        A._chapters_of = self._real
        app.dependency_overrides.clear()

    def mine(self):
        r = self.http.get("/api/student/avatars"); assert r.status_code == 200, r.text
        return r.json()

    def choose(self, avatar_id):
        return self.http.put("/api/student/profile", json={"avatar": avatar_id})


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
def test_default_when_never_chosen(w):
    got = w.mine()
    assert got["chosen"] is None and got["avatar"] == A.default_for(w.me) and got["avatar"] in A.FREE
    assert sorted(got["unlocked"]) == sorted(A.FREE)
    assert not any(r["earned"] for r in got["rules"].values())


@world
def test_free_avatar_saves(w):
    r = w.choose("a07"); assert r.status_code == 200, r.text
    assert r.json()["avatar"] == "a07"
    w.db.refresh(w.me); assert w.me.profile["avatar"] == "a07"
    assert w.mine()["avatar"] == "a07"


@world
def test_locked_avatar_refused(w):
    r = w.choose("e05")
    assert r.status_code == 403 and "seven days in a row" in r.json()["detail"]
    w.db.refresh(w.me); assert "avatar" not in (w.me.profile or {})


@world
def test_unknown_avatar_refused(w):
    for bad in ("zz9", "", "A01"):
        assert w.choose(bad).status_code == 422, bad
    w.db.refresh(w.me); assert "avatar" not in (w.me.profile or {})


@world
def test_unit_rule(w):
    w.db.add(StudentProgress(user_id=w.me.id, book_id=1, sections=["1.1"])); w.db.commit()
    assert "unit" not in A.earned(w.db, w.me)                     # one of two numbered sections is not a unit
    w.db.get(StudentProgress, (w.me.id, 1)).sections = ["1.1", "1.2"]; w.db.commit()   # front matter not needed
    got = w.mine()
    assert got["rules"]["unit"]["earned"] and {"e01", "e02", "e03", "e04"} <= set(got["unlocked"])
    assert not {"e05", "e08"} & set(got["unlocked"])
    assert w.choose("e02").status_code == 200


@world
def test_streak_rule(w):
    today = date.today()
    for n in range(6):
        w.db.add(StudentDay(user_id=w.me.id, day=(today - timedelta(days=n)).isoformat(), seconds=60))
    w.db.commit()
    assert "streak7" not in A.earned(w.db, w.me)                  # six days
    w.db.add(StudentDay(user_id=w.me.id, day=(today - timedelta(days=6)).isoformat(), seconds=60)); w.db.commit()
    assert w.mine()["rules"]["streak7"]["earned"]
    assert w.choose("e06").status_code == 200
    # the streak breaks: what was earned is kept, and so is the picture
    w.db.query(StudentDay).delete(); w.db.commit()
    got = w.mine()
    assert got["rules"]["streak7"]["earned"] and got["avatar"] == "e06"


@world
def test_stars_rule(w):
    done = now()
    w.db.add_all([ChapterAttempt(user_id=w.me.id, book_id=1, chapter=1, level="chapter", score=8, total=10, finished_at=done),   # two stars
                  ChapterAttempt(user_id=w.me.id, book_id=1, chapter=1, level="daily", score=5, total=5, finished_at=done),     # Daily 5
                  ChapterAttempt(user_id=w.me.id, book_id=1, chapter=2, level="chapter", score=10, total=10)])                  # not finished
    w.db.commit()
    assert "stars3" not in A.earned(w.db, w.me)
    w.db.add(ChapterAttempt(user_id=w.me.id, book_id=1, chapter=2, level="quick", score=9, total=10, finished_at=done)); w.db.commit()
    got = w.mine()
    assert got["rules"]["stars3"]["earned"] and {"e08", "e09", "e10"} <= set(got["unlocked"])
    assert not got["rules"]["unit"]["earned"]


@world
def test_choice_no_longer_in_catalogue_falls_back(w):
    w.me.profile = {"avatar": "gone"}; w.db.commit()
    assert w.mine()["avatar"] == A.default_for(w.me)


@world
def test_each_rule_says_how_far_the_student_is(w):
    rules = w.mine()["rules"]
    assert {k: (r["value"], r["target"], r["kind"], r["earned"]) for k, r in rules.items()} ==         {"unit": (0, 0, "count", False), "streak7": (0, 7, "count", False), "stars3": (0, 3, "best", False)}
    w.db.add(StudentDay(user_id=w.me.id, day=date.today().isoformat(), seconds=60))            # read today: a 1-day streak
    w.db.add(StudentProgress(user_id=w.me.id, book_id=1, sections=["1.1"]))                     # half of unit 1
    w.db.add(ChapterAttempt(user_id=w.me.id, book_id=1, chapter=1, level="quick", score=7, total=10, finished_at=now()))   # two stars
    w.db.commit()
    rules = w.mine()["rules"]
    assert (rules["streak7"]["value"], rules["streak7"]["target"]) == (1, 7)                    # "1 of 7"
    assert (rules["unit"]["value"], rules["unit"]["target"]) == (1, 2)                          # the closest unit, 1 of its 2
    assert (rules["stars3"]["value"], rules["stars3"]["kind"]) == (2, "best")                   # "best so far 2"
    # a rule met once stays earned after the streak breaks; the figure shows where the student is now
    for n in range(1, 7):
        w.db.add(StudentDay(user_id=w.me.id, day=(date.today() - timedelta(days=n)).isoformat(), seconds=60))
    w.db.commit()
    assert w.mine()["rules"]["streak7"]["earned"]
    w.db.query(StudentDay).delete(); w.db.commit()
    r = w.mine()["rules"]["streak7"]
    assert r["earned"] and r["value"] == 0


def test_frontend_catalogue_matches():
    """avatars.jsx draws the pictures and the server decides unlocks: both must name the same ids and rules."""
    src = open(CATALOGUE_JSX, encoding="utf-8").read()
    rows = re.findall(r"\{ id: '(\w+)', Svg: (\w+), unlock: (null|'(\w+)') \}", src)
    assert {i: (rule or None) for i, _, _, rule in rows} == A.CATALOGUE
    assert all(svg == i.upper() for i, svg, _, _ in rows)          # one component per id
    assert set(re.findall(r"export function ([AE]\d\d)\(\)", src)) == {i.upper() for i in A.CATALOGUE}
    assert len(A.FREE) == 30 and len(A.EARNED) == 10 and set(A.EARNED.values()) == set(A.RULES)


if __name__ == "__main__":
    tests = [v for k, v in dict(globals()).items() if k.startswith("test_")]
    for t in tests:
        t(); print("ok ", t.__name__)
    print(f"{len(tests)} passed")

"""The Notebook's rail, carried on /api/student/study/notes (routers/study.list_notes): the date window, the topic
counts with their titles, the per-book and per-kind counts, and how many notes have never been made into a revision
card. Real app over HTTP, throwaway in-memory database.

Run either way, from the repository root or from backend/:
    python backend/tests/test_notebook_rail.py
    python -m pytest backend/tests/test_notebook_rail.py
"""
import os
import sys
from datetime import datetime, timedelta

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))   # backend/, so "app" imports

from fastapi.testclient import TestClient                  # noqa: E402
from sqlalchemy import create_engine                       # noqa: E402
from sqlalchemy.orm import sessionmaker                    # noqa: E402
from sqlalchemy.pool import StaticPool                     # noqa: E402

from app import content as C                               # noqa: E402
from app.db import get_db                                  # noqa: E402
from app.main import app                                   # noqa: E402
from app.models import Base, Book, Note, Purchase, SavedExplanation, User   # noqa: E402
from app.security import current_user                      # noqa: E402

CHAPTERS = [{"number": 2, "title": "Motion", "sections": [{"id": "c2-intro", "number": "", "title": "Introduction"},
                                                         {"id": "c2-s2.3", "number": "2.3", "title": "Distance and displacement"}]}]


class World:
    def __init__(self):
        engine = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
        Base.metadata.create_all(engine)
        self.db = sessionmaker(bind=engine)()
        self.me = User(email="s@x", name="Kavya", password_hash="-", role="student")
        self.other = User(email="o@x", name="Other", password_hash="-", role="student")
        self.db.add_all([self.me, self.other]); self.db.flush()
        self.book = Book(title="Science", subject="x", board="TN", grade="9", status="live", content_key="k-sci")
        self.db.add(self.book); self.db.flush()
        self.db.add(Purchase(user_id=self.me.id, book_id=self.book.id, status="paid")); self.db.commit()
        self._load_ro = C.load_ro
        C.load_ro = lambda book, key=None: {"chapters": CHAPTERS}
        app.dependency_overrides[get_db] = lambda: self.db
        app.dependency_overrides[current_user] = lambda: self.me
        self.http = TestClient(app)

    def close(self):
        C.load_ro = self._load_ro
        app.dependency_overrides.clear()

    def note(self, days_ago, kind="note", section="c2-s2.3", chapter=2, tags=(), user=None):
        n = Note(user_id=(user or self.me).id, kind=kind, book_id=self.book.id, chapter=chapter, section=section, body="b", quote="q",
                 tags=list(tags), created_at=datetime.utcnow() - timedelta(days=days_ago))
        self.db.add(n); self.db.commit()
        return n

    def get(self, path, **params):
        r = self.http.get(path, params=params); assert r.status_code == 200, r.text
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


IST = timedelta(hours=5, minutes=30)


def ist_today():
    return (datetime.utcnow() + IST).date()


def day(days_ago):
    return (ist_today() - timedelta(days=days_ago)).isoformat()


@world
def test_dates_filter_the_notes_and_the_counts(w):
    w.note(1); w.note(10, kind="highlight"); w.note(40, kind="voice")
    r = w.get("/api/student/study/notes", since=day(7))
    assert len(r["notes"]) == 1 and r["kinds"] == {"note": 1, "highlight": 0, "voice": 0}, r["kinds"]
    r = w.get("/api/student/study/notes", since=day(30), until=day(5))
    assert [n["kind"] for n in r["notes"]] == ["highlight"] and r["books"][0]["count"] == 1, r
    assert w.http.get("/api/student/study/notes", params={"since": "1 Sep"}).status_code == 422


@world
def test_until_includes_the_whole_day(w):
    w.note(0)
    assert len(w.get("/api/student/study/notes", until=day(0))["notes"]) == 1


@world
def test_a_note_saved_at_half_past_midnight_in_india_is_today(w):
    # 00:30 IST today is 19:00 UTC yesterday: by UTC days it is yesterday's note, for the student it is today's
    n = w.note(0)
    n.created_at = datetime.combine(ist_today(), datetime.min.time()) + timedelta(minutes=30) - IST
    w.db.commit()
    assert len(w.get("/api/student/study/notes", since=day(0), until=day(0))["notes"]) == 1
    assert len(w.get("/api/student/study/notes", until=day(1))["notes"]) == 0
    # and 23:30 IST the day before is still yesterday's
    n.created_at -= timedelta(hours=1); w.db.commit()
    assert len(w.get("/api/student/study/notes", since=day(0))["notes"]) == 0
    assert len(w.get("/api/student/study/notes", until=day(1))["notes"]) == 1


@world
def test_topics_carry_titles_and_counts(w):
    w.note(1); w.note(2); w.note(3, section="c2-intro"); w.note(3, section="", chapter=2)
    w.note(1, user=w.other)   # someone else's note counts for nobody here
    topics = w.get("/api/student/study/notes")["topics"]
    got = [(t["title"], t["count"], t["section"]) for t in topics]
    assert got == [("2.3 Distance and displacement", 2, "c2-s2.3"), ("Motion", 1, ""), ("Motion: Introduction", 1, "c2-intro")], got


@world
def test_a_topic_filters_by_its_section_and_no_section_means_none(w):
    w.note(1); w.note(2, section="c2-intro"); w.note(3, section="")
    r = w.get("/api/student/study/notes", book_id=w.book.id, chapter=2, section="")
    assert len(r["notes"]) == 1 and r["notes"][0]["section"] == "", r["notes"]
    r = w.get("/api/student/study/notes", book_id=w.book.id, chapter=2, section="c2-s2.3")
    assert len(r["notes"]) == 1
    assert len(w.get("/api/student/study/notes")["notes"]) == 3


@world
def test_counts_ignore_the_kind_picked(w):
    w.note(1); w.note(1, kind="highlight")
    r = w.get("/api/student/study/notes", kind="highlight")
    assert len(r["notes"]) == 1 and r["kinds"] == {"note": 1, "highlight": 1, "voice": 0}


@world
def test_never_made_into_a_card(w):
    a = w.note(1); w.note(2, tags=["exam"]); w.note(3, tags=["exam"])
    r = w.get("/api/student/study/notes")
    assert r["uncarded"] == 3 and not any(n["carded"] for n in r["notes"])
    assert w.http.post("/api/student/study/cards/from-note", json={"note_id": a.id}).status_code == 200
    r = w.get("/api/student/study/notes")
    assert r["uncarded"] == 2 and [n["carded"] for n in r["notes"]] == [True, False, False]
    assert w.get("/api/student/study/notes", tag="exam")["uncarded"] == 2


@world
def test_saved_explanations_take_the_same_dates(w):
    for ago in (1, 20):
        w.db.add(SavedExplanation(user_id=w.me.id, explanation_id=0, book_id=w.book.id, chapter=2, path=[],
                                  created_at=datetime.utcnow() - timedelta(days=ago)))
    w.db.commit()
    assert len(w.get("/api/student/study/saved", since=day(7))) == 1
    assert len(w.get("/api/student/study/saved")) == 2


@world
def test_the_readers_chapter_panel_loads(w):
    # chapter_view called list_saved(book_id, chapter, db, me) by position; once list_saved took since and until, the
    # session landed in since and the reader's Notes, Saved and Mistakes tabs got a 500, so they stayed empty.
    w.note(0, section="c2-s2.3"); w.note(0, kind="highlight", section="c2-s2.3")
    w.db.add(SavedExplanation(user_id=w.me.id, explanation_id=0, book_id=w.book.id, chapter=2, path=[], created_at=datetime.utcnow())); w.db.commit()
    d = w.get("/api/student/study/chapter", book_id=w.book.id, chapter=2)
    assert sorted(n["kind"] for n in d["notes"]) == ["highlight", "note"] and len(d["saved"]) == 1 and d["mistakes"] == []


if __name__ == "__main__":
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for t in tests:
        t(); print("PASS", t.__name__)

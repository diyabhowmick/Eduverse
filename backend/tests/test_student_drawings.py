"""What a student can see of the drawings (routers/student.py, explanation_drawing): nothing with drawings_to_students
off, and with it on only a drawing a reviewer approved. A pending, rejected or skipped one is unreachable from the
student side, and so is a drawing for a book the student does not read. No model, no AI; a stand-in SVG.

Run either way, from the repository root or from backend/:
    python backend/tests/test_student_drawings.py
    python -m pytest backend/tests/test_student_drawings.py
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))   # backend/, so "app" imports

from fastapi.testclient import TestClient                  # noqa: E402
from sqlalchemy import create_engine                       # noqa: E402
from sqlalchemy.orm import sessionmaker                    # noqa: E402
from sqlalchemy.pool import StaticPool                     # noqa: E402

from app.db import get_db                                  # noqa: E402
from app.main import app                                   # noqa: E402
from app.models import Base, Book, Drawing, Explanation, Purchase, Setting, User   # noqa: E402
from app.security import current_user                      # noqa: E402

SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><line x1="0" y1="0" x2="10" y2="10"/></svg>'


class World:
    def __init__(self, on=True):
        engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
        Base.metadata.create_all(engine)
        self.db = sessionmaker(bind=engine)()
        self.db.add(Setting(key="features", value={"drawings_to_students": on}))
        self.mine = Book(title="Science 9", subject="Science", board="TN", grade="9", status="live", content_key="books/1/v1", live_key="books/1/v1", track="textbook")
        self.theirs = Book(title="Science 10", subject="Science", board="TN", grade="10", status="live", content_key="books/2/v1", live_key="books/2/v1", track="textbook")
        self.db.add_all([self.mine, self.theirs]); self.db.flush()
        self.me = User(email="s@x", name="S", password_hash="-", role="student")
        self.db.add(self.me); self.db.flush()
        self.db.add(Purchase(user_id=self.me.id, book_id=self.mine.id, status="paid"))
        self.exp = {}
        for b in (self.mine, self.theirs):
            e = Explanation(scope="book", anchor=f"{b.id}:k2-displacement", book_id=b.id, term="displacement", text="...", status="final")
            self.db.add(e); self.db.flush(); self.exp[b.id] = e
        self.db.commit()
        app.dependency_overrides[get_db] = lambda: self.db
        app.dependency_overrides[current_user] = lambda: self.me
        self.http = TestClient(app)

    def close(self):
        app.dependency_overrides.clear()

    def draw(self, book, status, svg=SVG):
        d = Drawing(explanation_id=self.exp[book.id].id, term="displacement", script="{}", svg=svg, width=10, height=10, status=status,
                    source="authored", model="")
        self.db.add(d); self.db.commit()
        return d

    def get(self, book):
        return self.http.get(f"/api/student/explanations/{self.exp[book.id].id}/drawing")


def world(**kw):
    def wrap(fn):
        def run():
            w = World(**kw)
            try:
                fn(w)
            finally:
                w.close()
        run.__name__ = fn.__name__
        return run
    return wrap


@world()
def test_a_pending_rejected_or_skipped_drawing_is_unreachable(w):
    for status in ("pending", "rejected", "skipped"):
        w.draw(w.mine, status, svg=f"<svg>{status}</svg>")
    r = w.get(w.mine)
    assert r.status_code == 200 and r.json() == {"drawing": None}, r.text
    assert "pending" not in r.text and "rejected" not in r.text and "skipped" not in r.text


@world()
def test_an_approved_drawing_is_sent(w):
    w.draw(w.mine, "pending", svg="<svg>pending</svg>")
    d = w.draw(w.mine, "approved")
    r = w.get(w.mine).json()["drawing"]
    assert r == {"id": d.id, "svg": SVG, "width": 10, "height": 10}


@world()
def test_not_for_a_book_the_student_does_not_read(w):
    w.draw(w.theirs, "approved")
    assert w.get(w.theirs).status_code == 403


@world(on=False)
def test_off_means_nothing(w):
    w.draw(w.mine, "approved")
    assert w.get(w.mine).status_code == 404


if __name__ == "__main__":
    tests = [v for k, v in dict(globals()).items() if k.startswith("test_")]
    for t in tests:
        t(); print("PASS", t.__name__)
    print(f"SUMMARY {len(tests)} of {len(tests)} passed")

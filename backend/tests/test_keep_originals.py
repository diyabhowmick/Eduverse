"""Keep all originals (routers/review.py, keep_originals): only pictures still waiting for a choice change, a choice a
reviewer already made stays as it is in either direction, the page version touches one page only, every picture can
still be switched to the new one afterwards, and a book that is not in review refuses.

A two-page book with six figures, one of them inside a box, in a throwaway SQLite file and an in-memory store. No AI.

Run either way, from the repository root or from backend/:
    python backend/tests/test_keep_originals.py
    python -m pytest backend/tests/test_keep_originals.py
"""
import json
import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))   # backend/, so "app" imports

from fastapi.testclient import TestClient                  # noqa: E402
from sqlalchemy import create_engine                       # noqa: E402
from sqlalchemy.orm import sessionmaker                    # noqa: E402

from app import content as C                               # noqa: E402
from app.db import get_db                                  # noqa: E402
from app.main import app                                   # noqa: E402
from app.models import AuditLog, Base, Book, ReviewPage, User   # noqa: E402
from app.security import current_user                      # noqa: E402


def fig(i, page, choice=None):
    """choice None: M2 made nothing. Otherwise a generated picture with that choice."""
    orig = f"images/p{page}_f{i}.png"
    b = {"type": "figure", "id": f"f{i}", "page": page, "number": f"1.{i}", "caption": "", "image": orig}
    if choice is None:
        b["m2"] = {"original": orig, "choice": "pending", "status": "skipped", "image": ""}
    else:
        new = f"images/m2/p{page}_f{i}_v1.svg"
        b["m2"] = {"original": orig, "choice": choice, "status": "generated", "method": "svg", "image": new}
        if choice == "generated":
            b["image"] = new
    return b


def book_data():
    return {"book": {}, "toc": [], "chapters": [{"number": 1, "title": "Measurement", "keywords": [], "sections": [],
            "blocks": [fig(1, 1, "pending"), fig(2, 1, "pending"), fig(3, 1, "generated"),
                       {"type": "box", "id": "x1", "page": 2, "children": [fig(4, 2, "pending")]},
                       fig(5, 2, "original"), fig(6, 2)]}]}


class Store(dict):
    def get(self, k):
        if k not in self:
            raise FileNotFoundError(k)
        return self[k]

    def put(self, k, v):
        self[k] = v


class World:
    def __init__(self, status="in_review"):
        fd, path = tempfile.mkstemp(suffix=".db"); os.close(fd)
        engine = create_engine(f"sqlite:///{path}", connect_args={"check_same_thread": False})
        Base.metadata.create_all(engine)
        self.db = sessionmaker(bind=engine)()
        self.store = Store()
        self._store = C._store
        C._store = lambda: self.store
        key = "books/1/v1"
        self.book = Book(title="Science 9", subject="Science", board="State", grade="9", status=status, content_key=key,
                         live_key=key if status == "live" else "")
        self.db.add(self.book); self.db.flush()
        self.store.put(f"{key}/book.json", json.dumps(book_data()).encode())
        self.db.add_all([ReviewPage(book_id=self.book.id, page=1), ReviewPage(book_id=self.book.id, page=2)])
        self.who = User(email="reviewer@x", name="Reviewer", password_hash="-", role="reviewer")
        self.db.add(self.who); self.db.commit()
        app.dependency_overrides[get_db] = lambda: self.db
        app.dependency_overrides[current_user] = lambda: self.who
        self.http = TestClient(app)

    def close(self):
        C._store = self._store
        app.dependency_overrides.clear()

    def figs(self):
        out = {}

        def walk(bs):
            for b in bs:
                if b["type"] == "figure":
                    out[b["id"]] = b
                walk(b.get("children") or [])
        walk(json.loads(self.store.get("books/1/v1/book.json"))["chapters"][0]["blocks"])
        return out

    def choices(self):
        return {k: (b["m2"]["choice"], b["image"]) for k, b in self.figs().items()}

    def keep(self, page=None):
        return self.http.post("/api/review/books/1/figures/keep-originals", json={"page": page})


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


ORIG = {i: f"images/p{p}_f{i}.png" for i, p in ((1, 1), (2, 1), (3, 1), (4, 2), (5, 2), (6, 2))}


@world()
def test_book_keeps_only_the_undecided_and_leaves_choices_alone(w):
    before = w.choices()
    assert w.http.get("/api/review/books/1").json()["to_choose"] == 3
    r = w.keep(); assert r.status_code == 200, r.text
    assert r.json() == {"applied": 3, "left": 2, "page": None}
    after = w.choices()
    for i in (1, 2, 4):
        assert after[f"f{i}"] == ("original", ORIG[i]), "undecided: original kept (f4 sits inside a box)"
    assert after["f3"] == before["f3"] == ("generated", "images/m2/p1_f3_v1.svg"), "a chosen redraw stays"
    assert after["f5"] == before["f5"] == ("original", ORIG[5]), "a chosen original stays"
    assert after["f6"] == before["f6"], "no new picture: nothing to choose, so untouched"
    assert w.http.get("/api/review/books/1").json()["to_choose"] == 0
    a = w.db.query(AuditLog).filter(AuditLog.action == "review.keep_originals").one()
    assert a.detail["applied"] == 3 and a.detail["left"] == 2 and sorted(a.detail["blocks"]) == ["f1", "f2", "f4"]
    r = w.keep(); assert r.json() == {"applied": 0, "left": 5, "page": None}, "running it again changes nothing"


@world()
def test_page_touches_one_page_only(w):
    r = w.keep(page=2); assert r.status_code == 200, r.text
    assert r.json() == {"applied": 1, "left": 1, "page": 2}
    c = w.choices()
    assert c["f4"] == ("original", ORIG[4]) and c["f5"] == ("original", ORIG[5])
    assert c["f1"][0] == c["f2"][0] == "pending", "page 1 not touched"
    pages = {p["page"]: p["choose"] for p in w.http.get("/api/review/books/1").json()["pages"]}
    assert pages == {1: 2, 2: 0}


@world()
def test_still_reversible_one_picture_at_a_time(w):
    w.keep()
    r = w.http.post("/api/review/books/1/figures/f1/choice", json={"choice": "generated"}); assert r.status_code == 200, r.text
    assert w.choices()["f1"] == ("generated", "images/m2/p1_f1_v1.svg")
    r = w.http.post("/api/review/books/1/figures/f1/choice", json={"choice": "original"}); assert r.status_code == 200, r.text
    assert w.choices()["f1"] == ("original", ORIG[1])
    assert w.keep().json()["applied"] == 0, "and the bulk action never overrides it afterwards"


@world()
def test_page_can_be_approved_after(w):
    assert w.http.post("/api/review/books/1/pages/1/approve", json={}).status_code == 409, "pictures still to choose"
    w.keep(page=1)
    r = w.http.post("/api/review/books/1/pages/1/approve", json={}); assert r.status_code == 200, r.text


@world(status="live")
def test_a_published_book_refuses(w):
    before = w.choices()
    r = w.keep(); assert r.status_code == 409, r.text
    assert w.choices() == before


@world()
def test_there_is_no_bulk_redraw(w):
    for path in ("/api/review/books/1/figures/use-redraws", "/api/review/books/1/figures/keep-originals"):
        r = w.http.post(path, json={"page": None, "choice": "generated"})
        if path.endswith("keep-originals"):
            assert r.status_code == 200 and all(c != "generated" for k, (c, _) in w.choices().items() if k != "f3")
        else:
            assert r.status_code in (404, 405, 422)


if __name__ == "__main__":
    tests = [v for k, v in dict(globals()).items() if k.startswith("test_")]
    for t in tests:
        t(); print("PASS", t.__name__)

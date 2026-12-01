"""Putting back what the converter removed (routers/reviewtools.py, restore_removed): the restore inserts a figure on
the right page, where it was printed; Remove again takes it away through the ordinary block removal; M1's ledger
balances after both; a published book refuses; an entry with no box offers no restore; and a reviewer whose role has
lost review_books gets 403.

A one-page PDF made here (a logo above a heading and a paragraph), M1's own Ledger class for the ledger, and an
in-memory store. No AI.

Run either way, from the repository root or from backend/:
    python backend/tests/test_restore_removed.py
    python -m pytest backend/tests/test_restore_removed.py
"""
import io
import json
import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))   # backend/, so "app" imports

from fastapi.testclient import TestClient                  # noqa: E402
from sqlalchemy import create_engine                       # noqa: E402
from sqlalchemy.orm import sessionmaker                    # noqa: E402

from app import content as C, m1  # noqa: E402,F401        m1 puts eduverse_book2docx on the path
from app.db import get_db                                  # noqa: E402
from app.main import app                                   # noqa: E402
from app.models import AuditLog, Base, Book, Job, ReviewPage, Setting, User   # noqa: E402
from app.security import current_user                      # noqa: E402
from eduverse_book2docx.ledger import Ledger               # noqa: E402

W, H = 595.0, 842.0
LOGO = [470.0, 20.0, 560.0, 74.0]          # printed above everything else on the page
HEAD = "1.2 Measuring length"
PARA = "Measurement is the base of all scientific studies."


def pdf_bytes():
    import pymupdf
    from PIL import Image
    doc = pymupdf.open(); pg = doc.new_page(width=W, height=H)
    buf = io.BytesIO(); Image.new("RGB", (90, 54), (220, 30, 40)).save(buf, "PNG")
    pg.insert_image(pymupdf.Rect(*LOGO), stream=buf.getvalue())
    pg.insert_text((56, 100), HEAD, fontsize=15); pg.insert_text((56, 130), PARA, fontsize=10.5)
    pg.insert_text((520, 812), "1", fontsize=10)
    out = doc.tobytes(); doc.close(); return out


DATA = {"book": {}, "toc": [], "chapters": [{"number": 1, "title": "Measurement", "keywords": [], "page_start": 1, "page_end": 1,
        "sections": [{"id": "c1-s1.2", "number": "1.2", "title": "Measuring length"}],
        "blocks": [{"type": "heading", "level": 2, "number": "1.2", "text": "Measuring length", "page": 1, "id": "b1", "section": "c1-s1.2"},
                   {"type": "paragraph", "text": PARA, "page": 1, "id": "b2", "section": "c1-s1.2"}]}]}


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
        self.book = Book(title="Science 8", subject="Science", board="State", grade="8", status=status, content_key=key,
                         live_key=key if status == "live" else "", original_key="originals/1/science8.pdf")
        self.db.add(self.book); self.db.flush()
        self.store.put(self.book.original_key, pdf_bytes())
        self.store.put(f"{key}/book.json", json.dumps(DATA).encode())
        self.store.put(f"{key}/ledger.jsonl", b"")
        self.store.put(f"{key}/layout/p0001.json", json.dumps({"n": 1, "w": W, "h": H, "lines": [
            [56.0, 86.0, 210.0, 104.0, HEAD], [56.0, 120.0, 330.0, 132.0, PARA], [520.0, 802.0, 525.0, 814.0, "1", 1]]}).encode())
        led = Ledger(); led.detect(5); led.emit(2)
        led.drop("p001_fig01", 1, "watermark", "same picture on 6 pages", LOGO)       # entry 0: a judgement call, with a box
        led.drop("p001_b009", 1, "furniture_pageno", "1", [520.0, 802.3, 525.0, 814.7])  # entry 1: quiet
        led.drop("p001_fig02", 1, "below_min_area", "fragment", None)                   # entry 2: no box
        assert led.balanced()
        self.store.put("m1/1/1/ledger.jsonl", led.dumps().encode())
        self.db.add(Job(book_id=self.book.id, filename="science8.pdf", storage_key=self.book.original_key, status="done", extras_key="m1/1/1"))
        self.db.add(ReviewPage(book_id=self.book.id, page=1))
        self.users = {r: User(email=f"{r}@x", name=r.title(), password_hash="-", role=r) for r in ("reviewer", "super_admin")}
        self.db.add_all(self.users.values()); self.db.commit()
        self.who = self.users["reviewer"]
        app.dependency_overrides[get_db] = lambda: self.db
        app.dependency_overrides[current_user] = lambda: self.who
        self.http = TestClient(app)

    def close(self):
        C._store = self._store
        app.dependency_overrides.clear()

    def ledger(self):
        return Ledger.loads(self.store.get("m1/1/1/ledger.jsonl").decode())

    def blocks(self):
        return json.loads(self.store.get("books/1/v1/book.json"))["chapters"][0]["blocks"]

    def removed(self):
        r = self.http.get("/api/review/books/1/pages/1"); assert r.status_code == 200, r.text
        return {x["ref"]: x for x in r.json()["removed"]}

    def restore(self, i):
        return self.http.post(f"/api/review/books/1/removed/{i}/restore")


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
def test_restore_inserts_a_figure_where_it_was_printed(w):
    r = w.restore(0); assert r.status_code == 200, r.text
    new = r.json()["id"]
    blocks = w.blocks()
    assert [b["id"] for b in blocks][0] == new, "printed above the heading, so it goes before it"
    fig = blocks[0]
    assert fig["type"] == "figure" and fig["page"] == 1 and fig["section"] == "c1-s1.2"
    assert fig["restored"]["ledger"] == 0 and fig["restored"]["by"] == "reviewer@x"
    assert w.store.get(f"books/1/v1/{fig['image']}")[:4] == b"\x89PNG", "cut from the printed page"
    item = w.removed()["m1:0"]
    assert item["restored"]["block"] == new and item["restored"]["by"] == "reviewer@x"
    assert w.restore(0).status_code == 409, "already back"
    a = w.db.query(AuditLog).filter(AuditLog.action == "review.restore_removed").one()
    assert a.detail["page"] == 1 and a.detail["entry"] == 0 and a.detail["block"] == new


@world()
def test_remove_again_takes_it_away_and_the_ledger_balances_after_both(w):
    before = w.ledger()
    assert before.balanced() and (before.emitted, before.dropped) == (2, 3)
    new = w.restore(0).json()["id"]
    led = w.ledger()
    assert led.balanced() and (led.emitted, led.dropped) == (3, 2) and list(led.restored()) == [0]
    assert json.loads(w.store.get("m1/1/1/ledger.jsonl").decode().splitlines()[0])["_summary"]["balanced"] is True
    r = w.http.delete(f"/api/review/books/1/blocks/{new}"); assert r.status_code == 200, r.text   # the existing removal
    assert new not in [b["id"] for b in w.blocks()]
    led = w.ledger()
    assert led.balanced() and (led.emitted, led.dropped) == (2, 3) and not led.restored()
    assert len(led.entries) == 3, "the drop entries are never rewritten: restore and unrestore are entries of their own"
    assert w.removed()["m1:0"]["restored"] is None
    a = w.db.query(AuditLog).filter(AuditLog.action == "review.remove_block").one()
    assert a.detail["restored_entry"] == 0
    assert w.restore(0).status_code == 200 and w.ledger().balanced(), "and it can be put back again"


@world()
def test_quiet_and_judgement_reasons(w):
    items = w.removed()
    assert items["m1:0"]["quiet"] is False and items["m1:1"]["quiet"] is True
    assert items["m1:0"]["box"] == [round(LOGO[0] / W, 4), round(LOGO[1] / H, 4), round(LOGO[2] / W, 4), round(LOGO[3] / H, 4)]


@world()
def test_an_entry_with_no_box_offers_no_restore(w):
    item = w.removed()["m1:2"]
    assert item["box"] is None and "No position" in item["why_not"]
    r = w.restore(2); assert r.status_code == 422, r.text
    assert len(w.blocks()) == 2 and w.ledger().balanced()


@world(status="live")
def test_a_published_book_refuses(w):
    item = w.removed()["m1:0"]
    assert item["box"] and item["restored"] is None, "shown, with its reason"
    r = w.restore(0); assert r.status_code == 409, r.text
    assert len(w.blocks()) == 2 and not w.ledger().restored()


@world()
def test_a_reviewer_without_review_books_gets_403(w):
    w.db.add(Setting(key="permissions", value={"review_books": ["super_admin"]})); w.db.commit()
    r = w.restore(0); assert r.status_code == 403, r.text
    assert len(w.blocks()) == 2 and not w.ledger().restored()
    w.who = w.users["super_admin"]
    assert w.restore(0).status_code == 200


if __name__ == "__main__":
    tests = [v for k, v in dict(globals()).items() if k.startswith("test_")]
    for t in tests:
        t(); print("PASS", t.__name__)
    print(f"SUMMARY {len(tests)} of {len(tests)} passed")

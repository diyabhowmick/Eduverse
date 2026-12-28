"""M1's extraction check reaches the reviewer (extraction_check.py, routers/review.py, routers/jobs.py).

A book whose own check failed was approved 51 of 51 pages because nobody who reviewed it could see the verdict. Here:
a failed run is shown with its checks and pages, approving a page, approving the rest and publishing all refuse until
somebody acknowledges it with a reason (recorded with who and when, and in the audit log), while rejecting a page and
sending the book back stay open. A passing run and a book with no M1 run behave as before. Books already in review are
backfilled, their pages worked out again from what the run saved.

A two-page book in a throwaway SQLite file and an in-memory store. No AI.

Run either way, from the repository root or from backend/:
    python backend/tests/test_extraction_check.py
    python -m pytest backend/tests/test_extraction_check.py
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
from app import extraction_check as EC                     # noqa: E402
from app.db import get_db                                  # noqa: E402
from app.main import app                                   # noqa: E402
from app.models import AuditLog, Base, Book, ExtractionCheck, Job, ReviewPage, User   # noqa: E402
from app.security import current_user                      # noqa: E402

KEY = "books/1/v1"
FAILED = ["no page issues: expected 0, found 2"]
PAGES = {"1": ["p001_b003 heading with no level"], "2": ["reading order not monotonic"]}


def book_data():
    return {"book": {}, "toc": [], "chapters": [{"number": 1, "title": "Decimals", "keywords": [], "sections": [],
            "blocks": [{"type": "paragraph", "id": "t1", "page": 1, "text": "Add the decimals."},
                       {"type": "paragraph", "id": "t2", "page": 2, "text": "Check the answer."}]}]}


class Store(dict):
    def get(self, k):
        if k not in self:
            raise FileNotFoundError(k)
        return self[k]

    def put(self, k, v):
        self[k] = v


class World:
    def __init__(self, check="failed", status="in_review"):
        fd, path = tempfile.mkstemp(suffix=".db"); os.close(fd)
        engine = create_engine(f"sqlite:///{path}", connect_args={"check_same_thread": False})
        Base.metadata.create_all(engine)
        self.db = sessionmaker(bind=engine)()
        self.store = Store()
        self._store = C._store
        C._store = lambda: self.store
        self.book = Book(title="Maths 7", subject="Maths", board="State", grade="7", status=status, content_key=KEY)
        self.db.add(self.book); self.db.flush()
        self.store.put(f"{KEY}/book.json", json.dumps(book_data()).encode())
        self.db.add_all([ReviewPage(book_id=self.book.id, page=1), ReviewPage(book_id=self.book.id, page=2)])
        self.job = Job(book_id=self.book.id, filename="maths.pdf", storage_key="up/maths.pdf", status="done",
                       kind="book", extras_key="m1/1/1")
        self.db.add(self.job); self.db.flush()
        if check == "failed":
            EC.record(self.db, self.book, self.job.id, False, FAILED, PAGES)
        elif check == "passed":
            EC.record(self.db, self.book, self.job.id, True, [], {})
        self.who = User(email="reviewer@x", name="Reviewer", password_hash="-", role="reviewer")
        self.db.add(self.who); self.db.commit()
        app.dependency_overrides[get_db] = lambda: self.db
        app.dependency_overrides[current_user] = lambda: self.who
        self.http = TestClient(app)

    def close(self):
        C._store = self._store
        app.dependency_overrides.clear()

    def approve(self, page=1):
        return self.http.post(f"/api/review/books/1/pages/{page}/approve", json={})

    def approve_rest(self):
        return self.http.post("/api/review/books/1/approve-all-remaining")

    def publish(self):
        return self.http.post("/api/review/books/1/publish", json={})

    def ack(self, reason):
        return self.http.post("/api/review/books/1/extraction-check/acknowledge", json={"reason": reason})

    def check(self):
        return self.http.get("/api/review/books/1").json()["extraction_check"]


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
def test_a_failed_run_is_shown_to_the_reviewer_in_plain_words(w):
    c = w.check()
    assert c["passed"] is False and c["acknowledged"] is False
    assert c["failures"] == [{"text": "2 problems found on the pages", "raw": FAILED[0]}]
    assert [p["page"] for p in c["pages"]] == [1, 2]
    p1 = c["pages"][0]["problems"][0]
    assert p1["text"] == "A heading may show as plain text", "plain words, no block id"
    assert p1["raw"] == "p001_b003 heading with no level", "the original message is kept"
    assert c["pages"][1]["problems"][0]["text"] == "The reading order may be jumbled"


@world()
def test_approving_waits_for_an_acknowledgement_on_all_three_routes(w):
    for name, call in (("page", w.approve), ("rest", w.approve_rest), ("publish", w.publish)):
        r = call()
        assert r.status_code == 409, (name, r.status_code, r.text)
        assert "extraction check" in r.json()["detail"], (name, r.text)
    assert {r.status for r in w.db.query(ReviewPage)} == {"pending"}, "nothing was approved"


@world()
def test_rejecting_and_sending_back_stay_open(w):
    r = w.http.post("/api/review/books/1/pages/2/reject", json={"comment": "Text is jumbled", "category": "order"})
    assert r.status_code == 200, r.text
    r = w.http.post("/api/review/books/1/send-back", json={"comment": "Extraction check failed"})
    assert r.status_code == 200, r.text
    assert w.db.get(Book, 1).status == "rejected"


@world()
def test_acknowledging_needs_a_reason_and_records_who(w):
    assert w.ack("").status_code == 422
    assert w.ack("   ").status_code == 422
    r = w.ack("Pages 1 and 2 checked against the printed book, both fine")
    assert r.status_code == 200, r.text
    row = w.db.query(ExtractionCheck).one()
    assert row.acknowledged_by_id == w.who.id and row.acknowledged_by == "reviewer@x" and row.acknowledged_at
    assert row.acknowledgement.startswith("Pages 1 and 2 checked")
    a = w.db.query(AuditLog).filter(AuditLog.action == "review.extraction_check_acknowledged").one()
    assert a.detail["reason"].startswith("Pages 1 and 2") and a.detail["pages"] == [1, 2] and a.detail["job"] == w.job.id
    c = w.check()
    assert c["acknowledged"] and c["acknowledged_by"] == "reviewer@x" and c["acknowledgement"].startswith("Pages 1")
    assert w.ack("again").status_code == 409, "acknowledged once"
    assert w.approve(1).status_code == 200, "approving is open now"
    r = w.approve_rest(); assert r.status_code == 200 and r.json()["approved"] == 1, r.text


@world()
def test_a_new_run_needs_a_fresh_acknowledgement(w):
    assert w.ack("Checked, fine").status_code == 200
    again = Job(book_id=1, filename="maths.pdf", storage_key="up/maths.pdf", status="done", kind="book",
                extras_key="m1/1/2")
    w.db.add(again); w.db.flush()
    EC.record(w.db, w.db.get(Book, 1), again.id, False, FAILED, PAGES); w.db.commit()
    assert w.check()["acknowledged"] is False
    assert w.approve().status_code == 409


@world(check="passed")
def test_a_passing_run_changes_nothing(w):
    c = w.check()
    assert c["passed"] is True and c["failures"] == [] and c["pages"] == []
    assert w.approve().status_code == 200
    assert w.ack("nothing to acknowledge").status_code == 404


@world(check=None)
def test_a_book_with_no_m1_run_changes_nothing(w):
    assert w.check() is None
    assert w.approve().status_code == 200


@world(check=None)
def test_the_run_records_its_verdict_from_summary_json(w):
    w.store.put("m1/1/1/summary.json", json.dumps({"passed": False, "failures": FAILED, "page_issues": PAGES}).encode())
    row = EC.record_from_summary(w.db, w.db.get(Job, w.job.id), w.store); w.db.commit()
    assert row.passed is False and row.page_issues == PAGES and row.pages_source == "run" and row.content_key == KEY
    w.store.put("m1/1/1/summary.json", json.dumps({"passed": False, "failures": FAILED}).encode())
    row = EC.record_from_summary(w.db, w.db.get(Job, w.job.id), w.store); w.db.commit()
    assert w.db.query(ExtractionCheck).count() == 1, "the same run is updated, not added twice"
    assert row.pages_source == "none" and row.page_issues == {}


def m1_run_files(store, extras):
    """What an earlier M1 run left behind: a book with a heading that has no level on page 3, its ledger, settings."""
    from app import m1 as _m1                               # noqa: F401  puts M1 on the path
    from eduverse_book2docx.schema import Block as MB, Book as MBook, Page as MP
    from eduverse_book2docx.ledger import Ledger
    bk = MBook(book_id="x", source_file="maths.pdf")
    pg = MP(page=3, width_pt=595, height_pt=842)
    pg.blocks = [MB(id="p003_b001", page=3, type="heading", bbox_pt=[56, 80, 540, 300], text="Decimals")]
    bk.pages = [pg]
    led = Ledger(); led.detect(1); led.emit(1)
    store.put(f"{extras}/book.json", json.dumps(bk.to_dict()).encode())
    store.put(f"{extras}/ledger.jsonl", led.dumps().encode())
    store.put(f"{extras}/m1_settings.json", json.dumps({"offline": True}).encode())
    store.put(f"{extras}/summary.json", json.dumps({"passed": False, "failures": ["no page issues: expected 0, found 1"]}).encode())


@world(check=None)
def test_backfill_gives_a_book_in_review_its_check_with_the_pages(w):
    m1_run_files(w.store, "m1/1/1")
    assert EC.backfill(w.db, w.store) == 1
    row = w.db.query(ExtractionCheck).one()
    assert row.passed is False and row.pages_source == "recomputed" and row.job_id == w.job.id
    assert "3" in row.page_issues and any("heading with no level" in m for m in row.page_issues["3"]), row.page_issues
    assert w.approve().status_code == 409, "the backfilled book is held like a new one"
    assert EC.backfill(w.db, w.store) == 0, "a book that has its check is left alone"


@world(check=None, status="live")
def test_backfill_leaves_published_books_alone(w):
    m1_run_files(w.store, "m1/1/1")
    assert EC.backfill(w.db, w.store) == 0


@world()
def test_the_job_list_tells_the_super_admin_the_check_failed(w):
    w.who.role = "super_admin"; w.db.commit()
    jobs = w.http.get("/api/jobs").json()
    assert [j["check_failed"] for j in jobs if j["id"] == w.job.id] == [True]


if __name__ == "__main__":
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for t in tests:
        t()
        print("ok", t.__name__)
    print(f"{len(tests)} passed")

"""Deleting books and papers, and editing a paper's details (routers/books.py delete_book, routers/exams.py edit_paper and
delete_paper).

A book that was ever published is never deleted, whatever its status says now; nor is one a student or school already
has something tied to, or one being converted. A never-published book goes completely: rows, every storage folder it
had, with the M1 ledger kept under deleted/ with a deleted entry and its counts unchanged, and an audit entry. Super
admin only. A paper students worked on is refused; the last approved paper of a live pack takes the pack off the
marketplace; reopening the last one does too. Editing a paper's year moves it in every list at once, and renames a mock
test already started from it.

A throwaway SQLite file and a throwaway storage folder. No AI.

Run either way, from the repository root or from backend/:
    python backend/tests/test_delete_and_edit.py
    python -m pytest backend/tests/test_delete_and_edit.py
"""
import json
import os
import sys
import tempfile
from datetime import datetime
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))   # backend/, so "app" imports

from fastapi.testclient import TestClient                  # noqa: E402
from sqlalchemy import create_engine, event, text          # noqa: E402
from sqlalchemy.orm import sessionmaker                    # noqa: E402

from app import m1  # noqa: E402,F401                     puts eduverse_book2docx on the path
from app.config import settings                            # noqa: E402
from app.db import get_db                                  # noqa: E402
from app.main import app                                   # noqa: E402
from app.models import (AuditLog, Base, Book, Job, MockAttempt, Question, QuestionPaper, QuestionProgress,  # noqa: E402
                        ReviewPage, StudentProgress, User, ChapterQuestion, ExtractionCheck)
from app.security import current_user                      # noqa: E402
from eduverse_book2docx.ledger import Ledger               # noqa: E402


class World:
    def __init__(self):
        fd, path = tempfile.mkstemp(suffix=".db"); os.close(fd)
        engine = create_engine(f"sqlite:///{path}", connect_args={"check_same_thread": False})
        Base.metadata.create_all(engine)
        self.db = sessionmaker(bind=engine)()
        self.root = Path(tempfile.mkdtemp())
        self._dir = settings.storage_dir
        settings.storage_dir = self.root
        self.users = {r: User(email=f"{r}@x", name=r.title(), password_hash="-", role=r) for r in ("super_admin", "reviewer", "admin", "student")}
        self.db.add_all(self.users.values()); self.db.commit()
        self.who = self.users["super_admin"]
        app.dependency_overrides[get_db] = lambda: self.db
        app.dependency_overrides[current_user] = lambda: self.who
        self.http = TestClient(app)

    def close(self):
        settings.storage_dir = self._dir
        app.dependency_overrides.clear()

    def put(self, key, data=b"x"):
        p = self.root / key; p.parent.mkdir(parents=True, exist_ok=True); p.write_bytes(data)

    def files(self, prefix=""):
        return sorted(str(p.relative_to(self.root)).replace("\\", "/") for p in self.root.rglob("*") if p.is_file()
                      and str(p.relative_to(self.root)).replace("\\", "/").startswith(prefix))

    def book(self, status="in_review", **kw):
        b = Book(title=kw.pop("title", "Science 10"), subject="Science", board="State", grade="10", status=status, **kw)
        self.db.add(b); self.db.flush()
        b.content_key, b.original_key, b.cover_key = f"books/{b.id}/v1", f"originals/{b.id}/sci10.pdf", f"covers/{b.id}/cover.png"
        for k in (f"{b.content_key}/book.json", f"{b.content_key}/images/p1_f1.png", f"{b.content_key}/images/m2/p1_f1_v1.svg",
                  f"{b.content_key}/layout/p0001.webp", b.original_key, b.cover_key):
            self.put(k)
        led = Ledger(); led.detect(10); led.emit(8); led.drop("p1_b9", 1, "furniture_pageno", "1"); led.drop("p2_b3", 2, "watermark", "logo")
        assert led.balanced()
        j = Job(book_id=b.id, filename="sci10.pdf", storage_key=b.original_key, status="done", extras_key=f"m1/{b.id}/1")
        self.db.add(j); self.db.flush()
        self.put(f"m1/{b.id}/1/ledger.jsonl", led.dumps().encode()); self.put(f"m1/{b.id}/1/m1_specs.json")
        self.db.add_all([ReviewPage(book_id=b.id, page=n, status="approved" if n <= 2 else "pending") for n in (1, 2, 3)])
        self.db.add(ChapterQuestion(book_id=b.id, chapter=1, text="What is force?") if hasattr(ChapterQuestion, "chapter") else ChapterQuestion(book_id=b.id))
        self.db.commit()
        return b

    def pack(self, status="live"):
        p = Book(title="TN Class 9 Science Half-Yearly", subject="Science", board="State", grade="9", status=status, track="exam",
                 exam="Half-Yearly", content_type="exam", live_at=datetime.utcnow() if status == "live" else None)
        self.db.add(p); self.db.commit()
        return p

    def paper(self, pack, year, status="approved", session="Half-Yearly"):
        p = QuestionPaper(book_id=pack.id, year=year, session=session, status=status, source_key=f"papers/{pack.id}/{year}.pdf")
        self.db.add(p); self.db.flush()
        self.put(p.source_key)
        q = Question(paper_id=p.id, number="1", text=f"Question from {year}", position=0, figure_key=f"papers/{pack.id}/fig_{year}.png")
        self.db.add(q); self.put(q.figure_key); self.db.commit()
        return p, q

    def audits(self, action):
        return self.db.query(AuditLog).filter(AuditLog.action == action).all()


def world(fn):
    def run():
        w = World()
        try:
            fn(w)
        finally:
            w.close()
    run.__name__ = fn.__name__
    return run


# ---------------- books ----------------
@world
def test_a_published_book_is_refused_and_nothing_is_touched(w):
    b = w.book(status="live", live_at=datetime.utcnow()); b.live_key = b.content_key; w.db.commit()
    before = w.files()
    r = w.http.delete(f"/api/books/{b.id}")
    assert r.status_code == 409, r.text
    assert "has been published, so it cannot be deleted" in r.json()["detail"] and "Retire it" in r.json()["detail"]
    assert w.db.get(Book, b.id) is not None and w.files() == before
    assert w.audits("book.delete_refused")[0].detail["status"] == "live"
    assert w.http.get(f"/api/books/{b.id}/delete-check").json()["deletable"] is False


@world
def test_ever_published_counts_even_when_the_status_says_otherwise(w):
    retired = w.book(status="retired", live_at=datetime.utcnow())
    back = w.book(status="in_review", live_at=datetime.utcnow(), title="Pulled back")          # live once, pulled back
    update = w.book(status="in_review", title="New version"); update.live_key = "books/x/v1"; w.db.commit()   # live version still served
    for b in (retired, back, update):
        r = w.http.delete(f"/api/books/{b.id}"); assert r.status_code == 409, (b.title, r.text)
        assert w.db.get(Book, b.id) is not None


@world
def test_a_never_published_book_goes_completely(w):
    b = w.book(status="in_review"); bid = b.id
    other = w.book(status="in_review", title="Untouched")
    chk = w.http.get(f"/api/books/{bid}/delete-check").json()
    assert chk["deletable"] and chk["pages"] == 3 and chk["approved_pages"] == 2
    r = w.http.delete(f"/api/books/{bid}"); assert r.status_code == 200, r.text
    out = r.json()
    w.db.expire_all()
    assert w.db.get(Book, bid) is None
    assert not w.db.query(ReviewPage).filter(ReviewPage.book_id == bid).count() and not w.db.query(Job).filter(Job.book_id == bid).count()
    for prefix in (f"books/{bid}/", f"originals/{bid}/", f"m1/{bid}/", f"covers/{bid}/"):
        assert not w.files(prefix), prefix
    assert out["files_removed"] == 8 and not out["storage_failed"]
    assert w.files(f"books/{other.id}/") and w.files(f"m1/{other.id}/"), "another book's files stay"
    led = Ledger.loads((w.root / f"deleted/books/{bid}/ledger.jsonl").read_text())
    assert (led.detected, led.emitted, led.dropped) == (10, 8, 2) and led.balanced(), "a delete changes no count"
    e = led.events[-1]
    assert e["deleted"] == bid and e["by"] == "super_admin@x" and e["files_removed"] == 8 and e["dropped"] == 2
    assert json.loads((w.root / f"deleted/books/{bid}/ledger.jsonl").read_text().splitlines()[0])["_summary"]["deleted"]["deleted"] == bid
    a = w.audits("book.delete")[0]
    assert a.target_id == str(bid) and a.detail["approved_pages"] == 2 and a.detail["files_removed"] == 8
    assert w.files() == sorted([*w.files(f"books/{other.id}/"), *w.files(f"covers/{other.id}/"), *w.files(f"m1/{other.id}/"),
                                *w.files(f"originals/{other.id}/"), f"deleted/books/{bid}/ledger.jsonl"])


@world
def test_a_book_with_an_extraction_check_can_be_deleted(w):
    """extraction_checks.job_id references jobs.id: the check rows go with the book, before its jobs. Postgres enforces
    the key; SQLite only with foreign_keys on, so this test turns it on (else it passes with the rows left behind)."""
    eng = w.db.get_bind()
    event.listen(eng, "connect", lambda con, _: con.execute("PRAGMA foreign_keys=ON"))
    eng.dispose()
    assert w.db.execute(text("PRAGMA foreign_keys")).scalar() == 1
    b = w.book(status="in_review"); bid = b.id
    j = w.db.query(Job).filter(Job.book_id == bid).one()
    w.db.add(ExtractionCheck(book_id=bid, job_id=j.id, content_key=b.content_key, passed=False,
                             failures=["no page issues: expected 0, found 3"], page_issues={"9": ["p009_b003 heading with no level"]}))
    w.db.add(ExtractionCheck(book_id=bid, job_id=None, content_key="books/older/v0", passed=True))   # a row with no job
    w.db.commit()
    r = w.http.delete(f"/api/books/{bid}"); assert r.status_code == 200, r.text
    w.db.expire_all()
    assert w.db.get(Book, bid) is None and not w.db.query(Job).filter(Job.book_id == bid).count()
    assert not w.db.query(ExtractionCheck).filter(ExtractionCheck.book_id == bid).count()
    assert r.json()["rows"]["extraction checks"] == 2


@world
def test_files_another_book_points_at_are_never_removed(w):
    live = w.book(status="live", live_at=datetime.utcnow(), title="Science 9"); live.live_key = live.content_key
    copy = w.book(status="in_review", title="Demo copy")       # as in the seed data: a second book on the first one's files
    copy.content_key, copy.original_key = live.content_key, live.original_key
    w.db.commit()
    theirs = w.files(f"books/{live.id}/") + w.files(f"originals/{live.id}/")
    r = w.http.delete(f"/api/books/{copy.id}"); assert r.status_code == 200, r.text
    out = r.json()
    assert w.files(f"books/{live.id}/") + w.files(f"originals/{live.id}/") == theirs, "the live book keeps every file"
    assert f"{live.content_key}/" in out["shared_kept"] and live.original_key in out["shared_kept"]
    assert not w.files(f"books/{copy.id}/") and not w.files(f"m1/{copy.id}/"), "its own folders still go"
    assert out["files_removed"] == 8, "its own eight: four converted, the original, the cover, two of M1's"


@world
def test_student_or_school_rows_block_a_delete_even_if_never_published(w):
    b = w.book(status="processing")
    w.db.add(StudentProgress(user_id=w.users["student"].id, book_id=b.id)); w.db.commit()
    r = w.http.delete(f"/api/books/{b.id}"); assert r.status_code == 409, r.text
    assert "reading progress" in r.json()["detail"] and w.db.get(Book, b.id)


@world
def test_a_book_being_converted_is_refused(w):
    b = w.book(status="processing")
    w.db.add(Job(book_id=b.id, filename="again.pdf", storage_key=b.original_key, status="running")); w.db.commit()
    r = w.http.delete(f"/api/books/{b.id}"); assert r.status_code == 409 and "Stop the job" in r.json()["detail"]


@world
def test_only_a_super_admin(w):
    b = w.book(status="in_review")
    for role in ("reviewer", "admin", "student"):
        w.who = w.users[role]
        assert w.http.delete(f"/api/books/{b.id}").status_code == 403, role
        assert w.http.get(f"/api/books/{b.id}/delete-check").status_code == 403, role
    assert w.db.get(Book, b.id) and w.files(f"books/{b.id}/")


@world
def test_a_pack_with_papers_is_refused(w):
    pk = w.pack(status="upcoming"); w.paper(pk, 2024, status="draft")
    r = w.http.delete(f"/api/books/{pk.id}"); assert r.status_code == 409 and "question papers" in r.json()["detail"]


# ---------------- papers ----------------
@world
def test_edit_a_papers_year_moves_it_everywhere(w):
    pk = w.pack(); old, _ = w.paper(pk, 2024); wrong, _ = w.paper(pk, 2026)
    w.db.add(MockAttempt(user_id=w.users["student"].id, book_id=pk.id, paper_id=wrong.id, title="2026 Half-Yearly")); w.db.commit()
    assert [p["year"] for p in w.http.get(f"/api/exams/{pk.id}/papers").json()["papers"]] == [2026, 2024]
    r = w.http.patch(f"/api/exams/papers/{wrong.id}", json={"year": 2025}); assert r.status_code == 200, r.text
    assert r.json()["changed"] == {"year": 2025} and r.json()["mock_titles"] == 1 and r.json()["title"] == "2025 Half-Yearly"
    assert [p["year"] for p in w.http.get(f"/api/exams/{pk.id}/papers").json()["papers"]] == [2025, 2024]
    w.db.expire_all()
    assert w.db.query(MockAttempt).one().title == "2025 Half-Yearly"
    from app.routers.exams import approved_qs
    assert {p.year for _, p in approved_qs(w.db, pk.id, years=1)} == {2025}, "the year window follows the new year"
    a = w.audits("paper.edit")[0]; assert a.detail["before"] == {"year": 2026} and a.detail["after"] == {"year": 2025}
    assert w.http.patch(f"/api/exams/papers/{wrong.id}", json={"year": 1900}).status_code == 422
    r = w.http.patch(f"/api/exams/papers/{wrong.id}", json={"session": "Half-Yearly", "title": " "}); assert r.json()["changed"] == {}
    w.who = w.users["reviewer"]; assert w.http.patch(f"/api/exams/papers/{wrong.id}", json={"year": 2024}).status_code == 403


@world
def test_delete_a_paper_removes_its_file_and_questions(w):
    pk = w.pack(); keep, _ = w.paper(pk, 2023); p, q = w.paper(pk, 2024, status="draft"); qid = q.id
    c = w.http.get(f"/api/exams/papers/{p.id}/delete-check").json()
    assert c["deletable"] and c["questions"] == 1 and not c["last_approved"]
    r = w.http.delete(f"/api/exams/papers/{p.id}"); assert r.status_code == 200, r.text
    assert r.json()["files_removed"] == 2 and r.json()["pack"] == ""
    assert not w.files(f"papers/{pk.id}/2024") and not w.files(f"papers/{pk.id}/fig_2024") and w.files(f"papers/{pk.id}/2023.pdf")
    w.db.expire_all(); assert w.db.get(Question, qid) is None and w.db.get(Book, pk.id).status == "live"


@world
def test_the_last_approved_paper_takes_the_pack_off_the_marketplace(w):
    pk = w.pack(); p, _ = w.paper(pk, 2025); w.paper(pk, 2024, status="draft")
    assert w.http.get(f"/api/exams/papers/{p.id}/delete-check").json()["last_approved"] is True
    r = w.http.delete(f"/api/exams/papers/{p.id}"); assert r.status_code == 200, r.text
    assert "off the marketplace" in r.json()["pack"]
    w.db.expire_all(); assert w.db.get(Book, pk.id).status == "upcoming"


@world
def test_reopening_the_last_approved_paper_does_the_same(w):
    pk = w.pack(); p, _ = w.paper(pk, 2025)
    r = w.http.post(f"/api/exams/papers/{p.id}/reopen", json={}); assert r.status_code == 200, r.text
    assert "off the marketplace" in r.json()["pack"]
    w.db.expire_all(); assert w.db.get(Book, pk.id).status == "upcoming"


@world
def test_a_paper_students_worked_on_is_refused(w):
    pk = w.pack(); p, q = w.paper(pk, 2025)
    w.db.add(QuestionProgress(user_id=w.users["student"].id, question_id=q.id, book_id=pk.id, status="wrong")); w.db.commit()
    r = w.http.delete(f"/api/exams/papers/{p.id}"); assert r.status_code == 409, r.text
    assert "1 answers" in r.json()["detail"] and "Reopen it" in r.json()["detail"]
    assert w.db.get(QuestionPaper, p.id) and w.files(p.source_key)


# ---------------- the ledger ----------------
def test_a_deleted_entry_reads_back_without_changing_any_count():
    led = Ledger(); led.detect(3); led.emit(1); led.drop("a", 1, "watermark"); led.drop("b", 1, "empty")
    led.restore(0, "new", "r@x", "t")
    led.delete_book(7, "Science 10", "sa@x", "t2", removed=12)
    back = Ledger.loads(led.dumps())
    assert (back.detected, back.emitted, back.dropped) == (3, 2, 1) and back.balanced()
    assert list(back.restored()) == [0] and back.events[-1]["deleted"] == 7 and len(back.entries) == 2


if __name__ == "__main__":
    tests = [v for k, v in dict(globals()).items() if k.startswith("test_")]
    for t in tests:
        t(); print("PASS", t.__name__)

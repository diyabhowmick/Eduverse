"""Demo mode (v69): seeded once, reset only touches the demo people, refused when the switch is off."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import pytest
from types import SimpleNamespace
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool
from app.models import Base, User, School
from app.models_board import Board
from app import demo as D
from app import chapter_tests as T
from app import videos as V


@pytest.fixture
def db(monkeypatch):
    monkeypatch.setenv("EDUVERSE_DEMO", "1")
    e = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    Base.metadata.create_all(e)
    s = sessionmaker(bind=e, autoflush=False, expire_on_commit=False)()
    s.add(User(id=900, email="other@x", name="Other", password_hash="-", role="student")); s.commit()
    return s


def test_seed_is_idempotent_and_makes_the_people(db):
    D.seed_demo(db); D.seed_demo(db)
    assert db.query(School).filter(School.is_demo.is_(True)).count() == 1
    for email, _n, role in D.PEOPLE:
        u = db.query(User).filter_by(email=email).one()
        assert u.role == role
    stu = db.query(User).filter_by(email=D.STUDENT).one()
    assert stu.school_id == D.school(db).id and stu.profile.get("parent_consent_photo")
    assert D.school(db).rules["youtube"]["enabled"] and D.school(db).rules["photo_avatars"]["enabled"]


def test_reset_removes_only_what_demo_people_made(db):
    D.seed_demo(db)
    stu = db.query(User).filter_by(email=D.STUDENT).one()
    db.add(Board(user_id=stu.id, title="made in the demo")); db.add(Board(user_id=900, title="someone else's"))
    stu.profile = {**stu.profile, "avatar": "a20"}; db.commit()
    out = D.reset_demo(db)
    titles = {b.title for b in db.query(Board)}
    assert "made in the demo" not in titles and "someone else's" in titles
    assert db.query(User).filter_by(email=D.STUDENT).one().profile["avatar"] == "a07"   # seeded again
    assert out["seconds"] < 10


def test_only_demo_people_count_as_demo(db, monkeypatch):
    D.seed_demo(db)
    stu = db.query(User).filter_by(email=D.STUDENT).one()
    assert D.is_demo_user(db, stu) and not D.is_demo_user(db, db.get(User, 900))
    monkeypatch.setenv("EDUVERSE_DEMO", "0")
    assert not D.is_demo_user(db, stu)
    from app.routers import demo as R
    with pytest.raises(HTTPException) as e:
        R.demo_or_super(db, stu)
    assert e.value.status_code == 404


def test_wrong_option_reason():
    q = SimpleNamespace(answer="b", option_feedback={"a": "Oxygen goes out, not in."}, options=[{"key": "a", "text": "Oxygen"}, {"key": "b", "text": "Carbon dioxide"}],
                        qtype="mcq", source="", explanation="", figure={}, text="Which gas?")
    assert T.why_wrong(q, "a") == "Oxygen goes out, not in."
    assert T.why_wrong(q, "b") == "" and T.why_wrong(q, "c") == ""
    assert "Oxygen goes out" in T.teach_rules(q, "a", "")


def test_video_link_on_notes_is_cleaned():
    assert V.clean_video({"id": "UPBMG5EYydo", "title": "x" * 300})["title"] == "x" * 200
    assert V.clean_video({"id": "<script>"}) == {}
    assert V.clean_video("nope") == {} and V.clean_video({}) == {}


def test_demo_attaches_to_the_books_first_numbered_chapter_not_chapter_1(db, monkeypatch):
    """Staging's live book has chapters numbered 0, 0, 2 and 5. Everything the demo seeds must land on chapter 2."""
    from app import content as C
    from app.models import Book, ChapterAttempt, ChapterQuestion, Explanation, Note, StudentProgress
    kw = lambda p: [{"term": "Photosynthesis", "id": f"{p}-ps"}, {"term": "Chlorophyll", "id": f"{p}-chl"}]
    secs = lambda p: [{"id": f"{p}-s1", "title": "Parts of a Plant"}, {"id": f"{p}-s2", "title": "Photosynthesis"}]
    content = {"chapters": [{"number": 0, "title": "Preface", "sections": secs("c0a"), "keywords": kw("c0a")},
                            {"number": 0, "title": "How to use this book", "sections": secs("c0b"), "keywords": kw("c0b")},
                            {"number": 2, "title": "Plants", "sections": secs("c2"), "keywords": kw("c2"), "blocks": []},
                            {"number": 5, "title": "Light", "sections": secs("c5"), "keywords": kw("c5")}]}
    monkeypatch.setattr(C, "load", lambda book, key=None: content)
    book = Book(title="Science Standard 8", subject="Science", board="State", grade="8", medium="English", status="live", content_key="books/sci8")
    db.add(book); db.commit()

    out = D.seed_demo(db)
    assert out["book"] == book.id and out["explanations"] == 8 and out["test"] == len(D.TEST)
    stu = db.query(User).filter_by(email=D.STUDENT).one()

    prog = db.query(StudentProgress).filter_by(user_id=stu.id, book_id=book.id).one()
    assert prog.position == {"chapter": 2, "section": "c2-s2"} and prog.sections == ["c2-s1", "c2-s2"]
    notes = db.query(Note).filter_by(user_id=stu.id).all()
    assert len(notes) == 2 and {n.chapter for n in notes} == {2} and {n.section for n in notes} == {"c2-s1", "c2-s2"}
    assert db.query(Board).filter_by(user_id=stu.id).one().chapter == 2
    qs = db.query(ChapterQuestion).filter_by(book_id=book.id, fixed_set="demo").all()
    assert len(qs) == len(D.TEST) and {q.chapter for q in qs} == {2} and {q.section for q in qs} <= {"c2-s1", "c2-s2"}
    # the teacher's class view has classmates' results straight after the first seed (a Start over)
    assert db.query(ChapterAttempt).count() == len(D.CLASSMATES) and {a.chapter for a in db.query(ChapterAttempt)} == {2}
    # the showcase sits where routers/learn.py looks for a reader keyword: ch<number>:kw:<id>
    anchors = {e.anchor for e in db.query(Explanation)}
    assert anchors == {f"book:{book.id}:books/sci8:ch2:kw:c2-ps", f"book:{book.id}:books/sci8:ch2:kw:c2-chl"}
    assert not any(":ch1:" in a for a in anchors)

    D.seed_demo(db)                            # still idempotent
    assert db.query(ChapterQuestion).filter_by(book_id=book.id, fixed_set="demo").count() == len(D.TEST)
    assert db.query(Explanation).count() == 8 and db.query(Note).filter_by(user_id=stu.id).count() == 2
    assert db.query(ChapterAttempt).count() == len(D.CLASSMATES)


def test_demo_chapter_falls_back_to_the_first_chapter(monkeypatch):
    from app import content as C
    monkeypatch.setattr(C, "load", lambda book, key=None: {"chapters": [{"number": 0, "title": "A"}, {"number": 0, "title": "B"}]})
    assert D.demo_chapter(SimpleNamespace(live_key="", content_key="k", status="live"))["title"] == "A"
    monkeypatch.setattr(C, "load", lambda book, key=None: {"chapters": []})
    assert D.demo_chapter(SimpleNamespace(live_key="", content_key="k", status="live")) is None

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

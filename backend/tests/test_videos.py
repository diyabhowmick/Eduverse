"""YouTube player: links are read strictly, recent list is kept small, a school can switch it off."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool
from app.models import Base, User, School
from app import videos as V, hardening
from app.routers import videos as R

ID = "dQw4w9WgXcQ"


@pytest.mark.parametrize("link,want", [
    (ID, {"id": ID, "list": "", "start": 0}),
    (f"https://www.youtube.com/watch?v={ID}&t=1m30s", {"id": ID, "list": "", "start": 90}),
    (f"youtu.be/{ID}?t=42", {"id": ID, "list": "", "start": 42}),
    (f"https://m.youtube.com/shorts/{ID}", {"id": ID, "list": "", "start": 0}),
    (f"https://www.youtube.com/embed/{ID}?start=7", {"id": ID, "list": "", "start": 7}),
    ("https://www.youtube.com/playlist?list=PLabcdefghij12345", {"id": "", "list": "PLabcdefghij12345", "start": 0}),
    (f"https://www.youtube.com/watch?v={ID}&list=PLabcdefghij12345", {"id": ID, "list": "PLabcdefghij12345", "start": 0}),
])
def test_links(link, want):
    assert V.parse(link) == want


@pytest.mark.parametrize("bad", ["", "https://vimeo.com/123", "https://evil.example/watch?v=" + ID, "https://youtube.com.evil.example/watch?v=" + ID,
                                 "https://www.youtube.com/watch?v=short", "https://www.youtube.com/", "javascript:alert(1)"])
def test_bad_links(bad):
    with pytest.raises(V.VideoError):
        V.parse(bad)


@pytest.fixture
def env(monkeypatch):
    monkeypatch.setattr(V, "title_of", lambda v: "A title")
    e = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    Base.metadata.create_all(e)
    db = sessionmaker(bind=e, autoflush=False, expire_on_commit=False)()
    db.add(School(id=1, name="S", board="TN")); db.add(User(id=1, email="a@x", name="A", password_hash="-", role="student", school_id=1)); db.commit()
    return db, db.get(User, 1)


def test_recent_is_newest_first_without_repeats_and_capped(env):
    db, u = env
    R.play(R.PlayIn(url=ID), db, u)
    for i in range(V.MAX_RECENT + 3):
        R.play(R.PlayIn(url=f"https://youtu.be/{'a' * 9}{i:02d}"), db, u)
    R.play(R.PlayIn(url=ID), db, u)
    rows = R.my_videos(db, u)["recent"]
    assert len(rows) == V.MAX_RECENT and rows[0]["id"] == ID and rows[0]["title"] == "A title"
    assert sum(r["id"] == ID for r in rows) == 1
    R.forget(ID, db, u); assert all(r["id"] != ID for r in R.my_videos(db, u)["recent"])
    R.clear(db, u); assert R.my_videos(db, u)["recent"] == []


def test_school_switch(env):
    db, u = env
    s = db.get(School, 1); s.rules = {"youtube": {"enabled": False}}; db.commit()
    assert R.my_videos(db, u)["enabled"] is False and R.my_videos(db, u)["recent"] == []
    with pytest.raises(HTTPException) as e:
        R.play(R.PlayIn(url=ID), db, u)
    assert e.value.status_code == 403


def test_headers_allow_youtube_frames_and_camera():
    assert "frame-src https://www.youtube-nocookie.com" in hardening.CSP and "frame-ancestors 'none'" in hardening.CSP


def test_off_during_exam_window_for_that_class(env):
    from datetime import date, timedelta
    db, u = env
    t = date.today()
    s = db.get(School, 1)
    s.rules = {"exam_windows": [{"name": "Quarterly exams", "start": (t - timedelta(days=1)).isoformat(), "end": (t + timedelta(days=1)).isoformat(), "class_ids": []}]}
    db.commit()
    r = R.my_videos(db, u)
    assert r["enabled"] is False and r["why"] == "exam" and r["exam"] == "Quarterly exams"
    with pytest.raises(HTTPException) as e:
        R.play(R.PlayIn(url=ID), db, u)
    assert "Quarterly exams" in e.value.detail
    s.rules = {**s.rules, "youtube": {"enabled": True, "off_in_exams": False}}; db.commit()
    assert R.my_videos(db, u)["enabled"] is True

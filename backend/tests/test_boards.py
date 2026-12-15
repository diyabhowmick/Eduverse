"""Whiteboard: private to the learner, strokes checked, stale saves refused."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool
from app.models import Base, User, Board
from app import boards as B
from app.routers import boards as R


@pytest.fixture
def env():
    e = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    Base.metadata.create_all(e)
    db = sessionmaker(bind=e, autoflush=False, expire_on_commit=False)()
    a = User(id=1, email="a@x", name="A", password_hash="-", role="student")
    b = User(id=2, email="b@x", name="B", password_hash="-", role="student")
    db.add_all([a, b]); db.commit()
    return db, a, b


def stroke(n=5, c="#111111", t="pen"):
    p = []
    for i in range(n):
        p += [10 + i, 20 + i, 0.5]
    return {"t": t, "c": c, "s": 3, "p": p}


def test_make_save_and_read_back(env):
    db, a, _ = env
    b = R.new_board(R.BoardIn(title="Algebra"), db, a)
    assert b["title"] == "Algebra" and b["data"] == [{"strokes": []}]
    s = R.save_board(b["id"], R.BoardIn(data=[{"strokes": [stroke(), stroke(t="hl", c="#FFDD00")]}, {"strokes": []}], rev=0), db, a)
    assert s["pages"] == 2 and s["rev"] == 1
    got = R.get_board(b["id"], db, a)
    assert got["data"][0]["strokes"][1]["c"] == "#ffdd00" and len(got["data"][0]["strokes"][0]["p"]) == 15


def test_another_learner_cannot_see_or_change_it(env):
    db, a, other = env
    b = R.new_board(R.BoardIn(), db, a)
    for f in (lambda: R.get_board(b["id"], db, other), lambda: R.save_board(b["id"], R.BoardIn(title="x"), db, other),
              lambda: R.delete_board(b["id"], db, other)):
        with pytest.raises(HTTPException) as e:
            f()
        assert e.value.status_code == 404
    assert R.list_boards(None, None, db, other) == []


def test_stale_save_is_refused(env):
    db, a, _ = env
    b = R.new_board(R.BoardIn(), db, a)
    R.save_board(b["id"], R.BoardIn(title="one", rev=0), db, a)
    with pytest.raises(HTTPException) as e:
        R.save_board(b["id"], R.BoardIn(title="two", rev=0), db, a)
    assert e.value.status_code == 409


@pytest.mark.parametrize("pages", [[], [{"strokes": [stroke(c="red")]}], [{"strokes": [{"t": "laser", "c": "#000000", "s": 2, "p": [1, 2, 3]}]}],
                                   [{"strokes": [{**stroke(), "s": 500}]}], [{"strokes": []}] * (B.MAX_PAGES + 1)])
def test_bad_pages_refused(pages):
    with pytest.raises(B.BoardError):
        B.clean_pages(pages)


def test_points_are_clamped_and_empty_strokes_dropped():
    out = B.clean_pages([{"strokes": [{"t": "pen", "c": "#000000", "s": 2, "p": [99999, -999, 7]}, {"t": "pen", "c": "#000000", "s": 2, "p": []}]}])
    assert out[0]["strokes"] == [{"t": "pen", "c": "#000000", "s": 2.0, "p": [B.W + 50, -50, 1.0]}]


def test_thumb_must_be_an_image():
    assert B.clean_thumb("data:image/png;base64,AAAA").startswith("data:image/png")
    assert B.clean_thumb("data:image/png;base64," + "A" * B.MAX_THUMB) == ""
    with pytest.raises(B.BoardError):
        B.clean_thumb("javascript:alert(1)")


def test_delete(env):
    db, a, _ = env
    b = R.new_board(R.BoardIn(), db, a)
    R.delete_board(b["id"], db, a)
    assert db.query(Board).count() == 0


def test_shapes_and_text_are_kept_and_checked():
    pages = [{"strokes": [{"t": "arrow", "c": "#000000", "s": 4, "p": [10, 10, .5, 200, 90, .5]},
                          {"t": "text", "c": "#e0212f", "s": 36, "p": [50, 60, .5], "x": "  x = -b / 2a  "},
                          {"t": "text", "c": "#000000", "s": 36, "p": [50, 60, .5], "x": "   "}]}]
    out = B.clean_pages(pages)[0]["strokes"]
    assert [s["t"] for s in out] == ["arrow", "text"] and out[1]["x"] == "x = -b / 2a"
    with pytest.raises(B.BoardError):
        B.clean_pages([{"strokes": [{"t": "rect", "c": "#000000", "s": 4, "p": [1, 2, .5]}]}])


def test_teacher_sees_only_shared_boards_of_own_class(env):
    from app.models import ClassRoom, School
    db, a, b = env
    db.add(School(id=1, name="S", board="TN"))
    t1 = User(id=10, email="t@x", name="T", password_hash="-", role="teacher", school_id=1)
    t2 = User(id=11, email="t2@x", name="T2", password_hash="-", role="teacher", school_id=1)
    db.add_all([t1, t2]); db.flush()
    db.add(ClassRoom(id=5, school_id=1, grade="8", section="A", teacher_id=10)); db.flush()
    a.class_id = 5; a.school_id = 1; db.commit()
    hidden = R.new_board(R.BoardIn(title="mine"), db, a)
    shown = R.new_board(R.BoardIn(title="for teacher"), db, a)
    R.save_board(shown["id"], R.BoardIn(shared=True), db, a)
    rows = R.class_boards(5, db, t1)
    assert [r["title"] for r in rows] == ["for teacher"] and rows[0]["student"] == "A"
    assert R.class_board(shown["id"], db, t1)["title"] == "for teacher"
    for f in (lambda: R.class_board(hidden["id"], db, t1), lambda: R.class_board(shown["id"], db, t2), lambda: R.class_boards(5, db, t2)):
        with pytest.raises(HTTPException):
            f()


def test_pictures_keep_a_box_and_a_link_to_their_own_file():
    good = {"t": "img", "p": [10, 20, 0.5, 410, 320, 0.5], "u": "/api/boards/7/images/" + "a" * 32 + ".png"}
    out = B.clean_pages([{"strokes": [good]}])
    assert out[0]["strokes"][0]["u"] == good["u"] and len(out[0]["strokes"][0]["p"]) == 6
    for bad in ("https://evil.example/x.png", "/api/boards/7/images/../../x.png", "javascript:alert(1)"):
        with pytest.raises(B.BoardError):
            B.clean_pages([{"strokes": [{**good, "u": bad}]}])
    with pytest.raises(B.BoardError):
        B.clean_pages([{"strokes": [good] * (B.MAX_IMAGES + 1)}])

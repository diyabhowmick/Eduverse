"""Whiteboard routes (v58): a learner's scribble boards, private to them."""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Board, Book, ClassRoom, User
from ..security import require
from .. import boards as B

router = APIRouter(prefix="/api/student/boards", tags=["boards"])
student = require("student")


class BoardIn(BaseModel):
    title: str | None = None
    book_id: int | None = None
    chapter: int | None = None
    paper: str | None = None
    data: list | None = None
    thumb: str | None = None
    rev: int | None = None          # the version the browser started from; a stale save is refused
    shared: bool | None = None
    video: dict | None = None        # the YouTube video it is drawn beside


def _mine(db, me, bid) -> Board:
    b = db.get(Board, bid)
    if not b or b.user_id != me.id:
        raise HTTPException(404, "Board not found")
    return b


def _apply(db, b: Board, x: BoardIn):
    try:
        if x.title is not None:
            b.title = (x.title.strip() or "Untitled board")[:120]
        if x.paper is not None:
            if x.paper not in B.PAPERS:
                raise B.BoardError("Paper must be plain, lines, grid or dots")
            b.paper = x.paper
        if x.data is not None:
            b.pages = B.clean_pages(x.data)
        if x.thumb is not None:
            b.thumb = B.clean_thumb(x.thumb)
        if x.shared is not None:
            b.shared = bool(x.shared)
        if x.video is not None:
            from .. import videos as V
            b.video = V.clean_video(x.video)
    except B.BoardError as e:
        raise HTTPException(e.status, str(e))


@router.get("")
def list_boards(book_id: int | None = None, chapter: int | None = None, db: Session = Depends(get_db), me=Depends(student), video_id: str = ""):
    q = db.query(Board).filter(Board.user_id == me.id)
    if book_id is not None:
        q = q.filter(Board.book_id == book_id)
    if chapter is not None:
        q = q.filter(Board.chapter == chapter)
    rows = q.order_by(Board.updated_at.desc()).all()
    if video_id:
        rows = [r for r in rows if (r.video or {}).get("id") == video_id or (r.video or {}).get("list") == video_id]
    titles = {b.id: b.title for b in db.query(Book).filter(Book.id.in_({r.book_id for r in rows if r.book_id})).all()} if rows else {}
    return [{**B.summary(r), "book": titles.get(r.book_id)} for r in rows]


@router.post("")
def new_board(x: BoardIn, db: Session = Depends(get_db), me=Depends(student)):
    if db.query(Board).filter(Board.user_id == me.id).count() >= B.MAX_BOARDS:
        raise HTTPException(422, f"You can keep up to {B.MAX_BOARDS} boards. Delete one to make room")
    if x.book_id is not None and not db.get(Book, x.book_id):
        raise HTTPException(404, "Book not found")
    b = Board(user_id=me.id, book_id=x.book_id, chapter=x.chapter, pages=[{"strokes": []}])
    _apply(db, b, x)
    if x.title is None and x.book_id:
        bk = db.get(Book, x.book_id)
        b.title = (f"{bk.title} · unit {x.chapter}" if x.chapter else bk.title)[:120]
    db.add(b); db.commit(); db.refresh(b)
    return B.full(b)


@router.get("/{bid}")
def get_board(bid: int, db: Session = Depends(get_db), me=Depends(student)):
    return B.full(_mine(db, me, bid))


@router.put("/{bid}")
def save_board(bid: int, x: BoardIn, db: Session = Depends(get_db), me=Depends(student)):
    b = _mine(db, me, bid)
    if x.rev is not None and x.rev != b.rev:
        raise HTTPException(409, "This board was changed in another tab. Reload it to see the latest")
    _apply(db, b, x)
    b.rev += 1
    db.commit(); db.refresh(b)
    return B.summary(b)


@router.delete("/{bid}")
def delete_board(bid: int, db: Session = Depends(get_db), me=Depends(student)):
    db.delete(_mine(db, me, bid)); db.commit()
    return {"ok": True}


# ---------- a class teacher reads the boards their students chose to share ----------
trouter = APIRouter(prefix="/api/teacher", tags=["boards"])
teacher = require("teacher")


def _my_class(db, me, cid) -> ClassRoom:
    c = db.get(ClassRoom, cid)
    if not c or c.teacher_id != me.id:
        raise HTTPException(404, "That is not one of your classes")
    return c


@trouter.get("/classes/{cid}/boards")
def class_boards(cid: int, db: Session = Depends(get_db), me=Depends(teacher)):
    _my_class(db, me, cid)
    rows = (db.query(Board, User).join(User, User.id == Board.user_id)
            .filter(User.class_id == cid, User.role == "student", Board.shared.is_(True))
            .order_by(Board.updated_at.desc()).limit(200).all())
    return [{**B.summary(b), "student": u.name, "student_id": u.id} for b, u in rows]


@trouter.get("/boards/{bid}")
def class_board(bid: int, db: Session = Depends(get_db), me=Depends(teacher)):
    b = db.get(Board, bid)
    u = db.get(User, b.user_id) if b else None
    c = db.get(ClassRoom, u.class_id) if u and u.class_id else None
    if not b or not b.shared or not c or c.teacher_id != me.id:
        raise HTTPException(404, "Board not found")
    return {**B.full(b), "student": u.name}

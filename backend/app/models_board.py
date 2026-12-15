"""Whiteboard: a learner's own scribble pages (v58). Strokes are kept as vectors so they stay sharp at any size."""
from datetime import datetime
from sqlalchemy import String, Integer, DateTime, ForeignKey, JSON, Text, Boolean
from sqlalchemy.orm import Mapped, mapped_column
from .db import Base


def _now():
    return datetime.utcnow()


class Board(Base):
    __tablename__ = "boards"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    title: Mapped[str] = mapped_column(String(120), default="Untitled board")
    book_id: Mapped[int | None] = mapped_column(ForeignKey("books.id"), nullable=True, index=True)
    chapter: Mapped[int | None] = mapped_column(Integer, nullable=True)
    paper: Mapped[str] = mapped_column(String(10), default="plain")     # plain | lines | grid | dots
    pages: Mapped[list] = mapped_column(JSON, default=list)            # [{"strokes": [{t, c, s, p:[x,y,pressure,...]}]}]
    thumb: Mapped[str] = mapped_column(Text, default="")               # small PNG data URL of the first page
    rev: Mapped[int] = mapped_column(Integer, default=0)
    video: Mapped[dict] = mapped_column(JSON, default=dict)          # the video it was drawn beside: {id, list, title}
    shared: Mapped[bool] = mapped_column(Boolean, default=False)    # the learner shares it with their class teacher (read only)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=_now)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=_now, onupdate=_now, index=True)

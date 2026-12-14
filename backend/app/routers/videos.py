"""YouTube player routes (v59)."""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..db import get_db
from ..security import require
from .. import videos as V

router = APIRouter(prefix="/api/student/videos", tags=["videos"])
student = require("student")


class PlayIn(BaseModel):
    url: str


def _on(db, me):
    r = V.school_rule(db, me)
    if not r.get("enabled", True):
        raise HTTPException(403, f"Videos are off during {r.get('exam')}" if r.get("why") == "exam" else "Your school has turned off YouTube videos in EduVerse")


@router.get("")
def my_videos(db: Session = Depends(get_db), me=Depends(student)):
    r = V.school_rule(db, me)
    on = r.get("enabled", True)
    return {"enabled": on, "why": r.get("why"), "exam": r.get("exam"), "recent": V.recent(me) if on else []}


@router.post("")
def play(x: PlayIn, db: Session = Depends(get_db), me=Depends(student)):
    _on(db, me)
    try:
        v = V.parse(x.url)
    except V.VideoError as e:
        raise HTTPException(422, str(e))
    item = V.remember(me, v, V.title_of(v))
    db.commit()
    return item


@router.delete("")
def clear(db: Session = Depends(get_db), me=Depends(student)):
    V.forget(me, None); db.commit()
    return {"ok": True}


@router.delete("/{k}")
def forget(k: str, db: Session = Depends(get_db), me=Depends(student)):
    V.forget(me, k); db.commit()
    return {"ok": True}

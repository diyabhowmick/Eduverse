"""My avatar from a photo, once (portrait.py). The photo is never stored; the drawing is served by a random token so it
shows anywhere an avatar shows, the way the pictures of the set do."""
from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import User
from ..security import require
from ..audit import log
from .. import portrait as P

router = APIRouter(tags=["portrait"])
student = require("student")


def _err(e: P.PortraitError):
    raise HTTPException(e.status, str(e))


@router.get("/api/student/portrait")
def portrait_status(db: Session = Depends(get_db), me=Depends(student)):
    return P.status(db, me)


@router.post("/api/student/portrait")
async def make_portrait(photo: UploadFile = File(...), consent: bool = Form(False), adult: bool = Form(False),
                        db: Session = Depends(get_db), me=Depends(student)):
    if not consent:
        raise HTTPException(422, "Tick the box to agree that your photo is sent to the image service")
    data = await photo.read(P.MAX_BYTES + 1)
    try:
        out = P.make(db, me, data, adult=adult)
    except P.PortraitError as e:
        _err(e)
    log(db, me, "portrait.made", "user", me.id, service=out["service"]); db.commit()
    return out


@router.delete("/api/student/portrait")
def delete_portrait(db: Session = Depends(get_db), me=Depends(student)):
    out = P.remove(db, me)
    log(db, me, "portrait.deleted", "user", me.id); db.commit()
    return out


@router.post("/api/school/students/{uid}/portrait/again")
def portrait_again(uid: int, db: Session = Depends(get_db), me=Depends(require("admin", "super_admin"))):
    """Give a student one more try at an avatar from a photo."""
    u = db.get(User, uid)
    if not u or u.role != "student" or (me.role == "admin" and u.school_id != me.school_id):
        raise HTTPException(404, "No such student")
    out = P.allow_again(db, u)
    log(db, me, "portrait.allow_again", "user", uid); db.commit()
    return out


@router.get("/api/avatars/p/{token}.webp")
def portrait_image(token: str):
    """The drawing itself. The token is random and changes with each drawing, so it is cached for good."""
    if not token.isalnum() or len(token) != 24:
        raise HTTPException(404, "No such picture")
    from ..storage import get_storage
    try:
        data = get_storage().get(P.KEY.format(token=token))
    except Exception:
        raise HTTPException(404, "No such picture")
    return Response(data, media_type="image/webp", headers={"Cache-Control": "public, max-age=31536000, immutable"})

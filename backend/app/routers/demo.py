"""Demo mode routes (EDUVERSE_DEMO=1). Everything here is refused unless the switch is on."""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..db import get_db
from ..security import current_user, require
from .. import demo as D
from ..audit import log

router = APIRouter(prefix="/api/demo", tags=["demo"])


def _on():
    if not D.on():
        raise HTTPException(404, "Demo mode is off")


def demo_or_super(db: Session = Depends(get_db), me=Depends(current_user)):
    """The demo student (or anyone in the demo school) and the super admin."""
    _on()
    if me.role == "super_admin" or D.is_demo_user(db, me):
        return me
    raise HTTPException(403, "Only the demo account or a super admin can do this")


@router.get("/status")
def status(db: Session = Depends(get_db), me=Depends(current_user)):
    stu = D.on() and me.email == D.STUDENT
    b = D.demo_book(db) if stu else None
    return {"on": D.on(), "demo_user": D.is_demo_user(db, me), "is_demo_student": stu, "test": {"book_id": b.id, "chapter": 1, "title": b.title} if b else None}


@router.get("")
def info(db: Session = Depends(get_db), me=Depends(require("super_admin"))):
    _on()
    s = D.school(db)
    b = D.demo_book(db)
    return {"on": True, "school": {"id": s.id, "name": s.name} if s else None, "book": {"id": b.id, "title": b.title} if b else None,
            "password": D.PASSWORD,
            "accounts": [{"email": e, "name": n, "role": r, "login": {"student": "/login/student", "teacher": "/login/teacher", "admin": "/login/admin",
                                                                     "reviewer": "/login/reviewer"}[r]} for e, n, r in D.PEOPLE],
            "showcase": list(D.SHOWCASE), "test": [q["text"] for q in D.TEST],
            "journeys": [{"key": k, "title": j["title"]} for k, j in __import__("app.universe_demo", fromlist=["JOURNEYS"]).JOURNEYS.items()]}


@router.post("/reset")
def reset(db: Session = Depends(get_db), me=Depends(demo_or_super)):
    out = D.reset_demo(db)
    log(db, me, "demo.reset", "school", out.get("school"), deleted=out.get("deleted"), seconds=out.get("seconds"))
    db.commit()
    return out


# ---- universe journeys: the demo student lights them on their own map; a super admin may run them for the demo student
def _learner(db, me):
    from ..models import User
    if me.role == "super_admin":
        u = db.query(User).filter(User.email == D.STUDENT).first()
        if not u:
            raise HTTPException(404, "The demo student does not exist yet")
        return u
    if me.email != D.STUDENT:
        raise HTTPException(403, "Journeys are for the demo student")
    return me


def _journey(key):
    from ..universe_demo import JOURNEYS
    if key not in JOURNEYS:
        raise HTTPException(404, "No such journey")


@router.get("/universe")
def journeys(db: Session = Depends(get_db), me=Depends(demo_or_super)):
    from ..universe_demo import JOURNEYS, journey_state
    u = _learner(db, me)
    return {"journeys": [journey_state(db, u.id, k) for k in JOURNEYS]}


@router.post("/universe/{key}/step")
def step(key: str, db: Session = Depends(get_db), me=Depends(demo_or_super)):
    from ..universe_demo import journey_step
    _journey(key)
    return journey_step(db, _learner(db, me).id, key)


@router.post("/universe/{key}/reset")
def reset_journey(key: str, db: Session = Depends(get_db), me=Depends(demo_or_super)):
    from ..universe_demo import journey_reset
    _journey(key)
    return journey_reset(db, _learner(db, me).id, key)

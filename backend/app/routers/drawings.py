"""Reviewing drawings. The gate (draw_check.py) proves a drawing is consistent; only a person can tell whether it
answers the question, so nothing reaches a student until a reviewer approves it.

Views: pending (passed the gate, waiting for a reviewer), gate (the gate rejected it; nobody has decided), rejected
(a reviewer rejected it), approved. Decisions follow the page review in review.py: approve, reject with a note,
reopen; each records who and when and goes to the audit log. Nothing is deleted.

A reviewer can edit the script and recompile it as often as they like without saving (POST /compile). Approving
compiles the script again on the server, through the same draw_ai.judge() the model's answers go through: an SVG
from the browser is never trusted, and a script with an error finding cannot be approved. Warnings do not block.
The model's own script is kept in original_script on the first edit. No model is called anywhere here.
"""
import json
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from ..audit import log
from ..db import get_db
from ..draw_ai import judge
from ..models import Drawing
from ..security import require

router = APIRouter(prefix="/api/review/drawings", tags=["drawings"])
reviewer = require("reviewer", "super_admin")      # the same check review.py's routes use

VIEWS = {
    "pending": lambda q: q.filter(Drawing.status == "pending"),
    "gate": lambda q: q.filter(Drawing.status == "rejected", Drawing.reviewed_by == ""),
    "rejected": lambda q: q.filter(Drawing.status == "rejected", Drawing.reviewed_by != ""),
    "approved": lambda q: q.filter(Drawing.status == "approved"),
}


class ScriptIn(BaseModel):
    script: str


class DecisionIn(BaseModel):
    note: str = ""
    script: str | None = None       # approve only: the script as the reviewer last compiled it


def _pretty(script: str) -> str:
    try:
        return json.dumps(json.loads(script), indent=2, ensure_ascii=False)
    except Exception:
        return script                # not JSON (a parse failure kept as evidence): show it as the model wrote it


def out(d: Drawing) -> dict:
    return {"id": d.id, "term": d.term, "explanation_id": d.explanation_id, "status": d.status, "svg": d.svg,
            "width": d.width, "height": d.height, "script": _pretty(d.script), "checks": d.checks or [], "model": d.model,
            "source": d.source, "attempts": d.attempts, "edited": bool(d.original_script),
            "original_script": _pretty(d.original_script) if d.original_script else "",
            "reviewed_by": d.reviewed_by, "reviewed_at": d.reviewed_at, "review_note": d.review_note, "created_at": d.created_at}


def compiled(script: str) -> dict:
    """The script through validate, solve, compile and the gate: what the reviewer sees, nothing saved."""
    kind, spec, solved, svg, findings = judge(script)
    if kind == "skip":
        findings = [{"severity": "error", "code": "invalid", "message": "This is a skip, not a drawing script."}]
    errors = [f for f in findings if f["severity"] == "error"]
    return {"ok": kind == "script" and not errors, "svg": svg or "", "findings": findings, "spec": spec, "solved": solved,
            "width": solved["width"] if solved else 0, "height": solved["height"] if solved else 0}


@router.get("")
def queue(view: str = "pending", db: Session = Depends(get_db), _=Depends(reviewer)):
    if view not in VIEWS:
        raise HTTPException(404, "Unknown view")
    counts = {k: f(db.query(Drawing)).count() for k, f in VIEWS.items()}
    rows = VIEWS[view](db.query(Drawing)).order_by(Drawing.created_at.desc(), Drawing.id.desc()).all()
    return {"counts": counts, "drawings": [out(d) for d in rows]}


@router.post("/compile")
def compile_script(body: ScriptIn, _=Depends(reviewer)):
    r = compiled(body.script)
    return {"ok": r["ok"], "svg": r["svg"], "findings": r["findings"]}


@router.post("/{did}/{decision}")
def decide(did: int, decision: str, body: DecisionIn, db: Session = Depends(get_db), me=Depends(reviewer)):
    d = db.get(Drawing, did)
    if not d:
        raise HTTPException(404, "Drawing not found")
    if decision not in ("approve", "reject", "reopen"):
        raise HTTPException(404, "Unknown decision")
    note = body.note.strip()
    edited = False
    if decision == "approve":
        script = body.script if body.script is not None else d.script
        r = compiled(script)
        if not r["ok"]:
            errors = [f["message"] for f in r["findings"] if f["severity"] == "error"]
            raise HTTPException(409, "The gate still finds a problem, so this cannot be approved: " + " ".join(errors[:3]))
        new = json.dumps(r["spec"], ensure_ascii=False)
        try:
            edited = json.loads(d.script) != r["spec"]
        except Exception:
            edited = True                                   # the stored script was not even JSON
        if edited:
            if not d.original_script:
                d.original_script = d.script                # the model's own script, kept on the first edit only
            d.script, d.source = new, "edited"
        d.svg, d.checks, d.width, d.height = r["svg"], r["findings"], r["width"], r["height"]
    if decision == "reject" and not note:
        raise HTTPException(422, "Say what is wrong with this drawing")
    if decision == "reopen":
        if d.status == "pending":
            raise HTTPException(409, "This drawing is already waiting for a decision")
        if not d.reviewed_by:
            raise HTTPException(409, "The gate rejected this drawing and nobody has decided on it. Edit it until the gate passes, then approve it.")
    d.status = {"approve": "approved", "reject": "rejected", "reopen": "pending"}[decision]
    d.reviewed_by, d.reviewed_at, d.review_note = me.email, datetime.now(timezone.utc).replace(tzinfo=None), note
    if decision == "reopen" and any(f.get("severity") == "error" for f in d.checks or []):
        # A reviewer rejected a drawing the gate had already rejected. Reopening goes back to the gate's verdict, never
        # to pending: a pending drawing is one that passed the gate. Who reopened it is in the audit log.
        d.status, d.reviewed_by, d.reviewed_at, d.review_note = "rejected", "", None, ""
    log(db, me, f"drawing.{decision}", "drawing", d.id, term=d.term, edited=edited or None, note=note[:200] or None)
    db.commit()
    return out(d)

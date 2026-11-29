"""Reviewing drawings (routers/drawings.py), through the real app over HTTP, on a throwaway in-memory database.
Drawings are made by draw_ai.draw() with a scripted stand-in model, as the eval tool would make them. No AI.

Run either way, from the repository root or from backend/:
    python backend/tests/test_drawing_review.py
    python -m pytest backend/tests/test_drawing_review.py
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))   # backend/, so "app" imports

from fastapi.testclient import TestClient                  # noqa: E402
from sqlalchemy import create_engine                       # noqa: E402
from sqlalchemy.orm import sessionmaker                    # noqa: E402
from sqlalchemy.pool import StaticPool                     # noqa: E402

from app import draw_ai                                    # noqa: E402
from app.db import get_db                                  # noqa: E402
from app.main import app                                   # noqa: E402
from app.models import AuditLog, Base, Drawing, User       # noqa: E402
from app.security import current_user                      # noqa: E402

STUB = {"provider": "stub", "providers": {"stub": {"model": "stub-model"}}}


def triangle(ab_label="3"):
    """A 3-4-5 as loose segments; AB really is 3, so any other label on it is a lie the gate catches."""
    return json.dumps({"points": {"A": {}, "B": {}, "C": {}},
                       "segments": [{"from": "A", "to": "B", "length": 3, "label": ab_label},
                                    {"from": "B", "to": "C", "length": 4, "label": "4"}, {"from": "C", "to": "A", "length": 5}]})


def model(*answers):
    answers = list(answers)
    def ask(ai, prompt, *, json_mode=False, usage=None, max_tokens=0):
        usage.update(prompt=10, completion=10)
        return answers.pop(0)
    return ask


class World:
    def __init__(self):
        engine = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
        Base.metadata.create_all(engine)
        self.db = sessionmaker(bind=engine)()
        self.users = {r: User(email=f"{r}@x", name=r.title(), password_hash="-", role=r) for r in ("reviewer", "super_admin", "student")}
        self.db.add_all(self.users.values()); self.db.commit()
        # one that passed the gate, one the gate rejected (it lied about AB twice)
        self.passed = draw_ai.draw(self.db, "right-angled triangle", ai=STUB, ask=model(triangle("3"))).drawing
        self.failed = draw_ai.draw(self.db, "triangle", ai=STUB, ask=model(triangle("5"), triangle("6"))).drawing
        self.db.commit()
        self.who = self.users["reviewer"]
        app.dependency_overrides[get_db] = lambda: self.db
        app.dependency_overrides[current_user] = lambda: self.who
        self.http = TestClient(app)

    def post(self, path, body=None):
        return self.http.post("/api/review/drawings" + path, json=body or {})

    def fresh(self, d):
        self.db.expire_all()
        return self.db.get(Drawing, d.id)


def test_the_seeded_drawings_are_where_the_gate_put_them():
    w = World()
    assert (w.passed.status, w.failed.status) == ("pending", "rejected")
    r = w.http.get("/api/review/drawings?view=pending").json()
    assert r["counts"] == {"pending": 1, "gate": 1, "rejected": 0, "approved": 0}
    assert [d["term"] for d in r["drawings"]] == ["right-angled triangle"] and r["drawings"][0]["attempts"] == 1
    assert w.http.get("/api/review/drawings?view=gate").json()["drawings"][0]["attempts"] == 2


def test_approve_records_who_and_when_and_audits_it():
    w = World()
    r = w.post(f"/{w.passed.id}/approve")
    assert r.status_code == 200, r.text
    d = w.fresh(w.passed)
    assert (d.status, d.reviewed_by, d.source) == ("approved", "reviewer@x", "generated") and d.reviewed_at
    assert d.original_script == ""                          # not edited, so nothing to keep
    assert [a.action for a in w.db.query(AuditLog)] == ["drawing.approve"]


def test_reject_needs_a_note_and_keeps_the_drawing():
    w = World()
    assert w.post(f"/{w.passed.id}/reject", {"note": "  "}).status_code == 422
    r = w.post(f"/{w.passed.id}/reject", {"note": "Answers the wrong question"})
    assert r.status_code == 200
    d = w.fresh(w.passed)
    assert (d.status, d.review_note, d.reviewed_by) == ("rejected", "Answers the wrong question", "reviewer@x")
    assert w.db.query(Drawing).count() == 2                 # rejected, never deleted


def test_reopen_goes_back_to_where_it_was_before_the_reviewer():
    w = World()
    assert w.post(f"/{w.passed.id}/reopen").status_code == 409           # already pending
    w.post(f"/{w.passed.id}/reject", {"note": "no"})
    assert w.post(f"/{w.passed.id}/reopen").json()["status"] == "pending"
    assert w.post(f"/{w.failed.id}/reopen").status_code == 409           # only the gate has decided on this one
    # a reviewer also rejected the gate-rejected one; reopening returns it to the gate's verdict, never to pending
    w.post(f"/{w.failed.id}/reject", {"note": "label wrong"})
    d = w.post(f"/{w.failed.id}/reopen").json()
    assert (d["status"], d["reviewed_by"]) == ("rejected", "")
    assert [a.action for a in w.db.query(AuditLog)][-1] == "drawing.reopen"


def test_recompile_a_valid_edit_then_approve_it_keeping_the_models_script():
    w = World()
    original = w.fresh(w.failed).script
    fixed = triangle("3")                                   # the reviewer corrects the label the model got wrong
    r = w.post("/compile", {"script": fixed}).json()
    assert r["ok"] and r["svg"].startswith("<svg") and not [f for f in r["findings"] if f["severity"] == "error"]
    assert w.fresh(w.failed).status == "rejected"           # compiling saves nothing
    d = w.post(f"/{w.failed.id}/approve", {"script": fixed}).json()
    assert (d["status"], d["source"], d["edited"]) == ("approved", "edited", True)
    row = w.fresh(w.failed)
    assert row.original_script == original and json.loads(row.script) == json.loads(fixed)
    assert row.svg == r["svg"]                              # compiled on the server again, the same result


def test_an_edit_that_fails_the_gate_cannot_be_approved():
    w = World()
    bad = triangle("7")
    r = w.post("/compile", {"script": bad}).json()
    assert not r["ok"] and [f["code"] for f in r["findings"] if f["severity"] == "error"] == ["label_length"]
    resp = w.post(f"/{w.passed.id}/approve", {"script": bad})
    assert resp.status_code == 409 and "labelled '7'" in resp.json()["detail"]
    d = w.fresh(w.passed)
    assert d.status == "pending" and json.loads(d.script) == json.loads(triangle("3"))   # nothing changed
    assert w.post(f"/{w.failed.id}/approve").status_code == 409          # the gate-rejected script as it stands
    assert w.post("/compile", {"script": "{not json"}).json()["findings"][0]["code"] == "parse"


def test_warnings_do_not_block_approval():
    w = World()
    spec = json.loads(triangle("3"))
    spec["labels"] = [{"text": "note one", "x": 0.5, "y": 0.1}, {"text": "note two", "x": 0.62, "y": 0.1}]   # slight overlap
    r = w.post("/compile", {"script": json.dumps(spec)}).json()
    assert r["ok"] and {f["severity"] for f in r["findings"]} == {"warning"}, r["findings"]
    assert w.post(f"/{w.passed.id}/approve", {"script": json.dumps(spec)}).json()["status"] == "approved"


def test_a_student_gets_403():
    w = World()
    w.who = w.users["student"]
    assert w.http.get("/api/review/drawings").status_code == 403
    assert w.post("/compile", {"script": triangle()}).status_code == 403
    assert w.post(f"/{w.passed.id}/approve").status_code == 403
    assert w.fresh(w.passed).status == "pending"
    w.who = w.users["super_admin"]                          # the same roles as review.py's routes
    assert w.http.get("/api/review/drawings").status_code == 200


if __name__ == "__main__":
    failed = 0
    for name, fn in [(k, v) for k, v in dict(globals()).items() if k.startswith("test_") and callable(v)]:
        try:
            fn()
            print(f"PASS  {name}")
        except Exception as e:                      # noqa: BLE001  report every failure, then exit non-zero
            failed += 1
            print(f"FAIL  {name}: {type(e).__name__}: {e}")
        finally:
            app.dependency_overrides.clear()
    print(f"\n{'all passed' if not failed else f'{failed} failed'}")
    sys.exit(1 if failed else 0)

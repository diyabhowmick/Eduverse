"""Teach-back (app/teachback.py, POST /api/universe/concepts/{cid}/teachback): an explanation in the student's own words is
judged against the star's reviewed content, with no model. A good answer records teach-back evidence and can light the
star; a pasted definition does not count; a short answer is refused; a second try inside ten minutes is refused; a star
with nothing reviewed to compare against says so. Throwaway in-memory database.

    python -m pytest backend/tests/test_teachback.py
"""
import os
import sys
from datetime import datetime, timedelta

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import pytest                                              # noqa: E402
from fastapi.testclient import TestClient                  # noqa: E402
from sqlalchemy import create_engine                       # noqa: E402
from sqlalchemy.orm import sessionmaker                    # noqa: E402
from sqlalchemy.pool import StaticPool                     # noqa: E402

from app import teachback as T                             # noqa: E402
from app import universe as U                              # noqa: E402
from app.db import get_db                                  # noqa: E402
from app.main import app                                   # noqa: E402
from app.models import Base, User, UItem, UEvidence, UStarNote, ULearnerConcept, UNDERSTOOD   # noqa: E402
from app.security import current_user                      # noqa: E402
from app.universe_seed import ensure_universe, load_starter   # noqa: E402

DEFINITION = "Friction is the force that opposes motion between two surfaces that are in contact."
GOOD = ("When two things touch and you try to slide one across the other, something pushes back against the movement. "
        "That push is a force called friction. It also makes heat, which is why rubbing your hands together warms them, "
        "and over time it wears surfaces down.")


@pytest.fixture
def world():
    engine = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    Base.metadata.create_all(engine)
    db = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)()
    ensure_universe(db); load_starter(db); U.publish(db, by="t", note="starter")
    me = User(id=1, email="s@x", name="K", password_hash="-", role="student")
    db.add(me); db.commit()
    c = U.by_alias(db, "Friction", statuses=("approved",))
    db.add_all([UItem(concept_id=c.id, kind="definition", body=DEFINITION, status="approved"),
                UItem(concept_id=c.id, kind="fact", body="Friction produces heat and slowly wears surfaces away.", status="approved"),
                UItem(concept_id=c.id, kind="example", body="Rubbing your hands together warms them because of friction.", status="approved"),
                UItem(concept_id=c.id, kind="fact", body="Lubricants such as grease reduce it.", status="draft"),        # not reviewed
                UItem(concept_id=c.id, kind="formula", body="F = mu N", status="approved")])                            # not prose
    db.commit()
    app.dependency_overrides[get_db] = lambda: db
    app.dependency_overrides[current_user] = lambda: me
    yield db, me, c, TestClient(app)
    app.dependency_overrides.clear()
    db.close()


def post(http, cid, text):
    return http.post(f"/api/universe/concepts/{cid}/teachback", json={"text": text})


def test_reference_uses_summary_and_approved_prose_moons_only(world):
    db, _, c, _ = world
    ref = T.reference(db, c)
    assert c.summary in ref and DEFINITION in ref and "Rubbing your hands" in ref
    assert "grease" not in ref and "mu N" not in ref
    ideas = T.key_ideas(ref)
    assert ideas == [i.lower() for i in ideas] and "friction" in ideas and "force" in ideas
    assert not set(ideas) & {"the", "that", "and", "between", "your"}
    assert T.key_ideas(ref) == ideas          # deterministic


def test_a_good_answer_scores_and_lights_the_star(world):
    db, _, c, http = world
    for _ in range(3):                         # earlier practice; teach-back is what tips it over
        U.apply_evidence(db, 1, c.id, "practice")
    db.commit()
    r = post(http, c.id, GOOD)
    assert r.status_code == 200, r.text
    j = r.json()
    assert not j["copied"] and j["score"] > 0.2 and j["recorded"]
    assert "friction" in j["covered"] and "heat" in j["covered"] and j["missing"]
    assert j["lit"] and j["star"]["state"] == "understood"
    assert j["eddie"].startswith("You got \u201c") and "You did not say anything about \u201c" in j["eddie"]
    ev = db.query(UEvidence).filter_by(user_id=1, concept_id=c.id, kind="teachback").one()
    assert ev.score == j["score"] and ev.context["words"] == j["words"]
    assert db.get(ULearnerConcept, (1, c.id)).state == UNDERSTOOD
    note = db.query(UStarNote).filter_by(user_id=1, concept_id=c.id).one()
    assert note.body == GOOD and j["note"]["id"] == note.id


def test_a_pasted_definition_does_not_score(world):
    db, _, c, http = world
    r = post(http, c.id, DEFINITION + " " + c.summary + " That is what it means.")
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["copied"] and j["score"] == 0 and not j["recorded"] and not j["lit"]
    assert "book's own words" in j["eddie"]
    assert not db.query(UEvidence).filter_by(user_id=1, concept_id=c.id, kind="teachback").count()


def test_a_short_answer_is_refused(world):
    db, me, c, http = world
    r = post(http, c.id, "Friction is a force that slows things down.")
    assert r.status_code == 422 and "15 words" in r.json()["detail"]
    assert not (me.profile or {}).get("teachback")          # a refusal does not start the cooldown
    assert not db.query(UStarNote).filter_by(user_id=1).count()


def test_a_second_attempt_inside_the_cooldown_is_refused(world):
    db, me, c, http = world
    assert post(http, c.id, GOOD).status_code == 200
    r = post(http, c.id, GOOD + " It acts on every moving thing.")
    assert r.status_code == 429 and "minute" in r.json()["detail"]
    assert db.query(UEvidence).filter_by(user_id=1, concept_id=c.id, kind="teachback").count() == 1
    # ten minutes later it is open again
    me.profile = {**me.profile, "teachback": {str(c.id): (datetime.utcnow() - timedelta(minutes=11)).isoformat()}}
    db.commit()
    assert post(http, c.id, GOOD).status_code == 200


def test_a_star_with_nothing_reviewed_says_so(world):
    db, me, _, http = world
    c = U.by_alias(db, "Refraction", statuses=("approved",))
    c.summary = ""
    db.add(UItem(concept_id=c.id, kind="definition", body="Bending of light.", status="draft")); db.commit()
    r = post(http, c.id, GOOD)
    assert r.status_code == 409 and "nothing to compare against yet" in r.json()["detail"].lower()
    assert not (me.profile or {}).get("teachback")


def test_an_unpublished_star_is_not_found(world):
    _, _, _, http = world
    assert post(http, 999999, GOOD).status_code == 404


def _scored(monkeypatch, score):
    """Run the real judge but fix the score, so the test controls how good the answer was."""
    real = T.judge
    monkeypatch.setattr(T, "judge", lambda db, c, text: {**real(db, c, text), "score": score})


def test_a_better_answer_moves_the_star_further(world, monkeypatch):
    db, _, c, http = world
    other = User(id=2, email="t@x", name="L", password_hash="-", role="student")
    db.add(other); db.commit()
    _scored(monkeypatch, 0.9)
    assert post(http, c.id, GOOD).json()["recorded"]
    _scored(monkeypatch, 0.3)
    app.dependency_overrides[current_user] = lambda: other
    assert post(http, c.id, GOOD).json()["recorded"]
    high = db.get(ULearnerConcept, (1, c.id)).mastery
    low = db.get(ULearnerConcept, (2, c.id)).mastery
    assert high > low > 0


def test_the_evidence_weight_is_the_configured_weight_times_the_score(world, monkeypatch):
    db, _, c, http = world
    _scored(monkeypatch, 0.6)
    assert post(http, c.id, GOOD).json()["recorded"]
    ev = db.query(UEvidence).filter_by(user_id=1, concept_id=c.id, kind="teachback").one()
    assert ev.score == 0.6
    assert ev.weight == pytest.approx(U.config(db)["evidence"]["teachback"] * 0.6)

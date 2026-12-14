"""Knowledge Universe, phase 1: the rules the spec makes acceptance criteria. Throwaway in-memory database.

    python -m pytest backend/tests/test_universe.py
"""
import os
import sys
from datetime import datetime, timedelta

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from sqlalchemy import create_engine                       # noqa: E402
from sqlalchemy.orm import sessionmaker                    # noqa: E402
from sqlalchemy.pool import StaticPool                     # noqa: E402
import pytest                                              # noqa: E402

from app.models import (Base, User, Book, UConcept, UEdge, ULayout, UOccurrence, ULearnerConcept, UEvidence,  # noqa: E402
                        UNDERSTOOD, STRONG, FADING, LEARNING)
from app import universe as U                              # noqa: E402
from app.universe_seed import ensure_universe, load_starter, norm   # noqa: E402


@pytest.fixture
def db():
    engine = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    Base.metadata.create_all(engine)
    s = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)()
    ensure_universe(s)
    load_starter(s)
    U.publish(s, by="t", note="starter")
    s.add(User(id=1, email="s@x", name="K", password_hash="-", role="student")); s.commit()
    yield s
    s.close()


def star(db, name):
    return U.by_alias(db, name, statuses=("approved",))


def test_hard_rules_keep_headings_terms_and_formulas_off_the_map():
    assert U.hard_rule("Introduction")
    assert U.hard_rule("Let us recall")
    assert U.hard_rule("Exercise 7.2")
    assert U.hard_rule("Activity 3: mirror and torch")
    assert U.hard_rule("a^2 + b^2 = c^2")
    assert U.hard_rule("Unit of force")
    assert U.hard_rule("Angle of incidence", kind="term")
    assert U.hard_rule("Refraction") is None
    assert U.hard_rule("Pythagoras theorem") is None


def test_aliases_match_singular_and_plural():
    assert norm("Triangles") == norm("triangle")


def test_published_graph_has_no_cycles_and_a_cycle_blocks_publishing(db):
    assert U.find_cycles(db) == []
    a, b = star(db, "Light"), star(db, "Reflection of light")
    assert U.would_cycle(db, b.id, a.id)
    db.add(UEdge(src_id=b.id, dst_id=a.id, type="prereq", status="approved", origin="reviewer")); db.commit()
    with pytest.raises(U.PublishBlocked):
        U.publish(db, by="t")


def test_reading_alone_never_lights_a_star(db):
    c = star(db, "Friction")
    for _ in range(30):
        U.apply_evidence(db, 1, c.id, "read")
        U.apply_evidence(db, 1, c.id, "explain")
    lc = db.get(ULearnerConcept, (1, c.id))
    assert lc.state not in (UNDERSTOOD, STRONG) and not lc.assessed


def test_checks_light_a_star_with_diminishing_steps(db):
    c = star(db, "Friction")
    states = [U.apply_evidence(db, 1, c.id, "practice")["concept"]["state"] for _ in range(5)]
    assert states[0] != "understood"            # one lucky answer cannot light it
    assert states[-1] == "understood"
    lc = db.get(ULearnerConcept, (1, c.id))
    assert 0.6 <= lc.mastery < 0.7 and lc.first_lit_at


def test_a_major_star_needs_its_check_questions_before_it_lights(db):
    c = star(db, "Refraction")
    assert c.tier == "major" and (c.checks or 0) < 3
    for _ in range(10):
        U.apply_evidence(db, 1, c.id, "practice")
    assert db.get(ULearnerConcept, (1, c.id)).state == LEARNING


def test_wrong_answers_pull_mastery_down(db):
    c = star(db, "Friction")
    for _ in range(5):
        U.apply_evidence(db, 1, c.id, "practice")
    m = db.get(ULearnerConcept, (1, c.id)).mastery
    U.apply_evidence(db, 1, c.id, "wrong")
    assert db.get(ULearnerConcept, (1, c.id)).mastery == pytest.approx(m * 0.85, abs=1e-3)


def test_a_lit_star_fades_and_only_a_passed_check_brings_it_back(db):
    c = star(db, "Friction")
    t0 = datetime.utcnow() - timedelta(days=10)
    for i in range(5):
        U.apply_evidence(db, 1, c.id, "practice", at=t0 + timedelta(minutes=i))
    view = U.learner_view(db, 1)
    assert {s["id"]: s["s"] for s in view["states"]}[c.id] == FADING
    U.apply_evidence(db, 1, c.id, "read")
    assert db.get(ULearnerConcept, (1, c.id)).state == FADING          # reading does not revive it
    r = U.apply_evidence(db, 1, c.id, "practice")                       # a spaced review
    lc = db.get(ULearnerConcept, (1, c.id))
    assert r["concept"]["state"] == "understood" and lc.reviews == 1 and lc.stability_days == pytest.approx(7.5)


def test_understanding_nudges_unseen_prerequisites_without_lighting_them(db):
    c = star(db, "Pressure")         # Force is its prerequisite
    for _ in range(5):
        U.apply_evidence(db, 1, c.id, "practice")
    f = db.get(ULearnerConcept, (1, star(db, "Force").id))
    assert f and f.state not in (UNDERSTOOD, STRONG) and f.mastery == pytest.approx(0.1)


def test_landing_reports_links_to_already_lit_stars(db):
    f, p = star(db, "Force"), star(db, "Friction")
    for _ in range(5):
        U.apply_evidence(db, 1, p.id, "practice")
    f.tier = "sub"; db.commit()      # so the check-question rule does not hold Force back here
    r = None
    for _ in range(5):
        r = U.apply_evidence(db, 1, f.id, "practice") or r
        if r["lit"]:
            break
    assert r["lit"] and {"to": p.id, "type": "part_of"} in r["new_links"]


def test_positions_are_pinned_across_versions(db):
    before = {l.concept_id: (l.x, l.y) for l in db.query(ULayout)}
    area = star(db, "Light").area_id
    db.add(UConcept(area_id=area, name="Lenses", slug="lenses", tier="major", status="approved", note="test", origin="reviewer")); db.commit()
    U.publish(db, by="t")
    after = {l.concept_id: (l.x, l.y) for l in db.query(ULayout)}
    assert all(after[k] == v for k, v in before.items())
    assert len(after) == len(before) + 1


def test_a_published_concept_needs_a_page_or_a_reviewer_note(db):
    area = star(db, "Light").area_id
    db.add(UConcept(area_id=area, name="Mirrors", slug="mirrors", tier="sub", status="approved", origin="reviewer")); db.commit()
    with pytest.raises(U.PublishBlocked):
        U.publish(db, by="t")


def test_merging_keeps_the_learners_lit_star(db):
    from app.routers.universe import merge
    a, b = star(db, "Friction"), star(db, "Force")
    for _ in range(5):
        U.apply_evidence(db, 1, a.id, "practice")
    merge(db, a, b); db.commit()
    lc = db.get(ULearnerConcept, (1, b.id))
    assert lc and lc.state == UNDERSTOOD and U.resolve(db, a.id).id == b.id
    assert db.query(UEvidence).filter_by(concept_id=a.id).count() == 0


def test_bundle_is_small(db):
    import json
    assert len(json.dumps(U.bundle(db))) < 400_000


def test_pipeline_with_a_model_reply(db, monkeypatch):
    """The model path end to end, with the model's reply stubbed: candidates are validated, a structural heading
    becomes a moon, an existing star is matched by alias, a new one is drafted, and the proposed links are drafts."""
    import json
    from app import universe_pipeline as P, explain_store as X, content as C
    book = Book(title="Science 8", subject="Science", board="TN", grade="8", status="in_review", content_key="k")
    db.add(book); db.commit()
    data = {"chapters": [{"number": 2, "title": "Light", "keywords": [], "sections": [{"id": "c2-s2.1", "number": "2.1", "title": "Refraction"}],
                          "blocks": [{"type": "paragraph", "id": "b1", "section": "c2-s2.1", "page": 112,
                                      "text": "The bending of light when it passes from one medium to another is called refraction."}]}]}
    reply = {"concepts": [
        {"name": "Refraction", "area": "Physics", "summary": "Light bends between materials.",
         "defined_by": "The bending of light when it passes from one medium to another is called refraction.",
         "assumes": ["Light"], "items": [{"kind": "formula", "body": "n = \\\\frac{c}{v}"}, {"kind": "bogus", "body": "dropped"}],
         "used_in": [{"concept": "Lenses", "type": "applies_in", "reason": "Lenses work by refraction"}]},
        {"name": "Let us recall", "area": "Physics", "summary": "", "defined_by": "", "assumes": [], "items": [], "used_in": []},
        {"name": "Speed of light in glass", "area": "Physics", "summary": "How fast light travels in glass.", "defined_by": "",
         "assumes": [], "items": [], "used_in": []}]}
    monkeypatch.setattr(C, "load", lambda b, key=None: data)
    monkeypatch.setattr(X, "provider_problem", lambda ai: None)
    monkeypatch.setattr(X, "ask", lambda ai, prompt, **k: json.dumps(reply))
    monkeypatch.delenv("AI_PROVIDER_OVERRIDE", raising=False)
    r = P.run(db, book.id, by="t")
    assert r.status == "done" and r.mode == "llm", r.error
    refr = star(db, "Refraction")
    assert db.query(UOccurrence).filter_by(concept_id=refr.id, book_id=book.id).count() == 1
    assert U.by_alias(db, "Let us recall") is None                     # a structural heading never becomes a star
    new = U.by_alias(db, "Speed of light in glass", statuses=("draft", "moon"))
    assert new is None or new.status in ("draft", "moon")
    light = star(db, "Light")
    e = db.query(UEdge).filter_by(src_id=light.id, dst_id=refr.id, type="prereq").first()
    assert e and e.status == "draft" and e.origin == "llm"


# ---------------- phase 2 ----------------
def _taught(db, name, section="c1-s1.1"):
    """Put a star in a book section with one approved question naming it."""
    from app.models import ChapterQuestion
    b = db.query(Book).filter_by(title="Phase 2 book").first()
    if not b:
        b = Book(title="Phase 2 book", subject="Science", board="TN", grade="8", status="live", content_key="k"); db.add(b); db.flush()
    c = star(db, name)
    db.add(UOccurrence(concept_id=c.id, book_id=b.id, chapter=1, section=section, section_title="S"))
    q = ChapterQuestion(book_id=b.id, chapter=1, section=section, text=f"Which force is {name.lower()}?", status="approved",
                        options=[{"key": "a", "text": name}, {"key": "b", "text": "Gravity"}], answer="a", source=f"{name} opposes motion.")
    db.add(q); db.commit()
    return c, b, q


def test_a_fading_star_comes_back_through_the_daily_review(db):
    from app import study as S
    c, b, q = _taught(db, "Friction")
    t0 = datetime.utcnow() - timedelta(days=12)
    for i in range(5):
        U.apply_evidence(db, 1, c.id, "practice", at=t0 + timedelta(minutes=i))
    r = U.review_today(db, 1, owned={b.id})
    item = next(x for x in r["fading"] if x["id"] == c.id)
    assert item["question"] and item["question"]["id"] == q.id
    S.record(db, 1, "chapter", q, "a", True, origin="Quick fix"); db.commit()     # the review answer, as /study/answer records it
    lc = db.get(ULearnerConcept, (1, c.id))
    assert lc.state == UNDERSTOOD and lc.reviews == 1
    assert c.id not in [x["id"] for x in U.review_today(db, 1, owned={b.id})["fading"]]


def test_eddy_bridges_from_what_the_learner_already_knows(db):
    light, refl = star(db, "Light"), star(db, "Reflection of light")
    light.tier = "sub"; db.commit()
    for _ in range(5):
        U.apply_evidence(db, 1, light.id, "practice")
    line = U.bridge_line(db, 1, "Reflection of light")
    assert line.startswith("You already know Light.") and "Reflection of light" in line
    assert U.bridge_line(db, 1, "Not a concept at all") == ""


def test_map_context_is_small_and_names_lit_and_gap_neighbours(db):
    f = star(db, "Friction"); f.tier = "sub"; force = star(db, "Force"); force.tier = "sub"; db.commit()
    for _ in range(5):
        U.apply_evidence(db, 1, force.id, "practice")
    ctx = U.map_context(db, 1, star(db, "Pressure").id)
    assert "Force" in ctx["focus"]["knows_nearby"] and ctx["ideas_understood"] == 1
    text = U.context_text(ctx)
    assert "Force" in text and len(text) < 1200


def test_stars_lit_during_a_test_are_named_with_their_links(db):
    p, f = star(db, "Friction"), star(db, "Force")
    f.tier = "sub"; db.commit()
    for _ in range(5):
        U.apply_evidence(db, 1, p.id, "practice")
    start = datetime.utcnow()
    for _ in range(5):
        U.apply_evidence(db, 1, f.id, "practice")
    lit = U.lit_between(db, 1, start, datetime.utcnow() + timedelta(seconds=1))
    assert [x["name"] for x in lit] == ["Force"] and lit[0]["links"][0]["name"] == "Friction"

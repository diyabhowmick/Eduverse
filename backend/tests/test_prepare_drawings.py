"""Pass 4 of writing ahead (prepare.drawings): a drawing for each level 1 explanation, made during processing.
In-memory database, a stand-in model that counts its calls; no AI and no cost.

Run either way, from the repository root or from backend/:
    python backend/tests/test_prepare_drawings.py
    python -m pytest backend/tests/test_prepare_drawings.py
"""
import json
import os
import re
import sys
import tempfile
import threading

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))   # backend/, so "app" imports

from fastapi.testclient import TestClient                  # noqa: E402
from sqlalchemy import create_engine                       # noqa: E402
from sqlalchemy.orm import sessionmaker                    # noqa: E402

from app import draw_ai, prepare                           # noqa: E402
from app.db import get_db                                  # noqa: E402
from app.main import app                                   # noqa: E402
from app.models import Base, Book, Drawing, Explanation, PrepJob, Setting, User   # noqa: E402
from app.routers.drawings import publish_block            # noqa: E402
from app.routers.learn import job_out                     # noqa: E402
from app.routers.review import _drawings_waiting          # noqa: E402
from app.security import current_user                      # noqa: E402

TRIANGLE = json.dumps({"points": {"A": {}, "B": {}, "C": {}},
                       "segments": [{"from": "A", "to": "B", "length": 3}, {"from": "B", "to": "C", "length": 4}, {"from": "C", "to": "A", "length": 5}]})
LYING = json.dumps({"points": {"A": {}, "B": {}, "C": {}},
                    "segments": [{"from": "A", "to": "B", "length": 3, "label": "9"}, {"from": "B", "to": "C", "length": 4}, {"from": "C", "to": "A", "length": 5}]})


class Model:
    """Answers by term and counts calls. Thread-safe: pass 4 calls it from the worker pool."""
    def __init__(self, answers):
        self.answers, self.calls, self.lock = answers, [], threading.Lock()

    def __call__(self, ai, prompt, *, json_mode=False, usage=None, max_tokens=0):
        term = re.search(r'tapped the term "([^"]+)"', prompt).group(1)
        with self.lock:
            self.calls.append(term)
        usage.update(prompt=1700, completion=120)
        return self.answers.get(term, '{"skip": "not a shape"}')


class World:
    def __init__(self, on=True, cap=40):
        # A file, not ":memory:" with one shared connection: pass 4's workers each open their own session, as they do
        # in production, and SQLite refuses one connection used from several threads at once. Same timeout as db.py.
        fd, path = tempfile.mkstemp(suffix=".db"); os.close(fd)
        engine = create_engine(f"sqlite:///{path}", connect_args={"check_same_thread": False, "timeout": 30})
        Base.metadata.create_all(engine)
        self.Session = sessionmaker(bind=engine)
        self.db = self.Session()
        self.db.add(Setting(key="features", value={"drawings_in_prepare": on}))
        self.ai = {"provider": "stub", "providers": {"stub": {"model": "stub-model"}}, "prestore": {"drawing_calls_per_book": cap}}
        self.book = Book(title="Mathematics Standard 10", subject="Mathematics", board="TN", grade="10", status="in_review", content_key="k")
        self.other = Book(title="Mathematics Standard 9", subject="Mathematics", board="TN", grade="9", status="live", content_key="k9")
        self.db.add_all([self.book, self.other]); self.db.flush()
        self.job = PrepJob(book_id=self.book.id, styles=["concept_clarity"]); self.db.add(self.job); self.db.commit()

    def explain(self, term, chapter=1, style="concept_clarity", book=None):
        b = book or self.book
        e = Explanation(scope="book", anchor=f"book:{b.id}:k:ch{chapter}:kw:{term}", level=1, style=style, book_id=b.id, term=term,
                        text=f"{term} explained simply.", status="candidate", source="prepared")
        self.db.add(e); self.db.commit()
        return e

    def run(self, model):
        return prepare.drawings(self.db, self.job, self.book, self.ai, {"model": "stub-model"}, session=self.Session, ask=model)

    def rows(self):
        self.db.expire_all()
        return self.db.query(Drawing).order_by(Drawing.id).all()


def test_drawings_are_made_attached_and_reported():
    w = World()
    pyth = w.explain("Pythagoras theorem")
    w.explain("Pythagoras theorem", style="exam")                 # the same place in a second style: still one picture
    bad = w.explain("right triangle")
    w.explain("photosynthesis", chapter=2)
    m = Model({"Pythagoras theorem": TRIANGLE, "right triangle": LYING})
    rep = w.run(m)
    assert sorted(m.calls) == ["Pythagoras theorem", "photosynthesis", "right triangle", "right triangle"], m.calls   # one retry
    rows = {d.term: d for d in w.rows()}
    assert len(w.rows()) == 3
    assert (rows["Pythagoras theorem"].status, rows["Pythagoras theorem"].explanation_id) == ("pending", pyth.id)
    assert (rows["right triangle"].status, rows["right triangle"].explanation_id) == ("rejected", bad.id)
    assert rows["photosynthesis"].status == "skipped" and json.loads(rows["photosynthesis"].script) == {"skip": "not a shape"}
    assert rows["Pythagoras theorem"].concept_key == draw_ai.concept_key("Pythagoras theorem", "Mathematics")
    assert {k: rep[k] for k in ("places", "attempted", "drawn", "skipped", "gate_rejected", "reused", "cap_stopped")} == \
        {"places": 3, "attempted": 3, "drawn": 1, "skipped": 1, "gate_rejected": 1, "reused": 0, "cap_stopped": 0}
    assert w.job.drawings == rep and w.job.tokens == 4 * (1700 + 120)


def test_a_second_run_spends_nothing_and_adds_nothing():
    w = World()
    for t in ("Pythagoras theorem", "photosynthesis"):
        w.explain(t)
    w.run(Model({"Pythagoras theorem": TRIANGLE}))
    before = [(d.id, d.status) for d in w.rows()]
    again = Model({"Pythagoras theorem": TRIANGLE})
    rep = w.run(again)
    assert again.calls == [], again.calls                         # the skip is remembered too
    assert [(d.id, d.status) for d in w.rows()] == before
    assert rep["attempted"] == 0 and rep["reused"] == 0


def test_the_cap_stops_cleanly_and_says_so():
    w = World(cap=1)
    for t in ("Pythagoras theorem", "area of a rectangle", "perimeter of a square"):
        w.explain(t)
    m = Model({})
    rep = w.run(m)
    assert len(m.calls) == 1 and rep["cap_stopped"] == 2
    assert "limit of 1 model calls" in rep["note"] and "Model calls for drawings, per book" in rep["note"]
    again = Model({})
    rep = w.run(again)                                            # the cap counts across runs, not per run
    assert again.calls == [] and rep["cap_stopped"] == 2


def test_a_small_cap_is_spread_over_the_chapters_drawable_terms_first():
    """Three calls for three chapters: one in each, the drawable term first. Reading order would spend all three on
    chapter 1 (evaporation, isosceles triangle, acute angle); chapters in turn without the vocabulary would ask
    about evaporation and food chain, the terms the model declines."""
    w = World(cap=3)
    book = {1: ["evaporation", "isosceles triangle", "acute angle", "rhombus"], 2: ["food chain", "chord"], 3: ["parallelogram"]}
    chapter_of = {}
    for ch, terms in book.items():
        for t in terms:
            chapter_of[w.explain(t, chapter=ch).id] = ch
    m = Model({t: TRIANGLE for terms in book.values() for t in terms})
    rep = w.run(m)
    assert sorted(m.calls) == ["chord", "isosceles triangle", "parallelogram"], m.calls
    drawn = {chapter_of[d.explanation_id] for d in w.rows() if d.status == "pending"}
    assert drawn == {1, 2, 3}, drawn
    assert rep["cap_stopped"] == 4


def test_the_vocabulary_agrees_with_the_eval_terms():
    """drawable() ranks; tools/drawing_terms.txt says by hand which terms a drawing helps. They must agree."""
    path = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "tools", "drawing_terms.txt")
    rows = [[c.strip() for c in line.split("|")] for line in open(path, encoding="utf-8") if line.strip() and not line.startswith("#")]
    wrong = [(expect, term) for expect, _subject, _grade, term, *_ in rows if draw_ai.drawable(term) != (expect == "draw")]
    assert not wrong, wrong
    assert len(rows) >= 30


def test_an_approved_drawing_of_the_same_concept_is_reused_as_pending():
    w = World()
    src_e = w.explain("Pythagoras theorem", book=w.other)
    w.db.add(Drawing(explanation_id=src_e.id, term="Pythagoras theorem", script=TRIANGLE, svg="<svg/>", status="approved",
                     source="generated", concept_key=draw_ai.concept_key("Pythagoras theorem", "Mathematics")))
    w.db.commit()
    e = w.explain("theorem of Pythagoras")                        # other words, same concept key
    w.explain("Pythagoras theorem", chapter=4)                    # and the same concept in another chapter
    m = Model({})
    rep = w.run(m)
    assert m.calls == [] and rep["reused"] == 2
    copy = next(d for d in w.rows() if d.explanation_id == e.id)
    assert (copy.status, copy.source, copy.svg) == ("pending", "reused", "<svg/>")   # judged again, never pre-approved


def test_the_same_concept_twice_in_one_book_is_drawn_once():
    w = World()
    w.explain("right triangle")
    w.explain("right triangles", chapter=3)
    m = Model({"right triangle": TRIANGLE, "right triangles": TRIANGLE})
    rep = w.run(m)
    assert len(m.calls) == 1 and rep["drawn"] == 1 and rep["reused"] == 1
    assert [d.status for d in w.rows()] == ["pending", "pending"]


def test_publish_is_blocked_until_the_drawing_is_decided_and_the_reviewer_is_told():
    w = World()
    w.explain("Pythagoras theorem")
    w.run(Model({"Pythagoras theorem": TRIANGLE}))
    msg = publish_block(w.db, w.book)
    assert msg and msg.startswith("1 drawing is still waiting for a reviewer")
    assert _drawings_waiting(w.db, w.book) == {"pending_drawings": 1}
    d = w.rows()[0]; d.status = "approved"; w.db.commit()
    assert publish_block(w.db, w.book) is None and _drawings_waiting(w.db, w.book) == {}


def test_off_means_no_pass_no_gate_no_new_fields():
    w = World(on=False)
    e = w.explain("Pythagoras theorem")
    assert not prepare.want_drawings(w.db, w.book)
    assert prepare.drawing_plan(w.db, w.book, []) == 0             # the estimate and the job size are as before
    w.db.add(Drawing(explanation_id=e.id, term="x", script=TRIANGLE, status="pending")); w.db.commit()
    assert publish_block(w.db, w.book) is None                     # nobody is held up by a feature that is off
    assert _drawings_waiting(w.db, w.book) == {}                   # the book view has no new field
    assert "drawings" not in job_out(w.job)                        # nor the job report


def test_the_queue_filters_to_one_book_and_names_it():
    w = World()
    w.explain("Pythagoras theorem")
    w.run(Model({"Pythagoras theorem": TRIANGLE}))
    w.db.add(Drawing(term="from the eval tool", script=TRIANGLE, status="pending")); w.db.commit()
    rev = User(email="r@x", name="R", password_hash="-", role="reviewer"); w.db.add(rev); w.db.commit()
    app.dependency_overrides[get_db] = lambda: w.db
    app.dependency_overrides[current_user] = lambda: rev
    try:
        http = TestClient(app)
        everything = http.get("/api/review/drawings").json()
        assert len(everything["drawings"]) == 2 and everything["book"] is None
        one = http.get(f"/api/review/drawings?book={w.book.id}").json()
        assert [d["term"] for d in one["drawings"]] == ["Pythagoras theorem"]
        assert one["book"] == {"id": w.book.id, "title": "Mathematics Standard 10"}
        assert one["drawings"][0]["book"] == {"id": w.book.id, "title": "Mathematics Standard 10"}
        assert one["counts"]["pending"] == 1
    finally:
        app.dependency_overrides.clear()


def test_concept_keys():
    k = draw_ai.concept_key
    assert k("Pythagoras theorem", "Mathematics") == k("theorem of Pythagoras", "Mathematics") == k("Pythagoras' Theorem", "Mathematics")
    assert k("right triangles", "Maths") == k("right triangle", "Maths")
    assert k("cell", "Biology") != k("cell", "Physics")            # the subject keeps two meanings apart
    assert k("the", "Mathematics") == ""                           # nothing left to key on: never reused


if __name__ == "__main__":
    failed = 0
    for name, fn in [(k, v) for k, v in dict(globals()).items() if k.startswith("test_") and callable(v)]:
        try:
            fn()
            print(f"PASS  {name}")
        except Exception as e:                      # noqa: BLE001  report every failure, then exit non-zero
            failed += 1
            print(f"FAIL  {name}: {type(e).__name__}: {e}")
    print(f"\n{'all passed' if not failed else f'{failed} failed'}")
    sys.exit(1 if failed else 0)

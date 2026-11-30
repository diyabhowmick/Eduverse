"""Recaps (feature C): pass 5 of writing ahead (prepare.recaps), the gate (recaps.check), the reviewer's queue
(routers/recaps.py), the publish gate and what a student is sent. A temp-file database (pass 5's model calls run on
worker threads), stand-in book content and a stand-in model that counts its calls; no AI and no cost.

Run either way, from the repository root or from backend/:
    python backend/tests/test_recaps.py
    python -m pytest backend/tests/test_recaps.py
"""
import json
import os
import re
import sys
import tempfile
import threading
import uuid

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))   # backend/, so "app" imports

from fastapi.testclient import TestClient                  # noqa: E402
from sqlalchemy import create_engine                       # noqa: E402
from sqlalchemy.orm import sessionmaker                    # noqa: E402

from app import content as C, prepare, recaps as R         # noqa: E402
from app.db import get_db                                  # noqa: E402
from app.main import app                                   # noqa: E402
from app.models import AiUsage, AuditLog, Base, Book, ChapterExtra, PrepJob, Purchase, Setting, User   # noqa: E402
from app.routers.learn import job_out                     # noqa: E402
from app.routers.recaps import publish_block              # noqa: E402
from app.routers.review import _drawings_waiting          # noqa: E402
from app.security import current_user                      # noqa: E402

LEAF = ("Leaves are the food factories of a plant. A leaf has a flat blade and a stalk called the petiole. "
        "The green colour of a leaf comes from chlorophyll, which traps sunlight. Tiny pores called stomata let gases in and out. "
        "A leaf has many veins that carry water to every cell. Most leaves are thin, so that light reaches every cell inside them. "
        "Plants such as the banyan have broad leaves, while pine trees have needle shaped leaves that lose little water.")
ROOT = ("Roots hold the plant firmly in the soil. They take in water and minerals from the soil through tiny root hairs. "
        "A tap root has one main root with smaller side roots, as in a mango tree. A fibrous root has many thin roots of the same size, "
        "as in grass and wheat. Some roots store food, as in carrot and radish. Roots grow down into the soil, towards water, "
        "and away from light. A root has no leaves and no buds.")
LIGHT = ("Light travels in straight lines. It moves at about 300000 kilometres every second in empty space. "
         "Objects that give out their own light, such as the Sun, are called luminous. Objects that do not give out light, "
         "such as the Moon and a book, are non luminous. We see a non luminous object when light from it enters our eyes. "
         "A shadow forms when an opaque object blocks the path of light. Shadows are dark because no light reaches that place.")


def block(i, sec, text, page, t="paragraph"):
    return {"type": t, "text": text, "page": page, "id": f"b{i}", "section": sec}


DATA = {"book": {}, "toc": [], "chapters": [
    {"number": 0, "title": "Before you begin", "sections": [{"id": "c0-intro", "number": "", "title": "Introduction"}],
     "blocks": [block(1, "c0-intro", "A word to the student. " * 20, 1)], "keywords": []},
    {"number": 1, "title": "Plant Life", "keywords": [{"term": "Chlorophyll", "key": "chlorophyll", "id": "k1"}, {"term": "Stomata", "key": "stomata", "id": "k2"}],
     "sections": [{"id": "c1-s1.1", "number": "1.1", "title": "The Leaf"}, {"id": "c1-s1.2", "number": "1.2", "title": "The Root"},
                  {"id": "c1-s1.3", "number": "1.3", "title": "Too Short"}],
     "blocks": [block(2, "c1-s1.1", "The Leaf", 2, "heading"), block(3, "c1-s1.1", LEAF, 2),
                block(4, "c1-s1.2", "The Root", 2, "heading"), block(5, "c1-s1.2", ROOT, 3),
                block(6, "c1-s1.3", "Too Short", 3, "heading"), block(7, "c1-s1.3", "A stem holds the plant up.", 3)]},
    {"number": 2, "title": "Light", "keywords": [{"term": "Luminous", "key": "luminous", "id": "k3"}],
     "sections": [{"id": "c2-s2.1", "number": "2.1", "title": "How Light Travels"}],
     "blocks": [block(8, "c2-s2.1", "How Light Travels", 5, "heading"), block(9, "c2-s2.1", LIGHT, 5)]},
]}

for _ch in DATA["chapters"]:                                 # the fields content.page_view reads from a keyword
    for _k in _ch["keywords"]:
        _k.update(definition="", signals=[], prerequisite=False)

GOOD = {
    "The Leaf": ["Leaves are where a plant makes its food.", "Chlorophyll gives a leaf its green colour and traps sunlight.",
                 "Stomata are tiny pores that let gases in and out.", "Veins carry water to every cell of the leaf."],
    "The Root": ["Roots hold a plant in the soil and take in water and minerals.", "A tap root has one main root; a fibrous root has many thin ones.",
                 "Some roots, like carrot and radish, store food."],
    "How Light Travels": ["Light travels in straight lines, at about 300000 kilometres every second.",
                          "The Sun gives out its own light, so it is luminous; the Moon does not.", "A shadow forms where an opaque object blocks light."],
}


class Model:
    """Answers by section title and counts calls. Thread-safe: pass 5 calls it from the worker pool."""
    def __init__(self, answers):
        self.answers, self.calls, self.prompts, self.lock = answers, [], [], threading.Lock()

    def __call__(self, ai, prompt, *, json_mode=False, usage=None, max_tokens=0):
        title = re.search(r"Section [\d.]+ (.+):", prompt).group(1)
        with self.lock:
            self.calls.append(title); self.prompts.append(prompt)
            n = self.calls.count(title)
        usage.update(prompt=len(prompt) // 4, completion=60)
        a = self.answers.get(title, GOOD.get(title))
        a = a(n) if callable(a) else a
        return json.dumps({"bullets": a})


class World:
    def __init__(self, recaps_on=True, to_students=False, cap=200, status="in_review"):
        fd, path = tempfile.mkstemp(suffix=".db"); os.close(fd)
        engine = create_engine(f"sqlite:///{path}", connect_args={"check_same_thread": False, "timeout": 30})
        Base.metadata.create_all(engine)
        self.Session = sessionmaker(bind=engine)
        self.db = self.Session()
        self.db.add(Setting(key="features", value={"recaps_in_prepare": recaps_on, "recaps_to_students": to_students}))
        self.ai = {"provider": "stub", "providers": {"stub": {"model": "stub-model"}}, "prestore": {"recaps_per_book": cap}}
        key = "books/1/v" + uuid.uuid4().hex[:8]
        self.book = Book(title="Science Standard 6", subject="Science", board="TN", grade="6", status=status, content_key=key,
                         live_key=key if status == "live" else "")
        self.db.add(self.book); self.db.flush()
        self.users = {r: User(email=f"{r}@x", name=r.title(), password_hash="-", role=r) for r in ("reviewer", "student")}
        self.db.add_all(self.users.values()); self.db.flush()
        self.db.add(Purchase(user_id=self.users["student"].id, book_id=self.book.id, status="paid"))
        self.job = PrepJob(book_id=self.book.id, styles=["concept_clarity"]); self.db.add(self.job); self.db.commit()
        self._load = C.load
        C.load = lambda book, key=None: DATA
        self.who = self.users["reviewer"]
        app.dependency_overrides[get_db] = lambda: self.db
        app.dependency_overrides[current_user] = lambda: self.who
        self.http = TestClient(app)

    def close(self):
        C.load = self._load
        app.dependency_overrides.clear()

    def run(self, model):
        return prepare.recaps(self.db, self.job, self.book, self.ai, {"model": "stub-model"}, ask=model)

    def rows(self):
        self.db.expire_all()
        return {r.subtopic_key: r for r in self.db.query(ChapterExtra).all()}


def world(**kw):
    def wrap(fn):
        def run():
            w = World(**kw)
            try:
                fn(w)
            finally:
                w.close()
        run.__name__ = fn.__name__
        return run
    return wrap


# ---- pass 5 ----------------------------------------------------------------------------------------------------
@world()
def test_each_recap_attaches_to_its_own_section(w):
    m = Model({})
    rep = w.run(m)
    assert sorted(m.calls) == ["How Light Travels", "The Leaf", "The Root"], m.calls     # not the intro, not the short one
    rows = w.rows()
    assert set(rows) == {"c1-s1.1", "c1-s1.2", "c2-s2.1"}
    for sid, ch, title in (("c1-s1.1", 1, "The Leaf"), ("c1-s1.2", 1, "The Root"), ("c2-s2.1", 2, "How Light Travels")):
        r = rows[sid]
        assert (r.chapter, r.kind, r.status, r.version, r.data["bullets"]) == (ch, "recap", "pending", w.book.content_key, GOOD[title]), (sid, r.data)
        assert r.reviewed_by == "" and r.data["attempts"] == 1 and r.data["model"] == "stub-model"
    # the prompt carried that section's text and no other's
    leaf = next(p for p in m.prompts if "Section 1.1 The Leaf" in p)
    assert "stomata" in leaf and "tap root" not in leaf and "luminous" not in leaf
    assert {k: rep[k] for k in ("sections", "short", "attempted", "written", "gate_rejected", "retried", "cap_stopped")} == \
        {"sections": 4, "short": 1, "attempted": 3, "written": 3, "gate_rejected": 0, "retried": 0, "cap_stopped": 0}
    assert w.job.recaps == rep and job_out(w.job)["recaps"] == rep
    assert w.db.query(AiUsage).filter(AiUsage.where == "recap").count() == 3


@world()
def test_a_rerun_spends_nothing(w):
    w.run(Model({}))
    before = {k: (r.id, r.status) for k, r in w.rows().items()}
    again = Model({})
    rep = w.run(again)
    assert again.calls == [] and rep["attempted"] == 0 and rep["already"] == 3
    assert {k: (r.id, r.status) for k, r in w.rows().items()} == before


@world(cap=2)
def test_the_cap_stops_cleanly_and_reaches_both_chapters(w):
    m = Model({})
    rep = w.run(m)
    assert sorted(m.calls) == ["How Light Travels", "The Leaf"], m.calls      # one per chapter in turn, not 1.1 and 1.2
    assert rep["cap_stopped"] == 1 and "limit of 2 recaps" in rep["note"] and "Recaps per book" in rep["note"]
    again = Model({})
    rep = w.run(again)                                        # the cap counts across runs
    assert again.calls == [] and rep["cap_stopped"] == 1


@world()
def test_an_invented_number_is_refused_after_one_retry_and_nothing_is_shown(w):
    bad = ["Roots hold a plant in the soil.", "A root takes in 40 litres of water a day.", "Some roots, like carrot, store food."]
    m = Model({"The Root": bad})
    rep = w.run(m)
    assert m.calls.count("The Root") == 2                     # the first answer and one retry, no more
    retry = [p for p in m.prompts if "Section 1.2 The Root" in p][1]
    assert '"40" is not in this section' in retry             # the findings quoted back
    r = w.rows()["c1-s1.2"]
    assert r.status == "rejected" and r.reviewed_by == "" and any(f["code"] == "number" for f in r.data["checks"])
    assert rep["gate_rejected"] == 1 and rep["written"] == 2


@world()
def test_the_retry_can_put_it_right(w):
    m = Model({"The Root": lambda n: ["Roots hold a plant in the soil.", "A root takes in 40 litres a day.", "Carrot roots store food."] if n == 1 else GOOD["The Root"]})
    rep = w.run(m)
    r = w.rows()["c1-s1.2"]
    assert r.status == "pending" and r.data["attempts"] == 2 and r.data["bullets"] == GOOD["The Root"]
    assert any(f["code"] == "number" for f in r.data["first_checks"]) and rep["retried"] == 1


@world()
def test_a_recap_copied_from_the_book_is_flagged_not_refused(w):
    copied = ["Roots hold the plant firmly in the soil.", "They take in water and minerals from the soil through tiny root hairs.",
              "Some roots store food, as in carrot and radish."]
    rep = w.run(Model({"The Root": copied}))
    r = w.rows()["c1-s1.2"]
    assert r.status == "pending" and [f["code"] for f in r.data["checks"]] == ["verbatim"]
    assert rep["warned"] == 1


# ---- the gate ----------------------------------------------------------------------------------------------------
def codes(bullets, source=ROOT, terms=("chlorophyll", "stomata", "luminous")):
    return sorted({f["code"] for f in R.check(bullets, source, list(terms)) if f["severity"] == "error"})


def test_the_gate():
    ok = GOOD["The Root"]
    assert codes(ok) == []
    assert codes(ok[:2]) == ["count"]                                                      # two points
    assert codes(ok + ["Roots grow towards water.", "A root has no buds.", "Roots grow down."]) == ["count"]
    assert codes(ok + ["Roots grow."]) == ["short"]
    assert codes(ok + ["Roots " + "really " * 30 + "grow."]) == ["length", "long"]
    assert codes(ok + ["Roots were first studied by Darwin."]) == ["name"]                 # a name the section never has
    assert codes(ok + ["Roots have no chlorophyll at all."]) == ["term"]                   # a term from another section
    assert codes(ok + ["Roots take in CO2 from the soil."]) == ["formula"]
    assert codes(ok + ["There are three kinds of roots."]) == ["number"]                   # "three" is a number too
    assert codes(ok + ["A tap root has one main root, as in a mango tree."]) == []          # "one" is not counted
    assert codes(["Light travels at about 300,000 kilometres every second.", "The Sun is luminous.", "A shadow forms behind opaque objects."],
                 source=LIGHT) == []                                                       # 300,000 and 300000 are the same number
    warn = R.check(["Roots hold a plant down.", "Water rises through xylem vessels.", "Carrot roots store food."], ROOT, [])
    assert [f["code"] for f in warn] == ["new_word"] and "xylem" in warn[0]["message"]


# ---- reviewing, publishing, students --------------------------------------------------------------------------------
@world()
def test_publish_is_blocked_until_each_recap_is_decided(w):
    w.run(Model({}))
    assert "3 recaps are still waiting for a reviewer" in publish_block(w.db, w.book)
    assert _drawings_waiting(w.db, w.book) == {"pending_recaps": 3}
    q = w.http.get(f"/api/review/recaps?book={w.book.id}").json()
    assert q["counts"] == {"pending": 3, "gate": 0, "rejected": 0, "approved": 0}
    assert [r["section"]["number"] for r in q["recaps"]] == ["1.1", "1.2", "2.1"]          # in the book's order
    first = q["recaps"][0]
    assert first["section"] == {"id": "c1-s1.1", "number": "1.1", "title": "The Leaf"} and "stomata" in first["text"]   # beside its own text
    ids = [r["id"] for r in q["recaps"]]
    assert w.http.post(f"/api/review/recaps/{ids[0]}/approve", json={}).status_code == 200
    assert w.http.post(f"/api/review/recaps/{ids[1]}/reject", json={"note": "Says too little"}).status_code == 200
    assert "1 recap is still waiting" in publish_block(w.db, w.book)
    assert w.http.post(f"/api/review/recaps/{ids[2]}/approve", json={}).status_code == 200
    assert publish_block(w.db, w.book) is None and _drawings_waiting(w.db, w.book) == {}
    assert w.db.query(AuditLog).filter(AuditLog.action.like("recap.%")).count() == 3


@world()
def test_a_reviewer_edit_goes_through_the_gate(w):
    w.run(Model({}))
    rid = w.rows()["c1-s1.2"].id
    invented = ["Roots hold a plant in the soil.", "A root drinks 40 litres a day.", "Carrot roots store food."]
    chk = w.http.post(f"/api/review/recaps/{rid}/check", json={"bullets": invented}).json()
    assert not chk["ok"] and chk["findings"][0]["code"] == "number"
    r = w.http.post(f"/api/review/recaps/{rid}/approve", json={"bullets": invented})
    assert r.status_code == 409 and "40" in r.json()["detail"]
    assert w.http.post(f"/api/review/recaps/{rid}/reject", json={}).status_code == 422             # a reason is required
    edit = ["Roots hold a plant firmly in the soil.", "Root hairs take in water and minerals.", "Carrot and radish roots store food."]
    r = w.http.post(f"/api/review/recaps/{rid}/approve", json={"bullets": edit + ["  "]}).json()
    assert r["status"] == "approved" and r["bullets"] == edit and r["edited"] and r["original"] == GOOD["The Root"]
    row = w.rows()["c1-s1.2"]
    assert row.data["source"] == "edited" and row.reviewed_by == "reviewer@x"


@world()
def test_a_gate_refusal_cannot_be_reopened_into_pending(w):
    w.run(Model({"The Root": ["Roots hold a plant.", "A root drinks 40 litres.", "Roots store food."]}))
    rid = w.rows()["c1-s1.2"].id
    assert w.http.get("/api/review/recaps?view=gate").json()["counts"]["gate"] == 1
    assert w.http.post(f"/api/review/recaps/{rid}/reopen", json={}).status_code == 409
    assert w.http.post(f"/api/review/recaps/{rid}/approve", json={"bullets": GOOD["The Root"]}).json()["status"] == "approved"


@world(to_students=True, status="live")
def test_students_get_only_approved_recaps_and_each_pages_sections(w):
    w.run(Model({}))
    rows = w.rows()
    for sid in ("c1-s1.1", "c1-s1.2"):
        w.http.post(f"/api/review/recaps/{rows[sid].id}/approve", json={})
    w.who = w.users["student"]
    assert w.http.get(f"/api/student/books/{w.book.id}").json().get("recaps") is True
    got = w.http.get(f"/api/student/books/{w.book.id}/recaps").json()
    assert set(got["sections"]) == {"c1-s1.1", "c1-s1.2"}                   # 2.1 is still pending: not sent
    assert got["sections"]["c1-s1.2"] == {"chapter": 1, "number": "1.2", "title": "The Root", "bullets": GOOD["The Root"]}
    # page 2 prints the leaf section and the heading of the root section: both are on it
    assert got["pages"] == {"2": ["c1-s1.1", "c1-s1.2"], "3": ["c1-s1.2"]}


@world(recaps_on=False, to_students=False, status="live")
def test_both_settings_off_is_todays_behaviour(w):
    assert not prepare.want_recaps(w.db, w.book) and prepare.recap_plan(w.db, w.book) == 0
    assert "recaps" not in job_out(w.job)
    assert publish_block(w.db, w.book) is None and _drawings_waiting(w.db, w.book) == {}
    w.who = w.users["student"]
    assert "recaps" not in w.http.get(f"/api/student/books/{w.book.id}").json()
    assert w.http.get(f"/api/student/books/{w.book.id}/recaps").status_code == 404
    assert w.db.query(ChapterExtra).count() == 0


if __name__ == "__main__":
    tests = [v for k, v in dict(globals()).items() if k.startswith("test_")]
    for t in tests:
        t(); print("ok ", t.__name__)
    print(f"{len(tests)} passed")

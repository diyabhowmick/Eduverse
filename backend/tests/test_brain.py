"""Second brain: goals, skills, talks, ideas, challenges and the learner's own API key. No real AI is called.

    python -m pytest backend/tests/test_brain.py
"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import pytest                                              # noqa: E402
from fastapi import HTTPException                          # noqa: E402
from fastapi.testclient import TestClient                  # noqa: E402
from sqlalchemy import create_engine, text                 # noqa: E402
from sqlalchemy.orm import sessionmaker                    # noqa: E402
from sqlalchemy.pool import StaticPool                     # noqa: E402

from app.main import app                                   # noqa: E402
from app.db import Base, get_db                            # noqa: E402
from app.models import User, School, BrainKey, BrainUsage  # noqa: E402
from app.security import current_user                      # noqa: E402
from app import brain_ai as A, hardening as H              # noqa: E402

KEY = "sk-test-SECRET-abcd1234"


class World:
    def __init__(self):
        self.engine = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
        from sqlalchemy import event
        event.listen(self.engine, "connect", lambda c, _: c.execute("PRAGMA foreign_keys=ON"))     # as strict as PostgreSQL
        Base.metadata.create_all(self.engine)
        self.S = sessionmaker(bind=self.engine, autoflush=False, expire_on_commit=False)
        with self.S() as s:
            s.add(School(id=1, name="S", board="CBSE"))
            s.add_all([User(id=1, email="nas@x", name="Nas", password_hash="-", role="student", profile={"consent": {"by": "self"}}),
                       User(id=2, email="b@x", name="B", password_hash="-", role="student", profile={"consent": {"by": "self"}}),
                       User(id=3, email="kid@x", name="K", password_hash="-", role="student", school_id=1),
                       User(id=4, email="teen@x", name="T", password_hash="-", role="student", profile={"consent": {"by": "guardian"}})])
            s.commit()
        self.uid, self.calls, self.replies = 1, [], []

    def __call__(self, method, path, body=None, uid=None):
        self.uid = uid or 1
        return self.c.request(method, "/api/brain" + path, json=body)

    def ok(self, *a, **k):
        r = self(*a, **k)
        assert r.status_code == 200, r.text
        return r.json()


@pytest.fixture
def w(monkeypatch):
    w = World()

    def db():
        s = w.S()
        try:
            yield s
        finally:
            s.close()

    from fastapi import Depends

    def who(s=Depends(get_db)):
        return s.get(User, w.uid)
    app.dependency_overrides[get_db] = db
    app.dependency_overrides[current_user] = who
    H.limiter.mem.clear()
    monkeypatch.setenv("OPENAI_API_KEY", "company-key"); monkeypatch.setenv("ANTHROPIC_API_KEY", "company-key")

    def http(provider, key, path, body=None, timeout=0):
        w.calls.append({"provider": provider, "key": key, "path": path, "body": body})
        if path.startswith("/models"):
            return {"data": [{"id": "claude-opus-x"}, {"id": "claude-sonnet-x"}] if provider == "anthropic"
                    else [{"id": "gpt-x-mini", "created": 5}, {"id": "gpt-x-realtime", "created": 9}]}
        r = w.replies.pop(0)
        if isinstance(r, Exception):
            raise r
        r = r if isinstance(r, str) else json.dumps(r)
        return ({"content": [{"type": "thinking", "thinking": "hm"}, {"type": "text", "text": r}], "usage": {"input_tokens": 100, "output_tokens": 20}}
                if provider == "anthropic" else {"choices": [{"message": {"content": r}}], "usage": {"prompt_tokens": 100, "completion_tokens": 20}})
    monkeypatch.setattr(A, "_http", http)
    w.c = TestClient(app)
    yield w
    app.dependency_overrides.clear()


def with_key(w, uid=1, provider="anthropic"):
    return w.ok("PUT", "/ai/key", {"provider": provider, "key": KEY}, uid=uid)


def skill_id(w, name):
    return next(s["id"] for s in w.ok("GET", "")["skills"] if s["name"] == name)


def test_cto_and_cmo_share_one_row_per_skill(w):
    w.ok("POST", "/goals", {"title": "CTO"}); w.ok("POST", "/goals", {"title": "Chief Marketing Officer"}); w.ok("POST", "/goals", {"title": "I want to be a CEO"})
    o = w.ok("GET", "")
    names = [s["name"] for s in o["skills"]]
    assert len(names) == len(set(names))
    assert len(next(s for s in o["skills"] if s["name"] == "Storytelling")["goals"]) == 2
    assert len(next(s for s in o["skills"] if s["name"] == "Communication")["goals"]) == 3
    assert o["gap"]["name"] == "Communication"          # nothing started: the skill most goals need comes first
    assert w("POST", "/goals", {"title": " cto "}).status_code == 409


def test_the_key_is_encrypted_checked_and_never_sent_back(w):
    r = w("PUT", "/ai/key", {"provider": "anthropic", "key": KEY})
    assert r.status_code == 200 and KEY not in r.text and "SECRET" not in w("GET", "/ai").text
    assert r.json()["providers"][0]["hint"] == "1234" and r.json()["providers"][0]["model"] == "claude-sonnet-x"
    with w.S() as s:
        raw = s.execute(text("select key_enc from brain_keys")).scalar()
        assert raw.startswith("enc:") and KEY not in raw and H.unseal(raw) == KEY
        assert KEY not in str(s.execute(text("select detail from audit_logs")).all())
    w.uid = 1
    assert KEY not in json.dumps(w.c.get("/api/student/me/data").json())


def test_no_key_means_no_ai_and_the_company_key_is_never_used(w):
    t = w.ok("POST", "/threads", {})
    w.calls.clear()
    assert w("POST", f"/threads/{t['id']}/say", {"text": "hello"}).status_code == 409
    assert w.calls == []
    with_key(w); w.replies = ["hi"]
    w.ok("POST", f"/threads/{t['id']}/say", {"text": "hello"})
    assert {c["key"] for c in w.calls} == {KEY}


def test_a_talk_today_is_on_the_map_and_eddy_recalls_it_in_a_new_talk(w):
    w.ok("POST", "/goals", {"title": "CMO"}); with_key(w)
    t = w.ok("POST", "/threads", {})
    w.replies = ["A hook opens a loop.", {"ideas": [{"text": "A strong hook opens a question the viewer needs answered", "skill": "hooks"}, {"text": "Pricing anchors change what people pay", "skill": "Pricing"}]}]
    w.ok("POST", f"/threads/{t['id']}/say", {"text": "teach me hooks"})
    ideas = w.ok("POST", f"/threads/{t['id']}/ideas")["ideas"]
    assert [i["skill"] for i in ideas] == ["Hooks", "Pricing"]
    assert w.ok("GET", "/map")["graph"]["concepts"] == []             # suggested is not on the map, and neither is the goal's list
    for i in ideas:
        w.ok("POST", f"/ideas/{i['id']}/keep", {})
    g = w.ok("GET", "/map")["graph"]
    assert sorted(c["n"] for c in g["concepts"]) == ["CMO", "Hooks", "Pricing"]
    ids = {c["id"] for c in g["concepts"]}
    assert all(a in ids and b in ids for a, b, *_ in g["edges"])
    assert w.ok("POST", f"/threads/{t['id']}/ideas")["ideas"] == []    # the same talk is not mined twice
    t2 = w.ok("POST", "/threads", {}); w.replies = ["Yes, you learned that hooks open a question."]
    w.ok("POST", f"/threads/{t2['id']}/say", {"text": "what do I know about a hook?"})
    assert "A strong hook opens a question" in w.calls[-1]["body"]["system"]


def test_only_a_solved_challenge_counts(w):
    w.ok("POST", "/goals", {"title": "CMO"}); with_key(w)
    sid = skill_id(w, "Hooks")
    def star():
        return next(s["s"] for s in w.ok("GET", "/map")["view"]["states"] if s["id"] == f"s{sid}")
    def go(result):
        w.replies = [{"question": "Write the first line of a reel for AnAi, for busy founders."}, {"result": result, "feedback": "Right idea.", "push": "Why would they stop?"}]
        c = w.ok("POST", f"/skills/{sid}/challenge")
        assert w.ok("POST", f"/skills/{sid}/challenge")["id"] == c["id"]      # no skipping to an easier one
        assert w("POST", f"/challenges/{c['id']}/answer", {"answer": "too short"}).status_code == 422
        return w.ok("POST", f"/challenges/{c['id']}/answer", {"answer": "word " * 20})
    assert go("not_yet")["level"] == 0 and go("understood")["level"] == 0
    r = go("applied")
    assert r["level"] == 2 and r["bright"] and star() == 2
    assert go("not_yet")["level"] == 2                                        # one bad day does not undo it


def test_a_failed_answer_leaves_nothing_half_saved(w):
    w.ok("POST", "/goals", {"title": "CMO"}); with_key(w)
    t = w.ok("POST", "/threads", {})
    w.replies = [HTTPException(502, "down")]
    assert w("POST", f"/threads/{t['id']}/say", {"text": "hello"}).status_code == 502
    assert w.ok("GET", f"/threads/{t['id']}")["messages"] == []
    sid = skill_id(w, "Hooks")
    w.replies = [{"question": "Write a hook for a busy founder now."}, {"result": "brilliant", "feedback": "x"}]
    c = w.ok("POST", f"/skills/{sid}/challenge")
    assert w("POST", f"/challenges/{c['id']}/answer", {"answer": "word " * 20}).status_code == 502
    assert w.ok("GET", f"/skills/{sid}")["challenges"][0]["result"] == ""


def test_another_learner_finds_nothing(w):
    w.ok("POST", "/goals", {"title": "CMO"}); with_key(w)
    t = w.ok("POST", "/threads", {}); sid = skill_id(w, "Hooks"); gid = w.ok("GET", "")["goals"][0]["id"]
    w.replies = ["ok", {"ideas": [{"text": "A private thought about hooks", "skill": "Hooks"}]}, {"question": "Write a hook for a busy founder now."}]
    w.ok("POST", f"/threads/{t['id']}/say", {"text": "x"})
    i = w.ok("POST", f"/threads/{t['id']}/ideas")["ideas"][0]["id"]
    c = w.ok("POST", f"/skills/{sid}/challenge")["id"]
    s = w.ok("POST", "/sources", {"text": "my private note"})["id"]; te = w.ok("POST", f"/skills/{sid}/teach")["id"]
    with_key(w, uid=2)
    for m, p, b in [("GET", f"/threads/{t['id']}", None), ("POST", f"/threads/{t['id']}/say", {"text": "x"}), ("DELETE", f"/threads/{t['id']}", None),
                    ("POST", f"/threads/{t['id']}/ideas", None), ("POST", "/threads", {"skill_id": sid}), ("GET", f"/skills/{sid}", None),
                    ("POST", f"/skills/{sid}/challenge", None), ("POST", f"/challenges/{c}/answer", {"answer": "word " * 20}), ("POST", f"/ideas/{i}/keep", {}),
                    ("DELETE", f"/ideas/{i}", None), ("GET", f"/sources/{s}", None), ("PUT", f"/sources/{s}", {"text": "y"}), ("DELETE", f"/sources/{s}", None),
                    ("POST", f"/sources/{s}/ideas", None), ("DELETE", f"/goals/{gid}", None), ("POST", f"/goals/{gid}/skills", {"name": "zz"}),
                    ("DELETE", f"/goals/{gid}/skills/{sid}", None), ("PUT", f"/skills/{sid}", {"name": "zz"}), ("POST", f"/skills/{sid}/teach", None),
                    ("POST", f"/skills/{sid}/recap", None), ("POST", f"/teach/{te}", {"text": "word " * 30}), ("POST", "/work", {"text": "word " * 30, "source_id": s})]:
        assert w(m, p, b, uid=2).status_code == 404, (m, p)
    o = w.ok("GET", "", uid=2)
    assert o["goals"] == [] and o["skills"] == [] and w.ok("GET", "/sources", uid=2) == [] and w.ok("GET", "/ideas/waiting", uid=2) == []


def test_school_students_and_under_18s_are_kept_out(w):
    assert w("GET", "", uid=3).status_code == 403
    assert w("PUT", "/ai/key", {"provider": "openai", "key": KEY}, uid=4).status_code == 403


def test_sources_are_saved_and_read_only_when_there_is_text(w):
    w.ok("POST", "/goals", {"title": "CMO"}); with_key(w, provider="openai")
    s = w.ok("POST", "/sources", {"url": "https://www.instagram.com/reel/abc/"})
    assert s["kind"] == "reel"
    assert w("POST", "/sources", {"url": "https://www.instagram.com/reel/abc/"}).status_code == 409
    assert w("POST", "/sources", {"url": "javascript:alert(1)"}).status_code == 422
    assert w("POST", f"/sources/{s['id']}/ideas").status_code == 422
    w.ok("PUT", f"/sources/{s['id']}", {"text": "a long transcript nobody took notes on " * 9})
    assert w("POST", f"/sources/{s['id']}/ideas").status_code == 422       # a transcript alone is not learning
    w.ok("PUT", f"/sources/{s['id']}", {"notes": "Start with the mistake everyone makes, then show the fix. " * 2})
    w.replies = [{"ideas": [{"text": "Open with a mistake everyone makes", "skill": "Hooks"}]}]
    i = w.ok("POST", f"/sources/{s['id']}/ideas")["ideas"][0]
    w.ok("POST", f"/ideas/{i['id']}/keep", {})
    assert w.ok("GET", "/sources")[0]["ideas"] == 1
    w.ok("DELETE", f"/sources/{s['id']}")
    assert w.ok("GET", "")["ideas"] == 1                 # what was learned outlives the link


def test_notes_taken_while_watching_are_kept_apart_from_the_transcript(w):
    with_key(w)
    s = w.ok("POST", "/sources", {"url": "https://youtu.be/abcdefghijk", "text": "the transcript of the video"})["id"]
    w.ok("PUT", f"/sources/{s}", {"notes": "He opens with the mistake, then waits a beat. "})
    d = w.ok("GET", f"/sources/{s}")
    assert d["text"] == "the transcript of the video" and d["notes"].startswith("He opens") and d["kind"] == "youtube"
    w.replies = [{"ideas": []}]
    w.ok("POST", f"/sources/{s}/ideas")
    sent = w.calls[-1]["body"]["messages"][0]["content"]
    assert "He opens with the mistake" in sent and "the transcript of the video" in sent


def test_the_page_may_show_only_the_youtube_and_instagram_players(w):
    csp = w.c.get("/api/health").headers["content-security-policy"]
    frame = next(x for x in csp.split(";") if "frame-src" in x).split()
    assert frame == ["frame-src", "https://www.youtube-nocookie.com", "https://www.youtube.com", "https://www.instagram.com"]


def test_the_monthly_limit_stops_spending(w):
    with_key(w); t = w.ok("POST", "/threads", {}); w.ok("PUT", "/ai", {"token_limit": 100})
    w.replies = ["one", "two"]
    w.ok("POST", f"/threads/{t['id']}/say", {"text": "x"})
    assert w("POST", f"/threads/{t['id']}/say", {"text": "x"}).status_code == 402
    assert w.ok("GET", "/ai")["used"] == 120 and len(w.replies) == 1


def test_removing_a_goal_or_talk_keeps_what_was_learned(w):
    w.ok("POST", "/goals", {"title": "CTO"}); w.ok("POST", "/goals", {"title": "CMO"}); with_key(w)
    t = w.ok("POST", "/threads", {}); w.replies = ["ok", {"ideas": [{"text": "A hook is a promise you keep later", "skill": "Hooks"}]}]
    w.ok("POST", f"/threads/{t['id']}/say", {"text": "x"}); i = w.ok("POST", f"/threads/{t['id']}/ideas")["ideas"][0]
    w.ok("POST", f"/ideas/{i['id']}/keep", {}); w.ok("DELETE", f"/threads/{t['id']}")
    gid = next(g["id"] for g in w.ok("GET", "")["goals"] if g["title"] == "CMO")
    w.ok("DELETE", f"/goals/{gid}")
    o = w.ok("GET", "")
    names = {s["name"] for s in o["skills"]}
    assert "Hooks" in names and "Brand" not in names and "Communication" in names and o["ideas"] == 1
    assert any(d["name"] == "Everything else" for d in w.ok("GET", "/map")["graph"]["domains"])


def test_provider_errors_are_plain_and_hide_the_key(monkeypatch):
    import io
    import urllib.error
    def boom(code, msg):
        def f(req, timeout=0):
            raise urllib.error.HTTPError("u", code, "x", {}, io.BytesIO(json.dumps({"error": {"message": msg}}).encode()))
        return f
    for code, msg, want in [(401, f"Incorrect API key {KEY}", "did not accept"), (400, "Your credit balance is too low", "no credit"), (429, "exceeded your current quota", "no credit"),
                            (429, "slow down", "limiting"), (404, "model not found", "model"), (500, "x", "could not answer")]:
        monkeypatch.setattr(A.urllib.request, "urlopen", boom(code, msg))
        with pytest.raises(HTTPException) as e:
            A._http("openai", KEY, "/models")
        assert want in e.value.detail and KEY not in e.value.detail and e.value.status_code != 401


def test_growth_sign_up_is_for_adults_and_opens_the_second_brain(w):
    app.dependency_overrides.pop(current_user)
    base = {"name": "New Person", "email": "new@x.in", "password": "Passw0rd1", "track": "growth", "consent": True}
    minor = {**base, "age_group": "minor", "guardian_name": "Mum", "guardian_email": "mum@x.in"}
    assert w.c.post("/api/auth/signup", json=minor).status_code == 422
    r = w.c.post("/api/auth/signup", json={**base, "age_group": "adult"})
    assert r.status_code == 200 and r.json()["user"]["brain"] and r.json()["user"]["track"] == "growth"
    h = {"Authorization": "Bearer " + r.json()["token"]}
    assert w.c.get("/api/brain", headers=h).status_code == 200
    assert w.c.get("/api/student/home", headers=h).status_code == 200
    r = w.c.post("/api/auth/login", json={"email": "new@x.in", "password": "Passw0rd1", "portal": "student"})
    assert r.json()["user"]["brain"] is True


# ---------------- the map holds what was studied, in its place ----------------
def learn(w, *items, text="I set notes about what I learned today"):
    """Writes a note, lets Eddy file it, keeps everything."""
    s = w.ok("POST", "/sources", {"text": f"{text} {len(w.calls)}"})["id"]
    w.replies.append({"ideas": [{"text": t, "path": p, "sure": True} for t, p in items]})
    for i in w.ok("POST", f"/sources/{s}/ideas")["ideas"]:
        w.ok("POST", f"/ideas/{i['id']}/keep", {"skill": i["skill"]})


def topics(w):
    return {s["name"]: s for s in w.ok("GET", "")["skills"]}


def test_what_is_learned_lands_inside_its_topic_and_nothing_else_appears(w):
    w.ok("POST", "/goals", {"title": "CTO"}); with_key(w)
    learn(w, ("ECS runs containers without managing each server", ["ECS"]))
    assert topics(w)["ECS"]["path"] == "ECS"
    learn(w, ("T3 is burstable on Intel or AMD, T4g on Graviton", ["AWS", "ECS", "Instance types"]), ("EC2 gives you a virtual machine", ["aws", "EC2"]))
    t = topics(w)
    assert t["Instance types"]["path"] == "AWS > ECS > Instance types" and t["ECS"]["path"] == "AWS > ECS" and t["EC2"]["path"] == "AWS > EC2"
    g = w.ok("GET", "/map")["graph"]
    assert {c["n"] for c in g["concepts"]} == {"AWS", "ECS", "Instance types", "EC2"}        # no unstudied CTO skill, no invented topic
    assert [f"s{t['AWS']['id']}", f"s{t['ECS']['id']}", 0, 0.9] in g["edges"]
    i = w.ok("GET", f"/skills/{t['Instance types']['id']}")["items"][0]["id"]
    w.ok("DELETE", f"/ideas/{i}")
    assert "Instance types" not in topics(w) and "ECS" in topics(w)


def test_the_learner_can_move_and_rename_but_not_make_a_loop(w):
    with_key(w); learn(w, ("Hooks open a question in the mind", ["Hooks"]), ("Write for one reader at a time", ["Content writing"]))
    t = topics(w)
    w.ok("PUT", f"/skills/{t['Hooks']['id']}", {"inside": "Marketing > Content writing"})
    assert topics(w)["Hooks"]["path"] == "Marketing > Content writing > Hooks"
    assert w("PUT", f"/skills/{t['Content writing']['id']}", {"inside": "Hooks"}).status_code == 422
    assert topics(w)["Hooks"]["path"] == "Marketing > Content writing > Hooks"
    assert w("PUT", f"/skills/{t['Hooks']['id']}", {"name": "content  writing"}).status_code == 409
    w.ok("PUT", f"/skills/{t['Hooks']['id']}", {"name": "Opening hooks", "inside": ""})
    assert topics(w)["Opening hooks"]["path"] == "Opening hooks"


def test_eddy_asks_when_he_cannot_tell_where_it_goes(w):
    with_key(w)
    s = w.ok("POST", "/sources", {"text": "small batches always beat big ones"})["id"]
    w.replies = [{"ideas": [{"text": "Small batches beat big ones", "path": [], "sure": False}]}]
    i = w.ok("POST", f"/sources/{s}/ideas")["ideas"][0]
    assert i["unsure"] and w("POST", f"/ideas/{i['id']}/keep", {}).status_code == 422
    assert w.ok("POST", f"/ideas/{i['id']}/keep", {"skill": "Operations"})["skill"] == "Operations"


def test_teach_back_finds_gaps_asks_once_and_lights_the_star(w):
    with_key(w); learn(w, ("ECS runs containers on a cluster", ["AWS", "ECS"]))
    sid = topics(w)["ECS"]["id"]
    def run(passed):
        t = w.ok("POST", f"/skills/{sid}/teach")["id"]
        assert w("POST", f"/teach/{t}", {"text": "it runs containers"}).status_code == 422
        w.replies = [{"right": ["Containers"], "gaps": ["What a task is"], "wrong": [], "follow_up": "What starts your container again when it dies?"}, {"passed": passed, "feedback": "You have it.", "gaps": []}]
        r = w.ok("POST", f"/teach/{t}", {"text": "word " * 25})
        assert r["gaps"] == ["What a task is"] and r["question"] and r["result"] == "" and topics(w)["ECS"]["level"] < 2 + passed * 9
        assert w.ok("POST", f"/skills/{sid}/teach")["id"] == t           # leaving and coming back goes on with the same one
        r = w.ok("POST", f"/teach/{t}", {"text": "The service keeps the number of tasks I asked for"})
        assert w("POST", f"/teach/{t}", {"text": "one more go at this please"}).status_code == 409
        return r
    assert run(False)["result"] == "not_yet" and topics(w)["ECS"]["level"] == 1
    r = run(True)
    assert r["bright"] and topics(w)["ECS"]["level"] == 2 and topics(w)["AWS"]["level"] == 0      # only the topic that was explained
    assert "ECS runs containers on a cluster" in w.calls[-1]["body"]["messages"][0]["content"]


def test_real_work_counts_only_when_it_is_concrete(w):
    with_key(w)
    w.replies = [{"items": [{"text": "Set up an ECS service on T3", "path": ["AWS", "ECS"], "sure": True, "used": True}, {"text": "Looked at RDS", "path": ["AWS", "RDS"], "sure": True, "used": False}],
                  "ask": "What did you do with RDS?"}]
    r = w.ok("POST", "/work", {"text": "I set up an ECS service today and picked T3 over T4 because it is cheaper, also RDS"})
    assert r["ask"] and [i["kind"] for i in r["ideas"]] == ["work", "note"]
    w.replies = [{"items": [{"text": "Set up an ECS service on T3", "path": ["AWS", "ECS"], "sure": True, "used": True}], "ask": ""}]
    r = w.ok("POST", "/work", {"text": "I set up an ECS service today and picked T3 over T4 because it is cheaper", "source_id": r["source_id"]})
    assert len(w.ok("GET", "/ideas/waiting")) == 1                          # told again, not listed twice
    w.ok("POST", f"/ideas/{r['ideas'][0]['id']}/keep", {})
    assert topics(w)["ECS"]["level"] == 3


def test_a_star_fades_and_a_recap_brings_it_back_for_longer(w):
    from datetime import datetime, timedelta
    from app import brain as B
    with_key(w); learn(w, ("ECS runs containers on a cluster", ["ECS"]))
    sid = topics(w)["ECS"]["id"]
    assert w("POST", f"/skills/{sid}/recap").status_code == 422
    t = w.ok("POST", f"/skills/{sid}/teach")["id"]
    w.replies = [{"follow_up": "What restarts a container?"}, {"passed": True, "feedback": "Yes."}]
    w.ok("POST", f"/teach/{t}", {"text": "word " * 25}); w.ok("POST", f"/teach/{t}", {"text": "the service does it for me"})
    assert not topics(w)["ECS"]["fading"]
    with w.S() as s:
        s.execute(text("update brain_teach set ended_at = :d"), {"d": datetime.utcnow() - timedelta(days=31)}); s.commit()
    o = w.ok("GET", "")
    assert [f["name"] for f in o["fading"]] == ["ECS"] and o["fading"][0]["level"] == 2
    assert w.ok("GET", "/map")["view"]["states"][0]["s"] == 4
    w.replies = [{"question": "What happens when a task dies?"}, {"passed": True, "feedback": "Right."}]
    r = w.ok("POST", f"/skills/{sid}/recap")
    assert w.ok("POST", f"/teach/{r['id']}", {"text": "the service starts a new one"})["bright"]
    assert not topics(w)["ECS"]["fading"]
    with w.S() as s:
        now = datetime.utcnow()
        assert not B.levels(s, 1, now + timedelta(days=59))[sid]["fading"] and B.levels(s, 1, now + timedelta(days=61))[sid]["fading"]

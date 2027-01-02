"""Second brain: goals, skills, what was learned, and how well. No HTTP here (routers/brain.py) and no provider calls
(brain_ai.py)."""
import math
import re
from datetime import datetime, timedelta

from .models import (BrainGoal, BrainSkill, BrainGoalSkill, BrainIdea, BrainChallenge, BrainSource, BrainTeach)

NONE, SAVED, UNDERSTOOD, APPLIED = 0, 1, 2, 3
LEVEL_NAMES = ["Not started", "Saved", "Understood", "Applied"]

# Starting skill lists for common goals, so the first minute works without an API key. Shared skills carry the same name.
STARTERS = {
    "cto": ["System design", "Security", "DevOps and cloud", "AI and prompting", "Code quality and review", "Data and metrics",
            "Hiring and leading engineers", "Product thinking", "Communication"],
    "cmo": ["Positioning", "Storytelling", "Content writing", "Hooks", "Brand", "Paid and organic growth", "Customer research",
            "Data and metrics", "Communication"],
    "ceo": ["Vision and strategy", "Storytelling", "Finance basics", "Fundraising", "Hiring and culture", "Sales", "Decision making", "Communication"],
    "coo": ["Operations and processes", "Finance basics", "Project delivery", "Data and metrics", "Hiring and culture", "Vendor management", "Communication"],
    "sales": ["Prospecting", "Discovery questions", "Storytelling", "Objection handling", "Negotiation", "Closing", "Follow up", "Customer research"],
    "content writer": ["Hooks", "Storytelling", "Content writing", "Short form video scripts", "Long form writing", "Sales copy", "Editing", "Customer research"],
}
NAMES = {"chief technology officer": "cto", "chief marketing officer": "cmo", "chief executive officer": "ceo", "chief operating officer": "coo",
         "salesperson": "sales", "sales person": "sales", "sales executive": "sales", "marketer": "cmo", "content writing": "content writer", "writer": "content writer"}


def norm(s: str) -> str:
    return re.sub(r"[^\w]+", " ", (s or "").lower().replace("&", " and ")).strip()[:80]


def starter(title: str) -> list[str]:
    k = re.sub(r"^(become |be |i want to be |i want to become )?(an? |the )?", "", norm(title))
    return STARTERS.get(NAMES.get(k, k), [])


def skill(db, uid, name: str) -> BrainSkill | None:
    """The learner's skill with this name, made if it is new. Storytelling for two goals is one skill."""
    name = " ".join((name or "").split())[:80]
    k = norm(name)
    if not k:
        return None
    s = db.query(BrainSkill).filter_by(user_id=uid, key=k).first()
    if not s:
        s = BrainSkill(user_id=uid, name=name, key=k)
        db.add(s); db.flush()
    return s


def link(db, goal: BrainGoal, name: str) -> BrainSkill | None:
    s = skill(db, goal.user_id, name)
    if s and not db.get(BrainGoalSkill, (goal.id, s.id)):
        db.add(BrainGoalSkill(goal_id=goal.id, skill_id=s.id)); db.flush()
    return s


MAX_DEPTH = 5


def split(path: str) -> list[str]:
    return [x for x in (" ".join(p.split())[:80] for p in re.split(r"[>\u203a\u2192]", path or "")) if norm(x)][:MAX_DEPTH]


def above(by_id: dict, s: BrainSkill) -> list[BrainSkill]:
    """The topics s sits inside, widest first."""
    out, p = [], by_id.get(s.parent_id)
    while p and p not in out and len(out) < 50:
        out.append(p); p = by_id.get(p.parent_id)
    return out[::-1]


def path_of(by_id: dict, s: BrainSkill) -> str:
    return " > ".join(x.name for x in [*above(by_id, s), s])


def place(db, uid, path: str) -> BrainSkill | None:
    """The topic at the end of a path, making what is missing. A topic that already exists stays where the learner has it;
    one that stood alone moves in under its parent the first time the parent turns up."""
    parent = None
    for name in split(path):
        s = skill(db, uid, name)
        if parent and s.parent_id is None and s.id != parent.id:
            by = {x.id: x for x in db.query(BrainSkill).filter_by(user_id=uid)}
            if s not in above(by, parent):
                s.parent_id = parent.id; db.flush()
        parent = s
    return parent


FRESH, FRESH_MAX = 30, 180      # days a bright star stays fresh; doubles with each day it is proved again


def levels(db, uid, at=None) -> dict[int, dict]:
    """{topic: {level, fading, proved}}. Saved: an idea was kept. Understood: explained to Eddy, or a challenge solved.
    Applied: used in real work. A star nobody returns to fades; a recap, or any new proof, makes it fresh again."""
    at = at or datetime.utcnow()
    out: dict[int, int] = {}
    days: dict[int, set] = {}
    last: dict[int, datetime] = {}

    def prove(sid, level, when):
        out[sid] = max(out.get(sid, 0), level)
        days.setdefault(sid, set()).add(when.date())
        last[sid] = max(last.get(sid, when), when)
    for sid, kind, when in db.query(BrainIdea.skill_id, BrainIdea.kind, BrainIdea.created_at).filter(BrainIdea.user_id == uid, BrainIdea.status == "kept", BrainIdea.skill_id.isnot(None)):
        if kind == "work":
            prove(sid, APPLIED, when)
        else:
            out[sid] = max(out.get(sid, 0), SAVED)
    for sid, when in db.query(BrainChallenge.skill_id, BrainChallenge.answered_at).filter_by(user_id=uid, result="applied"):
        prove(sid, UNDERSTOOD, when or at)
    for sid, mode, when in db.query(BrainTeach.skill_id, BrainTeach.mode, BrainTeach.ended_at).filter_by(user_id=uid, result="passed"):
        prove(sid, UNDERSTOOD, when or at)
    return {sid: {"level": lv, "fading": sid in last and at - last[sid] > timedelta(days=min(FRESH_MAX, FRESH * 2 ** (len(days[sid]) - 1))),
                  "proved": last[sid].isoformat() + "Z" if sid in last else None} for sid, lv in out.items()}


def overview(db, uid) -> dict:
    goals = db.query(BrainGoal).filter_by(user_id=uid).order_by(BrainGoal.id).all()
    skills = {s.id: s for s in db.query(BrainSkill).filter_by(user_id=uid).order_by(BrainSkill.id)}
    lv = levels(db, uid)
    counts: dict[int, int] = {}
    for (sid,) in db.query(BrainIdea.skill_id).filter_by(user_id=uid, status="kept"):
        if sid:
            counts[sid] = counts.get(sid, 0) + 1
    serves: dict[int, list[int]] = {sid: [] for sid in skills}
    for gs in db.query(BrainGoalSkill).filter(BrainGoalSkill.goal_id.in_([g.id for g in goals] or [0])).order_by(BrainGoalSkill.goal_id, BrainGoalSkill.skill_id):
        serves.setdefault(gs.skill_id, []).append(gs.goal_id)
    studied = set()                 # a topic is on the map when something was learned in it or anywhere inside it
    for sid in lv:
        if sid in skills:
            studied |= {sid} | {x.id for x in above(skills, skills[sid])}
    none = {"level": 0, "fading": False, "proved": None}
    sk = [{"id": s.id, "name": s.name, "parent": s.parent_id, "path": path_of(skills, s), **lv.get(s.id, none), "ideas": counts.get(s.id, 0),
           "goals": serves.get(s.id, []), "studied": s.id in studied} for s in skills.values()]
    open_ = [s for s in sk if s["goals"] and s["level"] < APPLIED]
    gap = min(open_, key=lambda s: (s["level"], -len(s["goals"]), s["ideas"], s["id"])) if open_ else None
    return {"goals": [{"id": g.id, "title": g.title, "why": g.why, "skills": [s["id"] for s in sk if g.id in s["goals"]],
                       "bright": sum(1 for s in sk if g.id in s["goals"] and s["level"] >= UNDERSTOOD)} for g in goals],
            "skills": sk, "gap": gap, "fading": sorted((s for s in sk if s["fading"]), key=lambda s: s["proved"])[:5], "ideas": sum(counts.values()),
            "waiting": db.query(BrainIdea).filter_by(user_id=uid, status="suggested").count(), "level_names": LEVEL_NAMES}


_STOP = set("the a an and or of to in on for is are was it this that with as be by from at how what why when i you we my your about do does can".split())


def words(s: str) -> set[str]:
    return {w for w in re.findall(r"\w{3,}", (s or "").lower()) if w not in _STOP}


def recall(db, uid, text: str, skill_id=None, n=14) -> list[BrainIdea]:
    """What Eddy should remember now: kept ideas that share words with the message or belong to its skill, then the newest."""
    rows = db.query(BrainIdea).filter_by(user_id=uid, status="kept").order_by(BrainIdea.id.desc()).limit(1500).all()
    w = words(text)
    def score(i, r):
        return 3 * len(w & words(r.text)) + (2 if skill_id and r.skill_id == skill_id else 0) + 1 / (i + 2)
    ranked = sorted(enumerate(rows), key=lambda x: -score(*x))
    return [r for _, r in ranked[:n]]


def about(db, uid, text="", skill_id=None) -> str:
    """The learner in a few lines, for Eddy's prompt."""
    o = overview(db, uid)
    names = {s["id"]: s for s in o["skills"]}
    lines = []
    for g in o["goals"]:
        lines.append(f"Goal: {g['title']}" + (f" ({g['why']})" if g["why"] else "") + ". Skills: " +
                     ", ".join(f"{names[i]['name']} [{LEVEL_NAMES[names[i]['level']]}]" for i in g["skills"]))
    done = [s for s in o["skills"] if s["studied"]]
    if done:
        lines.append("Topics they have studied: " + "; ".join(f"{s['path']} [{LEVEL_NAMES[s['level']]}{', fading' if s['fading'] else ''}]" for s in done[-120:]))
    if o["gap"]:
        lines.append("Biggest gap now: " + o["gap"]["name"])
    mem = recall(db, uid, text, skill_id)
    if mem:
        lines.append("Things they learned before:")
        lines += [f"- {m.created_at:%d %b %Y}, {names[m.skill_id]['name'] if m.skill_id in names else 'general'}: {m.text}" for m in mem]
    return "\n".join(lines) or "Nothing saved yet."


COLOURS = ["#5B9BFF", "#FF8A5B", "#2FBF8F", "#C58BFF", "#F2C14E", "#FF6FA5", "#58C7D9", "#A3D65C"]


def graph(db, uid) -> dict:
    """The learner's own map, in the shape the Knowledge Universe engine draws. Only what was studied is on it.
    A goal is a galaxy; its topics branch out from the centre, each one further out than the topic it sits inside."""
    o = overview(db, uid)
    by = {s["id"]: s for s in o["skills"] if s["studied"]}
    kids: dict[int | None, list[dict]] = {}
    for s in by.values():
        kids.setdefault(s["parent"] if s["parent"] in by else None, []).append(s)

    def goals_in(s) -> list[int]:       # a topic belongs to a goal through itself or anything inside it
        return s["goals"] + [g for k in kids.get(s["id"], []) for g in goals_in(k)]
    roots: dict[str, list[dict]] = {}
    links: list[tuple[int, int]] = []
    for s in kids.get(None, []):
        gs = list(dict.fromkeys(goals_in(s)))
        roots.setdefault(f"g{gs[0]}" if gs else "g0", []).append(s)
        links += [(g, s["id"]) for g in gs]
    titles = {f"g{g['id']}": g["title"] for g in o["goals"]}
    homes = [(k, t) for k, t in titles.items() if k in roots or any(f"g{g}" == k for g, _ in links)] + ([("g0", "Everything else")] if "g0" in roots else [])
    n = len(homes)
    R = max(620, 1150 / (2 * math.sin(math.pi / n))) if n > 1 else 0
    doms, concepts, edges, states = [], [], [], []

    def leaves(s) -> int:
        return sum(map(leaves, kids.get(s["id"], []))) or 1

    def depth(s) -> int:
        return 1 + max(map(depth, kids.get(s["id"], [])), default=0)
    for i, (key, name) in enumerate(homes):
        t = math.pi + i * 2 * math.pi / n
        cx, cy = R * math.cos(t), R * math.sin(t)
        doms.append({"id": key, "key": key, "name": name, "colour": COLOURS[i % len(COLOURS)], "x": cx, "y": cy})
        mine = roots.get(key, [])
        step = min(150, 290 / max([depth(s) for s in mine] or [1]))

        def put(s, d, a0, a1):
            a, r = (a0 + a1) / 2, 110 + step * d
            concepts.append({"id": f"s{s['id']}", "a": "a" + key, "n": s["name"], "t": 1 if d == 0 or kids.get(s["id"]) else 2,
                             "x": cx + r * math.cos(a), "y": cy + r * math.sin(a), "z": 0, "m": 0})
            states.append({"id": f"s{s['id']}", "s": 4 if s["fading"] else [0, 1, 2, 3][s["level"]], "m": s["level"] / 3, "lit": None})
            at, all_ = a0, leaves(s)
            for k in kids.get(s["id"], []):
                w = (a1 - a0) * leaves(k) / all_
                edges.append([f"s{s['id']}", f"s{k['id']}", 0, 0.9])
                put(k, d + 1, at, at + w); at += w
        total, at = sum(map(leaves, mine)) or 1, 0.4
        for s in mine:
            w = 2 * math.pi * leaves(s) / total
            put(s, 0, at, at + w); at += w
        if key != "g0":
            concepts.append({"id": "c" + key[1:], "a": "a" + key, "n": name, "t": 1, "x": cx, "y": cy, "z": 0, "m": 0})
            states.append({"id": "c" + key[1:], "s": 1, "m": 0, "lit": None})
    edges += [[f"c{g}", f"s{sid}", 0, 0.9] for g, sid in links]
    areas = [{"id": "a" + d["id"], "d": d["id"], "name": "", "x": d["x"], "y": d["y"]} for d in doms]
    here = o["gap"] and f"s{o['gap']['id']}" if o["gap"] and o["gap"]["id"] in by else None
    return {"graph": {"version": 1, "domains": doms, "areas": areas, "concepts": concepts, "edges": edges, "edge_types": ["part_of"]},
            "view": {"states": states, "here": here}, "overview": o}


def export(db, uid) -> dict:
    """Everything kept here, for the learner's own data download. Keys are left out."""
    return {"goals": [{"title": g.title, "why": g.why} for g in db.query(BrainGoal).filter_by(user_id=uid)],
            "ideas": [{"text": i.text, "status": i.status, "at": i.created_at.isoformat()} for i in db.query(BrainIdea).filter_by(user_id=uid)],
            "sources": [{"kind": s.kind, "title": s.title, "url": s.url, "text": s.text, "notes": s.notes} for s in db.query(BrainSource).filter_by(user_id=uid)],
            "teach_back": [{"first": t.first, "question": t.question, "second": t.second, "result": t.result} for t in db.query(BrainTeach).filter_by(user_id=uid)],
            "challenges": [{"question": c.question, "answer": c.answer, "result": c.result} for c in db.query(BrainChallenge).filter_by(user_id=uid)]}

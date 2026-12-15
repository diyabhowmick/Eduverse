"""Knowledge Universe engine: star scoring, the link cycle check, layout, publishing, the graph bundle and mastery.

Spec sections: 3 (star rules), 4 (data model and versioning), 5 (mastery), 6 (links), 7 (rendering: the server side
layout). The content pipeline that proposes stars from a book is universe_pipeline.py; the HTTP routes are
routers/universe.py.
"""
import hashlib
import json
import math
import threading
from collections import defaultdict
from datetime import datetime, timedelta

from sqlalchemy import or_
from sqlalchemy.orm import Session

from .models import (Setting, UDomain, UArea, UConcept, UAlias, UItem, UOccurrence, UEdge, ULayout, UVersion,
                     ULearnerConcept, UEvidence, ChapterQuestion, QuestionMemory, Book,
                     SEEN, LEARNING, UNDERSTOOD, STRONG, FADING)
from .universe_seed import ANCHORS, AREA_RING, AREA_RADIUS, norm

# ---------------- config (spec: "weights and cut-offs are starting values; they live in config") ----------------
DEFAULTS = {
    "weights": {"R": 0.30, "C": 0.20, "A": 0.20, "E": 0.15, "G": 0.15},
    "major_at": 0.70,
    "sub_at": 0.45,
    # A signal with no data anywhere yet (no exam papers tagged, no goal profiles) would cap every score below the
    # major cut-off. Until that data exists its weight is shared out over the signals that do have data.
    "renormalise_missing": True,
    "budget": {"chapter_major": [2, 5], "chapter_sub": [0, 8], "book_major": [30, 60], "book_sub": 120},
    "evidence": {"read": 0.05, "explain": 0.05, "quick_check": 0.25, "practice": 0.20, "teachback": 0.35,
                 "review": 0.30, "wrong": -0.15, "outside": 0.25, "implied": 0.10},
    "assessment": ["quick_check", "practice", "teachback", "review", "wrong", "outside"],
    "understood_at": 0.60, "strong_at": 0.85, "learning_at": 0.30,
    "stability_start": 3.0, "stability_gain": 2.5, "stability_reset": 2.0, "fade_below": 0.70,
    "min_checks_major": 3,
}
STATE_NAMES = {SEEN: "seen", LEARNING: "learning", UNDERSTOOD: "understood", STRONG: "strong", FADING: "fading"}
LIT = (UNDERSTOOD, STRONG, FADING)
DAG_TYPES = ("prereq", "builds_on")


def config(db: Session) -> dict:
    s = db.get(Setting, "universe")
    out = json.loads(json.dumps(DEFAULTS))
    for k, v in ((s.value if s else None) or {}).items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k].update(v)
        else:
            out[k] = v
    return out


# ---------------- lookups ----------------
def resolve(db: Session, cid: int | None) -> UConcept | None:
    """A concept, following merge and retire redirects so an old id still lands on the surviving star."""
    seen = set()
    c = db.get(UConcept, cid) if cid else None
    while c and c.merged_into and c.id not in seen:
        seen.add(c.id)
        c = db.get(UConcept, c.merged_into)
    return c


def by_alias(db: Session, name: str, statuses=("approved", "draft")) -> UConcept | None:
    k = norm(name)
    if not k:
        return None
    for a in db.query(UAlias).filter(UAlias.key == k):
        c = resolve(db, a.concept_id)
        if c and c.status in statuses:
            return c
    return None


def add_alias(db: Session, c: UConcept, alias: str):
    k = norm(alias)
    if k and not db.query(UAlias).filter_by(concept_id=c.id, key=k).first():
        db.add(UAlias(concept_id=c.id, alias=alias[:160], key=k[:160]))
        db.flush()   # sessions here do not autoflush, and the next alias may normalise to the same key


# ---------------- links: the DAG rule ----------------
def _dag(db: Session, statuses=("approved",)) -> dict:
    g = defaultdict(set)
    for e in db.query(UEdge).filter(UEdge.type.in_(DAG_TYPES), UEdge.status.in_(statuses)):
        g[e.src_id].add(e.dst_id)
    return g


def reaches(g: dict, a: int, b: int) -> bool:
    stack, seen = [a], set()
    while stack:
        n = stack.pop()
        if n == b:
            return True
        if n in seen:
            continue
        seen.add(n)
        stack.extend(g.get(n, ()))
    return False


def would_cycle(db: Session, src: int, dst: int, statuses=("approved", "draft")) -> bool:
    return src == dst or reaches(_dag(db, statuses), dst, src)


def find_cycles(db: Session, statuses=("approved",)) -> list[list[int]]:
    """Every prereq or builds_on cycle, as lists of concept ids. Empty means the graph is a DAG."""
    g = _dag(db, statuses)
    colour, out, path = {}, [], []

    def visit(n):
        colour[n] = 1; path.append(n)
        for m in g.get(n, ()):
            if colour.get(m) == 1:
                out.append(path[path.index(m):] + [m])
            elif not colour.get(m):
                visit(m)
        path.pop(); colour[n] = 2

    import sys
    sys.setrecursionlimit(max(10000, sys.getrecursionlimit()))
    for n in list(g):
        if not colour.get(n):
            visit(n)
    return out


# ---------------- star-worthiness (spec section 3) ----------------
STRUCTURAL = ("introduction", "summary", "exercise", "let us recall", "let us learn", "points to remember", "do you know",
              "activity", "example", "answer", "questions", "glossary", "keywords", "recall", "evaluation", "test yourself",
              "concept map", "references", "project", "fill in the blank", "match the following", "choose the", "learning outcome")


def hard_rule(name: str, kind: str = "concept") -> str | None:
    """Why this candidate can never be a star, or None. Overrides the score."""
    import re
    n = (name or "").strip().lower()
    if not n or len(n) < 3:
        return "too short to be a concept"
    if kind in ("formula", "example", "activity", "question", "term", "definition", "fact", "unit"):
        return f"a single {kind} is a moon of the concept it belongs to"
    if any(n == s or n.startswith(s + " ") or n.startswith(s + ":") for s in STRUCTURAL):
        return "a structural heading, not a concept"
    if re.match(r"^(exercise|activity|example|fig(ure)?|table|question)s?\s*[\d.]+", n):
        return "a structural heading, not a concept"
    if re.search(r"[=+\^]", n) and len(n.split()) <= 6:
        return "a single formula is a moon of the concept it expresses"
    if re.match(r"^(unit|si unit) of ", n):
        return "a single unit is a moon"
    return None


def score_concepts(db: Session, ids: list[int] | None = None) -> dict:
    """Recompute R, C, A, E, G and the tier for the given concepts (all non-curated, non-rejected ones by default).
    Returns {concept id: (score, tier or "moon")}. Reviewer core marks and goal targets always stay stars."""
    cfg = config(db)
    W = cfg["weights"]
    q = db.query(UConcept).filter(UConcept.status.in_(("draft", "approved")))
    if ids is not None:
        q = q.filter(UConcept.id.in_(ids))
    concepts = q.all()
    if not concepts:
        return {}
    area_dom = {a.id: a.domain_id for a in db.query(UArea)}
    dom_of = {c.id: area_dom.get(c.area_id) for c in db.query(UConcept.id, UConcept.area_id)}
    edges = db.query(UEdge).filter(UEdge.status.in_(("draft", "approved"))).all()
    dependents = defaultdict(int); cross = defaultdict(int)
    for e in edges:
        if e.type in ("prereq", "builds_on", "part_of"):
            dependents[e.src_id] += 1
        if e.type == "applies_in" and dom_of.get(e.src_id) != dom_of.get(e.dst_id):
            cross[e.src_id] += 1; cross[e.dst_id] += 1
    occ = defaultdict(set)
    for o in db.query(UOccurrence):
        occ[o.concept_id].add((o.book_id, o.grade))
    defs = defaultdict(int)
    for it in db.query(UItem).filter(UItem.status != "rejected", UItem.kind.in_(("definition", "question"))):
        defs[(it.concept_id, it.kind)] += 1
    # Exam weight and goal relevance: no exam tagging or goal profiles exist in phase 1, so both read 0 and, with
    # renormalise_missing, their weight moves to R, C and A until the data arrives.
    have_E, have_G = False, False
    wsum = W["R"] + W["C"] + W["A"] + (W["E"] if have_E else 0) + (W["G"] if have_G else 0)
    scale = 1 / wsum if cfg.get("renormalise_missing") and wsum > 0 else 1
    out = {}
    for c in concepts:
        books = occ.get(c.id, set())
        grades = {g for _b, g in books if g}
        R = min(1.0, 0.6 * min(1, dependents[c.id] / 3) + 0.4 * min(1, max(0, len(books) - 1) / 2 + max(0, len(grades) - 1) / 2))
        C = min(1.0, cross[c.id] / 1.0)
        qn = max(c.checks or 0, defs[(c.id, "question")])
        A = (0.5 if defs[(c.id, "definition")] or c.summary else 0) + (0.5 if qn >= 3 else 0.17 * qn)
        if (c.signals or {}).get("heading"):
            A = min(1.0, A + 0.35)          # a section of the book is about it: it has its own objective
        E = G = 0.0
        S = scale * (W["R"] * R + W["C"] * C + W["A"] * min(1, A) + W["E"] * E + W["G"] * G)
        S = round(min(1.0, S), 3)
        tier = "major" if S >= cfg["major_at"] else "sub" if S >= cfg["sub_at"] else "moon"
        why = None
        if c.core or (c.signals or {}).get("goal_target"):
            tier = "major" if tier != "sub" or c.core else tier
            why = "reviewer core concept" if c.core else "goal target"
        if c.origin == "curated":
            tier = c.tier          # curated tiers are reviewer decisions
        c.score = S
        c.signals = {**(c.signals or {}), "R": round(R, 2), "C": round(C, 2), "A": round(min(1, A), 2), "E": E, "G": G,
                     "renormalised": scale != 1, **({"forced": why} if why else {})}
        if tier != "moon" and c.tier != tier and c.status == "draft":
            c.tier = tier
        out[c.id] = (S, tier)
    return out


# ---------------- layout (spec section 7) ----------------
def _h(s: str, salt: str = "") -> float:
    return int(hashlib.sha1((salt + s).encode()).hexdigest()[:8], 16) / 0xFFFFFFFF


def area_centres(db: Session) -> dict:
    """Fixed constellation centres around their galaxy anchor, by curated order. Stable across versions."""
    doms = {d.id: d for d in db.query(UDomain)}
    by_dom = defaultdict(list)
    for a in db.query(UArea).order_by(UArea.order, UArea.id):
        by_dom[a.domain_id].append(a)
    out = {}
    for did, areas in by_dom.items():
        ax, ay = ANCHORS.get(doms[did].key, (0, 0))
        n = len(areas)
        off = _h(doms[did].key) * math.pi * 2
        for i, a in enumerate(areas):
            t = off + i * 2 * math.pi / max(1, n)
            ring = AREA_RING if n > 1 else 0
            out[a.id] = (ax + ring * math.cos(t), ay + ring * math.sin(t))
    return out


def layout(db: Session, version: int) -> int:
    """Place every published star that has no position yet. Existing positions are pinned and never move.
    Force pass inside each constellation (pull along links, push between stars, pull to the centre), then a light pass
    pulling strong cross-subject links together. Returns how many stars were placed."""
    centres = area_centres(db)
    pinned = {l.concept_id: [l.x, l.y] for l in db.query(ULayout)}
    stars = db.query(UConcept).filter(UConcept.status == "approved", UConcept.graph_version > 0).all()
    new = [c for c in stars if c.id not in pinned]
    if not new:
        return 0
    edges = [e for e in db.query(UEdge).filter(UEdge.status == "approved")]
    nbr = defaultdict(list)
    for e in edges:
        nbr[e.src_id].append((e.dst_id, e.weight)); nbr[e.dst_id].append((e.src_id, e.weight))
    area_of = {c.id: c.area_id for c in stars}
    pos = {k: list(v) for k, v in pinned.items()}
    for c in new:
        cx, cy = centres.get(c.area_id, (0, 0))
        near = [pos[n] for n, _w in nbr[c.id] if n in pos and area_of.get(n) == c.area_id]
        r = AREA_RADIUS * (0.25 + 0.65 * _h(c.slug, "r")); t = _h(c.slug, "t") * 2 * math.pi
        if near:
            bx = sum(p[0] for p in near) / len(near); by = sum(p[1] for p in near) / len(near)
            pos[c.id] = [bx + 28 * math.cos(t), by + 28 * math.sin(t)]
        else:
            pos[c.id] = [cx + r * math.cos(t), cy + r * math.sin(t)]
    moving = {c.id for c in new}
    members = defaultdict(list)
    for c in stars:
        members[c.area_id].append(c.id)
    for step in range(260):
        cool = 1 - step / 260
        for aid, ids in members.items():
            if not any(i in moving for i in ids):
                continue
            cx, cy = centres.get(aid, (0, 0))
            for i in ids:
                if i not in moving:
                    continue
                fx = fy = 0.0
                px, py = pos[i]
                for j in ids:
                    if j == i:
                        continue
                    dx, dy = px - pos[j][0], py - pos[j][1]
                    d2 = dx * dx + dy * dy + 1
                    if d2 < 90 * 90:
                        f = 900 / d2
                        fx += dx * f; fy += dy * f
                for j, w in nbr[i]:
                    if area_of.get(j) == aid and j in pos:
                        dx, dy = pos[j][0] - px, pos[j][1] - py
                        d = math.hypot(dx, dy) + 1e-6
                        f = 0.02 * w * (d - 46) / d
                        fx += dx * f; fy += dy * f
                fx += (cx - px) * 0.012; fy += (cy - py) * 0.012
                m = math.hypot(fx, fy)
                if m > 6:
                    fx, fy = fx * 6 / m, fy * 6 / m
                px += fx * cool; py += fy * cool
                dx, dy = px - cx, py - cy
                d = math.hypot(dx, dy)
                if d > AREA_RADIUS:
                    px, py = cx + dx * AREA_RADIUS / d, cy + dy * AREA_RADIUS / d
                pos[i] = [px, py]
    # light global pass: strong cross-subject links pull their new ends a little toward each other
    for e in edges:
        if e.weight > 0.6 and area_of.get(e.src_id) != area_of.get(e.dst_id):
            for a, b in ((e.src_id, e.dst_id), (e.dst_id, e.src_id)):
                if a in moving and b in pos and a in pos:
                    cx, cy = centres.get(area_of[a], (0, 0))
                    nx = pos[a][0] + (pos[b][0] - pos[a][0]) * 0.05
                    ny = pos[a][1] + (pos[b][1] - pos[a][1]) * 0.05
                    if math.hypot(nx - cx, ny - cy) <= AREA_RADIUS:
                        pos[a] = [nx, ny]
    for c in new:
        z = (0.35 if c.tier == "major" else -0.15) + (_h(c.slug, "z") - 0.5) * 0.6
        db.add(ULayout(concept_id=c.id, x=round(pos[c.id][0], 2), y=round(pos[c.id][1], 2), z=round(z, 3), graph_version=version))
    return len(new)


# ---------------- publishing (spec section 4 versioning, section 12 quality gates) ----------------
class PublishBlocked(Exception):
    def __init__(self, problems):
        super().__init__("; ".join(problems))
        self.problems = problems


def count_checks(db: Session, c: UConcept) -> int:
    """Approved chapter questions that test this concept: in a section where it is taught, naming it by an alias."""
    keys = [a.key for a in db.query(UAlias).filter_by(concept_id=c.id)]
    n = 0
    for o in db.query(UOccurrence).filter_by(concept_id=c.id):
        for q in db.query(ChapterQuestion).filter_by(book_id=o.book_id, section=o.section, status="approved"):
            hay = norm(" ".join([q.text or "", q.source or "", q.explanation or ""]))
            if not keys or any(k and k in hay for k in keys):
                n += 1
    return n


def current_version(db: Session) -> int:
    v = db.query(UVersion).order_by(UVersion.id.desc()).first()
    return v.id if v else 0


def pending(db: Session) -> dict:
    return {"concepts": db.query(UConcept).filter(UConcept.changed.is_(True), UConcept.status.in_(("approved", "retired", "rejected")), UConcept.graph_version > -1).count(),
            "edges": db.query(UEdge).filter(UEdge.changed.is_(True), UEdge.status.in_(("approved", "rejected"))).count(),
            "drafts": db.query(UConcept).filter(UConcept.status == "draft").count(),
            "draft_edges": db.query(UEdge).filter(UEdge.status == "draft").count()}


def publish(db: Session, by: str = "", note: str = "") -> dict:
    """Publish every approved change as one new graph version. Blocked by a prereq or builds_on cycle, and by a
    published concept with no page reference and no reviewer note."""
    problems = []
    for cyc in find_cycles(db):
        names = [db.get(UConcept, i).name for i in cyc]
        problems.append("Link cycle: " + " → ".join(names))
    for c in db.query(UConcept).filter(UConcept.status == "approved", UConcept.changed.is_(True)):
        if not db.query(UOccurrence).filter_by(concept_id=c.id).first() and not (c.note or "").strip():
            problems.append(f"{c.name}: no book page and no reviewer note")
    if problems:
        raise PublishBlocked(problems)
    with _BUNDLE_LOCK:
        v = UVersion(id=current_version(db) + 1, by=by, note=note)
        db.add(v); db.flush()
        approved = {c.id for c in db.query(UConcept.id).filter(UConcept.status == "approved")}
        nc = ne = 0
        for c in db.query(UConcept).filter(UConcept.changed.is_(True), UConcept.status.in_(("approved", "retired", "rejected"))):
            if c.status == "approved":
                c.checks = count_checks(db, c)
                c.graph_version = v.id
                nc += 1
            elif c.graph_version > 0:
                c.graph_version = v.id      # a retirement is part of this version's diff
            c.changed = False
        for e in db.query(UEdge).filter(UEdge.changed.is_(True), UEdge.status.in_(("approved", "rejected"))):
            if e.status == "approved" and (e.src_id not in approved or e.dst_id not in approved):
                continue                     # waits until both ends are published
            if e.status == "approved":
                e.graph_version = v.id; ne += 1
            elif e.graph_version > 0:
                e.graph_version = v.id
            e.changed = False
        db.flush()
        placed = layout(db, v.id)
        v.counts = {"concepts": nc, "edges": ne, "placed": placed,
                    "total": db.query(UConcept).filter(UConcept.status == "approved", UConcept.graph_version > 0).count()}
        db.commit()
        _BUNDLE.clear()
    return {"version": v.id, **v.counts}


# ---------------- the graph bundle (spec section 11: under 400 KB, cached by version) ----------------
_BUNDLE: dict = {}
_BUNDLE_LOCK = threading.RLock()
EDGE_CODE = {t: i for i, t in enumerate(("prereq", "builds_on", "applies_in", "part_of", "related", "contrasts"))}


def bundle(db: Session) -> dict:
    v = current_version(db)
    with _BUNDLE_LOCK:
        hit = _BUNDLE.get(v)
        if hit:
            return hit
        centres = area_centres(db)
        doms = db.query(UDomain).order_by(UDomain.order).all()
        areas = db.query(UArea).order_by(UArea.domain_id, UArea.order).all()
        pos = {l.concept_id: l for l in db.query(ULayout)}
        concepts = [c for c in db.query(UConcept).filter(UConcept.status == "approved", UConcept.graph_version > 0) if c.id in pos]
        ids = {c.id for c in concepts}
        edges = [e for e in db.query(UEdge).filter(UEdge.status == "approved", UEdge.graph_version > 0) if e.src_id in ids and e.dst_id in ids]
        out = {
            "version": v,
            "domains": [{"id": d.id, "key": d.key, "name": d.name, "colour": d.colour, "x": ANCHORS.get(d.key, (0, 0))[0], "y": ANCHORS.get(d.key, (0, 0))[1]} for d in doms],
            "areas": [{"id": a.id, "d": a.domain_id, "name": a.name, "x": round(centres[a.id][0], 1), "y": round(centres[a.id][1], 1)} for a in areas],
            "concepts": [{"id": c.id, "a": c.area_id, "n": c.name, "t": 1 if c.tier == "major" else 2, "x": pos[c.id].x, "y": pos[c.id].y, "z": pos[c.id].z,
                          "m": c.est_minutes} for c in concepts],
            # [src, dst, type code, weight]
            "edges": [[e.src_id, e.dst_id, EDGE_CODE[e.type], round(e.weight, 2)] for e in edges],
            "edge_types": list(EDGE_CODE),
        }
        _BUNDLE.clear(); _BUNDLE[v] = out
        return out


def diff(db: Session, since: int) -> dict:
    v = current_version(db)
    changed = db.query(UConcept).filter(UConcept.graph_version > since).all()
    pos = {l.concept_id: l for l in db.query(ULayout).filter(ULayout.concept_id.in_([c.id for c in changed] or [0]))}
    edges = db.query(UEdge).filter(UEdge.graph_version > since).all()
    return {"from": since, "to": v,
            "concepts": [{"id": c.id, "a": c.area_id, "n": c.name, "t": 1 if c.tier == "major" else 2, "x": pos[c.id].x, "y": pos[c.id].y, "z": pos[c.id].z}
                         for c in changed if c.status == "approved" and c.id in pos],
            "retired": [{"id": c.id, "into": c.merged_into} for c in changed if c.status != "approved"],
            "edges": [[e.src_id, e.dst_id, EDGE_CODE[e.type], round(e.weight, 2)] for e in edges if e.status == "approved"],
            "edges_removed": [[e.src_id, e.dst_id, EDGE_CODE[e.type]] for e in edges if e.status != "approved"]}


# ---------------- mastery (spec section 5) ----------------
def _days(a: datetime, b: datetime) -> float:
    return max(0.0, (a - b).total_seconds() / 86400)


def recall(lc: ULearnerConcept, at: datetime | None = None) -> float:
    if not lc.last_assess_at:
        return 1.0
    return math.exp(-_days(at or datetime.utcnow(), lc.last_assess_at) / max(0.5, lc.stability_days or 3))


def _due(lc: ULearnerConcept, cfg) -> datetime | None:
    if lc.state not in LIT or not lc.last_assess_at:
        return None
    return lc.last_assess_at + timedelta(days=(lc.stability_days or 3) * math.log(1 / cfg["fade_below"]))


def published(db: Session, cid: int) -> UConcept | None:
    c = resolve(db, cid)
    return c if c and c.status == "approved" and c.graph_version > 0 else None


def lit_links(db: Session, uid: int, cid: int) -> list[dict]:
    """Published links from this star to stars the learner already has lit: what the landing animation draws."""
    edges = db.query(UEdge).filter(UEdge.status == "approved", UEdge.graph_version > 0,
                                   or_(UEdge.src_id == cid, UEdge.dst_id == cid)).all()
    other = {(e.dst_id if e.src_id == cid else e.src_id): e for e in edges}
    if not other:
        return []
    lit = {r.concept_id for r in db.query(ULearnerConcept).filter(ULearnerConcept.user_id == uid, ULearnerConcept.concept_id.in_(list(other)),
                                                                   ULearnerConcept.state.in_(LIT))}
    return [{"to": o, "type": e.type} for o, e in other.items() if o in lit]


def apply_evidence(db: Session, uid: int, cid: int, kind: str, *, score: float | None = None, context: dict | None = None,
                   weight: float | None = None, at: datetime | None = None, _propagate: bool = True) -> dict | None:
    """Record one piece of evidence and move the star. Returns what changed, or None if the concept is not on the map.

    Mastery moves toward 1 on good evidence and toward 0 on bad, with diminishing steps. A star lights (understood)
    only with mastery 0.6 or more AND at least one assessment, and a major star only once it has enough approved check
    questions. A correct assessment on a lit star a day or more after the last one is a spaced review: stability
    grows 2.5 times; a wrong one resets it to 2 days."""
    c = published(db, cid)
    if not c:
        return None
    cfg = config(db)
    at = at or datetime.utcnow()
    w = cfg["evidence"].get(kind, 0.0) if weight is None else weight
    assess = kind in cfg["assessment"]
    lc = db.get(ULearnerConcept, (uid, c.id))
    if not lc:
        lc = ULearnerConcept(user_id=uid, concept_id=c.id, state=SEEN, mastery=0.0, stability_days=cfg["stability_start"],
                             assessed=False, reviews=0)
        db.add(lc)
    before = lc.state if lc.state is not None else SEEN
    if lc.state is None:
        lc.state = SEEN
    was_lit = before in LIT
    if assess and w > 0 and was_lit and lc.last_assess_at and _days(at, lc.last_assess_at) >= 1:
        kind, w = "review", max(w, cfg["evidence"]["review"])
        lc.stability_days = (lc.stability_days or cfg["stability_start"]) * cfg["stability_gain"]
        lc.reviews = (lc.reviews or 0) + 1
    elif kind == "wrong" and was_lit:
        lc.stability_days = cfg["stability_reset"]
    m = lc.mastery or 0.0
    lc.mastery = round(m + w * (1 - m) if w >= 0 else m * (1 - abs(w)), 4)
    if assess:
        lc.assessed = True
        lc.last_assess_at = at
    lc.last_evidence_at = at
    gate = c.tier != "major" or (c.checks or 0) >= cfg["min_checks_major"]
    if lc.mastery >= cfg["strong_at"] and lc.assessed and (lc.reviews or 0) >= 1 and gate:
        st = STRONG
    elif lc.mastery >= cfg["understood_at"] and lc.assessed and gate:
        st = UNDERSTOOD
    elif lc.mastery >= cfg["learning_at"]:
        st = LEARNING
    else:
        st = SEEN
    # a fading star comes back only through a passed check; reading or opening an explanation leaves it fading
    if before == FADING and st in (UNDERSTOOD, STRONG) and not (assess and w > 0):
        st = FADING
    lc.state = st
    lit_now = st in (UNDERSTOOD, STRONG) and not was_lit
    if lit_now and not lc.first_lit_at:
        lc.first_lit_at = at
    lc.review_due_at = _due(lc, cfg)
    db.add(UEvidence(user_id=uid, concept_id=c.id, kind=kind, score=score, weight=w, at=at, context=context or {}))
    db.flush()
    implied = []
    if lit_now and _propagate:
        # Understanding a star nudges its unseen prerequisites toward learning. It never lights them.
        for e in db.query(UEdge).filter(UEdge.dst_id == c.id, UEdge.type == "prereq", UEdge.status == "approved", UEdge.graph_version > 0):
            if not db.get(ULearnerConcept, (uid, e.src_id)):
                if apply_evidence(db, uid, e.src_id, "implied", context={"from": c.id}, at=at, _propagate=False):
                    implied.append(e.src_id)
    return {"concept": {"id": c.id, "name": c.name, "state": STATE_NAMES[st], "mastery": lc.mastery},
            "before": STATE_NAMES[before], "lit": lit_now, "new_links": lit_links(db, uid, c.id) if lit_now else [], "implied": implied}


def learner_view(db: Session, uid: int) -> dict:
    """Every touched star, with fading applied now (the map dims stars when it opens, never mid-session)."""
    cfg = config(db)
    nowt = datetime.utcnow()
    rows = db.query(ULearnerConcept).filter(ULearnerConcept.user_id == uid).all()
    out, here, understood, fading = [], None, 0, 0
    for r in rows:
        if r.state in (UNDERSTOOD, STRONG) and recall(r, nowt) < cfg["fade_below"]:
            r.state = FADING
        if r.state in (UNDERSTOOD, STRONG):
            understood += 1
        if r.state == FADING:
            fading += 1
        if r.first_lit_at and (here is None or r.first_lit_at > here[1]):
            here = (r.concept_id, r.first_lit_at)
        out.append({"id": r.concept_id, "s": r.state, "m": round(r.mastery or 0, 3),
                    "due": r.review_due_at.isoformat() + "Z" if r.review_due_at else None,
                    "lit": r.first_lit_at.isoformat() + "Z" if r.first_lit_at else None})
    db.commit()
    return {"version": current_version(db), "states": out, "ideas_understood": understood, "fading": fading,
            "here": here[0] if here else None, "state_names": STATE_NAMES}


# ---------------- hooks from the rest of EduVerse ----------------
def section_concepts(db: Session, book_id: int, section: str) -> list[UConcept]:
    if not book_id or not section:
        return []
    out = []
    for o in db.query(UOccurrence).filter_by(book_id=book_id, section=section):
        c = published(db, o.concept_id)
        if c and c not in out:
            out.append(c)
    return out


def _named(db: Session, concepts: list[UConcept], text: str) -> list[UConcept]:
    hay = " " + norm(text) + " "
    hits = []
    for c in concepts:
        for a in db.query(UAlias).filter_by(concept_id=c.id):
            if a.key and (" " + a.key + " ") in hay:
                hits.append(c); break
    return hits


def on_answer(db: Session, uid: int, qsource: str, q, ok, origin: str = ""):
    """A checked answer to a chapter question: assessment evidence for the stars its section teaches."""
    if qsource != "chapter" or ok is None or not getattr(q, "section", None):
        return []
    concepts = section_concepts(db, q.book_id, q.section)
    if not concepts:
        return []
    named = _named(db, concepts, " ".join([q.text or "", q.source or "", q.explanation or ""]))
    targets, share = (named, 1.0) if named else (concepts, 0.5)
    cfg = config(db)
    kind = "quick_check" if origin == "Quick check" else "practice"
    w = cfg["evidence"][kind] * share
    if ok:
        mem = db.get(QuestionMemory, (uid, q.id))
        if mem and (mem.wrong or 0) > 0:
            w *= 0.5           # not right on the first try
    out = []
    for c in targets:
        r = apply_evidence(db, uid, c.id, kind if ok else "wrong", score=1.0 if ok else 0.0,
                           weight=w if ok else cfg["evidence"]["wrong"] * share,
                           context={"book": q.book_id, "section": q.section, "question": q.id, "origin": origin})
        if r:
            out.append(r)
    return out


def on_read(db: Session, uid: int, book_id: int, section: str):
    """A section read: weak, non-assessment evidence for each star it teaches, once per star per day."""
    start = datetime.utcnow().replace(hour=0, minute=0, second=0, microsecond=0)
    for c in section_concepts(db, book_id, section):
        if db.query(UEvidence).filter(UEvidence.user_id == uid, UEvidence.concept_id == c.id, UEvidence.kind == "read",
                                      UEvidence.at >= start).first():
            continue
        apply_evidence(db, uid, c.id, "read", context={"book": book_id, "section": section})


def on_explain(db: Session, uid: int, book_id: int, term: str):
    """An explanation opened for a word: weak evidence for the star the word names, if it is on the map."""
    c = by_alias(db, term, statuses=("approved",))
    if not c or not published(db, c.id):
        return
    start = datetime.utcnow().replace(hour=0, minute=0, second=0, microsecond=0)
    if db.query(UEvidence).filter(UEvidence.user_id == uid, UEvidence.concept_id == c.id, UEvidence.kind == "explain",
                                  UEvidence.at >= start).first():
        return
    apply_evidence(db, uid, c.id, "explain", context={"book": book_id, "term": term[:80]})


def safe(fn, *a, **k):
    """Map hooks never break the feature they ride on: the hook runs in a savepoint and any failure is only logged."""
    import logging
    db = a[0]
    sp = db.begin_nested()
    try:
        r = fn(*a, **k)
        sp.commit()
        return r
    except Exception as e:
        sp.rollback()
        logging.getLogger("eduverse.universe").warning("universe hook %s failed: %s", getattr(fn, "__name__", fn), str(e)[:200])
        return None


# ---------------- star detail ----------------
def concept_detail(db: Session, uid: int | None, cid: int, owned: set | None = None) -> dict | None:
    c = resolve(db, cid)
    if not c or c.status != "approved":
        return None
    area = db.get(UArea, c.area_id); dom = db.get(UDomain, area.domain_id)
    items = db.query(UItem).filter(UItem.concept_id == c.id, UItem.status != "rejected").all()
    occ = []
    for o in db.query(UOccurrence).filter_by(concept_id=c.id).order_by(UOccurrence.grade, UOccurrence.book_id, UOccurrence.chapter):
        b = db.get(Book, o.book_id)
        if not b:
            continue
        occ.append({"book_id": b.id, "book": b.title, "subject": b.subject, "grade": o.grade or b.grade, "chapter": o.chapter,
                    "section": o.section, "section_title": o.section_title, "pages": [o.page_from, o.page_to],
                    "readable": owned is None or b.id in owned})
    links = []
    for e in db.query(UEdge).filter(UEdge.status == "approved", UEdge.graph_version > 0, or_(UEdge.src_id == c.id, UEdge.dst_id == c.id)):
        other = db.get(UConcept, e.dst_id if e.src_id == c.id else e.src_id)
        links.append({"id": other.id, "name": other.name, "type": e.type, "out": e.src_id == c.id, "reason": e.reason})
    st = db.get(ULearnerConcept, (uid, c.id)) if uid else None
    notes = []
    if uid and occ:
        from .models import Note
        secs = [(o["book_id"], o["section"]) for o in occ]
        for n in db.query(Note).filter(Note.user_id == uid).order_by(Note.id.desc()).limit(300):
            if (n.book_id, n.section) in secs:
                notes.append({"id": n.id, "kind": n.kind, "quote": (n.quote or "")[:300], "text": (n.body or "")[:400],
                              "transcript": (n.transcript or "")[:400], "book_id": n.book_id, "section": n.section})
    star_notes = []
    if uid:
        from .models import UStarNote
        star_notes = [{"id": n.id, "kind": n.kind, "body": n.body, "url": n.url, "title": n.title, "transcript": n.transcript}
                      for n in db.query(UStarNote).filter_by(user_id=uid, concept_id=c.id).order_by(UStarNote.id.desc()).limit(50)]
    return {"id": c.id, "name": c.name, "tier": c.tier, "summary": c.summary, "area": area.name, "domain": dom.name, "colour": dom.colour,
            "star_notes": star_notes, "bridge": bridge_line(db, uid, c.name) if uid else "",
            "moons": [{"kind": i.kind, "body": i.body} for i in items][:40], "occurrences": occ, "links": links, "notes": notes[:20],
            "state": STATE_NAMES[st.state] if st else "unseen", "mastery": round(st.mastery, 2) if st else 0,
            "next_review": st.review_due_at.isoformat() + "Z" if st and st.review_due_at else None,
            "checks": c.checks, "needs_checks": c.tier == "major" and (c.checks or 0) < config(db)["min_checks_major"]}


def approve_book(db: Session, bid: int, by: str) -> dict:
    """Approve every draft star, moon and link a book proposed. A link that would close a cycle stays a draft."""
    ids = {o.concept_id for o in db.query(UOccurrence.concept_id).filter_by(book_id=bid)}
    n = m = k = skipped = 0
    for c in db.query(UConcept).filter(UConcept.id.in_(ids or [0]), UConcept.status == "draft"):
        c.status, c.changed, c.reviewed_by = "approved", True, by; n += 1
    for i in db.query(UItem).filter(UItem.concept_id.in_(ids or [0]), UItem.status == "draft"):
        i.status = "approved"; m += 1
    db.flush()
    approved = {c.id for c in db.query(UConcept.id).filter(UConcept.status == "approved")}
    for e in db.query(UEdge).filter(UEdge.status == "draft", or_(UEdge.src_id.in_(ids or [0]), UEdge.dst_id.in_(ids or [0]))).all():
        if e.src_id in approved and e.dst_id in approved:
            if e.type in DAG_TYPES and reaches(_dag(db), e.dst_id, e.src_id):
                skipped += 1; continue
            e.status, e.changed = "approved", True; k += 1
            db.flush()
    return {"concepts": n, "moons": m, "links": k, "cycle_skipped": skipped}


# ================= phase 2: Eddy reads the map =================
LINK_VERBS = {  # (type, this star is the source?) -> how Eddy says it, about the star the learner knows
    ("prereq", True): "{this} comes first, before {other}", ("prereq", False): "{this} builds on {other}",
    ("builds_on", True): "{other} grows out of {this}", ("builds_on", False): "{this} grows out of {other}",
    ("applies_in", True): "{this} is used in {other}", ("applies_in", False): "{other} is used here, in {this}",
    ("part_of", True): "{this} is part of {other}", ("part_of", False): "{other} is part of {this}",
    ("related", True): "{this} is related to {other}", ("related", False): "{this} is related to {other}",
    ("contrasts", True): "{this} is often confused with {other}", ("contrasts", False): "{this} is often confused with {other}",
}


def _neighbours(db: Session, cid: int):
    for e in db.query(UEdge).filter(UEdge.status == "approved", UEdge.graph_version > 0, or_(UEdge.src_id == cid, UEdge.dst_id == cid)).order_by(UEdge.weight.desc()):
        yield e, (e.dst_id if e.src_id == cid else e.src_id), e.src_id == cid


def map_context(db: Session, uid: int, focus_cid: int | None = None, user=None) -> dict:
    """The compact map context every Eddy call carries (spec section 9): a few hundred tokens at most. Built from the
    map, so any model behind Eddy behaves as the same companion."""
    states = {r.concept_id: r for r in db.query(ULearnerConcept).filter(ULearnerConcept.user_id == uid)}
    name = lambda i: (db.get(UConcept, i).name if db.get(UConcept, i) else "")
    ctx = {"ideas_understood": sum(1 for r in states.values() if r.state in (UNDERSTOOD, STRONG)),
           "fading": [name(i) for i, r in states.items() if r.state == FADING][:5]}
    if user is not None:
        ctx["learner"] = {k: v for k, v in (("grade", getattr(user, "grade", None)), ("purpose", (getattr(user, "profile", None) or {}).get("purpose"))) if v}
    since = datetime.utcnow() - timedelta(days=21)
    wrong = [r[0] for r in db.query(UEvidence.concept_id).filter(UEvidence.user_id == uid, UEvidence.kind == "wrong", UEvidence.at >= since).distinct().limit(5)]
    ctx["shaky"] = [name(i) for i in wrong if states.get(i) and states[i].state not in (UNDERSTOOD, STRONG)][:4]
    recent = sorted((r for r in states.values() if r.state in (UNDERSTOOD, STRONG)), key=lambda r: r.first_lit_at or datetime.min, reverse=True)
    ctx["recently_understood"] = [name(r.concept_id) for r in recent[:6]]
    c = published(db, focus_cid) if focus_cid else None
    if c:
        st = states.get(c.id)
        lit, gap = [], []
        for _e, o, _out in _neighbours(db, c.id):
            s = states.get(o)
            (lit if s and s.state in LIT else gap).append(name(o))
        ctx["focus"] = {"name": c.name, "state": STATE_NAMES[st.state] if st else "unseen", "mastery": round(st.mastery, 2) if st else 0,
                        "knows_nearby": lit[:5], "not_yet_nearby": gap[:4]}
    return ctx


def context_text(ctx: dict) -> str:
    """The map context as a few plain lines for a prompt."""
    parts = [f"Ideas the student has shown they understand: {ctx.get('ideas_understood', 0)}."]
    if ctx.get("recently_understood"):
        parts.append("Recently understood: " + ", ".join(ctx["recently_understood"]) + ".")
    if ctx.get("fading"):
        parts.append("Understood before but fading (due a quick review): " + ", ".join(ctx["fading"]) + ".")
    if ctx.get("shaky"):
        parts.append("Got wrong recently: " + ", ".join(ctx["shaky"]) + ".")
    f = ctx.get("focus")
    if f:
        parts.append(f"The idea in front of them, {f['name']}, is {f['state']} for them.")
        if f["knows_nearby"]:
            parts.append(f"Connected ideas they already know: {', '.join(f['knows_nearby'])}. Build on these.")
        if f["not_yet_nearby"]:
            parts.append(f"Connected ideas they have not learned yet: {', '.join(f['not_yet_nearby'])}. Do not assume them.")
    return " ".join(parts)


def context_for_term(db: Session, uid: int, term: str, user=None) -> str:
    c = by_alias(db, term or "", statuses=("approved",)) if term else None
    return context_text(map_context(db, uid, c.id if c else None, user=user))


def bridge_line(db: Session, uid: int, term: str) -> str:
    """One line Eddy adds over a stored explanation, built from the learner's map without any model call, so the shared
    explanation stays shared and the bridge is still theirs: "You already know Reflection of light. Refraction grows out
    of it." Empty when the word is not a star or nothing nearby is lit."""
    c = by_alias(db, term or "", statuses=("approved",))
    if not c or not published(db, c.id):
        return ""
    for e, o, out in _neighbours(db, c.id):
        s = db.get(ULearnerConcept, (uid, o))
        if s and s.state in (UNDERSTOOD, STRONG):
            other = db.get(UConcept, o).name
            how = LINK_VERBS[(e.type, not out)].format(this=other, other=c.name)
            return f"You already know {other}. {how[0].upper() + how[1:]}."
    return ""


def lit_between(db: Session, uid: int, start: datetime, end: datetime) -> list[dict]:
    """Stars this learner lit between two moments (a test, a review), each with its links to stars already lit: what
    Eddy names after a correct check ("This connects to Ratios, which you learned in Maths")."""
    out = []
    rows = db.query(ULearnerConcept).filter(ULearnerConcept.user_id == uid, ULearnerConcept.first_lit_at >= start,
                                            ULearnerConcept.first_lit_at <= end).all()
    for r in rows:
        c = db.get(UConcept, r.concept_id)
        if not c:
            continue
        dom = db.get(UDomain, db.get(UArea, c.area_id).domain_id)
        links = []
        for e, o, out_ in _neighbours(db, c.id):
            s = db.get(ULearnerConcept, (uid, o))
            if s and s.state in LIT and (not s.first_lit_at or s.first_lit_at < r.first_lit_at):
                od = db.get(UDomain, db.get(UArea, db.get(UConcept, o).area_id).domain_id)
                links.append({"id": o, "name": db.get(UConcept, o).name, "subject": od.name, "cross": od.id != dom.id})
        out.append({"id": c.id, "name": c.name, "subject": dom.name, "colour": dom.colour, "links": links[:4]})
    return out


def review_today(db: Session, uid: int, owned: set | None = None) -> dict:
    """Today's quick review: each fading star with one check question to bring it back, plus up to two next stars
    (a star still learning that is closest to lighting, and an unseen star whose prerequisites are all lit)."""
    view = learner_view(db, uid)
    states = {s["id"]: s for s in view["states"]}

    def star(cid):
        c = db.get(UConcept, cid); dom = db.get(UDomain, db.get(UArea, c.area_id).domain_id)
        return {"id": c.id, "name": c.name, "subject": dom.name, "colour": dom.colour}

    def question(cid):
        keys = [a.key for a in db.query(UAlias).filter_by(concept_id=cid)]
        best = None
        for o in db.query(UOccurrence).filter_by(concept_id=cid):
            if owned is not None and o.book_id not in owned:
                continue
            for q in db.query(ChapterQuestion).filter_by(book_id=o.book_id, section=o.section, status="approved"):
                if not q.options or q.qtype == "figure" or (q.figure or {}).get("image"):
                    continue          # a quick review has no room for a picture
                hay = norm(" ".join([q.text or "", q.source or ""]))
                if not any(k and k in hay for k in keys):
                    continue          # a review question must be about this star, or it lights another one
                mem = db.get(QuestionMemory, (uid, q.id))
                rank = -(mem.right if mem else 0)
                if best is None or rank > best[0]:
                    best = (rank, q)
        if not best:
            return None
        q = best[1]
        return {"id": q.id, "text": q.text, "options": q.options, "qsource": "chapter"}

    fading = [s for s in view["states"] if s["s"] == FADING]
    fading.sort(key=lambda s: s["due"] or "")
    items = [{**star(s["id"]), "due": s["due"], "question": question(s["id"])} for s in fading[:8]]
    nxt = []
    for s in sorted((s for s in view["states"] if s["s"] == LEARNING), key=lambda s: -s["m"]):
        q = question(s["id"])
        if q:     # only a star with a check to take: the button lights it
            nxt.append({**star(s["id"]), "why": "Closest to lighting up", "question": q})
            break
    lit = {i for i, s in states.items() if s["s"] in (UNDERSTOOD, STRONG, FADING)}
    for c in db.query(UConcept).filter(UConcept.status == "approved", UConcept.graph_version > 0):
        if c.id in states:
            continue
        pre = [e.src_id for e in db.query(UEdge).filter(UEdge.dst_id == c.id, UEdge.type == "prereq", UEdge.status == "approved", UEdge.graph_version > 0)]
        if pre and all(p in lit for p in pre):
            q = question(c.id)
            if q:
                nxt.append({**star(c.id), "why": "Everything it needs is already lit", "question": q})
                break
    return {"fading": items, "next": nxt[:2], "ideas_understood": view["ideas_understood"]}

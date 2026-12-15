"""Content pipeline: from an extracted book to draft stars, moons and links for a reviewer (spec section 10).

Per section of the book:
  1. section split (the book's own headings and page ranges)
  2. candidate concepts: with a model, strict JSON per section; without one, the book's own section headings and
     important words (keywords), so the pipeline also runs offline
  3. canonical match: alias, then close spelling inside the same galaxy, then (with a model) a yes or no confirmation
  4. moons: definitions, formulas, figures, terms and approved check questions, each with its page reference
  5. star scoring and the hard rules (universe.score_concepts, universe.hard_rule)
  6. link proposals: prereq from what the section assumes and from book order, part_of for sub stars, and with a
     model applies_in / related / contrasts with a reason; every proposal passes the cycle check
  7. density budget per chapter, as flags for the reviewer

Everything is written as drafts. Nothing reaches a learner until a reviewer approves it and a version is published.
"""
import difflib
import json
import logging
import re
from collections import defaultdict
from datetime import datetime

from sqlalchemy.orm import Session

from .models import Book, ChapterQuestion, UDomain, UArea, UConcept, UAlias, UItem, UOccurrence, UEdge, URun
from .universe_seed import SUBJECT_DOMAIN, norm, slugify
from . import universe as U

log = logging.getLogger("eduverse.universe")

SCHEMA_KEYS = ("name", "summary", "defined_by", "assumes", "items", "used_in")
ITEM_KINDS = ("definition", "formula", "term", "example", "fact", "figure", "question")


# ---------------- reading the book ----------------
def _text(b: dict) -> str:
    if b.get("type") == "list":
        return " ".join((i.get("text") or "") if isinstance(i, dict) else str(i) for i in b.get("items") or [])
    if b.get("type") == "equation":
        return " ".join(b.get("plain") or [])
    return b.get("text") or ""


def sections_of(data: dict) -> list[dict]:
    """[{chapter, chapter_title, id, number, title, pages, text, figures, formulas, keywords}] for numbered sections."""
    out = {}
    order = []
    for ch in data.get("chapters", []):
        if not ch.get("number"):
            continue
        titles = {s["id"]: s for s in ch.get("sections") or []}
        kws = ch.get("keywords") or []

        def walk(blocks):
            for b in blocks:
                if b.get("type") == "box":
                    walk(b.get("children") or []); continue
                sid = b.get("section")
                s = titles.get(sid)
                if not s or not s.get("number"):
                    continue
                if sid not in out:
                    out[sid] = {"chapter": ch["number"], "chapter_title": ch.get("title", ""), "id": sid, "number": s.get("number", ""),
                                "title": s.get("title", ""), "pages": [10 ** 6, 0], "text": [], "figures": [], "formulas": [], "blocks": [],
                                "keywords": kws}
                    order.append(sid)
                sec = out[sid]
                if b.get("page"):
                    sec["pages"][0] = min(sec["pages"][0], b["page"]); sec["pages"][1] = max(sec["pages"][1], b["page"])
                t = b.get("type")
                if t in ("paragraph", "list", "subheading"):
                    sec["text"].append(_text(b)); sec["blocks"].append(b.get("id"))
                elif t == "equation":
                    sec["formulas"].extend([(x, b.get("page"), b.get("id")) for x in (b.get("latex") or [])])
                elif t == "figure" and (b.get("caption") or (b.get("desc") or {}).get("summary")):
                    sec["figures"].append(((b.get("caption") or (b.get("desc") or {}).get("summary") or "")[:300], b.get("page"), b.get("id")))
        walk(ch.get("blocks") or [])
    res = []
    for sid in order:
        s = out[sid]
        if s["pages"][0] == 10 ** 6:
            s["pages"] = [0, 0]
        s["text"] = "\n".join(x for x in s["text"] if x.strip())
        res.append(s)
    return res


# ---------------- candidates ----------------
def _sentences(text: str) -> list[str]:
    return [x.strip() for x in re.split(r"(?<=[.!?])\s+", text or "") if x.strip()]


def rules_candidates(sec: dict) -> list[dict]:
    """No model: the section heading is the section's concept; the book's important words found in it are the rest."""
    text = sec["text"]
    hay = " " + norm(text) + " "
    out = []
    title = (sec["title"] or "").strip()
    if title and not U.hard_rule(title):
        defined = next((s for s in _sentences(text) if norm(title) in norm(s) and re.search(r"\b(is|are|means|called)\b", s)), "")
        out.append({"name": title, "summary": "", "defined_by": defined, "assumes": [], "items": [], "used_in": [], "heading": True})
    for k in sec.get("keywords") or []:
        term = (k.get("term") or "").strip()
        if not term or norm(term) == norm(title):
            continue
        if (" " + norm(term) + " ") not in hay:
            continue
        # a keyword belongs to the section that introduces it, not to every section that mentions it in passing
        if k.get("first_block") and k["first_block"] not in sec["blocks"]:
            continue
        d = k.get("definition") or ""
        if d and norm(d) not in norm(text):
            d = ""             # the definition was printed in another section
        c = {"name": term, "summary": "", "defined_by": d, "assumes": [], "items": [], "used_in": [], "heading": False}
        if k.get("prerequisite") and out:
            out[0]["assumes"].append(term)
        out.append(c)
    return out


PROMPT = """You read one section of a school textbook and list the CONCEPTS it teaches, for a knowledge map.

Book: {book}. Subject: {subject}. Class: {grade}. Chapter {chapter}: {chapter_title}.
Section {number}: {title} (pages {p0} to {p1}).

Rules:
- A concept is an idea that carries other ideas (Photosynthesis, Refraction, Ratios). List at most 6.
- Never list as a concept: a single term, unit, symbol or named fact; a single formula; an example, activity,
  experiment step or question; a structural heading such as Introduction, Summary, Exercise, Let us recall.
  Put those inside the concept they belong to, as items.
- Use the book's own words. Do not add anything the section does not teach.
- "assumes": ideas this section expects the reader to know already.
- "used_in": other concepts (any subject) this one is used in, each with a short reason.
- "area": one of: {areas}.

Reply with JSON only:
{{"concepts": [{{"name": "...", "area": "...", "summary": "one line", "defined_by": "the book sentence that defines it, or empty",
  "assumes": ["..."], "items": [{{"kind": "definition|formula|term|example|fact", "body": "..."}}],
  "used_in": [{{"concept": "...", "type": "applies_in|related|contrasts", "reason": "..."}}]}}]}}

Section text:
\"\"\"{text}\"\"\"
"""


def llm_candidates(ai: dict, book: Book, sec: dict, areas: list[str]) -> list[dict]:
    from . import explain_store as X
    prompt = PROMPT.format(book=book.title, subject=book.subject, grade=book.grade, chapter=sec["chapter"], chapter_title=sec["chapter_title"],
                           number=sec["number"], title=sec["title"], p0=sec["pages"][0], p1=sec["pages"][1], areas=", ".join(areas),
                           text=sec["text"][:7000])
    raw = X.ask(ai, prompt, json_mode=True, max_tokens=1800, timeout=180)
    data = X.parse_json(raw) or {}
    out = []
    for c in (data.get("concepts") or [])[:8]:
        if not isinstance(c, dict) or not str(c.get("name", "")).strip():
            continue
        items = [i for i in (c.get("items") or []) if isinstance(i, dict) and i.get("kind") in ITEM_KINDS and str(i.get("body", "")).strip()]
        used = [u for u in (c.get("used_in") or []) if isinstance(u, dict) and str(u.get("concept", "")).strip()]
        out.append({"name": str(c["name"]).strip()[:150], "area": str(c.get("area", ""))[:80], "summary": str(c.get("summary", ""))[:400],
                    "defined_by": str(c.get("defined_by", ""))[:600], "assumes": [str(a)[:150] for a in (c.get("assumes") or []) if str(a).strip()][:8],
                    "items": items[:20], "used_in": used[:6], "heading": norm(c["name"]) == norm(sec["title"])})
    return out


def llm_same(ai: dict, a: str, b: str) -> bool:
    from . import explain_store as X
    try:
        r = X.parse_json(X.ask(ai, f'Are "{a}" and "{b}" the same school concept under two names? Reply JSON {{"same": true|false}}.',
                               json_mode=True, max_tokens=50, timeout=60)) or {}
        return bool(r.get("same"))
    except Exception:
        return False


# ---------------- placing and matching ----------------
def pick_area(areas: list[UArea], name: str, text: str, hint: str = "") -> UArea:
    if hint:
        for a in areas:
            if norm(a.name) == norm(hint):
                return a
    hay = " " + norm(name + " " + name + " " + text[:1500]) + " "
    best, bs = None, 0
    for a in areas:
        s = sum(hay.count(" " + norm(h)) * (3 if norm(h) in norm(name) else 1) for h in (a.hints or []))
        if s > bs:
            best, bs = a, s
    return best or areas[0]


def match(db: Session, name: str, domain_id: int, ai: dict | None) -> UConcept | None:
    c = U.by_alias(db, name)
    if c:
        return c
    k = norm(name)
    pool = (db.query(UConcept).join(UArea, UArea.id == UConcept.area_id)
            .filter(UArea.domain_id == domain_id, UConcept.status.in_(("approved", "draft"))).all())
    best, br = None, 0.0
    for c in pool:
        r = difflib.SequenceMatcher(None, k, norm(c.name)).ratio()
        if r > br:
            best, br = c, r
    if best and br >= 0.92:
        return best
    if best and ai and br >= 0.78 and llm_same(ai, name, best.name):
        return best
    return None


def _item(db: Session, c: UConcept, kind: str, body: str, ref: dict, seen: set):
    body = (body or "").strip()
    if not body:
        return 0
    key = (c.id, kind, norm(body)[:200])
    if key in seen or db.query(UItem).filter_by(concept_id=c.id, kind=kind, body=body[:4000]).first():
        seen.add(key)
        return 0
    seen.add(key)
    db.add(UItem(concept_id=c.id, kind=kind, body=body[:4000], source_ref=ref, status="draft"))
    return 1


def _edge(db: Session, src: UConcept, dst: UConcept, typ: str, w: float, origin: str, reason: str, conf: float = 1.0) -> int:
    if not src or not dst or src.id == dst.id:
        return 0
    if db.query(UEdge).filter_by(src_id=src.id, dst_id=dst.id, type=typ).first():
        return 0
    if typ in U.DAG_TYPES and U.would_cycle(db, src.id, dst.id):
        return 0
    db.add(UEdge(src_id=src.id, dst_id=dst.id, type=typ, weight=w, origin=origin, reason=reason[:300], confidence=conf, status="draft"))
    db.flush()
    return 1


# ---------------- the run ----------------
def run(db: Session, book_id: int, by: str = "", force_rules: bool = False, run_id: int | None = None) -> URun:
    from . import content as C
    from . import explain_store as X
    book = db.get(Book, book_id)
    r = db.get(URun, run_id) if run_id else None
    if not r:
        r = URun(book_id=book_id, by=by); db.add(r); db.commit()
    try:
        from .universe_seed import ensure_universe
        ensure_universe(db)
        data = C.load(book)
        dkey = SUBJECT_DOMAIN.get((book.subject or "").strip().lower(), "science")
        dom = db.query(UDomain).filter_by(key=dkey).first()
        areas = db.query(UArea).filter_by(domain_id=dom.id).order_by(UArea.order).all()
        ai = X.ai_conf(db)
        provider = __import__("os").getenv("AI_PROVIDER_OVERRIDE") or ai.get("provider")
        use_llm = not force_rules and provider != "mock" and X.provider_problem(ai) is None
        r.mode = "llm" if use_llm else "rules"
        secs = sections_of(data)
        stats = defaultdict(int)
        touched, seen_items = [], set()
        heading_of = {}
        by_section = defaultdict(list)
        pending_assumes, pending_used = [], []
        for n, sec in enumerate(secs, 1):
            r.progress = f"Section {sec['number']} {sec['title']} ({n} of {len(secs)})"
            db.commit()
            try:
                cands = llm_candidates(ai, book, sec, [a.name for a in areas]) if use_llm else rules_candidates(sec)
            except Exception as e:
                log.warning("universe pipeline: model failed on %s, using the book's own headings: %s", sec["id"], str(e)[:200])
                cands = rules_candidates(sec); stats["model_failures"] += 1
            stats["sections"] += 1
            ref = {"book_id": book.id, "chapter": sec["chapter"], "section": sec["id"], "page": sec["pages"][0]}
            local = []
            for cand in cands:
                stats["candidates"] += 1
                why = U.hard_rule(cand["name"])
                if why:
                    stats["hard_rule_moons"] += 1
                    host = local[0] if local else heading_of.get(sec["id"])
                    if host:
                        stats["moons"] += _item(db, host, "term", cand["name"], {**ref, "why": why}, seen_items)
                    continue
                c = match(db, cand["name"], dom.id, ai if use_llm else None)
                if c:
                    stats["matched"] += 1
                else:
                    area = pick_area(areas, cand["name"], sec["text"], cand.get("area", ""))
                    slug = slugify(cand["name"]); base, i = slug, 2
                    while db.query(UConcept).filter_by(slug=slug).first():
                        slug = f"{base}-{i}"; i += 1
                    c = UConcept(area_id=area.id, name=cand["name"][:160], slug=slug, tier="sub", status="draft",
                                 summary=cand.get("summary") or "", origin="llm" if use_llm else "book",
                                 signals={"heading": bool(cand.get("heading"))},
                                 est_minutes=max(5, min(40, len(sec["text"].split()) // 120)))
                    db.add(c); db.flush(); stats["new"] += 1
                if cand.get("heading") and not (c.signals or {}).get("heading") and c.status == "draft":
                    c.signals = {**(c.signals or {}), "heading": True}
                U.add_alias(db, c, cand["name"])
                lower = db.query(UOccurrence).filter(UOccurrence.concept_id == c.id, UOccurrence.book_id != book.id).first()
                if not db.query(UOccurrence).filter_by(concept_id=c.id, book_id=book.id, section=sec["id"]).first():
                    db.add(UOccurrence(concept_id=c.id, book_id=book.id, chapter=sec["chapter"], section=sec["id"], section_title=sec["title"][:200],
                                       page_from=sec["pages"][0], page_to=sec["pages"][1], board=book.board or "", grade=book.grade or "",
                                       medium=book.medium or "", depth="revisit" if lower else ("core" if cand.get("heading") else "intro")))
                    db.flush()
                    if c.status == "approved":
                        c.changed = True        # a new page reference (and maybe new check questions) goes out in the next version
                if cand.get("defined_by"):
                    stats["moons"] += _item(db, c, "definition", cand["defined_by"], ref, seen_items)
                for it in cand.get("items") or []:
                    stats["moons"] += _item(db, c, it["kind"], str(it["body"]), ref, seen_items)
                if cand.get("heading"):
                    heading_of[sec["id"]] = c
                    for latex, page, bid in sec["formulas"][:12]:
                        stats["moons"] += _item(db, c, "formula", latex, {**ref, "page": page, "block": bid}, seen_items)
                    for cap, page, bid in sec["figures"][:12]:
                        stats["moons"] += _item(db, c, "figure", cap, {**ref, "page": page, "block": bid}, seen_items)
                pending_assumes.append((c, cand.get("assumes") or [], sec))
                pending_used.extend((c, u) for u in cand.get("used_in") or [])
                if c not in local:
                    local.append(c)
                if c not in touched:
                    touched.append(c)
            by_section[sec["id"]] = local
            # approved check questions written for this section are moons of the stars they name
            for q in db.query(ChapterQuestion).filter_by(book_id=book.id, section=sec["id"], status="approved"):
                hay = norm(" ".join([q.text or "", q.source or ""]))
                for c in local:
                    keys = [a.key for a in db.query(UAlias).filter_by(concept_id=c.id)] or [norm(c.name)]
                    if any(k and k in hay for k in keys):
                        stats["moons"] += _item(db, c, "question", q.text, {**ref, "question": q.id}, seen_items)
            db.commit()
        # links
        origin = "llm" if use_llm else "book"
        for c, assumes, sec in pending_assumes:
            for a in assumes:
                pre = match(db, a, dom.id, None) or U.by_alias(db, a)
                if pre:
                    stats["edges"] += _edge(db, pre, c, "prereq", 0.6, origin, f"Section {sec['number']} assumes {a}")
            dfn = db.query(UItem).filter_by(concept_id=c.id, kind="definition").first()
            if dfn:
                for other in by_section.get(sec["id"], []):
                    if other.id != c.id and norm(other.name) and (" " + norm(other.name) + " ") in (" " + norm(dfn.body) + " ") \
                            and norm(other.name) not in norm(c.name):
                        stats["edges"] += _edge(db, other, c, "prereq", 0.5, origin, f"Its definition uses {other.name}")
        for c, u in pending_used:
            other = match(db, u["concept"], dom.id, None) or U.by_alias(db, u["concept"])
            if not other:
                continue
            typ = u.get("type") if u.get("type") in ("applies_in", "related", "contrasts") else "applies_in"
            stats["edges"] += _edge(db, c, other, typ, 0.6, "llm", str(u.get("reason", ""))[:300], 0.7)
        # book order: within a chapter, each section's concept is assumed by the next one
        prev = None; prev_ch = None
        for sec in secs:
            h = heading_of.get(sec["id"])
            if h and prev and prev_ch == sec["chapter"] and prev.id != h.id:
                stats["edges"] += _edge(db, prev, h, "prereq", 0.4, "book", "Book order: taught just before it")
            if h:
                prev, prev_ch = h, sec["chapter"]
        db.commit()
        # checks, scoring, moons, part_of
        for c in touched:
            c.checks = U.count_checks(db, c)
        db.flush()
        scores = U.score_concepts(db, [c.id for c in touched])
        for c in touched:
            if c.status != "draft" or c.origin == "curated":
                continue
            _s, tier = scores.get(c.id, (0, "sub"))
            if tier == "moon":
                host = None
                for sid, lst in by_section.items():
                    if c in lst:
                        h = heading_of.get(sid)
                        host = h if h and h.id != c.id else next((x for x in lst if x.id != c.id and scores.get(x.id, (0, "moon"))[1] != "moon"), None)
                        if host:
                            break
                if host:
                    _item(db, host, "term", c.name + (f": {c.summary}" if c.summary else ""), {"book_id": book.id, "moon_of": host.id}, seen_items)
                    for it in db.query(UItem).filter_by(concept_id=c.id):
                        it.concept_id = host.id
                    for o in db.query(UOccurrence).filter_by(concept_id=c.id):
                        db.delete(o)
                    for e in db.query(UEdge).filter((UEdge.src_id == c.id) | (UEdge.dst_id == c.id)):
                        db.delete(e)
                    c.status = "moon"; c.merged_into = host.id
                    c.signals = {**(c.signals or {}), "moon_of": host.id}
                    stats["demoted_to_moon"] += 1
        db.flush()
        for sid, lst in by_section.items():
            h = heading_of.get(sid)
            if not h or h.tier != "major":
                continue
            for c in lst:
                if c.id != h.id and c.status in ("draft", "approved") and c.tier == "sub":
                    stats["edges"] += _edge(db, c, h, "part_of", 0.7, origin, f"Taught inside {h.name}")
        db.commit()
        r.flags = budget_flags(db, book, data)
        r.stats = dict(stats)
        r.status = "done"; r.progress = ""
        r.finished_at = datetime.utcnow()
        db.commit()
    except Exception as e:
        db.rollback()
        r = db.get(URun, r.id)
        r.status, r.error, r.finished_at = "failed", str(e)[:1000], datetime.utcnow()
        db.commit()
        log.exception("universe pipeline failed for book %s", book_id)
    return r


def budget_flags(db: Session, book: Book, data: dict) -> list[dict]:
    """Chapters outside the density budget. Flagged for the reviewer, never cut automatically."""
    cfg = U.config(db)["budget"]
    per = defaultdict(lambda: {"major": set(), "sub": set()})
    for o in db.query(UOccurrence).filter_by(book_id=book.id):
        c = db.get(UConcept, o.concept_id)
        if c and c.status in ("draft", "approved"):
            per[o.chapter][c.tier].add(c.id)
    titles = {ch["number"]: ch.get("title", "") for ch in data.get("chapters", [])}
    flags = []
    lo, hi = cfg["chapter_major"]
    for ch in sorted(k for k in titles if k):
        n_major, n_sub = len(per[ch]["major"]), len(per[ch]["sub"])
        if n_major < lo or n_major > hi:
            flags.append({"chapter": ch, "title": titles[ch], "what": f"{n_major} major stars (budget {lo} to {hi})"})
        if n_sub > cfg["chapter_sub"][1]:
            flags.append({"chapter": ch, "title": titles[ch], "what": f"{n_sub} sub stars (budget up to {cfg['chapter_sub'][1]})"})
    return flags

"""Teach-back: the student explains a star in their own words and it is judged against that star's reviewed content.

No model is called. The reference is the concept's summary plus its approved definition, fact and example moons. Its
key ideas are the content words (and a few repeated two-word phrases) that carry the meaning; the score is the share
of them the answer covers. An answer that reproduces long runs of the reference word for word is marked copied and does
not count: explaining it back in your own words is the point.
"""
import re

from sqlalchemy.orm import Session

from .models import UConcept, UItem

REFERENCE_KINDS = ("definition", "fact", "example")
COPY_RUN = 8          # this many words in a row, exactly as the reference has them, is a copy
COPY_SHARE = 0.5      # or this share of the answer sits inside runs of COPY_SHORT words or more taken from the reference
COPY_SHORT = 5

STOPWORDS = frozenset("""
a about above after again against all almost also am an and any are around as at be because been before being below
between both but by can cannot could did do does doing done down during each either else even ever every few for from
further get gets getting give given gives go goes going got had has have having he her here hers herself him himself his
how however i if in into is it its itself just keep kind let like made make makes many may me might more most much must
my myself near need needs no nor not now of off often on once one only onto or other others our ours ourselves out over
own per perhaps put quite rather really same say says see seen shall she should since so some something sometimes such
than that the their theirs them themselves then there these they thing things this those though through thus to too
toward towards under until up upon us use used uses using very via was way ways we well were what when where whether
which while who whom whose why will with within without would yet you your yours yourself yourselves called known
example examples e.g eg ie i.e etc away together slowly quickly usually always never mostly mainly partly simply actually
already still back along across instead therefore hence certain different important
""".split())


def _words(text: str) -> list[str]:
    return re.findall(r"[a-z0-9]+(?:'[a-z]+)?", (text or "").lower())


def _stem(w: str) -> str:
    """A light, deterministic stem so 'plants' meets 'plant' and 'reflected' meets 'reflect'."""
    w = w.split("'")[0]
    if len(w) > 4 and w.endswith("ies"):
        return w[:-3] + "y"
    if len(w) > 4 and (w.endswith(("ches", "shes")) or (w.endswith("es") and w[-3] in "sxz")):
        return w[:-2]
    if len(w) > 5 and w.endswith("ing"):
        return w[:-3]
    if len(w) > 4 and w.endswith("ed"):
        return w[:-2]
    if len(w) > 3 and w.endswith("s") and not w.endswith(("ss", "us", "is")):
        return w[:-1]
    return w


def _content(w: str) -> bool:
    return len(w) >= 3 and w not in STOPWORDS and not w.isdigit()


def reference(db: Session, concept: UConcept) -> str:
    """The concept's summary and the bodies of its approved definition, fact and example moons. Empty when there is none,
    and then nothing can be judged."""
    parts = [(concept.summary or "").strip()]
    for i in (db.query(UItem).filter(UItem.concept_id == concept.id, UItem.status == "approved", UItem.kind.in_(REFERENCE_KINDS))
              .order_by(UItem.kind, UItem.id)):
        parts.append((i.body or "").strip())
    return "\n".join(p for p in parts if p)


def key_ideas(text: str) -> list[str]:
    """The content words and short phrases that carry the meaning, lowercased, stopwords removed, in the order they first
    appear (the summary comes first, so the most central ideas lead). A pair of content words that sits together, inside
    one sentence, more than once becomes one phrase; a word is listed on its own only if it also appears outside it."""
    chunks = [_words(c) for c in re.split(r"[.,;:!?()\n]+", (text or "").lower())]
    pairs: dict[tuple[str, str], int] = {}
    for ws in chunks:
        for a, b in zip(ws, ws[1:]):
            if _content(a) and _content(b) and _stem(a) != _stem(b):
                k = (_stem(a), _stem(b))
                pairs[k] = pairs.get(k, 0) + 1
    phrases = {k for k, n in pairs.items() if n >= 2}
    out, seen = [], set()
    for ws in chunks:
        i = 0
        while i < len(ws):
            w = ws[i]
            nxt = ws[i + 1] if i + 1 < len(ws) else ""
            if _content(w) and nxt and (_stem(w), _stem(nxt)) in phrases:
                key = _stem(w) + " " + _stem(nxt)
                if key not in seen:
                    seen.add(key); out.append(w + " " + nxt)
                i += 2
                continue
            if _content(w) and _stem(w) not in seen:
                seen.add(_stem(w)); out.append(w)
            i += 1
    return out


def _covers(idea: str, stems: set[str]) -> bool:
    return all(_stem(w) in stems for w in idea.split())


def _copied(answer: str, ref: str) -> bool:
    a, r = _words(answer), _words(ref)
    if not a or not r:
        return False
    grams = {n: {tuple(r[i:i + n]) for i in range(len(r) - n + 1)} for n in (COPY_SHORT, COPY_RUN)}
    if any(tuple(a[i:i + COPY_RUN]) in grams[COPY_RUN] for i in range(len(a) - COPY_RUN + 1)):
        return True
    inside = set()
    for i in range(len(a) - COPY_SHORT + 1):
        if tuple(a[i:i + COPY_SHORT]) in grams[COPY_SHORT]:
            inside.update(range(i, i + COPY_SHORT))
    return len(inside) / len(a) >= COPY_SHARE


def judge(db: Session, concept: UConcept, answer: str) -> dict | None:
    """{score 0..1, covered, missing, copied}, or None when the concept has no reviewed content to compare against."""
    ref = reference(db, concept)
    ideas = key_ideas(ref)
    if not ideas:
        return None
    stems = {_stem(w) for w in _words(answer)}
    covered = [k for k in ideas if _covers(k, stems)]
    missing = [k for k in ideas if k not in covered]
    copied = _copied(answer, ref)
    return {"score": 0.0 if copied else round(len(covered) / len(ideas), 3), "covered": covered, "missing": missing, "copied": copied}


def _list(xs: list[str], joiner: str = "and") -> str:
    xs = [f"\u201c{x}\u201d" for x in xs]
    return xs[0] if len(xs) == 1 else ", ".join(xs[:-1]) + f" {joiner} " + xs[-1]


def feedback(result: dict) -> str:
    """One or two short sentences in Eddie's voice naming what the answer covered and what it left out."""
    if result["copied"]:
        return "That reads like the book's own words. Close the book and tell it the way you would explain it to a friend."
    got, miss = result["covered"][:3], result["missing"][:2]
    if not got:
        return f"I could not find the main ideas yet. Start with {_list(miss, "or")}."
    if not miss:
        return f"You got {_list(got)}. That covers every idea in it."
    return f"You got {_list(got)}. You did not say anything about {_list(miss, "or")}."

"""Chapter tests: questions written from a textbook's own words and figures.

Two writers:
  rules  - always available, no AI: fill-in-the-blank and meaning questions from the book's
           highlighted words, and figure questions from figure captions and descriptions.
  ai     - the configured model writes a fuller set; every question must quote a sentence that
           really is in the chapter, or it is dropped, so nothing is made up.
A reviewer approves each question before any student sees it.
"""
import json, os, random, re

LETTERS = "abcd"


def _norm(s: str) -> str:
    return re.sub(r"[^a-z0-9 ]+", "", re.sub(r"\s+", " ", (s or "").lower())).strip()


def _strip(s: str) -> str:
    return re.sub(r"\s+", " ", (s or "")).strip()


def walk(blocks):
    for b in blocks:
        yield b
        if b.get("type") == "box":
            yield from walk(b.get("children") or [])


def section_titles(ch) -> dict:
    # capped to fit ChapterQuestion.section_title (String(200)); Postgres rejects anything longer
    return {s["id"]: ((s.get("number") or "") + " " + (s.get("title") or "")).strip()[:200] for s in ch.get("sections", [])}


NOT_FACTS = {"exercises", "learning_objectives", "activity", "problem", "keywords", "concept_map", "references", "internet", "ict"}


def _fact_blocks(blocks):
    """Running text that states facts: not questions to the student, aims, or activities."""
    for b in blocks:
        if b.get("type") == "box":
            if b.get("kind") not in NOT_FACTS:
                yield from _fact_blocks(b.get("children") or [])
            continue
        yield b


def _statement(s: str) -> bool:
    return s.endswith(".") and "____" not in s and not re.match(r"^\(?[a-z0-9]{1,3}[.)]\s", s, re.I) \
        and not re.match(r"^(explain|give|name|describe|list|write|draw|define|state|find|select|match|take|put|wait|why|what|how)\b", s, re.I)


def sentences(ch):
    """(sentence, section id) for every sentence of running text in the chapter."""
    out = []
    for b in _fact_blocks(ch.get("blocks", [])):
        texts = [b.get("text", "")] if b.get("type") == "paragraph" else [i.get("text", "") for i in b.get("items", [])] if b.get("type") == "list" else []
        for t in texts:
            for s in re.split(r"(?<=[.!?])\s+(?=[A-Z])", _strip(t)):
                if len(s.split()) >= 5 and _statement(s):
                    out.append((s, b.get("section", "")))
    return out


def terms_pool(chapters):
    """Short headings and bold words of the book: believable wrong options for a fill-in-the-blank."""
    out = []
    for c in chapters:
        for b in walk(c.get("blocks", [])):
            if b.get("type") == "heading" and 1 <= len((b.get("text") or "").split()) <= 3:
                out.append(b["text"].strip().lower())
            out += [t.strip().lower() for t in (b.get("bold") or []) if isinstance(t, str) and 1 <= len(t.split()) <= 3]
    generic = {"introduction", "summary", "exercise", "exercises", "activity", "further reading", "glossary", "references", "evaluation",
               "points to remember", "let us learn", "do you know", "more to know", "units and symbols", "conclusion", "answers"}
    seen, uniq = set(), []
    for t in out:
        if _norm(t) not in seen and _norm(t) not in generic:
            seen.add(_norm(t)); uniq.append(t)
    return uniq


def figures(ch):
    return [b for b in walk(ch.get("blocks", [])) if b.get("type") == "figure" and (b.get("caption") or (b.get("desc") or {}).get("summary"))]


def _case_like(old: str, new: str) -> str:
    if old.isupper():
        return new.upper()
    if old[:1].isupper():
        return new[:1].upper() + new[1:]
    return new.lower()


def _opts(rng, right, wrong):
    # never the same option twice, and never a second copy of the right answer
    seen, picked = {_norm(right)}, []
    for w in wrong:
        if _norm(w) and _norm(w) not in seen:
            seen.add(_norm(w)); picked.append(w)
        if len(picked) == 3:
            break
    pool = [right] + picked
    rng.shuffle(pool)
    return [{"key": LETTERS[i], "text": t} for i, t in enumerate(pool)], LETTERS[pool.index(right)]


def rules(data: dict, chapter_no: int, seed: int = 7) -> list[dict]:
    rng = random.Random(seed * 1000 + chapter_no)
    chapters = data["chapters"]
    ch = next(c for c in chapters if c["number"] == chapter_no)
    titles = section_titles(ch)
    sents = sentences(ch)
    all_kw = [k for c in chapters for k in c.get("keywords", [])]
    out = []

    for k in ch.get("keywords", []):
        term = k["term"]
        pat = re.compile(r"\b" + re.escape(term) + r"\b", re.I)
        # Prefer the sentence that defines the word, then any sentence that uses it.
        cands = [(s, sec) for s, sec in sents if pat.search(s)]
        cands.sort(key=lambda x: (_norm(k.get("definition", "")) not in _norm(x[0]) and _norm(x[0]) not in _norm(k.get("definition", "")), len(x[0])))
        if not cands:
            continue
        s, sec = cands[0]
        blank = pat.sub("______", s, count=1)
        others = [x["term"] for x in all_kw if _norm(x["term"]) != _norm(term) and not re.search(r"\b" + re.escape(x["term"]) + r"\b", s, re.I)
                  and _norm(term) not in _norm(x["term"]) and _norm(x["term"]) not in _norm(term)]
        others += [t for t in terms_pool(chapters) if _norm(t) != _norm(term) and _norm(t) not in map(_norm, others) and _norm(t) not in _norm(s)]
        rng.shuffle(others)
        q = {"section": sec, "section_title": titles.get(sec, ""), "source": s, "level": "easy",
             "explanation": k.get("definition") or s, "text": "Fill in the blank: " + blank}
        if len(others) >= 3:
            # every choice in the same case as the gap, so the capital letter does not give the answer away
            at = pat.search(s); start = at.start() == 0 if at else False
            fix = (lambda x: x[:1].upper() + x[1:].lower()) if start else (lambda x: x if x.isupper() else x.lower())
            q["options"], q["answer"] = _opts(rng, fix(term), [fix(o) for o in others])
            q["qtype"] = "mcq"
        else:
            q["qtype"], q["options"], q["answer"] = "fill", [], term
        out.append(q)

        # Which sentence explains the word? The other choices are true sentences from the book about
        # other things, so each must not mention this word (or share the right sentence), or two would be right.
        if k.get("definition"):
            right = k["definition"]
            stem = re.compile(r"\b" + re.escape(term.rstrip("s")) + r"s?\b", re.I)
            defs = [x["definition"] for x in all_kw if x.get("definition") and _norm(x["term"]) != _norm(term)
                    and _norm(x["definition"]) != _norm(right) and not stem.search(x["definition"])
                    and not re.search(r"\b" + re.escape(x["term"].rstrip("s")) + r"s?\b", right, re.I)]
            if len({_norm(d) for d in defs}) >= 3:
                rng.shuffle(defs)
                o, a = _opts(rng, right, defs)
                out.append({"section": sec, "section_title": titles.get(sec, ""), "source": right, "level": "medium", "qtype": "mcq",
                            "text": f"Which sentence from your book explains \u201c{term}\u201d?", "options": o, "answer": a, "explanation": right})

    # Hard: spot the wrong statement. One book sentence has a word swapped for another of the
    # chapter's words, so it says something false; the three others are the book's own sentences.
    terms = [k["term"] for k in ch.get("keywords", []) if len(k["term"]) > 2]
    used = set()
    for s, sec in sents:
        if len(out) and sum(1 for q in out if q["level"] == "hard") >= max(2, len(ch.get("keywords", [])) // 3):
            break
        here = [t for t in terms if re.search(r"\b" + re.escape(t) + r"\b", s, re.I)]
        if not here or _norm(s) in used:
            continue
        t = here[0]
        swap = [u for u in terms if _norm(u) != _norm(t) and not re.search(r"\b" + re.escape(u.rstrip("s")), s, re.I)
                and _norm(t) not in _norm(u) and _norm(u) not in _norm(t)]
        if not swap:
            continue
        u = rng.choice(swap)
        false = re.sub(r"\b" + re.escape(t) + r"\b", lambda m: _case_like(m.group(0), u), s, count=1, flags=re.I)
        trues = [x for x, _ in sents if _norm(x) != _norm(s) and _norm(x) != _norm(false)]
        trues = list(dict.fromkeys(trues))
        if len(trues) < 3:
            continue
        rng.shuffle(trues)
        o, a = _opts(rng, false, trues)
        used.add(_norm(s))
        out.append({"section": sec, "section_title": titles.get(sec, ""), "source": s, "level": "hard", "qtype": "mcq",
                    "text": "One of these sentences is wrong. Which one?", "options": o, "answer": a,
                    "explanation": f"The book says: {s}"})

    all_figs = [f for c in chapters for f in figures(c)]
    for f in figures(ch):
        d = f.get("desc") or {}
        name = f"Figure {f['number']}" if f.get("number") else "this figure"
        fig = {"image": f.get("image", ""), "number": f.get("number", ""), "caption": f.get("caption", "")}
        caps = [x.get("caption") for x in all_figs if x.get("caption") and x is not f and _norm(x.get("caption")) != _norm(f.get("caption"))]
        if f.get("caption") and len(caps) >= 3:
            rng.shuffle(caps)
            o, a = _opts(rng, f["caption"], caps)
            out.append({"section": f.get("section", ""), "section_title": titles.get(f.get("section", ""), ""), "qtype": "figure", "level": "easy", "figure": fig,
                        "text": f"Look at the figure. What does {name} show?", "options": o, "answer": a,
                        "source": f"{name}: {f['caption']}", "explanation": d.get("summary") or f"{name} shows {f['caption'].lower()}."})
        rel = [r for r in (d.get("relations") or []) if len(r.split()) >= 3]
        others = [r for x in all_figs if x is not f for r in ((x.get("desc") or {}).get("relations") or [])]
        if rel and len(others) >= 3:
            rng.shuffle(others)
            o, a = _opts(rng, rel[0], others)
            out.append({"section": f.get("section", ""), "section_title": titles.get(f.get("section", ""), ""), "qtype": "figure", "level": "medium", "figure": fig,
                        "text": f"Look at {name}. Which statement about it is true?", "options": o, "answer": a,
                        "source": f"{name}: " + " ".join(rel), "explanation": d.get("summary") or rel[0]})
        elif d.get("text_in_figure") and d.get("parts"):
            # A labelled diagram: ask what the parts are, answered as a fill-in.
            out.append({"section": f.get("section", ""), "section_title": titles.get(f.get("section", ""), ""), "qtype": "fill", "level": "medium", "figure": fig,
                        "text": f"Look at {name}. Name one part shown in it.", "options": [], "answer": "|".join(d["parts"]),
                        "source": f"{name}: " + "; ".join(d["parts"]), "explanation": d.get("summary") or "; ".join(d["parts"])})
    return out


def chapter_text(ch, limit=7000) -> str:
    parts, n = [], 0
    for b in walk(ch.get("blocks", [])):
        t = (b.get("text") or " ".join(i.get("text", "") for i in b.get("items", []))) if b.get("type") in ("paragraph", "list", "heading") else ""
        if b.get("type") == "heading":
            t = f"\n## {b.get('number', '')} {b.get('text', '')}"
        if t:
            parts.append(t); n += len(t)
        if n > limit:
            break
    return "\n".join(parts)


def ai_prompt(book, ch, count=12) -> str:
    figs = "\n".join(f"- Figure {f.get('number') or '?'}: {f.get('caption', '')}. {(f.get('desc') or {}).get('summary', '')}" for f in figures(ch)) or "none"
    return f"""You are writing a chapter test for a Class {book.grade} {book.subject} student ({book.board}).
Chapter: {ch['title']}

Chapter text:
\"\"\"{chapter_text(ch)}\"\"\"

Figures in this chapter:
{figs}

Write {count} multiple-choice questions that check understanding of THIS chapter only.
Mix levels: about 5 easy (recall), 5 medium (understanding), 2 hard (apply to a new situation).
If there are figures, make 1 or 2 questions about a figure and set "figure" to its number.
Each question has exactly 4 options and one correct answer. Wrong options must be believable but clearly wrong by the book.
"source" must be one sentence copied word for word from the chapter text that proves the answer.
Reply with JSON only: {{"questions": [{{"level": "easy|medium|hard", "text": "...", "options": ["...", "...", "...", "..."], "answer": 0, "explanation": "one or two simple sentences", "source": "exact sentence", "figure": ""}}]}}"""


def from_ai(raw: str, ch, seed: int = 7) -> list[dict]:
    """Keep only well-formed questions whose source sentence really is in the chapter."""
    rng = random.Random(seed)
    m = re.search(r"\{.*\}", raw or "", re.S)
    items = json.loads(m.group(0)).get("questions", []) if m else []
    text = _norm(chapter_text(ch, 100000))
    sents = sentences(ch); titles = section_titles(ch)
    figs = {str(f.get("number")): f for f in figures(ch)}
    out = []
    for it in items:
        opts = [str(o).strip() for o in it.get("options", []) if str(o).strip()]
        try:
            ans = int(it.get("answer"))
        except (TypeError, ValueError):
            continue
        src = _strip(it.get("source", ""))
        if len(opts) != 4 or not 0 <= ans < 4 or not it.get("text") or len(_norm(src)) < 15 or _norm(src) not in text:
            continue
        right = opts[ans]
        rng.shuffle(opts)
        sec = next((s for t, s in sents if _norm(src)[:40] in _norm(t)), "")
        q = {"section": sec, "section_title": titles.get(sec, ""), "qtype": "mcq", "level": it.get("level") if it.get("level") in ("easy", "medium", "hard") else "medium",
             "text": _strip(it["text"]), "options": [{"key": LETTERS[i], "text": t} for i, t in enumerate(opts)], "answer": LETTERS[opts.index(right)],
             "explanation": _strip(it.get("explanation", "")) or src, "source": src}
        f = figs.get(str(it.get("figure") or "").replace("Figure", "").strip())
        if f:
            q["qtype"], q["figure"] = "figure", {"image": f.get("image", ""), "number": f.get("number", ""), "caption": f.get("caption", "")}
        out.append(q)
    return out


def is_right(q, given: str) -> bool:
    g = (given or "").strip()
    if not g:
        return False
    if q.qtype in ("mcq", "figure"):
        return g == q.answer
    ok = set()
    for a in q.answer.split("|"):
        if a.strip():
            ok |= {_norm(a), _norm(re.sub(r"\(.*?\)", "", a))}
    return _norm(g) in ok


def option_text(q, key: str) -> str:
    if q.qtype in ("mcq", "figure"):
        return next((o["text"] for o in q.options or [] if o["key"] == key), key or "nothing")
    return key or "nothing"


def correct_text(q) -> str:
    if q.qtype in ("mcq", "figure"):
        return option_text(q, q.answer)
    parts = [a.strip() for a in q.answer.split("|") if a.strip()]
    return parts[0] if len(parts) == 1 else "any of: " + ", ".join(re.sub(r"\s*\(.*?\)", "", a) for a in parts)


def why_wrong(q, given: str) -> str:
    """The reviewer's own words on why this particular wrong option is wrong, if they wrote any."""
    return ((getattr(q, "option_feedback", None) or {}).get(given) or "").strip() if given and given != q.answer else ""


def teach_rules(q, given: str, reason: str) -> str:
    """Eddie's explanation without AI: what they picked, the right answer, and the book's own words."""
    yours, right = option_text(q, given), correct_text(q)
    fb = why_wrong(q, given)
    if fb:
        return f'You picked "{yours}", but the answer is "{right}". {fb} ' + (f'Your book says: "{q.source.rstrip(".")}." ' if q.source else "") + "Want to see it in your book?"
    guess = not reason.strip() or re.search(r"\b(guess(ed)?|no idea|don'?t know|not sure|unsure|random)\b", reason, re.I)
    s = f'You picked "{yours}", but the answer is "{right}". ' if given else f'You left this one blank. The answer is "{right}". '
    s += "No problem, let's learn it properly. " if guess else "Good that you told me why, that helps. "
    if q.source:
        s += f'Your book says: "{q.source.rstrip(".")}." '
    if q.explanation and _norm(q.explanation) != _norm(q.source) and len(q.explanation.split()) >= 6:
        s += q.explanation.strip() + " "
    return s + "Want to see it in your book?"


def teach_prompt(q, given: str, reason: str, who: str) -> str:
    opts = "\n".join(f"({o['key']}) {o['text']}" for o in q.options or [])
    fig = f"\nThe question is about Figure {q.figure.get('number')}: {q.figure.get('caption')}." if q.figure else ""
    return f"""You are Eddie, a warm robot teacher, talking out loud with {who} who just got a test question wrong.
Question: {q.text}{fig}
{('Options:' + chr(10) + opts) if opts else ''}
Correct answer: {correct_text(q)}
The student answered: {option_text(q, given) if given else 'nothing'}
Their reason, in their own words: "{reason.strip()[:300] or 'they did not say'}"
What the textbook says: "{q.source}"
{('Explanation: ' + q.explanation) if q.explanation else ''}
{('Why their option is wrong, from the teacher: ' + why_wrong(q, given)) if why_wrong(q, given) else ''}

In under 90 words: first say kindly what was right or understandable in their thinking, then show the exact mistake, then explain the correct idea using the textbook sentence and one everyday example.
Spoken style: plain sentences, no lists, no markdown, no LaTeX, maths said in words. End by asking if they want to see it in their book."""


def followup_prompt(q, given: str, history: list, message: str, who: str, universe: str = "") -> str:
    """A follow-up question from the result page, with the whole question in view."""
    opts = "\n".join(f"({o['key']}) {o['text']}" for o in q.options or [])
    fig = f"\nThe question is about Figure {q.figure.get('number')}: {q.figure.get('caption')}." if q.figure else ""
    talk = "\n".join(f"{'Student' if h.get('who') == 'me' else 'Eddy'}: {str(h.get('text', ''))[:600]}" for h in history[-6:])
    return f"""You are Eddy, a warm robot teacher, answering a follow-up from {who} about a test question they got wrong.
Question: {q.text}{fig}
{('Options:' + chr(10) + opts) if opts else ''}
Correct answer: {correct_text(q)}
They answered: {option_text(q, given) if given else 'nothing'}
{('Why that option is wrong: ' + why_wrong(q, given)) if why_wrong(q, given) else ''}
What the textbook says: "{q.source}"
{('What they already know on their map: ' + universe) if universe else ''}
{('So far:' + chr(10) + talk) if talk else ''}
Student now asks: "{message.strip()[:500]}"

Answer only what they asked, in under 120 words, in plain sentences for a school student, with one everyday example if it helps.
Stay on this topic; if the question is off topic, say kindly that you can help with this question and their book.
No markdown headings. Write maths in words or with $...$."""

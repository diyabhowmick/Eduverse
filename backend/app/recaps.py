"""Recaps: the key points of one section of a textbook, written once while writing ahead (prepare.recaps, pass 5),
checked by the gate below, approved by a reviewer, and opened by a student when they want them.

Generated per section, shown per page. A printed page break is arbitrary; a section is a unit of meaning and
survives the book being laid out again. The Page view shows the recaps of the sections on a page (page_sections).

The gate's one rule: a recap may only use what is in that section's own text. It cannot prove a sentence is true,
so it checks what can be checked: every number, name, formula and book term in the recap must be in the section,
the recap must be shorter than the section and within the bounds below, and a recap that is mostly the book's own
sentences copied back is flagged. Errors block, warnings do not. No model is called here.
"""
import json
import re

from . import explain_store as X

# ---- the thresholds, each with why --------------------------------------------------------------------------
MIN_SOURCE_WORDS = 80      # below this a section is about as short as its own recap would be: no model call at all
BULLETS_MIN, BULLETS_MAX = 3, 5   # the brief's three to five. Fewer is not a recap of a whole section; more is the section again
BULLET_WORDS_MIN = 3       # shorter than three words is a label ("Photosynthesis."), not a point
BULLET_WORDS_MAX = 30      # the prompt asks for at most 25; five words of slack before it is refused. Longer is a paragraph
SHARE_MAX = 0.6            # the whole recap at most 60% as long as the section's text: past that it is not a summary.
                           # An 80-word section allows 48 words, three bullets of 16
VERBATIM_N = 5             # copying is measured in runs of five words: long enough that sharing the book's terms and short
                           # phrases ("carbon dioxide and water") does not count, short enough to catch a sentence lifted whole
VERBATIM_WARN = 0.8        # warn when 80% or more of the recap's five-word runs are in the section. A real condensation keeps
                           # the book's terms and lands well under half; one lifted definition among four points stays under
                           # 80%; a recap that is the section's sentences copied back is at or near 100%
NEW_WORD_LETTERS = 5       # every word of five letters or more that the section never uses is listed for the reviewer (a
                           # warning). With no dictionary the gate cannot tell a technical word from plain paraphrase:
                           # "xylem" and "traps" look alike to it. So it lists them, short of the few words any recap
                           # uses (EVERYDAY), and a person judges. Five letters keeps "the" and "and" out and "xylem" in
MAX_SOURCE_CHARS = 6000    # what the prompt carries of a very long section
MAX_ATTEMPTS = 2           # the first answer and exactly one retry with the findings quoted back, as for drawings
MAX_TOKENS = 500           # five bullets of 25 words is about 170 tokens; room for JSON and a model that runs on

# Words a recap uses to join the book's facts, never a fact themselves: not listed as new.
EVERYDAY = set("""about above after again along among because before being below between both called cause causes
different during each every example first found from gives given helps however important into known large later
little makes means named needs other others part parts point points second shows small something their there these
they things third those through together under until using various where which while whole within without would""".split())

# Number words checked like digits ("two types" needs a 2 or "two" in the section). Not "one": too common as a pronoun.
NUMBER_WORDS = {"two": "2", "three": "3", "four": "4", "five": "5", "six": "6", "seven": "7", "eight": "8", "nine": "9",
                "ten": "10", "eleven": "11", "twelve": "12", "twenty": "20", "thirty": "30", "forty": "40", "fifty": "50",
                "hundred": "100", "thousand": "1000", "million": "1000000", "half": "half", "twice": "twice", "double": "double"}


# ---- the section's own text ------------------------------------------------------------------------------------
def book_data(book, version: str | None = None) -> dict:
    """A version of the book's content: the one being written ahead (content_key) unless another is named.
    Replaced in tests."""
    from . import content as C
    return C.load(book, version or book.content_key)



def _texts(b):
    """Every piece of the book's own text in one block: paragraphs, list items, table cells, captions, boxes.
    Not a figure's description: that was written by a model about the picture, not printed in the book."""
    if b.get("text"):
        yield b["text"]
    for it in b.get("items") or []:
        if isinstance(it, dict) and it.get("text"):
            yield it["text"]
    for row in b.get("rows") or []:
        if isinstance(row, list):
            yield " | ".join(str(c) for c in row)
    if b.get("caption"):
        label = {"figure": "Figure", "table": "Table"}.get(b.get("type"), "")
        yield f"{label} {b.get('number') or ''}: {b['caption']}".strip() if label else b["caption"]
    for c in b.get("children") or []:
        yield from _texts(c)


def numbered_sections(ch: dict) -> list[dict]:
    """[{id, number, title, text, words}] for a chapter's numbered sections, as the map and the reader count them:
    a section with no number is front matter. The heading's number goes in, so "1.2" in a recap is the book's."""
    out = []
    for s in ch.get("sections", []):
        if not s.get("number"):
            continue
        parts = [f"{s['number']} {s.get('title', '')}".strip()]
        for b in ch.get("blocks", []):
            if b.get("section") == s["id"] and b.get("type") != "heading":
                parts.extend(_texts(b))
        text = "\n".join(p for p in parts if p).strip()
        out.append({"id": s["id"], "number": s["number"], "title": s.get("title", ""), "text": text, "words": len(text.split())})
    return out


def book_terms(data: dict) -> list[str]:
    """The book's own highlighted terms, every chapter: its technical vocabulary. One of them in a recap must be in
    that section's text; a term from another section is exactly what a recap must not bring in."""
    seen = {}
    for ch in data.get("chapters", []):
        for k in ch.get("keywords", []):
            key = (k.get("key") or k.get("term") or "").strip().lower()
            if len(key) >= 3:
                seen.setdefault(key, k.get("term") or key)
    return sorted(seen, key=len, reverse=True)


def page_sections(data: dict, sections: set) -> dict:
    """{page: [section ids]} for the pages where these sections are printed, by content.page_view: the sections of
    every block on that page, so a page shows the recaps of all the sections it holds, not only the ones that
    start there. Only the pages these sections touch are asked about."""
    from . import content as C
    pages = set()
    for ch in data.get("chapters", []):
        for b, box in C.walk(ch.get("blocks", [])):
            sid = b.get("section") or (box or {}).get("section")
            if sid in sections:
                for p in (b.get("page"), b.get("page_end")):
                    if isinstance(p, int):
                        pages.add(p)
    out = {}
    for p in sorted(pages):
        on = []
        for ch in C.page_view(data, p)["chapters"]:
            for b in ch["blocks"]:
                if b.get("section") in sections and b["section"] not in on:
                    on.append(b["section"])
        if on:
            out[p] = on
    return out


# ---- asking ----------------------------------------------------------------------------------------------------
def prompt(sec: dict, book: dict) -> str:
    who = " ".join(x for x in (f"Class {book.get('grade')}" if book.get("grade") else "", book.get("subject") or "") if x) or "school"
    return f"""You write the key points of one section of a {who} textbook ({book.get('board') or 'Tamil Nadu'}), for a student who has just read it.

Section {sec['number']} {sec['title']}:
\"\"\"{sec['text'][:MAX_SOURCE_CHARS]}\"\"\"

Write {BULLETS_MIN} to {BULLETS_MAX} key points of THIS section only.
Rules:
- Use only what the section above says: its facts, numbers, names and terms. Add nothing from anywhere else, even if it is true.
- Each point is one short sentence of at most 25 words, in plain words. Condense; do not copy the book's sentences.
- Keep the book's technical terms exactly as the book writes them.
Answer only with JSON: {{"bullets": ["...", "..."]}}"""


def retry_prompt(first: str, reply: str, errors: list) -> str:
    found = "\n".join(f"- {f['message']}" for f in errors)
    return f"""{first}

Your answer was:
{reply[:2000]}

It was refused because:
{found}
Write the key points again, fixing every one of these. Answer only with JSON: {{"bullets": ["...", "..."]}}"""


def parse(text: str) -> list[str] | None:
    """The bullets in a model's answer, or None when it is not the JSON asked for."""
    try:
        data = X.parse_json(text)
    except Exception:
        return None
    bullets = data.get("bullets") if isinstance(data, dict) else None
    if not isinstance(bullets, list):
        return None
    return [re.sub(r"^\s*(?:[-*•]|\d+[.)])\s*", "", str(b)).strip() for b in bullets if str(b).strip()]


def mock_ask(ai, p, *, json_mode=False, usage=None, max_tokens=MAX_TOKENS) -> str:
    """The mock provider's recap: the first distinct sentences of the section's paragraphs (not its captions), whole,
    up to 20 words each. That is the book's own wording, so the gate flags it as copied back (a warning): the mock is
    for the flow, not the writing."""
    src = p.split('"""')[1] if '"""' in p else p
    lines = [ln for ln in src.split("\n")[1:] if not re.match(r"(Figure|Table)\b", ln)]
    seen, out = set(), []
    for s in re.split(r"(?<=[.!?])\s+", " ".join(lines)):
        if not 4 <= len(s.split()) <= 20 or s.lower() in seen:
            continue
        seen.add(s.lower())
        out.append(s.strip())
        if len(out) == 4:
            break
    text = json.dumps({"bullets": out})
    if usage is not None:
        usage.update(prompt=len(p) // 4, completion=len(text) // 4)
    return text


def write(sec: dict, book: dict, terms: list[str], ai: dict, ask) -> dict:
    """Pass 5's work for one section, on a worker thread: the model and the gate only, no database. At most one
    retry, with the findings quoted back. {bullets, checks, attempts, status, first_checks, usage}: status pending
    when the gate passed, rejected when it never did (kept as evidence, never shown to a student)."""
    first = prompt(sec, book)
    p, usage, res = first, {"prompt": 0, "completion": 0}, {"bullets": [], "checks": [], "attempts": 0, "status": "rejected", "first_checks": []}
    for attempt in range(1, MAX_ATTEMPTS + 1):
        u = {}
        text = ask(ai, p, json_mode=True, usage=u, max_tokens=MAX_TOKENS)
        u.setdefault("prompt", len(p) // 4); u.setdefault("completion", len(text or "") // 4)
        usage["prompt"] += u["prompt"]; usage["completion"] += u["completion"]
        bullets = parse(text)
        findings = check(bullets, sec["text"], terms) if bullets is not None else \
            [{"severity": "error", "code": "format", "message": 'The answer was not the JSON asked for: {"bullets": [...]}.'}]
        res.update(bullets=bullets or [], checks=findings, attempts=attempt)
        if not any(f["severity"] == "error" for f in findings):
            res["status"] = "pending"                       # a reviewer decides the rest
            break
        if attempt == 1:
            res["first_checks"] = findings
            p = retry_prompt(first, text or "", [f for f in findings if f["severity"] == "error"])
    res["usage"] = usage
    return res


# ---- the gate ----------------------------------------------------------------------------------------------------
_WORD = re.compile(r"[A-Za-z][A-Za-z'’-]*")
_NUM = re.compile(r"\d+(?:[.,]\d+)*")
_FORMULA = re.compile(r"\b(?=[A-Za-z0-9]*[A-Za-z])(?=[A-Za-z0-9]*\d)[A-Za-z0-9]{2,}\b")   # letters and digits together: CO2, H2O, C6H12O6


def _fold(w: str) -> str:
    w = w.lower().replace("’", "'").strip("'-")
    if w.endswith("'s"):
        w = w[:-2]
    if len(w) > 4 and w.endswith("ies"):
        return w[:-3] + "y"
    if len(w) > 4 and w.endswith("es") and w[-3] in "sxz":
        return w[:-2]
    if len(w) > 3 and w.endswith("s") and not w.endswith("ss"):
        return w[:-1]
    return w


def _numbers(text: str) -> set:
    return {n.replace(",", "") if re.fullmatch(r"\d{1,3}(?:,\d{3})+", n) else n for n in _NUM.findall(text)}


def _grams(words: list[str], n: int) -> list[tuple]:
    return [tuple(words[i:i + n]) for i in range(len(words) - n + 1)]


def check(bullets: list[str], source: str, terms: list[str] | None = None) -> list[dict]:
    """[{severity, code, message}] for one recap against its section's text. An error blocks it; a warning is for
    the reviewer."""
    out = []
    err = lambda code, msg: out.append({"severity": "error", "code": code, "message": msg})
    warn = lambda code, msg: out.append({"severity": "warning", "code": code, "message": msg})
    src_l = source.lower()
    src_words = [w.lower() for w in _WORD.findall(source)]
    src_fold = {_fold(w) for w in src_words}
    src_nums = _numbers(source)
    in_source = lambda w: _fold(w) in src_fold or re.search(r"(?<![a-z])" + re.escape(w.lower()) + r"(?![a-z])", src_l) is not None

    # bounds
    if not BULLETS_MIN <= len(bullets) <= BULLETS_MAX:
        err("count", f"{len(bullets)} points; a recap has {BULLETS_MIN} to {BULLETS_MAX}.")
    for i, b in enumerate(bullets, 1):
        n = len(b.split())
        if n < BULLET_WORDS_MIN:
            err("short", f"Point {i} has {n} word{'s' if n != 1 else ''}; a point needs at least {BULLET_WORDS_MIN}.")
        elif n > BULLET_WORDS_MAX:
            err("long", f"Point {i} has {n} words; at most {BULLET_WORDS_MAX}.")
    total, src_n = sum(len(b.split()) for b in bullets), len(source.split())
    if src_n and total > SHARE_MAX * src_n:
        err("length", f"The recap is {total} words for a section of {src_n}; at most {int(SHARE_MAX * 100)}% of it, {int(SHARE_MAX * src_n)} words.")
    low = [b.lower() for b in bullets]
    if len(set(low)) < len(low):
        warn("repeat", "Two points say exactly the same thing.")

    # numbers: every one in the section, as digits or as the word
    # A formula is checked whole below; its digits and capitals are not separate numbers and names.
    plain = [_FORMULA.sub(" ", b) for b in bullets]
    missing = []
    for b in plain:
        for n in _numbers(b):
            word = next((w for w, d in NUMBER_WORDS.items() if d == n), None)
            if n not in src_nums and not (word and word in src_words) and n not in missing:
                missing.append(n)
        for w in _WORD.findall(b):
            d = NUMBER_WORDS.get(w.lower())
            if d and w.lower() not in src_words and d not in src_nums and w.lower() not in missing:
                missing.append(w.lower())
    for n in missing:
        err("number", f'"{n}" is not in this section. Every number in a recap must come from the section.')

    # formulas: letters and digits together, written as the book writes them
    for b in bullets:
        for f in _FORMULA.findall(b):
            if f not in source and f.lower() not in src_l:
                err("formula", f'"{f}" is not in this section.')

    # names: a capitalised word past the start of a sentence, or an acronym anywhere, must be in the section
    names = []
    for b in plain:
        for sent in re.split(r"(?<=[.!?:;])\s+", b):
            for k, m in enumerate(_WORD.finditer(sent)):
                w = m.group(0)
                acronym = len(w) >= 2 and w.isupper()
                if (acronym or (k > 0 and w[0].isupper() and len(w) > 1)) and not in_source(w) and w not in names:
                    names.append(w)
    for w in names:
        err("name", f'"{w}" is not in this section. A name or a term a recap uses must be in the section it recaps.')

    # the book's own terms, from any chapter: one in the recap must be in this section
    rec_l = " ".join(low)
    for t in terms or []:
        if re.search(r"(?<![a-z])" + re.escape(t) + r"(?:s|es)?(?![a-z])", rec_l) and not re.search(r"(?<![a-z])" + re.escape(t), src_l):
            if not any(t in w.lower() for w in names):
                err("term", f'"{t}" is a term from elsewhere in the book, not from this section.')

    # long words the section never uses: for the reviewer to look at
    new = []
    for b in bullets:
        for w in _WORD.findall(b):
            if len(w) >= NEW_WORD_LETTERS and w.lower() not in EVERYDAY and not in_source(w) and w.lower() not in new and w not in names:
                new.append(w.lower())
    if new:
        warn("new_word", "Words the section does not use: " + ", ".join(new[:6]) + ". Check they say nothing the section does not.")

    # copied back: the share of the recap's five-word runs that are in the section
    rec_g = [g for b in bullets for g in _grams([w.lower() for w in _WORD.findall(b)], VERBATIM_N)]
    if rec_g:
        src_g = set(_grams(src_words, VERBATIM_N))
        share = sum(1 for g in rec_g if g in src_g) / len(rec_g)
        if share >= VERBATIM_WARN:
            warn("verbatim", f"{round(share * 100)}% of the recap is the section's own wording, copied back. A recap should condense, not repeat.")
    return out


def blocks(findings: list[dict]) -> bool:
    return any(f.get("severity") == "error" for f in findings or [])

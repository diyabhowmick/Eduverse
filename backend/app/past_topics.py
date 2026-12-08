"""Feature G: which subtopics of a textbook come up in past papers. No AI: words matched against stored questions.

What counts: questions in approved papers of exam packs that link the textbook (Book.linked_book_ids), the same
packs the reader already offers for practice. Each question is matched first to a chapter (its chapter tag, or
papers.tag() when it has none) and then to at most one section of that chapter (papers.tag_section), so no
question is counted twice and a question that fits no section clearly is not counted at all.

When: never on a page load. The matches are written to question_topics when a paper is approved (and cleared when
it is reopened), when a question of an approved paper is added, edited or deleted, when a paper is retagged or
tidied, and when the textbook is republished (its section ids can change). Reading a chapter is one small grouped
count. For papers approved before this existed: python -m app.past_topics --all

A failure here never blocks the action that triggered it: approving a paper or publishing a book matters more
than a derived count, so each refresh runs in its own savepoint and logs what went wrong.
"""
import logging
import sys

from sqlalchemy import func

from . import content as C
from . import papers as P
from .models import Book, Question, QuestionPaper, QuestionTopic

log = logging.getLogger("eduverse.past_topics")


def _load(db, book_id):
    """(book, book.json) of the version students read, or None. Replaced in tests."""
    b = db.get(Book, book_id)
    if not b or b.track == "exam" or not C.serving(b) or not C.reader_key(b):
        return None
    try:
        return b, C.load_ro(b, C.reader_key(b))
    except Exception as e:
        log.warning("past topics: could not read book %s: %s", book_id, str(e)[:200])
        return None


def _text(q: Question) -> str:
    """The words a question's chapter is found from: the same text exams.retag() tags chapters with."""
    right = " ".join(o.get("text", "") for o in (q.options or []) if (o.get("key") or "").lower() == (q.answer or "").strip().lower())
    return " ".join([q.text or "", " ".join(o.get("text", "") for o in (q.options or [])), right,
                     (q.answer or "") if not q.options else "", q.solution or ""])


def _stem(q: Question) -> str:
    """The words a question's section is found from, and the denominator of papers.SECTION_COVER: the question as
    asked and, for an MCQ, the text of the right option. Never the other options (distractors are chosen to be about
    something else) nor the worked solution (its working words are about the method, not the topic). A written
    question's answer is left out too: it can be a whole paragraph."""
    right = " ".join(o.get("text", "") for o in (q.options or []) if (o.get("key") or "").lower() == (q.answer or "").strip().lower())
    return " ".join([q.text or "", right])


def _match(db, pack: Book, questions) -> int:
    n = 0
    for bid in pack.linked_book_ids or []:
        loaded = _load(db, bid)
        if not loaded:
            continue
        _, data = loaded
        chapters = {ch.get("number"): ch for ch in data.get("chapters", [])}
        cidx = P.chapter_index([(bid, data)])
        sidx = {}
        for q in questions:
            text, ref = _text(q), q.chapter_ref or {}
            if ref.get("book_id"):
                if ref["book_id"] != bid:
                    continue                             # tagged to another of the pack's books
                number = ref.get("chapter")
            else:
                number = (P.tag(text, cidx) or {}).get("chapter")
            if number not in chapters:
                continue
            if number not in sidx:
                sidx[number] = P.section_index(chapters[number])
            t = P.tag_section(_stem(q), sidx[number])
            if t:
                db.add(QuestionTopic(question_id=q.id, pack_id=pack.id, book_id=bid, chapter=number, section=t["section"], score=t["score"]))
                n += 1
    return n


def _safely(db, what, fn):
    try:
        with db.begin_nested():
            return fn()
    except Exception as e:                               # derived data: report it, never block the action
        log.warning("past topics: %s failed: %s", what, str(e)[:300])
        return 0


def _forget(db, question_ids):
    if question_ids:
        db.query(QuestionTopic).filter(QuestionTopic.question_id.in_(question_ids)).delete(synchronize_session=False)


def refresh_paper(db, paper: QuestionPaper) -> int:
    """Match every question of a paper again: only an approved paper's questions count."""
    def run():
        qs = db.query(Question).filter(Question.paper_id == paper.id).all()
        _forget(db, [q.id for q in qs])
        pack = db.get(Book, paper.book_id)
        return _match(db, pack, qs) if paper.status == "approved" and pack else 0
    return _safely(db, f"paper {paper.id}", run)


def refresh_question(db, q: Question) -> int:
    def run():
        _forget(db, [q.id])
        paper = db.get(QuestionPaper, q.paper_id)
        pack = db.get(Book, paper.book_id) if paper else None
        return _match(db, pack, [q]) if paper and paper.status == "approved" and pack else 0
    return _safely(db, f"question {q.id}", run)


def forget_questions(db, question_ids) -> None:
    """Before questions are deleted: their matches go first (the table refers to them)."""
    _forget(db, list(question_ids))


def refresh_book(db, book: Book) -> int:
    """A textbook was (re)published: match every approved paper of every pack that links it again."""
    n = 0
    for pack in db.query(Book).filter(Book.track == "exam"):
        if book.id in (pack.linked_book_ids or []):
            for p in db.query(QuestionPaper).filter(QuestionPaper.book_id == pack.id, QuestionPaper.status == "approved"):
                n += refresh_paper(db, p)
    return n


def _packs_for(db, me, book: Book, *, owned=None) -> dict:
    """Live exam packs that link this book and that this student owns: only questions they can open are counted.
    owned: the student's owned_ids() when the caller already has them (Home does), so they are not read twice."""
    from .routers.student import owned_ids
    owned = owned if owned is not None else owned_ids(db, me)
    return {p.id: p for p in db.query(Book).filter(Book.track == "exam", Book.status == "live")
            if book.id in (p.linked_book_ids or []) and p.id in owned}


def section_counts(db, me, book: Book, chapter: int) -> dict:
    """{section id: {"n", "pack", "exam"}} for one chapter. When two packs both match a section, the one with more
    questions is shown. Sections with no match are absent."""
    packs = _packs_for(db, me, book)
    if not packs:
        return {}
    rows = db.query(QuestionTopic.section, QuestionTopic.pack_id, func.count(QuestionTopic.id)) \
        .join(Question, Question.id == QuestionTopic.question_id).join(QuestionPaper, QuestionPaper.id == Question.paper_id) \
        .filter(QuestionTopic.book_id == book.id, QuestionTopic.chapter == chapter, QuestionTopic.pack_id.in_(list(packs)),
                QuestionPaper.status == "approved") \
        .group_by(QuestionTopic.section, QuestionTopic.pack_id).all()
    out = {}
    for section, pack_id, n in rows:
        if n > out.get(section, {}).get("n", 0):
            out[section] = {"n": n, "pack": pack_id, "exam": packs[pack_id].exam or packs[pack_id].title}
    return out


# A share of papers is a claim about a trend, so it needs enough papers to be one: "came up in 2 of the last 3" is
# an anecdote. Below MIN_PAPERS approved papers in a pack, unit_papers() says nothing.
LAST_PAPERS, MIN_PAPERS = 10, 5


def unit_papers(db, me, book: Book, chapter: int, *, owned=None) -> dict | None:
    """How many of a pack's last LAST_PAPERS approved papers (newest year first) asked at least one question matched
    to this unit, any section of it: {"hits", "of", "pack", "exam"}. The pack is the one with the most approved papers
    among those the student owns that link the book; papers of different exams are never pooled. None when no pack
    has MIN_PAPERS approved papers. Two small queries per pack."""
    best = None
    for pack in _packs_for(db, me, book, owned=owned).values():
        ids = [i for (i,) in db.query(QuestionPaper.id).filter(QuestionPaper.book_id == pack.id, QuestionPaper.status == "approved")
               .order_by(QuestionPaper.year.desc(), QuestionPaper.id.desc()).limit(LAST_PAPERS)]
        if len(ids) < MIN_PAPERS:
            continue
        hits = db.query(func.count(func.distinct(Question.paper_id))).join(QuestionTopic, QuestionTopic.question_id == Question.id) \
            .filter(Question.paper_id.in_(ids), QuestionTopic.pack_id == pack.id, QuestionTopic.book_id == book.id,
                    QuestionTopic.chapter == chapter).scalar() or 0
        if not best or (len(ids), hits) > (best["of"], best["hits"]):
            best = {"hits": hits, "of": len(ids), "pack": pack.id, "exam": pack.exam or pack.title}
    return best


def matched_questions(db, pack_id: int, book_id: int, chapter: int, section: str):
    """[(question, paper)] counted for one section in one pack, newest paper first."""
    return db.query(Question, QuestionPaper).join(QuestionTopic, QuestionTopic.question_id == Question.id) \
        .join(QuestionPaper, QuestionPaper.id == Question.paper_id) \
        .filter(QuestionTopic.pack_id == pack_id, QuestionTopic.book_id == book_id, QuestionTopic.chapter == chapter,
                QuestionTopic.section == section, QuestionPaper.status == "approved") \
        .order_by(QuestionPaper.year.desc(), Question.position).all()


def rebuild_all(db) -> int:
    n = 0
    for p in db.query(QuestionPaper).filter(QuestionPaper.status == "approved"):
        n += refresh_paper(db, p)
    return n


if __name__ == "__main__":
    if "--all" not in sys.argv:
        sys.exit("python -m app.past_topics --all   matches every approved paper again")
    from .db import SessionLocal
    with SessionLocal() as s:
        print(f"{rebuild_all(s)} question matches written")
        s.commit()

"""Feature G: past paper questions matched to textbook subtopics. Hand-written book and questions; no AI, no cost.
The real hit rate and false-positive rate are NOT measured here: that needs a real textbook with real past papers.

Run either way, from the repository root or from backend/:
    python backend/tests/test_past_topics.py
    python -m pytest backend/tests/test_past_topics.py
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))   # backend/, so "app" imports

from sqlalchemy import create_engine                       # noqa: E402
from sqlalchemy.orm import sessionmaker                    # noqa: E402
from sqlalchemy.pool import StaticPool                     # noqa: E402

from app import papers as P                                # noqa: E402
from app import past_topics as PT                          # noqa: E402
from app.models import Base, Book, Purchase, Question, QuestionPaper, QuestionTopic, User  # noqa: E402


def para(sec, text):
    return {"type": "paragraph", "section": sec, "text": text}


GEOMETRY = {
    "number": 3, "title": "Geometry",
    "sections": [{"id": "g1", "number": "3.1", "title": "Types of angles"},
                 {"id": "g2", "number": "3.2", "title": "Heights and distances"},
                 {"id": "g3", "number": "3.3", "title": "Area of a triangle"}],
    "keywords": [{"term": "acute angle"}, {"term": "obtuse angle"}, {"term": "reflex angle"}, {"term": "angle of elevation"}],
    "blocks": [
        {"type": "heading", "section": "g1", "text": "Types of angles"},
        para("g1", "An angle is formed by two rays with a common end point. An acute angle is less than 90 degrees. A right "
                   "angle is exactly 90 degrees. An obtuse angle is more than 90 degrees and less than 180 degrees. A reflex "
                   "angle is more than 180 degrees, and a straight angle measures 180 degrees."),
        {"type": "heading", "section": "g2", "text": "Heights and distances"},
        para("g2", "The angle of elevation is the angle between the horizontal and the line of sight to an object above the "
                   "observer. The angle of depression is measured to an object below. With trigonometry we find the height "
                   "of a tower, or how far a ship is from the foot of a lighthouse."),
        {"type": "heading", "section": "g3", "text": "Area of a triangle"},
        para("g3", "The area of a triangle is half the product of its base and height. Heron's formula gives the area from "
                   "the lengths of the three sides."),
    ],
}

CLASSIFY = "Classify each angle as acute, obtuse or reflex: 35 degrees, 120 degrees, 250 degrees."
ELEVATION = "From a point 50 m from the foot of a tower, the angle of elevation of its top is 30 degrees. Find the height of the tower."
HERON = "Find the area of a triangle whose sides are 13 cm, 14 cm and 15 cm using Heron's formula."
OFF_TOPIC = "Explain the process of photosynthesis in green plants."


def section(question, chapter=GEOMETRY):
    t = P.tag_section(question, P.section_index(chapter))
    return t and t["section"]


# ---- the matcher

def test_a_subtopic_that_should_match():
    assert section(CLASSIFY) == "g1"
    assert section(HERON) == "g3"


def test_a_subtopic_that_should_not_match():
    assert section(OFF_TOPIC) is None


def test_angle_of_elevation_is_not_counted_under_types_of_angles():
    # with the right section in the chapter, it goes there
    assert section(ELEVATION) == "g2"
    # without it, it must not fall back to "Types of angles", which it shares only "angle" and "point" with
    without = {**GEOMETRY, "sections": GEOMETRY["sections"][::2], "blocks": [b for b in GEOMETRY["blocks"] if b["section"] != "g2"]}
    assert section(ELEVATION, without) is None
    assert section(CLASSIFY, without) == "g1"             # the rule did not simply switch the section off


def test_a_narrow_win_counts_for_no_section():
    # two sections that are near copies: whichever wins, it does not win clearly, so nothing is counted
    twins = {**GEOMETRY, "sections": [{"id": "a", "number": "1", "title": "Angles"}, {"id": "b", "number": "2", "title": "Angles again"}],
             "keywords": [], "blocks": [para("a", GEOMETRY["blocks"][1]["text"]), para("b", GEOMETRY["blocks"][1]["text"])]}
    assert section(CLASSIFY, twins) is None


def test_options_and_a_worked_solution_do_not_dilute_the_match():
    # A real question carries distractors and a worked solution. Matched on all of that, both of these fell below
    # SECTION_COVER and counted for nothing; matched on the question and its right option, they land correctly.
    worked = Question(text=ELEVATION, options=[], answer="28.87 m",
                      solution="Let h be the height of the tower. In the right triangle, tan 30 = h / 50, so h = 50 / sqrt 3 "
                               "= 28.87 m. The triangle has a right angle at the foot.")
    mcq = Question(text="Which of these is an obtuse angle?", answer="b",
                   options=[{"key": "a", "text": "a triangle with base 4 cm and height 3 cm"}, {"key": "b", "text": "an angle of 120 degrees"},
                            {"key": "c", "text": "the area of a triangle"}, {"key": "d", "text": "the height of a tower"}])
    assert "tan" not in PT._stem(worked) and "triangle" not in PT._stem(mcq)
    assert section(PT._stem(worked)) == "g2"
    assert section(PT._stem(mcq)) == "g1"


# ---- the whole flow: stored matches, owners only, approval

BOOK_JSON = {"chapters": [GEOMETRY]}


def world():
    engine = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    Base.metadata.create_all(engine)
    db = sessionmaker(bind=engine)()
    book = Book(title="Mathematics Standard 10", subject="Mathematics", board="TN", grade="10", status="live", content_key="k")
    lonely = Book(title="Mathematics Standard 9", subject="Mathematics", board="TN", grade="9", status="live", content_key="k9")
    db.add_all([book, lonely]); db.flush()
    pack = Book(title="SSLC Mathematics", subject="Mathematics", board="TN", grade="10", status="live", track="exam",
                exam="Class 10 Board", linked_book_ids=[book.id])
    owner = User(email="o@x", name="Owner", password_hash="-", role="student")
    other = User(email="n@x", name="Not owner", password_hash="-", role="student")
    db.add_all([pack, owner, other]); db.flush()
    db.add(Purchase(user_id=owner.id, book_id=pack.id, status="demo"))
    paper = QuestionPaper(book_id=pack.id, year=2023, session="March", status="draft")
    db.add(paper); db.flush()
    qs = [Question(paper_id=paper.id, position=i, text=t) for i, t in enumerate([CLASSIFY, ELEVATION, HERON, OFF_TOPIC])]
    db.add_all(qs); db.flush()
    PT._load = lambda db_, bid: (db_.get(Book, bid), {"chapters": [GEOMETRY]}) if bid == book.id else None
    return db, book, lonely, pack, owner, other, paper, qs


def test_approval_stores_matches_and_owners_see_counts():
    db, book, _, pack, owner, other, paper, qs = world()
    assert PT.refresh_paper(db, paper) == 0               # a draft paper counts for nothing
    paper.status = "approved"
    assert PT.refresh_paper(db, paper) == 3               # photosynthesis matches no section
    counts = PT.section_counts(db, owner, book, 3)
    assert counts == {"g1": {"n": 1, "pack": pack.id, "exam": "Class 10 Board"},
                      "g2": {"n": 1, "pack": pack.id, "exam": "Class 10 Board"},
                      "g3": {"n": 1, "pack": pack.id, "exam": "Class 10 Board"}}
    assert PT.section_counts(db, other, book, 3) == {}    # cannot open the pack, so sees no number
    assert PT.section_counts(db, owner, book, 4) == {}    # another chapter: nothing


def test_the_count_can_be_checked_question_by_question():
    db, book, _, pack, owner, _, paper, qs = world()
    paper.status = "approved"; PT.refresh_paper(db, paper)
    shown = PT.matched_questions(db, pack.id, book.id, 3, "g2")
    assert [q.text for q, _ in shown] == [ELEVATION]
    assert len(shown) == PT.section_counts(db, owner, book, 3)["g2"]["n"]


def test_reopening_a_paper_removes_its_matches():
    db, book, _, _, owner, _, paper, _ = world()
    paper.status = "approved"; PT.refresh_paper(db, paper)
    paper.status = "draft"; PT.refresh_paper(db, paper)
    assert db.query(QuestionTopic).count() == 0 and PT.section_counts(db, owner, book, 3) == {}


def test_a_book_with_no_exam_pack():
    db, _, lonely, _, owner, _, paper, _ = world()
    paper.status = "approved"; PT.refresh_paper(db, paper)
    assert PT.section_counts(db, owner, lonely, 3) == {}
    assert PT.refresh_book(db, lonely) == 0


def test_a_failure_never_blocks_the_action():
    db, _, _, _, _, _, paper, _ = world()
    paper.status = "approved"
    PT._load = lambda *a: (_ for _ in ()).throw(RuntimeError("storage down"))
    assert PT.refresh_paper(db, paper) == 0               # logged, not raised
    db.flush()                                            # and the session is still usable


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

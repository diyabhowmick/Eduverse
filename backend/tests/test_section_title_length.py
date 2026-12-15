"""A section heading longer than ChapterQuestion.section_title (String(200)) must not break publishing on Postgres.

    python -m pytest backend/tests/test_section_title_length.py
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app import chapter_tests as T                         # noqa: E402
from app.models import ChapterQuestion                     # noqa: E402

LIMIT = ChapterQuestion.__table__.c.section_title.type.length


def _book():
    long_title = "The many ways plants make, store and move their food " * 6   # ~320 characters
    sents = ["Photosynthesis is the process by which green plants make their food.",
             "Chlorophyll is the green pigment that traps the energy of sunlight.",
             "Stomata are tiny pores on the leaf through which gases pass.",
             "Xylem is the tissue that carries water from the roots to the leaves.",
             "Phloem is the tissue that carries food from the leaves to other parts."]
    kws = [("photosynthesis", sents[0]), ("chlorophyll", sents[1]), ("stomata", sents[2]), ("xylem", sents[3]), ("phloem", sents[4])]
    ch = {"number": 1,
          "sections": [{"id": "s1", "number": "1.1", "title": long_title}],
          "blocks": [{"type": "paragraph", "section": "s1", "text": " ".join(sents)}],
          "keywords": [{"term": t, "definition": d} for t, d in kws]}
    return {"chapters": [ch]}, long_title


def test_section_titles_capped():
    data, long_title = _book()
    assert len("1.1 " + long_title.strip()) > LIMIT
    assert all(len(v) <= LIMIT for v in T.section_titles(data["chapters"][0]).values())


def test_generated_questions_fit_column():
    data, _ = _book()
    qs = T.rules(data, 1)
    assert qs
    assert all(len(q["section_title"]) <= LIMIT for q in qs)
    assert any(len(q["section_title"]) == LIMIT for q in qs)   # the long heading really reached a question

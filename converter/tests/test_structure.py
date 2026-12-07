"""Where chapters start (eduverse_convert/structure.py, chapter_starts). It is a pure function over the item stream and
the index, so every case is built inline: items are {kind, text, style, page[, desc]}, index entries {unit, title,
page, month}.

Run either way, from the repository root or from converter/:
    python converter/tests/test_structure.py
    python -m pytest converter/tests/test_structure.py
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))   # converter/, so the package imports

from eduverse_convert.structure import build, chapter_starts, reads_as_title  # noqa: E402


def p(text, page, style="EVBody"):
    return {"kind": "p", "text": text, "style": style, "page": page}


def fig(page, words):
    return {"kind": "figure", "page": page, "desc": {"text_in_figure": words}}


def numbers(items, toc=()):
    return [n for n, _ in chapter_starts(items, list(toc))]


# ---- bug 1: prose is not a section heading ----

def test_sentence_starting_with_a_decimal_is_not_a_chapter():
    items = [p("1.1 Unit Systems", 5, "EVH2"), p("Readings with a Vernier caliper are accurate to", 9),
             p("0.1 mm and with screw gauge is 0.01 mm.", 9)]
    assert numbers(items) == [1]


def test_measurement_is_not_a_chapter():
    items = [p("2.1 Rest and Motion", 18, "EVH2"), p("Average speed =", 20), p("5.33 ms–1", 20)]
    assert numbers(items) == [2]


def test_numbered_heading_makes_a_chapter():
    items = [p("Some opening text.", 4), p("1.1 Unit Systems", 5, "EVH2"), p("Text.", 5)]
    assert chapter_starts(items, []) == [(1, 1)]   # opens at the top of page 5


def test_heading_style_is_trusted_whatever_the_title_looks_like():
    # a heading the PDF wrapped ("2.5 straight line") or that starts in lower case is still a heading when it is styled as one
    items = [p("1.1 Unit Systems", 5, "EVH2"), p("2.5 straight line", 21, "EVH3")]
    assert numbers(items) == [1, 2]


def test_body_text_that_reads_as_a_title_still_counts():
    # the fix is about what the text says, not about styling: an unstyled numbered title still opens its chapter
    items = [p("1.1 Unit Systems", 5, "EVH2"), p("Text.", 9), p("2.1 Difference between mass and weight", 13)]
    assert numbers(items) == [1, 2]


def test_reads_as_title():
    for t in ("Unit Systems", "Difference between mass and weight", "Accuracy in Measurements", "அளவீட்டியல்"):
        assert reads_as_title(t), t
    for t in ("mm and with screw gauge is 0.01 mm.", "ms–1", "kg", "", "The car moved 5 km.", "(see figure)"):
        assert not reads_as_title(t), t


# ---- bug 2: the cleanup keeps real chapters ----

def test_phantom_later_in_the_book_does_not_delete_chapter_one():
    # the phantom here is styled as a heading, so only the ordering can catch it: a lower number at a later position
    items = [p("Front matter", 1), p("1.1 Physical Quantities and Units", 5, "EVH2"), p("Text.", 6),
             p("0.1 Least count", 8, "EVH3"), p("2.1 Rest and Motion", 18, "EVH2")]
    got = numbers(items)
    assert 1 in got and got == [1, 2], got


def test_the_regression_as_it_appeared_in_the_book():
    # the real 1.1 on page 5, the body-text phantom on page 8: chapter 1 survives
    items = [p("Front matter", 1), p("1.1 Physical Quantities and Units", 5, "EVH2"), p("Text.", 6),
             p("0.1 mm and with screw gauge is 0.01 mm.", 8), p("2.1 Rest and Motion", 18, "EVH2")]
    assert numbers(items) == [1, 2]


def test_number_out_of_sequence_is_dropped_not_the_position():
    items = [p("1.1 Units", 5, "EVH2"), p("9.1 Stray Heading", 10, "EVH3"), p("2.1 Motion", 20, "EVH2"), p("3.1 Fluids", 30, "EVH2")]
    assert numbers(items) == [1, 2, 3]


def test_chapters_come_back_in_reading_order():
    items = [p("1.1 Units", 5, "EVH2"), p("2.1 Motion", 20, "EVH2"), p("3.1 Fluids", 30, "EVH2")]
    starts = chapter_starts(items, [])
    assert [s for _, s in starts] == sorted(s for _, s in starts)


# ---- behaviour that was already there ----

def test_walks_back_to_learning_objectives():
    items = [p("End of the previous page.", 4), p("Learning Objectives", 5, "EVH1"), p("After this unit you will:", 5),
             p("Intro text.", 6), p("1.1 Unit Systems", 6, "EVH2")]
    assert chapter_starts(items, []) == [(1, 1)]


def test_walks_back_to_a_unit_banner_in_a_figure():
    items = [p("End of the previous page.", 4), fig(5, ["UNIT", "Unit 2", "Motion"]), p("Intro.", 5), p("2.1 Rest and Motion", 5, "EVH2")]
    assert chapter_starts(items, []) == [(2, 1)]


def test_walks_back_to_the_index_title():
    toc = [{"unit": 1, "title": "Measurement", "page": 1, "month": "June"}]
    items = [p("End of the previous page.", 4), p("Measurement", 5, "EVH1"), p("Intro.", 5), p("1.1 Unit Systems", 6, "EVH2")]
    assert chapter_starts(items, toc) == [(1, 1)]


def test_chapter_opens_at_the_top_of_its_page():
    items = [p("End of the previous page.", 4), p("A running head", 5), p("Some opening words.", 5), p("1.1 Unit Systems", 5, "EVH2")]
    assert chapter_starts(items, []) == [(1, 1)]


def test_two_chapters_on_one_page_both_survive():
    # walking back would put chapter 2's start inside chapter 1; it starts at its own first section instead
    items = [p("1.1 Units", 5, "EVH2"), p("Text.", 5), p("2.1 Motion", 5, "EVH2"), p("Text.", 5)]
    assert chapter_starts(items, []) == [(1, 0), (2, 2)]


# ---- the same rule one level down: section headings inside a chapter (build) ----

def chapter_two(*lines):
    """A two-chapter book; the given lines sit in chapter 2 after its opener and first section. Returns chapter 2."""
    raw = [p("Measurement", 5, "EVH1"), p("1.1 Unit Systems", 5, "EVH2"), p("Text.", 5),
           p("Motion", 18, "EVH1"), p("2.1 Rest and Motion", 18, "EVH2"), p("Some body text.", 18)] + list(lines)
    book, _ = build(raw)
    return next(c for c in book["chapters"] if c["number"] == 2)


def section_numbers(ch):
    return [s["number"] for s in ch["sections"] if s["number"]]


def body_text(ch):
    return [b["text"] for b in ch["blocks"] if b["type"] == "paragraph"]


def test_body_sentence_with_a_section_number_stays_in_the_body():
    ch = chapter_two(p("2.4 m/s is the SI unit of speed.", 19))
    assert section_numbers(ch) == ["2.1"]
    assert any("2.4 m/s is the SI unit of speed." in t for t in body_text(ch)), body_text(ch)


def test_numbered_title_in_body_style_is_a_section():
    ch = chapter_two(p("2.4 Speed and Velocity", 19), p("Speed is distance over time.", 19))
    assert section_numbers(ch) == ["2.1", "2.4"]
    assert ch["sections"][-1]["title"] == "Speed and Velocity"


def test_heading_style_makes_a_section_whatever_its_tail():
    ch = chapter_two(p("2.4 speed and velocity.", 19, "EVH2"))
    assert section_numbers(ch) == ["2.1", "2.4"]


if __name__ == "__main__":
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for t in tests:
        t(); print("PASS", t.__name__)

"""Line joining on real pages. Run with: python -m tests.test_line_join

The fixtures (tests/fixtures/line_join.json) are the lines read_lines() returns for four regions of the Tamil Nadu
Science 2024 textbooks, captured from the PDFs with their coordinates, spans and characters. Each case runs them
through what _build_native does next (layout, grouping, ordering, joining) and checks the paragraph or heading that
comes out.

- class10_natural_motion: one printed row, "are termed as 'natural motion' (Force", arrives as four lines on one
  baseline. The quoted run sits 0.1 pt higher and is bold, so it was sorted ahead of "are" and cut off as a run-in
  heading: "Such motions 'natural motion' (Force are termed as independent)".
- class9_distance_heading, class9_vernier_heading: a numbered heading whose second line is indented to the title
  text, not to the number. The second line was refused as an unaligned capitalised line: "2.3 Distance and".
- class9_rules_heading: the badge number "1.5" is centred on a three line title, so it sits on the second line's
  baseline and was read after the first: "Rules and Conventions" / "1.5 for writing SI Units and their Symbols".
"""

from __future__ import annotations

import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from eduverse_book2docx import layout as laymod                      # noqa: E402
from eduverse_book2docx import lines as linemod                      # noqa: E402
from eduverse_book2docx.config import Config                         # noqa: E402
from eduverse_book2docx.schema import Run                            # noqa: E402
from eduverse_book2docx.sources.pdf_source import _group_text        # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
FIX = json.load(open(os.path.join(HERE, "fixtures", "line_join.json"), encoding="utf-8"))


def _line(d) -> linemod.Line:
    spans = [{**s, "bbox": tuple(s["bbox"]),
              "chars": [{"c": c["c"], "bbox": tuple(c["bbox"]), "origin": tuple(c["origin"])} for c in s["chars"]]}
             for s in d["spans"]]
    return linemod.Line(bbox=tuple(d["bbox"]), text=d["text"], runs=[Run(**r) for r in d["runs"]],
                        max_size=d["max_size"], bold_frac=d["bold_frac"], color=d["color"], spans=spans)


def paragraphs(case: str):
    """The texts _build_native would make from the case's lines, in reading order, spaces collapsed."""
    c, cfg = FIX[case], Config()
    raw = [_line(d) for d in c["lines"]]
    lay = laymod.analyse([l.bbox for l in raw], tuple(c["page_rect"]), [0, 0, 0, 0], [], cfg)
    groups = linemod.order_groups(linemod.group_lines(raw, lay, c["page_rect"][2], cfg), lay)
    return [re.sub(r"\s+", " ", _group_text(g)[0]).strip() for g in groups]


CASES = [
    ("class10_natural_motion",
     "external influence of the force. Such motions are termed as ‘natural motion’ (Force independent). "
     "He also proposed"),
    ("class9_distance_heading", "2.3 Distance and Displacement"),
    ("class9_vernier_heading", "1.6 Vernier Caliper and Screw Gauge"),
    ("class9_rules_heading", "1.5 Rules and Conventions for writing SI Units and their Symbols"),
]


def main() -> int:
    failed = 0
    for case, want in CASES:
        got = paragraphs(case)
        ok = any(want in p for p in got) if case.startswith("class10") else want in got
        print(("PASS " if ok else "FAIL ") + case)
        if not ok:
            failed += 1
            for p in got:
                print("       got: " + p[:150])
            print("      want: " + want)
    print(f"{len(CASES) - failed} passed, {failed} failed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())

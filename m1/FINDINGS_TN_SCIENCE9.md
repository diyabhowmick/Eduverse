# Findings: TN Class 9 Science (front pages, units 1 and 2), 29 pages

Diagnosis only; nothing here is fixed. Source: the upload as job 6 / book 10 (M1 output `m1/10/6`, converter output
`books/10/v20261204082202`). Pages 9 and 13 were also re-run alone through M1 (`--offline --no-describe`) with the
placement step instrumented. Every claim below was checked against that output, not inferred from the code alone.

## 6. The chapter tree is wrong (most important)

**What happened.** The converter produced four chapters numbered `[0, 0, 2, 5]`:
- "Opening pages" (pp 1–8);
- a chapter 0 titled "1.7 Screw Gauge" (pp 9–17);
- "Motion" (pp 18–19, flagged partial);
- "Magnetism and Electromagnetism" (pp 20–29), which is really the rest of Motion.

Unit 1 does not exist as a chapter.

**Who decided it.** `converter/eduverse_convert/structure.py`, `chapter_starts`.

**One bug or several.** Two bugs in that function; every other symptom is a consequence.

- **Bug 1: body lines accepted as section headings.** A paragraph counts as a section heading if it matches `SEC_RE`
  and is *either* in a heading style *or* shorter than 80 characters. That escape lets body lines that begin with a
  decimal through:
  - `"0.1 mm and with screw gauge we can have an accuracy of 0.01 mm."` (p 9, EVBody) became section 0.1, so chapter 0;
  - `"5.33 ms–1"` (p 20, EVBody) became section 5.33, so chapter 5.
- **Bug 2: the cleanup drops the real chapter.** The cleanup at the end sorts starts by chapter *number* and keeps a
  start only if it lies after the previous one. The bogus chapter 0 starts on p 8–9, after Unit 1's real start on
  p 5. So Unit 1, the true chapter, is silently discarded, not the bogus one.

**The consequences.**
- "1.7 Screw Gauge" is the title fallback: the TOC has no unit 0, so the chapter takes the first EVH2 inside it.
- Unit 2 is two pages because the bogus chapter 5 starts on p 20.
- "Magnetism" is simply the TOC's title for unit 5.

**What to change.**
- Accept a body-style line as a section start only when its chapter number is plausible. When a TOC was found, the
  number must be one of its units; 0 is never one. The TOC here was read correctly: 27 entries.
- Make the cleanup prefer page order. When two starts conflict, drop the one whose number breaks the sequence; never
  drop the earlier, TOC-confirmed one.

Both rules hold for any book that has a TOC or numbered sections. Fixing this re-keys everything downstream: titles,
`partial`, tests, progress and recaps.

## 1. The Table of Contents "vanishes" (page 4)

**What happened.** M1 is not losing it. `pdf_source._build_tables` keeps page 4's grid as a 28×4 table, 96% filled.
The 108 blocks dropped as duplicates are that table's own cell texts, absorbed into it, which is correct.

**Who decided it.** The converter's `structure.find_toc` recognises the table by its header (Unit / Title / Page No /
Month) and turns it into `book.toc`, all 27 entries. The build loop then skips it from the reading flow on purpose
(`if i == toc_idx: continue`). The student API sends `toc`, but nothing in `frontend/src` reads it.

**One bug or several.** One design gap, not a converter bug.

**What to change.** Either keep the table in the Opening pages flow as well as using it as the index, or have the
reader show `book.toc` with each entry's `available` flag. The second is more useful, but it is only correct once
finding 6 is fixed: today `available` is computed against the wrong chapters.

## 2. "Learning Objectives" is not a heading

**What happened.** The premise is half right.
- M1 *does* classify "Learning Objectives" as a heading (`p005_b004`, level 1, in a panel). The converter then turns
  that heading into a `learning_objectives` box (`structure.box_kind`, the `BOX` list); the heading becomes the box's
  title. The reader draws every box title as a 13px bold red label (`Reader.jsx:72`, `.spage .box .bt` in
  styles.css), so it *looks* like body text. That is a styling choice shared by Activity, Do you know and the rest,
  not a classification error.
- The real heading miss in this unit is `1.8.1 Difference between mass and weight` (p 13). It reached the reader as
  a paragraph. `m1/.../structure.py`, `normalise_headings`, demoted it with `heading_inside_figure`: it lies more than
  75% inside the spring-balance figure's box.

**Why it misses.** The box is the raster image's placed rectangle, [321,73,588,306]. That rectangle includes white
margin running down over the figure's own caption (y 245) and the heading (y 269–297). Because the caption is also
"inside", the figure counts as one "carrying several words", and the exemption for a lone badge title does not apply.

**One bug or several.** Two separate things: a style choice, and one bug.

**What to change.**
- For the heading: measure "inside a figure" against the image's inked content, trimmed of uniform margin, not its
  placed rectangle. That also stops figures overlapping their captions in `bind_captions`.
- For Learning Objectives: if it should read as a section, render box titles as a heading element. That is a
  frontend change, and it affects every box type.

## 3. Reading order on two-column pages (1.6 interleaving; the spring balance at the bottom in 1.8.1)

**What happened.** On p 13 the spring balance, which is at the top of the right column, is the last block on the
page. On p 9 the Vernier caliper figure is likewise last. Reproduced on both pages alone.

**Who decided it.** `m1/.../placement.py`, `place_late_blocks`. Figures are slotted in after layout has ordered the
text. Each figure goes after the last text block that `precedes()` it, and `precedes()` compares bare column numbers.
The layout engine's column numbers are local to each band. The running footer ("Measurement", the page number,
y ≈ 810) is in its own one-column band, so it carries column 0. It is last in the text order at that moment.
`precedes(footer col 0, figure col 1)` is true, so every right-column figure is inserted after the footer. Furniture
removal later deletes the footer, which leaves the figure stranded at the end.

Run on the final page data (footer already gone), the same function places the figure correctly, which is why this
is easy to miss.

**One bug or several.**
- The placement order is one bug, and it will hit every two-column page with a right-column figure and a footer.
- The p 9 figure labels ("Inside", "Jaws", "1 2 3") also trail the column body; they come from the layout's own
  order. That is a second, smaller issue.
- The demoted 1.8.1 heading on the same page is finding 2.

**What to change.** Give blocks the layout's band index and compare `(band, column)`, the way `layout.order_units`
already does. Or at least never let a block below the figure's bottom edge in a different band precede it.
`layout.py` itself is not at fault.

## 4. Equations lose their spaces ("1Parsec=3.26lightyear")

**What happened.** M1's equation text and LaTeX still have their spaces (`1 Parsec = 3.26 light year.`). They are
lost when that LaTeX is written as Word math.

**Who decided it.**
- `sources/pdf_source._maybe_equation` sends the line through `mathtools.prepare`, which leaves words as bare math
  letters.
- M1's `omml.py` then writes each letter as a math variable, one per run. Spaces are meaningless in math mode, so none
  are written. The `flow.docx` OMML is `P,a,r,s,e,c…`.
- The converter's `omml.tidy` wraps letter runs in `\text{}`, but too late: the spaces are already gone. Its own report
  counts 10 such equations ("equation text has its spaces missing in the M1 output").

**One bug or several.** One bug. A related false positive: the caption "Table 1.2 Fundamental quantities and their
units" became an equation (`\frac{Table1.2…}`).

**What to change.** In `mathtools.prepare` (or `unicode_to_latex`), wrap each run of words (two or more letters,
keeping the spaces between consecutive words) in `\text{…}`. M1's `omml.raw_group` already writes `\text{}` content
literally with its spaces. Unit symbols like `kg` and `m` can stay as they are.

## 5. Bullets appear twice in "Points to remember" (1.9, and unit 2's list too)

**What happened.** Every item's text is `"• •…"`. The PDF prints one bullet, as two Wingdings glyphs: `\x99` (the
bullet, x 86–97) followed by `\x03` (x 97–109, the font's space glyph).

**Who decided it.** `m1/.../lines.py`, `dingbat_mark`. It turns any dingbat byte that is neither a letter, a digit nor
whitespace into "•". `"\x03".isspace()` is false (it is a control character), so it becomes a second bullet. The
existing "one bullet, not two" branch in the same file handles a different doubling: a body-font copy under the
dingbat.

**One bug or several.** One bug, confirmed in the raw spans, not assumed.

**What to change.** Map control characters (below 0x20) in a dingbat span to nothing, or collapse consecutive marks at
the start of a line into one; a list item never starts with two bullets. The docstring notes that Learning Objectives
depend on two unmapped bytes becoming bullets, so check which bytes those are before narrowing the rule.

## Candidate: the glossary as a table

The glossary (pp 15, 27) is an unruled term-and-definition layout.
- PyMuPDF's default strategy finds no grid there. Its `text` strategy folds the glossary and the exercises below it
  into one page-wide grid (93×13, 8% filled), which is rightly rejected.
- Clipped to the glossary, `text` still gives 28×5: it splits rows at every line and columns at word gaps.
- Meanwhile column detection splits terms from definitions, so the definitions read first.

A generic detector needs its own gutter test: one vertical gap that runs the height of the region, with left and
right lines starting on shared baselines. None of the 21 rejected grids is a real table, and the 0.45 threshold is
not the problem.

## Ranking: improvement per hour

| Rank | Finding | Estimate | Why there |
|---|---|---|---|
| 1 | 6. Chapter tree | ~1.5 h with tests | Everything is keyed on it, and today Unit 1 does not exist. Two contained changes in one function |
| 2 | 5. Double bullets | ~0.5 h | One function, visible in every bulleted list in the book |
| 3 | 3. Figure placement (band-blind `precedes`) | ~1 h | Likely hits every two-column page with a right-column figure; one function |
| 4 | 4. Equation spaces | ~1 h | Every equation containing words; one function. Re-check the caption-as-equation case at the same time |
| 5 | 2. Figure box vs. inked content | ~1.5 h | Fixes the demoted 1.8.1 heading and captions inside figure boxes; touches figure extraction, so needs care |
| 6 | Glossary detector | ~1.5–2 h | One page per unit, new detection code |
| 7 | 1. Show the TOC | ~0.5–1 h (frontend) | Low value until finding 6 is fixed; the unit list already does most of the job |
| — | 2. Box titles as headings | ~0.25 h | A style decision, not a bug; yours to make |

**What I'd do first:** finding 6, the chapter tree. It is the only one that changes what every other screen is built
on, and the estimate assumes the fix stays inside `chapter_starts`. Finding 5 is the cheapest real win and could go
in the same session.

The estimates are judgements, not measurements; none of these fixes has been started. Each one should add its case
to `m1/tests/make_hard_sample.py` (or a converter test for finding 6) and run `m1/tests/run_tests.py` before and after,
against today's baseline of 475 passed, 0 failed.

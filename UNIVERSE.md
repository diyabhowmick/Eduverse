# Knowledge Universe, phases 1 and 2 (map core, mastery and Eddy)

Built from "EduVerse Knowledge Universe: Concept and Engineering Spec" (Dec 13 2026), phase 1.

## Where things are
| Part | File |
|---|---|
| Tables (galaxy, constellation, star, alias, moon, occurrence, link, layout, version, run, learner state, evidence) | `backend/app/models_universe.py` |
| Galaxies, constellations, starter registry (Class 8, all seven galaxies, 76 stars, 79 links) | `backend/app/universe_seed.py` |
| Star score, hard rules, cycle check, pinned layout, publish, graph bundle, mastery, evidence hooks | `backend/app/universe.py` |
| Content pipeline: book to draft stars, moons, links, density budget | `backend/app/universe_pipeline.py` |
| API: learner `/api/universe/*`, reviewer `/api/universe/review/*` | `backend/app/routers/universe.py` |
| Student "My universe": 3D WebGL map (`engine3d.js`, three.js), Canvas 2D fallback (`engine.js`, or add `?flat`), star panel | `frontend/src/pages/student/universe/` |
| Reviewer "Knowledge Universe" (books, mini map, approve, merge, link, publish) | `frontend/src/pages/reviewer/Universe.jsx` |
| Tests (15) | `backend/tests/test_universe.py` |

## Flow
1. Reviewer, Knowledge Universe: pick a book, **Find concepts** (uses the AI provider from AI settings; falls back to the book's
   headings and keywords with no model) or **Book headings only**.
2. Review stars, moons and links (approve, reject, tier, core, rename, merge, add link). Cycles are refused.
3. **Publish**: a new graph version. Blocked by a link cycle, or by a concept with no book page and no reviewer note.
   Existing star positions never move.
4. Learners' evidence is recorded where answers are checked: Quick check = readiness check (0.25), chapter test, Daily 5 and
   Quick fix = practice (0.20), wrong = minus 0.15, reading a section and opening an explanation = 0.05 each. A star lights only
   on assessment evidence; a major star also needs 3 approved check questions. Fading follows recall = e^(-t/s).

## Setup
Tables are created on startup. `python -m app.universe_seed --starter` loads and publishes the starter registry on a
real database. `python -m app.seed --demo` does everything above for the demo book and gives the demo learner a few weeks of
history; the demo database only lowers the 3-check-question rule (Setting `universe`), because the sample book is 3 pages.
All weights, cut-offs and timings are in `universe.DEFAULTS`, overridable in the `universe` setting.

## Phase 2 (mastery and Eddy)
- **Daily review** (`GET /api/universe/me/review/today`, Revise > Today, "Your universe" card): fading stars, each with one
  approved check question that names the star; a right answer a day or more after the last check is a spaced review and
  brings the star back. Plus the next star to light (closest to lighting, or one whose prerequisites are all lit).
- **Eddy reads the map**: `universe.map_context` / `context_text` (a few hundred tokens) go into Eddie's chat, typed doubts
  and deeper explanations. Stored explanations stay shared; the learner's own bridge line ("You already know Light.
  Light comes first, before Reflection of light.") is built from the map with no model call (`bridge_line`).
- **After a test** the result names each star it lit and the lit stars it connects to, across subjects (`lit_between`).
- **Star detail**: the bridge line, moons, book pages, book notes and voice notes, and the learner's own notes and video
  links with transcripts (`u_star_notes`, `/api/universe/concepts/{id}/notes`).
- Fixed on the way: quiz options with formatted text were squeezed to 26 px (`.qf-opt span` in study.css).

## Not built yet
Goals, routes and hidden skills (phase 3); the existing Revise flashcards still run on their own schedule beside the star review; offline
IndexedDB cache (the graph is cached in localStorage by version); pgvector matching (alias, spelling and model confirmation are
used instead).

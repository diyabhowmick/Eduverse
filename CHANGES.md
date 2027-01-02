# v72 (2 Jan 2027): Second brain is now called Falak

Falak: the sky, and the path the sun and moon travel in. Only the name and its line ("Know what you know") change. Addresses (`/student/brain`), tables and file names stay the same, so saved links and data keep working.

# v71 (2 Jan 2027): the map holds only what was studied

1. **Topics inside topics.** AWS, then ECS, then instance types. Eddy files each thing in its place and asks when he cannot tell. Anything can be moved or renamed. Nothing unstudied is on the map: a goal's skill list is only a guide on the Goals page.
2. **Only what you took in.** From a video, reel or page: your notes. From a talk: what you said, worked out or followed. A transcript alone is never mapped.
3. **Teach-back.** "Explain it to Eddy": he says what is right, missing and wrong, asks one follow up, then decides. Passing turns the star bright.
4. **Log real work.** The strongest star. It counts only when you say what you did and what you chose, or why.
5. **Fading.** A bright star fades after 30 days, then 60, 120 and at most 180 as you keep proving it. A one question recap brings it back.
6. **Sky or Tree.** The same map as a flow.

Changed: a solved challenge now means Understood; Applied comes from real work only. New: `brain_teach`, `brain_skills.parent_id`, `brain_ideas.path/unsure/kind`, all added on startup.

# v70 (1 Jan 2027): Second brain

For adults with their own account (not school accounts, not under 18s). Menu: Second brain. New accounts that pick "Grow in my career" at sign up open on it.

1. **Goals and skills.** Several goals at once. CTO, CMO, CEO, COO, Sales and Content writer have built-in skill lists, so they work without an AI key; other goals are drafted by Eddy and can be edited. A skill two goals need is one skill.
2. **Own API key.** Claude or ChatGPT, checked when saved, encrypted (`hardening.seal`), never sent back or logged. Monthly token limit. There is no fallback to EduVerse's key. Set `SETTINGS_KEY` in production: changing it (or `JWT_SECRET` when it is not set) makes saved keys unreadable.
3. **Talk.** Eddy is given the learner's goals, levels and what they kept before. "Save what I learned to my map" suggests ideas; only kept ideas reach the map.
4. **Add.** YouTube, Instagram and other links, transcripts, text and spoken notes. A saved YouTube video or public reel plays inside EduVerse (the sites' own players; `frame-src` allows www.instagram.com) with notes beside it that save by themselves (`brain_sources.notes`). Nothing is downloaded from those sites. Installed on Android, EduVerse appears in the share menu (`public/manifest.json`).
5. **Challenges.** Saved, Understood, Applied. Only an applied answer turns a star bright.
6. **Map.** The learner's own 3D map on the Knowledge Universe engine. The shared universe is not changed.

Files: `models_brain.py`, `brain.py`, `brain_ai.py`, `routers/brain.py`, `pages/student/Brain.jsx`, `brain.css`, `tests/test_brain.py`. Eleven new tables, all `brain_*`, created on startup; no existing table changes.

# v69 (15 Dec): Demo build: six features for the live demo

Turn it on with `EDUVERSE_DEMO=1`. Real books and the live AI are not touched; demo content lives in one demo school.

1. **Demo account and Reset demo.** On startup the server seeds "EduVerse Demo School" (videos on, photo avatars on, parent's consent on file) with four sign-ins, password `Learn@1234`: ananya@, lakshmi@, ravi@ and meena@eduverse.local (school: Sunrise Public School). The student starts 35% into Science Standard 8 with two notes, one board, three played videos and an avatar; three classmates have earlier Unit 1 results for the teacher. **Reset demo** (super admin > Settings > Demo, or the demo student's You menu) deletes what the demo accounts made and seeds again in under a second. Stored explanations, books and everyone else's data stay.
2. **Eddy's showcase.** Photosynthesis and Chlorophyll (Unit 1 keywords) have all four depths written, stored as final and drawn with a step-by-step diagram. They are served with no AI call. Edit them in Explanations.
3. **Demo test with reasons.** Questions get `option_feedback`, a reason for each wrong option; reviewers write it in the question editor. The fixed demo test has three Unit 1 questions in fixed order, one on Figure 1.1, started from the student's Home. The result page shows **Eddy: why this went wrong** instantly, with no AI call. **Ask Eddy about this** sends follow-ups to the live AI with the question, both answers and the reason; after 20 s (`DEMO_AI_TIMEOUT`) it says plainly that it could not answer, never a canned reply.
4. **Universe journeys.** A Demo journeys card on My universe (demo student only): "How a plant makes its food" and "From numbers to equations". Next step, Play all (every 2 s) and Reset journey. Each step lights a star through the real evidence rules, and the new links land on the map.
5. **Notes beside the video.** On Videos (and from the docked player) **Take notes** opens a Notepad / Whiteboard panel at 40% width (full width on phone). A Studying picker files it under book, unit and topic, defaulting to where the student last read. Notes autosave after 1 s. Notes and boards remember the video: the Notebook shows "From video" with Replay, and the board list shows the video. The whiteboard opens full screen with the video docked above it.
6. **Store and Home by category.** Coming soon shelves (placeholders) for the Telangana, Tamil Nadu and Karnataka state boards, NEET and UPSC Civil Services (IAS). They show no price and cannot be bought or opened. Home gets an **Explore** strip of every board and exam on the shelves. Edit or replace them in Catalogue.

7. **Universe: links that explain themselves.** Each new link shows why it exists ("Light → Photosynthesis: plants use light energy to make food"). A link into another subject is the big moment: the map pulls back and says "Your Maths just helped you in Computers". A finished journey ends on a card with ideas understood and links made, plus Play again.
8. **Data and AI stars from "Attention Is All You Need" (Vaswani et al., 2017).** Twelve curated stars in Computers > Data and AI (Neural networks, Word embeddings, Softmax, Attention, Scaled dot-product attention, Self-attention, Multi-head attention, Positional encoding, Encoder and decoder, Recurrent neural networks, Transformer, Machine translation) with 18 links, including into school Maths (Probability, Exponents, Square roots) and Languages (Parts of speech). A third journey, "How AI reads a sentence", walks eight of them. Reviewers can edit them like any curated star.

9. **Whiteboard: friendlier, with pictures and speech.** Soft stage with dots, floating white toolbars, bigger colour pebbles, brighter inks. **Pictures:** paste with Ctrl+V, drop a file, or use the picture button. The browser shrinks it, the server checks the bytes and keeps it with the board, and only the owner (or the class teacher of a shared board) can load it. The Select tool (V) moves and resizes pictures; Delete removes one. Up to 40 per board. **Speak to type:** tap the mic and speak; each sentence is written on the page where you last tapped, one under another (Chrome and Edge). Pasting plain text puts it on the page as well.

Check pass (15 Dec): every page for every role crawled at desktop and phone size, no crashes and no server errors. Fixed: Home's Explore strip said "2 books" for exams that are only Coming soon; the demo reviewer now gets the waiting sample book to review (it was held by the other sample reviewer, so their queue was empty).

Deploy (AWS, Terraform): new variable `demo_mode` (staging true, production false) writes EDUVERSE_DEMO into the server's .env, and the compose file passes EDUVERSE_DEMO and DEMO_AI_TIMEOUT to the app. `deploy.ps1` now sends the current compose file and deploy script with every deploy (they were only written at the server's first boot, so changes to them never reached a running server), and takes `-Demo on|off` to switch demo mode on a running server. No new AWS resources: board pictures go to the same S3 bucket under boards/, and new tables and columns are added on startup.

No "demo" on screen: the showcase school is Sunrise Public School, its accounts are ananya@, lakshmi@, ravi@ and meena@eduverse.local (password Learn@1234; the earlier demo.* accounts are renamed in place on the next start), the universe card is "Learning journeys", the student's menu item is "Start over", the super admin page is "Showcase", stored showcase explanations are marked "EduVerse curated", and the store says "Payments open soon" instead of "as a demo". Internal names (EDUVERSE_DEMO, /api/demo) are unchanged.

Tests: 227 passed (6 new).

# v68 (14 Dec): A tab says so when another tab signs in as someone else

- A browser keeps one sign-in for all its tabs. When a school admin signed in in a second tab (to switch on avatars
  from photos, say), the student's open tab quietly became the admin. Student pages then failed with
  "Not allowed for your role", and the menu showed the admin's name.
- Now that tab shows "Signed in as someone else", with who signed in and who the tab was showing, and offers
  "Sign in as <student> again" or "Go to <role> pages". A sign-out in another tab is shown the same way. It suggests a
  private window or another browser for using two accounts at once.

# v67 (14 Dec): Fix: "Line(...) is not in list" stopped a book

- M1 attaches a section number printed on its own ("1.1") to the heading line beside it (lines._reseat_numbers).
  When two numbers sat beside the same heading (seen on an "Introduction" heading), the first was attached and the
  heading was replaced by the joined line, then the second number looked for the old heading line, did not find
  it and raised ValueError, which failed the whole book's conversion.
- Now a heading takes one number, the line is found by identity and not by comparing every field, and a line that
  cannot be found is skipped instead of stopping the book. The other number stays as printed.
- Test: two numbers beside one heading (run_tests: test_two_numbers_beside_one_heading).

# v66 (14 Dec): Sketches that look like the picture

- The v65 sketch drew its own traced lines (smooth loops and circles), which did not look like the picture. Now the
  strokes uncover the picture itself, in three passes, the way an artist works:
  1. lines: pencil strokes along the outlines uncover a pencil drawing made from the picture;
  2. shading: hatching uncovers that drawing's light and shade, cell by cell across the picture;
  3. colour: broad brush strokes paint the real colours in, only where the picture has colour (a black and white
     picture stays pencil);
  then the picture itself settles in.
- The pencil drawing is made on the server from the picture (sketch.py): its grey, divided by a blurred negative of
  itself, which gives graphite lines, plus the picture's own tone as soft shading and a faint paper grain. No AI. The
  server also sends how dark and how colourful each 40 px cell is, so the browser never reads the picture's pixels
  (it may come from another server).
- 6 to 11 seconds a picture. "Show the picture" skips to the end; "Sketch again" replays.

# v65 (14 Dec): Sketch a picture

- Any book picture can now be drawn in front of the student line by line, with a pencil, the way a teacher sketches
  on a board. When the sketch is done the real picture fades in. This needs no AI: the lines come from the picture
  itself with plain image processing (sketch.py), the same every time.
  How: the picture is made smaller and smoothed with an edge-keeping filter, so a photo's grain does not turn into
  scribbles. Edges are found with thresholds taken from the picture, traced into lines a pen can follow, and drawn
  longest outline first, then always the nearest line next. Short specks are dropped and the total is capped, so a
  sketch takes 3.5 to 9 seconds.
- Where: in the explanation pop-up and the side panel, the word's figures sketch on their own. In the book, every
  figure has "Sketch it" (and "Sketch again"), and it shows larger while it is drawn. "Show the picture" skips to the
  end. A reader who asked their device for less motion sees the picture at once, with "Sketch it" to play it.
- Works for every picture already in a book, AI redrawn ones included. The lines are worked out on first use and
  kept, cached per picture.
- API: GET /api/sketch/{book}/{image path}, with the same access rules as the picture itself.

# v64 (14 Dec): Pop-up only over the reading screen

- The explanation pop-up and its dimmed background now cover only the reading screen: from the right of the book's
  section list to the window's right edge. The app menu and the section list stay bright and usable. The pop-up
  takes about 90% of that area. Esc, a click on the dimmed reading area or Side panel still moves it to the side
  panel; the X closes it.

# v63 (14 Dec): Large explanation pop-up

- Clicking a highlighted word on a computer now opens the explanation large, in the middle of the screen: about 60%
  of the width and 80% of the height, or nearly full width on a small laptop. The book's meaning and the explanation
  with its depth choices are on the left, and the word's figures on the right.
- Esc, a click outside it, or the Side panel button tucks it into the side panel on the right, next to the page,
  where the full explanation stays open. The X closes it.
- Replaces the small pop-up of v62. Phones are unchanged: the explanation slides up from the bottom.

# v62 (14 Dec): Explanation pop-up

- Clicking a highlighted word on a computer now opens the explanation in a pop-up right next to the word, so the
  student keeps their place: the book's meaning, then the explanation with its depth choices (exam answer, simple,
  why it matters, deeper). It opens below the word, or above when there is no room, follows the page as it scrolls,
  and closes with Esc, the X, or a click elsewhere. Clicking another highlighted word opens that word.
  "Open full explanation" moves it into the side panel, with the figures, where else the word comes up and nearby
  words. If the side panel is already showing an explanation, a new word opens there as before.
- Phones are unchanged: the explanation slides up from the bottom.

# v61 (14 Dec): Split and broken pictures

- **Pictures cut by the page (M1).** A picture that runs past the bottom of a page and carries on at the top of the
  next, or is printed across a two-page spread, is now joined into one, one under the other or side by side
  (figjoin.join_across_pages). Positions must line up, at most one half may have a caption, and the pixels along
  the cut must continue each other, so two different pictures that happen to sit there stay apart. The joined
  picture keeps the first half's place, and the second half's caption follows it. Each join is in the ledger and
  flagged for the reviewer. Config: join_figures_across_pages (on).
  Pieces on one page and labelled diagrams were already joined (figjoin.join_figures, unchanged).
- M1 now writes figure_places.json: where each figure sits on its printed page, keyed by its picture's hash. It is
  kept with the run, so the review screens know where every picture came from.
- **Pictures to check (review screen).** A button in the top bar opens the list for the whole book, with a card on
  each page for that page's pictures. It finds pictures that are:
  - missing, damaged or blank
  - tiny, or thin slivers
  - running to the edge of the printed page
  - joined from two pages by M1
  - touching the next picture
  - without a caption, followed by one that has a caption (two pieces of one figure?)

  Missing, damaged and blank pictures cannot be waved through. Each card offers Go to page, Join with the next
  picture (Join, One under the other, Side by side) and Looks right.
- **Join and Undo join.** On one page, with the PDF and both places known, the joined picture is cut again from the
  page as one box. Otherwise the two pictures are put together. The joined picture takes the caption if it had none.
  Undo join puts both back exactly as they were (the last 30 joins are kept).
- **Checked early.** Every picture file is looked at once at startup and after each conversion; the job note says
  "Pictures to check: N, M missing or broken". What each file holds is cached by file name.
- API: GET /api/review/books/{id}/pictures, POST .../pictures/{block}/ok, POST .../figures/join,
  POST .../figures/{block}/unjoin.

# v60 (14 Dec): No QR codes, whiteboard tools, videos in exams, speed

- **No QR codes or barcodes anywhere.** Printed books carry "scan to watch" QR codes and barcodes. They are now left
  out at every step. M1 drops them before asking a model about them (ledger reason machine_code). A converted
  book loses any that got through when it enters the review queue, including the reviewer's left pane. Books already
  in the system are cleaned once each in the background at startup (set EDUVERSE_SKIP_CODE_SWEEP=1 to skip).
  Question-paper figures that are codes are not cropped. A reviewer cannot put one back with Restore or the crop tool.
  A code is found by OpenCV (QR and barcode), by its description, or by its look (black and white, square, half dark,
  cell-like) when the book gives it no caption. A captioned, numbered figure is kept unless it really scans as a code.
- **Whiteboard:**
  - New tools: line, arrow, box, circle and text, plus a hand tool to move the page.
  - Zoom from 50% to 600% with the buttons, Ctrl and the mouse wheel, Ctrl + and -, or two fingers. Move the page
    with the hand, the space bar, the middle mouse button or the wheel.
  - Palms (wide touches, or any touch while the pen is down) are ignored. Once a pen is used, one finger moves the
    page instead of drawing.
  - "Share with teacher": the class teacher sees the student's shared boards on the class page and can open them,
    read only.
  - Faster: a pen stroke is drawn piece by piece while it is being drawn, and a new stroke is added without
    redrawing the page.
- **Videos:** the menu item is hidden when the school turns videos off. Videos also go off automatically for a class
  during its exam windows (Learning rules: "Turn videos off during exam windows", on by default).
- **Speed:**
  - KaTeX (the maths renderer) now loads only when maths is on screen. The first download fell from 173 KB to 89 KB
    (gzip) for every user, the login page included.
  - The 3D universe lowers its resolution on its own when frames are slow, and redraws at 30 frames a second when
    nobody is touching it. Edge smoothing is off on sharp (2x) screens. In a software-graphics test this went from
    20 to 36-43 frames a second.
- **Repo:** .gitignore now covers Terraform state, plans and the .terraform folder. The .env file and the database
  were never in git.
- Checked: every page for super admin, school admin, reviewer, teacher and student, on desktop and phone (108 page
  loads). No script errors, no failed requests, no page wider than a phone screen. Every API call answered in under
  30 ms on the demo data.

# v59 (14 Dec): YouTube player

- **Videos** (student menu): paste a YouTube link (video, Shorts, playlist, with a start time) and it plays inside
  EduVerse in YouTube's own privacy-enhanced player (youtube-nocookie.com). Typing words instead opens a YouTube search
  in a new tab. Nothing is uploaded, copied or checked by EduVerse.
- The player keeps playing in a small corner window that can be dragged when the learner goes to a book, the
  whiteboard or any other page, so they can watch and take notes together.
- Played recently: the last 20 videos, kept in the learner's profile (so in "my data"), with remove and clear.
- School switch (Learning rules > YouTube videos), on by default. Off hides the player and refuses links (403).
- Security headers: frame-src now allows only youtube-nocookie.com and youtube.com. Fixed: Permissions-Policy had
  camera=(), which blocked the selfie camera added in v57 (it always fell back to upload). Now camera=(self).
- API: /api/student/videos (GET list, POST play a link, DELETE one or all).

# v58 (13 Dec): Whiteboard

- **Whiteboard** (student menu): boards of up to 30 pages to scribble on with a pen tablet, stylus, finger or mouse.
  Pen pressure makes lines thinner and thicker. Pen, highlighter and eraser, 6 inks, 4 highlighter colours, 3 sizes,
  plain, lined, grid or dotted paper, undo and redo (Ctrl+Z, Ctrl+Y), and P, H, E keys for the tools.
- A pen's eraser end rubs out strokes. Once a pen is used, palm and finger touches are ignored unless
  "Finger draws too" is ticked.
- Strokes are saved as vectors, so they stay sharp at any screen size. Boards save themselves a second after a
  change, and a save from an older tab is refused (409) and not written over the newer one. Each page can be
  downloaded as a PNG.
- **Scribble** in the reader opens the board for that book unit, and makes it the first time.
- API: /api/student/boards (list, new, get, save, delete). Each board is private to its learner and is included in "my
  data". Limits: 30 pages, 4,000 strokes a page, 120,000 points a board, 200 boards a learner.

# v57 (13 Dec): My avatar from a photo, once

- **School switch** (Learning rules > Avatars from photos): off until the school turns it on. Students of a school
  with it off do not see the feature at all.
- **Parent consent** (Students page): select students, then Parent consent received (or Withdraw consent, which also
  deletes any drawing). A school student cannot make one without consent on file. Each student's state shows under
  their name, with "allow another photo" once their try is used.
- Learners with no school must confirm they are 18 or older.

- In My avatar, a student can take a selfie or upload a photo, square it with a zoom, agree that it is sent to the image
  service, and get an avatar drawn in the style of the EduVerse set. It becomes their avatar at once.
- Once per student. The try is spent only when a drawing comes back; a failed or refused call can be tried again.
  An admin gives one more try with POST /api/school/students/{id}/portrait/again. The student can delete the drawing.
- The photo is never stored (only the 256 px drawing, under a random token). Uses the M2 image service settings
  (OpenAI gpt-image-1 or Gemini 2.5 Flash Image), sending the photo plus a style reference of four avatars
  (backend/app/assets/avatar_style.png). Turn it off for a school with the setting `portrait` = {"enabled": false}.
- EDUVERSE_PORTRAIT_MOCK=1 makes a local demo drawing with no service, for demos and tests.

# v56 (13 Dec): Knowledge Universe phase 2, and the real avatars

- **Avatars**: the illustrated portraits replace the placeholder faces. 30 free (a01 to a30), 10 earned (e01 to e10), as
  256 px WebP in frontend/public/avatars. Swap a file to change a picture.
- **Fading stars come back**: Revise shows the stars fading in your universe, each with a quick check that names it.
- **Eddy knows your map**: his chat, doubts and deeper explanations carry what you understand, what is fading and what you
  got wrong; a saved explanation opens with your own line from the map ("You already know Light...").
- **Tests name new stars** and what they connect to ("which you learned in Maths").
- **Notes and videos on a star**, with transcripts, private to you.
- Fixed: quiz options with formatted text were squeezed into a 26 px column.

# v55 (13 Dec): Knowledge Universe, phase 1

- **My universe** for students: every idea understood lights as a star on one shared map of galaxies (subjects) and
  constellations; links show how ideas connect, cross-subject links blend both colours, You are here in red, fading stars
  link to Revise, stars lit since the last visit land with their links. Tap a star for its book pages, links, moons and notes.
- **3D universe**: each galaxy is a spiral disc of glowing dust; stars bloom by state, lit links carry flowing light, the
  camera orbits, flies to a galaxy and drifts when idle. Labels never overlap. Phones without WebGL get the flat map.
- Starter registry now covers all seven galaxies (76 stars, 79 links), with cross-subject links such as Percentage to Budgeting.
- **Knowledge Universe** for reviewers: find concepts in a book (model or book headings), approve, merge, link, publish versions.
- Evidence from checks, tests, reading and explanations; stars light only on assessment evidence. See UNIVERSE.md.
- Student light theme: the cream tint is now neutral grey (same brightness, so contrast is unchanged).

# v49 (25 Nov): capacity

Load tested on PostgreSQL with 3,000 student accounts. As delivered, a 2 vCPU server took about 400 students reading at once
and froze at about 600; fixed, about 600 a process and about 1,200 with the 2 processes now set by default. Full numbers in
the capacity audit PDF.
- **Freeze under load fixed.** Requests held a database connection while waiting for a thread; a burst of about 40 used every
  connection and stopped the server for 30 seconds. API requests in progress are now capped at the number of connections, the
  rest queue, and a request that waits over 20 s gets "busy, try again". `db.py`, `main.py`.
- **2 web processes by default** (`WEB_CONCURRENCY`); only one runs background work. `Dockerfile`, `tasks.py`.
- **Books kept in memory for a minute** for progress saves, Home and opening a book. `content.load_ro`.
- **Compressed answers** over 1 KB.
- **Sign-in limit per internet address raised to 600 per 10 minutes** (a school shares one address), and it reads the address
  our own proxy adds, which a browser cannot fake. Per-account limits unchanged.
- New settings: THREADS, DB_POOL_SIZE, DB_MAX_OVERFLOW, DB_POOL_TIMEOUT, QUEUE_WAIT_SECONDS, WEB_CONCURRENCY, LOGIN_PER_IP_10MIN.
- `loadtest/`: the load test, to run against staging.

# v48 (25 Nov): the book looks like the textbook

## v51 - fixes from the review as each user

Student
- Chapter test questions without AI: never the same option twice; the meaning question asks which book sentence explains the word, and no other option mentions it, so there is one right answer.
- New hard questions: one book sentence has a word swapped, the student spots the wrong one. Questions come only from statements, not from exercises, aims or activities.
- Lists that print their own labels ("1.", "(a)") no longer get a second number; (a), (b) sit under their question.
- The book's own Keywords list counts as important words.
- Page view: running headers and footers are never marked as important words.
- Eddie sits in the right margin, his hint never covers the text or the explanation panel.
- Page view with the explanation open folds the topic list away so the page stays readable.
- Last unit says the book is finished, not "On to the next one".
- Home offers "Start reading" for a book the school gave, instead of "Find your textbooks".
- Progress shows "None practised yet" instead of 0% right.
- Social Science covers get their own art (they had the Science atom).
- No empty "Introduction" topic; a chapter title no longer repeats "Chapter 2" under "Unit 2".
- Demo data: only the book the sample fills is live, in English, with its real page count.

Teacher
- Class page shows each book: class average, who has not started, and each student's progress per book.

School admin
- Class cards list book titles, not just subjects.

Reviewer
- Tables have borders and a header row (the border colour was undefined).
- Publishing says "0 of N" with the same N the writing job shows.
- The original page is always the PDF page for a PDF upload (a failed render is retried); click it to zoom in.

Super admin
- Recent activity names the person, book or school instead of "user 1018"; unknown actions read as words.

## v50 - human review of M1 and M2

M1 (book reading) and the converter
- Chemistry and units keep their small numbers: CO(NH2)2, (NH4)2SO4 and m2 now print as subscripts and superscripts.
- (a), (b), (c) lists are read as lists, not merged into one paragraph with the text after them.
- Printed boxes are kept: the converter now reads M1's box marks, so Activity, Do you know and side panels come out as boxes instead of being missed or left as a marker.
- A shaded Keywords side panel stays text (it had become a picture) and is read after the text beside it, as a list.
- Match the columns (A / B) comes out as a two column table, not loose lines.
- Chapter titles keep the book's case ("and", not "And") and single spaces.
- Page check problems now show as reviewer flags on the page (they were only written to the ledger). No false alarm for the chapter title or for subscripts.

M2 (figures), round 2
- When a figure is not redrawn (no image model, kind switched off, no description), the reviewer is still offered the no-AI cleaned copy, unless it would look the same as the print.
- A redrawn picture keeps the printed figure's shape: it is padded, never stretched, so the page does not jump.
- After a redraw, the new picture is read back and any printed label it lost or misspelled is listed for the reviewer.
- A figure with no AI description but with a caption is described from its caption, so it is no longer flagged.
- scripts/m2_redraw_check.py tests the redraw path with the image model mocked.

M2 (figures)
- No-AI clean up no longer changes colours: flat artwork is left exactly as printed (brown soil had turned red, green seeds black). Photos get brightness contrast and a yellowed-paper fix that keeps hues.

## Page view
The reader can now show the printed page exactly as the textbook prints it: two columns, side boxes, text wrapped round
pictures and labels on diagrams all look like the book, because they are the book. The book's real text lies over the
page, invisible but selectable, so tapping highlighted words, selecting words to explain, highlighting and notes all work
as before. Laptops and tablets open in Page view, phones in Reading view (the flowing text), with a switch between them.

- Made while the book is processed: a WebP image of every page (about 50 KB a page, roughly 15 MB for a 300-page book)
  and the position of every printed line, in `<content_key>/layout/`. `backend/app/pagelayer.py`.
- Text positions come from the PDF. A scanned page has none, so its lines are laid out from M1's reading of the page;
  close, not exact, and marked "selection is approximate" on the page.
- Word books get Page view too when LibreOffice is in the image (it lays the book out as printed).
- Served through the paid-content route: a student who has not got the book cannot load its pages.
- `frontend/src/pages/student/PageView.jsx`, `pageview.css`; the reader picks the view and remembers it.

## The page check
Every converted page is compared with the printed page, and problems are flagged on that page for the reviewer:
words printed on the page that are missing from the digital page, text in a different order (columns, side boxes),
a picture missing, a picture cut off (ink on the printed page just outside its crop). Headers, page numbers and labels
inside pictures are left out of the comparison. A clean conversion gives no flags. The job shows "Page check: N
problem(s) flagged" when there are any.

## One printed figure is one picture
New M1 pass, `m1/eduverse_book2docx/figjoin.py`, after captions are bound:
- Sub-figures (a), (b) under one caption become one picture, labels included.
- Pieces of one picture that touch, with nothing between them, become one picture.
- Labels beside a diagram ("Petal", "Sepal", at the end of leader lines) stay in the picture instead of turning into
  body text.
- Joined figures are cut again from the page image as one rectangle.
- Two figures that each have their own caption are never joined.
- Settings: `join_figures`, `figure_join_gap_pt`, `figure_touch_gap_pt` (Super Admin, Book reading).
Also fixed: a caption is only paired with a figure on its own page (Figure 1.4 went to a picture on page 3); a word
broken by a hyphen at the end of a line is joined ("photo- synthesis"); a page whose text all ran on from the page
before now gets its review page (it blocked Publish); a table split across pages takes the caption printed under its
second half.

## Reviewer tools
- **Crop again on the original page** on every picture: drag a box on the printed page. Fixes a picture that is cut off,
  too tight or the wrong part. Tick other pieces on the page to join them into it.
- **Add a picture from this page**: a missing picture, or the second half of one that should be two (split).
- **Move up / move down** on every block: puts text back in the printed order.
- Crops are cut from the uploaded PDF at 200 DPI. `backend/app/routers/reviewtools.py`, `frontend/src/pages/reviewer/CropTool.jsx`.

## Security
- The original page images (`/api/review/books/{id}/pages/{n}/original.png`) answered anyone, signed in or not.
  Reviewers and Super Admin only now. The image cookie now covers `/api`, so plain images on the review screen carry it;
  every other endpoint still needs the Authorization header.

## Tested
A layout test book with two columns, a side box, a picture printed in two halves, sub-figures (a)/(b), a labelled
diagram with leader lines, a hyphenated line break, a footnote and a paragraph running onto the next page: 13 layout
checks pass, plus the 35 v47 checks, every API route as all five roles (0 server errors), every screen in Chrome, Page
view (tap, select and explain, highlight, switch views, phone width) and the crop tool by dragging a box.
Not tested here: scanned books read by a real model, Tamil-medium books. Send one of each to tune those.

# v47 (25 Nov): fixes from the full test audit

Every item below was reproduced first, then fixed and checked again by running it (35 automated checks, every API
route as all five roles, every screen in Chrome).

## It kept crashing
- **Error boundary.** One failing screen no longer blanks the whole app. The sidebar stays; the screen shows Reload and
  Go back; the error goes to the server log as `[EV CLIENT]` (`POST /api/client-error`). `frontend/src/ErrorBoundary.jsx`.
- **After a deploy.** A tab opened before a deploy used to go blank on its next click (the screen files are renamed on
  every build). It now reloads itself once and carries on. `main.jsx` (`vite:preloadError`).
- **Missing API routes.** `/api/...` paths nobody answers now get a JSON 404. Before, they got the web page with status 200,
  so screens received empty data and broke quietly. `main.py` `spa()`.
- **Flags and issues.** Its five endpoints were lost in an earlier build; the screen crashed. Restored in
  `routers/issues.py`: issues list, summary, mark fixed, books whose content file is missing, and the storage check.
  The server also prints `[EV STORAGE]` on start when files are on a disk that a deploy wipes.

## Your three bugs
- **Exam papers not visible to students.** A reviewer approving a paper now sets the pack live (it only happened on the
  Super Admin's Publish before). Blank questions block approval. `routers/exams.py` `_pack_live`.
- **No explanations after approval.** Publishing no longer starts a job it knows will fail. If the model cannot answer
  (for example Ollama on a cloud server) or the last attempt failed in the last 10 minutes, the reviewer is told the real
  reason instead of "being written", and no job is started. Writing ahead on publish now also runs when "approve before
  publishing" is off. A new install with `OPENAI_API_KEY` set starts on OpenAI, not Ollama. Write-ahead now also picks up
  bold terms and "X is the ... pigment/process/..." sentences, so far more words have saved explanations.
  `routers/learn.py` `explain_gate`, `explain_store.py` `provider_problem`, `seed.py`, `converter/keywords.py`.
- **Broken images.** TIFF, BMP, EMF and WMF pictures from Word books are converted to PNG when read
  (`webimage.py` in both `m1/` and `converter/`). Pictures in books converted before v47 are converted the first time they
  are opened and saved back. Any picture that still cannot load shows "Picture not available" instead of a broken icon
  (`BookImg` in `ui.jsx`). EMF and WMF need LibreOffice, now in the Docker image (`--build-arg OFFICE=0` leaves it out).

## Conversion
- Captions no longer swallow the sentence printed under them (`m1/lines.py`).
- A sentence with a formula inside it stays a sentence instead of becoming an equation with its spaces lost (`m1/mathtools.py`).
- A drawn diagram joined by lines stays one picture with its lines (`m1/sources/pdf_source.py` `_vector_regions`).
- A table that runs onto the next page is joined back into one table with the right header (`converter/__main__.py`).
- The reader opens on Unit 1, not on the title page.

## Smaller fixes
- Chapter test drafts are written when a textbook goes live, ready for the reviewer to approve.
- Exam questions are tagged using the chapter text, the options and the answer, not only titles.
- Mock tests use each exam's own marking (NEET UG and JEE Main +4/-1, CUET UG +5/-1, BITSAT +3/-1, KCET and state CETs +1/0).
  Check these each year in `taxonomy.py` `MARKING`.
- Edits to a paper students can already see cannot leave a question blank.
- Sign in gives the same answer for a wrong password and the wrong sign-in page, so it no longer confirms a password.
- A teacher's Nudge now appears on the student's Home.
- Notes can be edited in the Notebook. Audit log has "Check the log has not been changed".
- An individual learner's store opens on the exam or board they chose at sign up.
- The "Not sure" button is styled on exam pages.
- Demo: live demo books have content (a sample flow document is in `samples/`), so the demo student can read them.

## Still to check on your server
- Storage: open Flags and issues. If it says "Not safe", attach a Railway volume at `/data/storage` or use S3.
- AI settings: choose OpenAI (or Claude) and save the key, unless an Ollama server is really reachable.
- Memory: watch the memory graph while a large book is processed. If it nears the limit, run the worker as its own
  service (`ROLE=worker`, and `EMBEDDED_WORKER=0` on the API) so reading a book can never restart the website.
- Scanned books with a real model were not tested here (no model key in the test setup).

# EduVerse — all agreed changes

Built on **EduVerse_Code_4168**. Nothing outside this list is touched.

## The bug — a reviewer could not open a book

A book with no printed section numbers (`1.1`, `2.3` ...) produced **zero
chapters**, so no review pages were written and the reviewer's screen asked
for `pages/undefined`. Typical case: a scanned book whose headings M1 could not
label. Full diagnosis and fix in **PIPELINE_FIX.md**.

(An earlier note here blamed a style name mismatch, `EV Note` vs `EVNote`.
That was wrong: both documents use the same style. The space-insensitive match
in `reader.py` and the `page is not None` check in `content.py` stay as
harmless guards.)

## 1 · Remove a reviewer, hand over their books

`POST /api/reviewers/{id}/handover` moves every book they hold to another
reviewer. **Approved pages are kept** — approve 8 of 20 and the next reviewer
starts at page 9. Both names go to the audit log.

`DELETE /api/reviewers/{id}` refuses while they still hold books:

> Diya still has 3 books to review. Hand them to another reviewer first.

**On screen:** Reviewers now has **Hand over** and **Remove**.

## 2 · How long a reviewer is taking

Two new columns: **`assigned_at`** and **`last_opened_at`**. The list reports
`oldest_days`, `never_opened` and a tag.

| Tag | Means |
|---|---|
| Newly sent | assigned in the last two days |
| Never opened | a week old and never once opened |
| Oldest waiting | two weeks or more |

"Never opened" and "opened but stuck" are different problems and now read
differently.

**On screen:** a **Waiting** column, with the oldest book named.

## 3 · Teacher login

`/login/teacher` — **teacher@eduverse.local / Student@123**.

Four screens: **Home**, **My classes**, **a class**, **Analytics**. The teacher
is given the classes that actually have a book, so the demo shows real numbers.

A teacher cannot add, remove or suspend a student. That is the admin's job, and
it is the whole reason a teacher could not simply be given an admin account.
The one action they have is **Nudge**, which records the nudge and nothing else.

## 4 · Pull a published book back

`POST /api/books/{id}/pull_back` moves a book from **live** to **in_review**
with every approved page intact, so only what changed is checked and nothing is
reprocessed.

**On screen:** **Pull back**, beside Retire, on a live book.

## 5 · A school sees what happened to their request

A request links to the book it produced and reports its stage in plain words:

```
Planned · Being converted · Being checked · Checked, going live · Ready to assign
```

**On screen:** the school admin's Requests screen shows the stage instead of a
blank.

## 6 · Sending the model a smaller page

`ocr_dpi: int = 150` is new. The model gets a 150 DPI page; the reviewer's
compare view stays at 300, because it is drawn on a screen and costs nothing.

```
300 DPI → 8.4M pixels → about 10,700 image tokens per page
150 DPI → 2.1M pixels → about  2,700 image tokens per page
```

About **75% off** book processing, for no loss of accuracy — these models are
trained around 150 DPI.

## 7 · Stopping a job that has already started

Cancel existed, but only before a job began — so once M1 started reading you
were committed to the whole book, which is exactly when it costs money.

M1 is now checked for cancellation **once per page**, the only safe place to put
a half-read book down. Stopping is recorded as **cancelled**, not failed, and
the half-made book goes back to **upcoming**.

**On screen:** the button says **Stop** and shows while a job is running.

## Not done

**Batch processing.** No code for it, and it only saves money on a paid API.
Worth doing once enough books go through a paid provider.

## Tested, not assumed

Seeded a demo database and called the endpoints as each role:

```
super admin login  200
teacher login      200
reviewer login     200

REVIEWERS   Content Reviewer · 1 held · tag=Newly sent
PULL BACK   Science Standard 8 → 200 → status now: in_review
TEACHER     36 students · 2 classes · 41% average · 4 behind
            admin endpoint blocked: 403
```

---

## Upload failed, and books went missing — 20 Nov

Two separate faults, found by reading the platform's own limits rather than
guessing again.

### 1 · "Upload failed" on a textbook

Railway closes any request whose **body has not finished uploading within five
minutes** (Railway docs, Public Networking → Specs and limits). A Tamil Nadu
textbook PDF is 75–85 MB, which needs a steady 2.4 Mbps held for the whole five
minutes to arrive in one request. On an ordinary broadband line it does not get
there: the edge cuts the request off, **the backend never receives the file**,
and the browser is left with a failure that never reached the application —
which is why nothing appeared in the server log.

The browser now sends the file in **4 MB pieces**. Each piece is its own short
request, far inside every limit; a piece that fails is retried three times on
its own instead of restarting the book. A progress percentage shows while it
goes. The pieces are joined on the server by streaming, so an 85 MB book is
never held in memory, and the joined file is checked against the size the
browser declared before a job is created.

- `POST /api/jobs/upload/start` → `{upload_id, part_size}`
- `POST /api/jobs/upload/part` → one piece; sending the same piece again is safe
- `POST /api/jobs` now takes `upload_id` **or** a whole `file` as before

Verified end to end: their 85 MB 8th Science PDF through the real form, 21
pieces, byte-identical in storage (md5 match), 288 pages detected, job created
— including on a connection throttled to 400 KB/s.

### 2 · Books that open with "needs to be processed again"

Nothing in the application ever said **where** it was writing. A container's
own disk is thrown away on every deploy; only a mounted volume survives.

**Flags and issues** now opens with a *Where files are stored* card: the folder
in use, the mount it belongs to (read from `/proc/self/mounts`), whether a
write-read-delete probe succeeds, free space, and how much is actually held.
If the folder is not on a volume it says so in red, because that is the whole
explanation for a converted book disappearing.

`GET /api/books/storage-check`.

### 3 · Failures that said nothing

An unforeseen crash used to reach the browser as Starlette's plain-text
"Internal Server Error", which the frontend could not read, so everything
looked identical: *"Request failed"*.

- Any unhandled error now returns the real reason to a super admin or platform
  admin, and a neutral message to everybody else. The traceback always goes to
  the server log marked `[EV ERROR]`, which is searchable in Railway's log view.
- A 502 or 504 is named as the platform's proxy, not the application.
- A dropped connection says so instead of "Failed to fetch".
- A file that uploads but cannot be saved names the storage folder and the
  operating-system error.

### 4 · Flag counts were grey

`Tag` looked a status up in a tone table, so a tone passed in directly
(`bad`, `warn`) fell through to no colour — which silently greyed out every
flag count and status on the issues screen. Fixed in the shared component.

### 5 · `null value in column "file_sha"` — adding any book failed

A database carried forward from an **older build of EduVerse** still has that
build's columns: `books.file_sha`, `books.split_by`, `books.cost_usd`.
`create_all` adds tables and `add_missing_columns` adds columns, but neither
ever removes one. Those three are `NOT NULL` with no default, and nothing in
the current code knows to fill them — so **every insert into `books` failed**,
and it failed a long way from its cause: adding a book died on
`null value in column "file_sha"`.

`relax_legacy_columns()` runs at startup, after the other two. For each table
the models define, it finds columns the live database has that the models do
*not*, and which are `NOT NULL` with no default, and lifts only that
constraint. Columns the models own are never touched, primary keys are
skipped, no column is dropped and no data is changed. Each one is named in the
log as `[EV SCHEMA]`. PostgreSQL only — SQLite cannot alter a constraint and a
fresh file never has the problem.

Verified against a real PostgreSQL 16 carrying exactly those three legacy
columns: the insert failed with their error, and after the fix the same upload
succeeded. `id`, `title`, `status` and `pages` stayed `NOT NULL`; a second
start printed nothing further.

## Explanations written once, served from storage (v40, 23 Nov)

Students get the same explanations, but the model is asked once per book instead of once per student.

**Writing ahead** (AI usage, Write ahead, or automatically when a textbook goes live):
1. Level 1 for every highlighted word, as before.
2. One request per level 1 answer picks up to 4 hard words inside it, each with one line tying it back.
3. Each of those words is explained once for the whole book (`l2:` anchor), shared by every level 1 answer that uses it.

**Serving a tap:** a database read. The reader streams the saved text in a few words at a time so it feels live.
Level 2 words are underlined in the explanation. A word nobody prepared, and anything at level 3, is written
once and saved, so the next student gets it free. A reviewer sees these under Explanations, Written live.

**A typed question** is matched to what is saved before any model call:

| Match | What happens | Model |
|---|---|---|
| Same as an earlier student's question | that reply again | none |
| Close to another saved explanation | that explanation | none |
| Partly close | two or three lines on what is off, leading into the saved explanation | ~100 tokens |
| Nothing close | a full answer | as before |

Every reply the model writes is kept with the student's words. Matching is local and free by default (hashed
words, no model); OpenAI embeddings can be switched on in AI settings to also catch the same question in other words.

**New:** tables `explain_links`, `misconceptions`, `explain_vecs`; column `explanations.marked` (all added on start).
`explain_match.py`. AI settings, Saved explanations card. Explanations page for reviewers and Super Admin
(levels, written live, reported, student questions; edit, approve, retire, underline or remove a word).

**Approval before publishing (v41):** a textbook cannot go live, from the reviewer's Publish or Super Admin's Go live,
until every level 1 and level 2 explanation is approved and nothing reported is open. If nothing has been written
yet, publishing starts writing them and says so. Explanations page shows "To approve" per book and has
**Approve all** per tab. Both switches (write ahead on publish, approve before publishing) are in AI settings.

## Interface pass (v42, 23 Nov)

- **Reader:** the explanation opens as a drawer that slides in from the right (desktop) and closes with X; a bottom sheet on phones. The first highlighted word pulses until a student taps one.
- **One word style:** red dotted underline with a soft marker, the same in the book and inside explanations, light, dark and night.
- **Path chips:** density › particles as numbered chips; tap one to go back.
- **Ask Eddie:** typed questions are a chat under each explanation (bubbles, typing dots, saved answers stream in).
- **Student home:** "Continue reading" row, bigger book cards with a progress ring.
- **Reviewer Explanations:** list on the left; the book's own paragraph (or the sentence that leads to a level 2 word) beside the explanation, word highlighted. Keys: J K move, A approve and next, E edit, R retire.
- **Motion:** page fade and rise, staggered cards, press feedback, hover lift. All off under reduced motion. New file `motion.css`.

## 3D store and books (v43, 23 Nov)

- **Store, step 1, Choose your universe:** a card per school board (yours first), exam and university, with counts, class range and subjects. Cards lift and fan their books on hover; the card grows into its page (View Transitions, plain fade where not supported).
- **Step 2, the shelf:** class picker with a sliding red pill; books stand on a ledge and slide in from the side you moved towards. Exams switch with chips.
- **Step 3, the book up close:** large 3D book that turns slowly; "Turn it over" shows the chapter list on the back (years of papers for exam packs); "Open the book" swings the cover open, fans three pages and goes into the reader.
- **Book3D** (`Book3D.jsx`, `books3d.css`): real cover, spine, page edges and back in CSS 3D, leans towards the pointer with a moving sheen, red bookmark showing progress. Covers are drawn per subject (atoms, grid, map, letters, hexagons, waves, cell, code) when no cover image is uploaded. Board names only, no board logos.
- **Exam packs** are paper stacks with year tabs that fan out on hover.
- **Home and My books** use the same 3D books. Phones with little memory and reduced motion get flat covers.
- **New API:** `GET /api/student/store/segments`, `GET /api/student/store/books/{id}`.

## Security trunk (v44, 24 Nov)

See **SECURITY.md**. Book images now need a signed-in owner; shared replies need approval or three askers; login limits and lockout;
sessions end on password reset; API keys encrypted at rest; upload checks; security headers; hash-chained audit log; consent for
under 18s with data download and deletion request; durable task queue with a worker role; S3 signed image links; Docker Compose
for one box; non-root container. 27 security checks pass, plus the explanation and approval checks from v40 and v41.

## Study space: Notebook, Revise, Mistake book (v45, 24 Nov)

Built on the v44 security trunk. Everything is private to the learner and included in "Download my data".

- **Notebook** (new tab): notes, four-colour highlights, voice notes (up to 3 minutes, with a transcript when an OpenAI key is saved; never uses the learner's credits) and saved explanations. Search across all of it, filter by book or #tag, "Go to page", "Make a card".
- **Reader:** selecting words gives Explain, Note, Highlight and Voice. Highlights are painted into the book and notes get a margin marker. The side panel has four tabs: Explain, Notes, Saved, Mistakes. Every explanation has a Save star.
- **Not sure** on chapter tests, quick checks, Daily 5, mock tests and practice.
- **Mistake book:** every wrong or "not sure" answer from any test, practice or past paper, with your answer, the right one and the solution. Try again in place; it clears itself after two right answers on different days.
- **Revise** (new tab): today's cards (mistakes, not sure, saved explanations, words you opened three times or marked not helpful, notes you turned into cards), a 3D flip card rated Again, Hard, Good, Easy (keys 1 to 4), spaced 1, 3, 7, 14, 30, 60 days; revision streak; weak topics with a five-question Quick fix.
- **Home and menu:** "N cards to revise today" card and a count on the Revise tab.
- **New API** under `/api/student/study`; new tables `notes`, `saved_explanations`, `mistakes`, `topic_stats`, `review_cards`, `review_days` (created on start). Voice transcription runs on the task queue.

## AWS ready (v46, 24 Nov)

`deploy/aws/`: Terraform (VPC, EC2 with Docker Compose, RDS PostgreSQL 16 single-AZ with 7-day backups and point-in-time restore, private versioned S3, ECR, Secrets Manager, CloudWatch logs and alarms, Route 53, SSM instead of SSH), Caddy for HTTPS, and Windows scripts: `bootstrap.ps1`, `apply.ps1`, `deploy.ps1` (build, push, start, roll back if not ready), `backup-now.ps1`. The app reads its secrets from Secrets Manager (`AWS_SECRET_ID`), builds the RDS address from `DB_HOST`, and has `/api/ready`. See DEPLOY_AWS.md.

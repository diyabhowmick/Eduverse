"""Demo mode: one demo school, ready to show, and a Reset demo that puts it back in under ten seconds.

Off unless the server runs with EDUVERSE_DEMO=1. With it on, startup seeds (and a reset reseeds):
  - the demo school, flagged is_demo, with videos and photo avatars on and a parent's consent on file
  - a demo student, teacher, admin and reviewer, plus three classmates so the teacher sees earlier results
  - the student part way through the live Science book, with two notes, one board, three played videos, an avatar
  - Eddy's showcase: four depths each for Photosynthesis and Chlorophyll in the demo chapter (the book's first chapter numbered above 0), stored, approved, and with a
    hand-made drawing, so they are served without any model call
  - the demo test: three fixed questions on the demo chapter with a reason for every wrong option
  - Coming soon shelves for the Telangana, Tamil Nadu and Karnataka boards, NEET and UPSC (placeholders until the
    real list arrives; a Coming soon book can never be bought or opened)
Real books and the real AI are not touched. Reset deletes only what the demo people made and reseeds; stored
explanations, books and everyone else's data stay.
"""
import os
from datetime import datetime, timedelta

from sqlalchemy import delete, or_, select
from sqlalchemy.orm import Session

from .models import (Base, Book, ChapterAttempt, ChapterQuestion, ClassBook, ClassRoom, Drawing, Explanation, Note, Plan,
                     School, Setting, StudentProgress, User)
from .models_board import Board
from .security import hash_pw

SCHOOL = "Sunrise Public School"
PASSWORD = "Learn@1234"
STUDENT, TEACHER, ADMIN, REVIEWER = ("ananya@eduverse.local", "lakshmi@eduverse.local", "ravi@eduverse.local", "meena@eduverse.local")
CLASSMATES = [("arjun@eduverse.local", "Arjun R", 3), ("meera@eduverse.local", "Meera K", 2), ("farhan@eduverse.local", "Farhan A", 1)]
PEOPLE = [(STUDENT, "Ananya Rao", "student"), (TEACHER, "Lakshmi Iyer", "teacher"), (ADMIN, "Ravi Kumar", "admin"),
          (REVIEWER, "Meena Raghavan", "reviewer")]
# v69 first seeded these under other addresses; a seed moves those accounts over, so nothing is duplicated
OLD_EMAILS = {"demo.student@eduverse.local": STUDENT, "demo.teacher@eduverse.local": TEACHER, "demo.admin@eduverse.local": ADMIN,
              "demo.reviewer@eduverse.local": REVIEWER, "demo.mate1@eduverse.local": "arjun@eduverse.local",
              "demo.mate2@eduverse.local": "meera@eduverse.local", "demo.mate3@eduverse.local": "farhan@eduverse.local"}
CURATED = "EduVerse curated"
# Kept out of a reset: the cost record and the tamper-evident log.
KEEP = {"users", "audit_logs", "ai_usage"}

VIDEOS = [  # played recently; real YouTube ids, checked at rehearsal
    {"id": "UPBMG5EYydo", "list": "", "start": 0, "title": "Photosynthesis | Educational Video for Kids"},
    {"id": "_BLShUdXbN4", "list": "", "start": 0, "title": "Photosynthesis in organisms | Khan Academy"},
    {"id": "D1Ymc311XS8", "list": "", "start": 0, "title": "Photosynthesis"},
]

COMING_SOON = [  # (board or exam, subject, class or level, track)  placeholders: the super admin edits them in Catalogue
    ("Telangana State Board", "Science", "8", "textbook"), ("Telangana State Board", "Mathematics", "9", "textbook"),
    ("Karnataka State Board", "Science", "8", "textbook"), ("Karnataka State Board", "Mathematics", "8", "textbook"),
    ("Tamil Nadu State Board", "Science", "9", "textbook"),
    ("NEET", "Biology", "", "exam"), ("NEET", "Physics", "", "exam"),
    ("UPSC Civil Services (IAS)", "Indian Polity", "", "exam"), ("UPSC Civil Services (IAS)", "Geography", "", "exam"),
]


def on() -> bool:
    return os.getenv("EDUVERSE_DEMO", "") == "1"


def school(db: Session) -> School | None:
    return db.query(School).filter(School.is_demo.is_(True)).first()


def is_demo_user(db: Session, u) -> bool:
    if not u or not on():
        return False
    s = school(db)
    return bool(s and u.school_id == s.id) or u.email == REVIEWER


def demo_book(db: Session) -> Book | None:
    return (db.query(Book).filter(Book.status == "live", Book.content_key != "", Book.subject == "Science", or_(Book.track.is_(None), Book.track != "exam"))
            .order_by(Book.id).first()) or db.query(Book).filter(Book.status == "live", Book.content_key != "").order_by(Book.id).first()


# ---------------------------------------------------------------- Eddy's showcase
SHOWCASE = {
    "Photosynthesis": {
        "exam": """Photosynthesis is the process by which green plants make their own food (glucose) from carbon dioxide and water, using the energy of sunlight trapped by chlorophyll. Oxygen is given out.

Where: in the chloroplasts of the green cells, mostly in the leaves.
Raw materials: carbon dioxide from the air (enters through the stomata) and water from the soil (absorbed by the roots, carried up by the xylem).
Energy: sunlight, absorbed by chlorophyll.
Products: glucose, which is stored as starch, and oxygen, which goes out through the stomata.

$$6CO_2 + 6H_2O \\xrightarrow{\\text{sunlight, chlorophyll}} C_6H_{12}O_6 + 6O_2$$

Example for a 2-mark answer: a potted plant kept in the dark for two days, then tested with iodine, shows no blue-black colour. Without light, the leaf could not make starch.""",
        "concept_clarity": """Think of a leaf as a small kitchen that runs on sunlight.

The ingredients are carbon dioxide, which the leaf breathes in from the air through tiny pores called stomata, and water, which the roots pull up from the soil. The stove is sunlight, and chlorophyll, the green colour in the leaf, is the part that catches it. What comes out of the kitchen is glucose, a sugar the plant uses as food, and oxygen, which the leaf lets out into the air.

In one line: carbon dioxide + water, with sunlight and chlorophyll, gives glucose + oxygen.

A worked example: on a sunny morning you see tiny bubbles rising from a water plant like Hydrilla kept in a beaker. Those bubbles are oxygen. Move the beaker into shade and the bubbles slow down. Less light means less photosynthesis, so less oxygen.""",
        "curiosity": """Every breath you take and almost every bite you eat goes back to photosynthesis.

The oxygen in the air is there because plants and algae have been giving it out for millions of years. The rice, wheat and dal on your plate are stored sunlight: the plant made the starch and protein from what it built by photosynthesis. Even the milk and eggs you eat come from animals that ate plants. That is a food chain, and photosynthesis is its first link.

It also helps the planet. Plants take carbon dioxide out of the air, which is one reason cutting forests adds to global warming. Coal and petroleum formed from plants and tiny sea organisms buried long ago, so when we burn them we are releasing sunlight that was trapped millions of years back.

Farmers use the same idea in greenhouses: more light and a little more carbon dioxide can make crops grow faster.""",
        "research": """Photosynthesis happens in two linked stages inside the chloroplast.

In the light reactions, on the thylakoid membranes, chlorophyll absorbs light. That energy splits water molecules, which releases oxygen, and makes two energy carriers, ATP and NADPH. So the oxygen plants give out comes from water, not from carbon dioxide. Scientists proved this with water containing a heavy form of oxygen.

In the Calvin cycle, in the stroma, the plant uses that ATP and NADPH to fix carbon dioxide into sugar. The enzyme that grabs carbon dioxide, RuBisCO, is thought to be the most abundant protein on Earth.

A little history: in 1771 Joseph Priestley found that a mint plant could "restore" air in which a candle had burnt out. In 1779 Jan Ingenhousz showed that this happens only in light and only in the green parts of the plant.

Where this goes next: you will meet it again in Class 10 (Life Processes) and in detail in Class 11 (Photosynthesis in Higher Plants), including why some plants such as maize and sugarcane use a different pathway called C4.""",
    },
    "Chlorophyll": {
        "exam": """Chlorophyll is the green pigment found in the chloroplasts of plant cells. It absorbs the light energy needed for photosynthesis.

It absorbs mainly red and blue light and reflects green light, which is why leaves look green.
It is found mostly in leaves, inside the chloroplasts of the mesophyll cells.
Without chlorophyll a plant cannot make food by photosynthesis.

Example for a 2-mark answer: in a variegated leaf (green and white, like croton), only the green parts turn blue-black in the iodine test. Only those parts have chlorophyll, so only they made starch.""",
        "concept_clarity": """Chlorophyll is the green colouring in leaves, and its job is to catch sunlight.

Think of it as a solar panel. Sunlight looks white, but it is really a mix of colours. Chlorophyll soaks up the red and the blue parts and uses their energy to make food. The green part it cannot use, so it bounces back to your eyes. That is why leaves look green.

Chlorophyll sits inside tiny parts of the leaf cell called chloroplasts, packed in the cells near the top of the leaf where the light falls.

A worked example: take a croton leaf that is green with white patches. After the iodine test, only the green patches turn blue-black. The white patches have no chlorophyll, so they could not catch light and made no starch.""",
        "curiosity": """Why do leaves change colour before they fall?

Leaves have other pigments too: yellow and orange ones called carotenoids. Most of the year the green of chlorophyll hides them. When a tree gets ready to drop its leaves in a dry or cold season, it stops making chlorophyll and takes back what it can. The green fades and the yellows and oranges show through.

Chlorophyll also shows why plants grow towards light: a plant on a windowsill bends towards the window, because more light reaching its chlorophyll means more food.

Algae in ponds have chlorophyll too. That is why a pond turns green when algae grow quickly, and why algae make a large share of the oxygen on Earth.""",
        "research": """Chlorophyll is a molecule with a ring-shaped head (a porphyrin ring) and a long tail. At the centre of the ring sits one magnesium atom. That is why a plant short of magnesium gets yellow leaves: it cannot make enough chlorophyll.

There are two main kinds in plants. Chlorophyll a is the main pigment, which actually passes energy into the light reactions. Chlorophyll b and the carotenoids are helpers that catch light of other colours and hand the energy to chlorophyll a.

Chlorophyll a absorbs most strongly at about 430 nm (blue) and 662 nm (red). A graph of how fast photosynthesis runs at each colour of light, called the action spectrum, closely follows this absorption pattern. That is the evidence that these pigments drive photosynthesis.

The haem in your blood has a very similar ring, with iron at the centre instead of magnesium.

Next steps: Class 11 Biology (Photosynthesis in Higher Plants) covers the pigments, the two photosystems and how they are separated by paper chromatography.""",
    },
}

_SVG_HEAD = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 560 340" width="560" height="340" font-family="Arial, Helvetica, sans-serif" font-size="15">'
DRAWINGS = {
    "Photosynthesis": _SVG_HEAD + """
<rect x="0" y="0" width="560" height="340" fill="#f7faf7"/>
<g data-step="1"><circle cx="70" cy="62" r="34" fill="#ffd34d" stroke="#e0a800" stroke-width="2"/><text x="70" y="118" text-anchor="middle" fill="#7a5a00">Sunlight</text></g>
<g data-step="2"><path d="M180 250 C 200 120, 380 90, 430 150 C 400 240, 260 290, 180 250 Z" fill="#5cb85c" stroke="#2e7d32" stroke-width="3"/>
<path d="M180 250 L 410 160" fill="none" stroke="#2e7d32" stroke-width="2"/><text x="300" y="230" text-anchor="middle" fill="#fff" font-weight="bold">Leaf (chlorophyll)</text></g>
<g data-step="3"><path d="M104 86 L 230 160" fill="none" stroke="#e0a800" stroke-width="4" stroke-dasharray="8 6"/></g>
<g data-step="4"><path d="M40 200 L 190 200" fill="none" stroke="#555" stroke-width="3"/><path d="M190 200 l -12 -7 v 14 z" fill="#555"/><text x="40" y="190" fill="#333">CO₂ from air</text></g>
<g data-step="5"><path d="M180 330 L 215 262" fill="none" stroke="#1e6fd9" stroke-width="3"/><path d="M215 262 l -2 14 l -11 -6 z" fill="#1e6fd9"/><text x="70" y="325" fill="#1e6fd9">Water from roots</text></g>
<g data-step="6"><path d="M430 120 L 520 60" fill="none" stroke="#2a9d8f" stroke-width="3"/><path d="M520 60 l -14 2 l 7 11 z" fill="#2a9d8f"/><text x="450" y="50" fill="#2a9d8f">O₂ given out</text></g>
<g data-step="7"><rect x="390" y="262" width="160" height="44" rx="8" fill="#fff" stroke="#E0212F" stroke-width="2"/><text x="470" y="289" text-anchor="middle" fill="#E0212F" font-weight="bold">Glucose (food)</text></g>
<g data-step="8"><text x="280" y="28" text-anchor="middle" fill="#222" font-weight="bold">CO₂ + water + light → glucose + O₂</text></g>
</svg>""",
    "Chlorophyll": _SVG_HEAD + """
<rect x="0" y="0" width="560" height="340" fill="#f7faf7"/>
<g data-step="1"><circle cx="60" cy="70" r="32" fill="#ffd34d" stroke="#e0a800" stroke-width="2"/><text x="60" y="124" text-anchor="middle" fill="#7a5a00">White light</text></g>
<g data-step="2"><path d="M220 250 C 240 130, 400 110, 440 170 C 410 250, 290 290, 220 250 Z" fill="#5cb85c" stroke="#2e7d32" stroke-width="3"/><text x="330" y="225" text-anchor="middle" fill="#fff" font-weight="bold">Chlorophyll</text></g>
<g data-step="3"><path d="M92 82 L 280 170" fill="none" stroke="#d62828" stroke-width="4"/><text x="150" y="150" fill="#d62828">red: absorbed</text></g>
<g data-step="4"><path d="M88 96 L 270 200" fill="none" stroke="#1d4ed8" stroke-width="4"/><text x="110" y="200" fill="#1d4ed8">blue: absorbed</text></g>
<g data-step="5"><path d="M90 60 L 300 150" fill="none" stroke="#2e9e44" stroke-width="4"/><path d="M300 150 L 470 60" fill="none" stroke="#2e9e44" stroke-width="4"/><path d="M470 60 l -15 2 l 7 12 z" fill="#2e9e44"/></g>
<g data-step="6"><circle cx="500" cy="50" r="22" fill="#fff" stroke="#333" stroke-width="2"/><circle cx="500" cy="50" r="8" fill="#333"/><text x="440" y="100" fill="#2e9e44">green bounces to your eye</text></g>
<g data-step="7"><text x="280" y="320" text-anchor="middle" fill="#222" font-weight="bold">Leaves look green because green light is reflected</text></g>
</svg>""",
}


def demo_chapter(book: Book) -> dict | None:
    """The chapter the demo attaches to, read from the book itself: the first chapter numbered above 0 (books often open
    with unnumbered or number-0 front matter), else the first chapter of all. None if the book cannot be read."""
    from . import content as C
    try:
        chs = C.load(book, C.reader_key(book))["chapters"]
    except Exception:
        return None
    return next((c for c in chs if isinstance(c.get("number"), (int, float)) and c["number"] > 0), chs[0] if chs else None)


def _anchor(book: Book, chapter: int, keyword_id: str) -> str:
    """The same anchor routers/learn.py builds for a keyword in the reader, so the stored showcase is the one found."""
    from . import content as C
    return f"book:{book.id}:{C.reader_key(book)}:ch{chapter}:kw:{keyword_id}"


def _keyword_ids(ch: dict | None) -> dict:
    return {k["term"].lower(): k["id"] for k in (ch or {}).get("keywords", []) if k.get("id")}


def seed_showcase(db: Session, book: Book, ch: dict | None) -> int:
    """The showcase explanations, stored final, so they are served whether or not a model is set up."""
    kws, n = _keyword_ids(ch), 0
    for term, styles in SHOWCASE.items():
        kid = kws.get(term.lower())
        if not kid:
            continue
        anchor = _anchor(book, ch["number"], kid)
        for style, text in styles.items():
            e = db.query(Explanation).filter(Explanation.anchor == anchor, Explanation.style == style, Explanation.level == 1,
                                             Explanation.source == "prepared", Explanation.model.in_((CURATED, "demo showcase"))).first()
            if not e:
                # the showcase answer is the one served: any other live candidate for this place steps aside
                for old in db.query(Explanation).filter(Explanation.anchor == anchor, Explanation.style == style, Explanation.level == 1,
                                                        Explanation.status.in_(("candidate", "final"))):
                    old.status = "retired"
                e = Explanation(scope="book", anchor=anchor, level=1, style=style, lang="English", book_id=book.id, term=term,
                                text=text, model=CURATED, source="prepared", status="final")
                db.add(e); db.flush(); n += 1
            else:
                e.text, e.status, e.model = text, "final", CURATED
            if not db.query(Drawing).filter(Drawing.explanation_id == e.id).first():
                db.add(Drawing(explanation_id=e.id, term=term, kind="figure", script="{}", svg=DRAWINGS[term], width=560, height=340,
                               status="approved", checks=[], reviewed_at=datetime.utcnow()))
    return n


# ---------------------------------------------------------------- the demo test
TEST = [
    {"qtype": "mcq", "level": "easy", "section_title": "Photosynthesis",
     "text": "Which gas do green plants take in from the air to make their food?",
     "options": [("a", "Oxygen"), ("b", "Carbon dioxide"), ("c", "Nitrogen"), ("d", "Hydrogen")], "answer": "b",
     "source": "The process of photosynthesis uses sunlight, water and carbon dioxide",
     "explanation": "Leaves take in carbon dioxide through their stomata and use it, with water and sunlight, to make glucose.",
     "feedback": {"a": "Oxygen is what the leaf gives out during photosynthesis, not what it takes in. You swapped the gas going in with the gas coming out.",
                  "c": "Nitrogen is most of the air, but plants do not use it to make food in photosynthesis. They take nitrogen as minerals from the soil, for proteins.",
                  "d": "Hydrogen is not taken from the air. The hydrogen in glucose comes from water, which the roots absorb."}},
    {"qtype": "mcq", "level": "medium", "section_title": "Photosynthesis",
     "text": "Why do most leaves look green?",
     "options": [("a", "Chlorophyll absorbs green light"), ("b", "Chlorophyll reflects green light"), ("c", "Leaves contain green water"), ("d", "Sunlight is green")],
     "answer": "b", "source": "Chlorophyll is the green pigment found in the chloroplast of",
     "explanation": "Chlorophyll absorbs red and blue light for photosynthesis and reflects green light, which reaches our eyes.",
     "feedback": {"a": "It is the other way round. What a pigment absorbs is used up; what it reflects is the colour we see. Chlorophyll absorbs red and blue and reflects green.",
                  "c": "The water in a leaf has no colour. The green comes from the chlorophyll inside the chloroplasts.",
                  "d": "Sunlight is white: a mix of all colours. The leaf picks out which colours to absorb and which to reflect."}},
    {"qtype": "figure", "level": "medium", "section_title": "Parts of a Plant",
     "text": "Look at Figure 1.1. Which part of the plant makes most of its food?",
     "options": [("a", "Root"), ("b", "Stem"), ("c", "Leaf"), ("d", "Flower")], "answer": "c",
     "source": "Plants are living things that make their own food",
     "explanation": "The leaves hold most of the chlorophyll and face the light, so most photosynthesis happens there.",
     "feedback": {"a": "Roots absorb water and minerals and hold the plant in the soil, but they are underground with no light and no chlorophyll, so they cannot make food.",
                  "b": "The stem carries water up and food down, and young green stems make a little food, but the leaves make most of it.",
                  "d": "Flowers are for making seeds. They use food the leaves have made; they do not make most of it."}},
]


def seed_test(db: Session, book: Book, ch: dict | None) -> int:
    if not ch or db.query(ChapterQuestion).filter(ChapterQuestion.book_id == book.id, ChapterQuestion.fixed_set == "demo").count() >= len(TEST):
        return 0
    secs = {(s.get("title") or "").lower(): s["id"] for s in ch.get("sections", [])}
    fig = next(({"image": b["image"], "number": b.get("number") or "1.1", "caption": "A labelled picture of the parts of a plant"}
                for b in ch.get("blocks", []) if b.get("type") == "figure" and b.get("number") == "1.1"), {})
    for i, q in enumerate(TEST):
        db.add(ChapterQuestion(book_id=book.id, chapter=ch["number"], section=secs.get(q["section_title"].lower(), ""), section_title=q["section_title"],
                               qtype=q["qtype"] if fig or q["qtype"] != "figure" else "mcq", level=q["level"], text=q["text"],
                               options=[{"key": k, "text": t} for k, t in q["options"]], answer=q["answer"], explanation=q["explanation"],
                               source=q["source"], figure=fig if q["qtype"] == "figure" else {}, status="approved", origin="human",
                               reviewed_by=REVIEWER, option_feedback=q["feedback"], fixed_set="demo", fixed_order=i + 1))
    return len(TEST)


# ---------------------------------------------------------------- Coming soon shelves
def seed_catalogue(db: Session) -> int:
    n = 0
    for shelf, subject, grade, track in COMING_SOON:
        title = f"{subject} Standard {grade}" if grade else f"{shelf} {subject}"
        q = db.query(Book).filter(Book.title == title, Book.status == "upcoming")
        q = q.filter(Book.exam == shelf) if track == "exam" else q.filter(Book.board == shelf)
        if q.first():
            continue
        kw = {"exam": shelf, "board": "", "grade": "", "level": "competitive"} if track == "exam" else {"board": shelf, "grade": grade, "level": "school"}
        db.add(Book(title=title, subject=subject, medium="English", edition="Coming soon", pages=0, price=0, status="upcoming", track=track, **kw))
        n += 1
    return n


# ---------------------------------------------------------------- people and their work
def _user(db, email, name, role, school_id=None, class_id=None, roll=""):
    u = db.query(User).filter(User.email == email).first()
    if not u:
        u = User(email=email, name=name, role=role, password_hash=hash_pw(PASSWORD), phone="")
        db.add(u)
    u.name, u.role, u.school_id, u.class_id, u.roll_no, u.status = name, role, school_id, class_id, roll, "active"
    u.failed_logins, u.locked_until = 0, None
    return u


def seed_demo(db: Session) -> dict:
    """Idempotent: running it again changes nothing that is already in place."""
    for old, new in OLD_EMAILS.items():
        u = db.query(User).filter(User.email == old).first()
        if u and not db.query(User).filter(User.email == new).first():
            u.email, u.password_hash = new, hash_pw(PASSWORD); u.token_version = (u.token_version or 0) + 1
    db.flush()
    book = demo_book(db)
    s = school(db)
    if not s:
        plan = db.query(Plan).order_by(Plan.id.desc()).first()
        s = School(name=SCHOOL, board="Tamil Nadu State Board", medium="English", city="Bengaluru", academic_year="2026-27",
                   plan_id=plan.id if plan else None, seats=50, contact_name="Ravi Kumar", contact_email=ADMIN, is_demo=True)
        db.add(s); db.flush()
    s.status, s.name, s.contact_name, s.contact_email = "active", SCHOOL, "Ravi Kumar", ADMIN
    s.rules = {**(s.rules or {}), "youtube": {"enabled": True, "off_in_exams": True}, "photo_avatars": {"enabled": True}}
    feats = db.get(Setting, "features")
    if feats is not None:
        feats.value = {**(feats.value or {}), "drawings_to_students": True}
    else:
        db.add(Setting(key="features", value={"drawings_to_students": True}))
    teacher = _user(db, TEACHER, "Lakshmi Iyer", "teacher", s.id)
    _user(db, ADMIN, "Ravi Kumar", "admin", s.id)
    _user(db, REVIEWER, "Meena Raghavan", "reviewer")
    db.flush()
    cls = db.query(ClassRoom).filter(ClassRoom.school_id == s.id, ClassRoom.grade == "8", ClassRoom.section == "A").first()
    if not cls:
        cls = ClassRoom(school_id=s.id, grade="8", section="A", class_teacher="Lakshmi Iyer")
        db.add(cls); db.flush()
    cls.teacher_id, cls.class_teacher = teacher.id, "Lakshmi Iyer"
    stu = _user(db, STUDENT, "Ananya Rao", "student", s.id, cls.id, "8A01")
    mates = [(_user(db, e, n, "student", s.id, cls.id, f"8A0{i + 2}"), score) for i, (e, n, score) in enumerate(CLASSMATES)]
    db.flush()
    _profile(stu)
    # the demo reviewer needs a book to review: books in review that are free, or held by a sample account, go to them
    rv = db.query(User).filter(User.email == REVIEWER).first()
    sample = {i for (i,) in db.query(User.id).filter(User.email.like("%@eduverse.local"))}
    for bk in db.query(Book).filter(Book.status == "in_review", Book.content_key != ""):
        if rv and (bk.assigned_reviewer_id is None or bk.assigned_reviewer_id in sample):
            bk.assigned_reviewer_id = rv.id
    out = {"school": s.id, "book": book.id if book else None, "explanations": 0, "test": 0, "catalogue": seed_catalogue(db)}
    if book:
        if not db.query(ClassBook).filter(ClassBook.class_id == cls.id, ClassBook.book_id == book.id).first():
            db.add(ClassBook(class_id=cls.id, book_id=book.id))
        ch = demo_chapter(book)
        out["explanations"] = seed_showcase(db, book, ch)
        out["test"] = seed_test(db, book, ch)
        db.flush()   # sessions do not autoflush: _earlier_results must see the questions just added
        _student_work(db, stu, book, ch)
        _earlier_results(db, mates, book, ch)
    _universe(db)
    db.commit()
    try:
        from .universe_demo import seed_already_lit
        seed_already_lit(db, stu.id)
    except Exception:
        db.rollback()
    return out


def _profile(u: User):
    prof = dict(u.profile or {})
    if not prof.get("demo_seeded"):
        prof.update({"avatar": "a07", "demo_seeded": True, "videos": {"recent": [{**v, "at": (datetime.utcnow() - timedelta(hours=3 * i + 1)).isoformat(timespec="seconds")}
                                                                             for i, v in enumerate(VIDEOS)]},
                     "parent_consent_photo": {"by": ADMIN, "at": datetime.utcnow().isoformat() + "Z"}})
        u.profile = prof


def _student_work(db, u: User, book: Book, ch: dict | None):
    if not ch or db.query(StudentProgress).filter_by(user_id=u.id, book_id=book.id).first():
        return
    chno = ch["number"]
    secs = [x["id"] for x in ch.get("sections", [])]
    first = secs[0] if secs else ""
    db.add(StudentProgress(user_id=u.id, book_id=book.id, percent=35, minutes=48, explanations=3, last_read=datetime.utcnow() - timedelta(hours=20),
                           sections=secs[:2], position={"chapter": chno, "section": secs[1] if len(secs) > 1 else first}))
    v = VIDEOS[0]
    db.add(Note(user_id=u.id, kind="note", book_id=book.id, chapter=chno, section=first,
                body="Leaves are the food factory of the plant. Roots take in water, the stem carries it up.", color="yellow", tags=["revise"]))
    db.add(Note(user_id=u.id, kind="note", book_id=book.id, chapter=chno, section=secs[1] if len(secs) > 1 else first,
                body="Photosynthesis: CO2 + water + sunlight gives glucose + oxygen. Chlorophyll catches the light.",
                color="green", tags=["photosynthesis"], video={"id": v["id"], "list": "", "title": v["title"]}))
    stroke = lambda pts, c="#1f2937": {"t": "pen", "c": c, "s": 3, "p": [n for x, y in pts for n in (x, y, 0.5)]}
    db.add(Board(user_id=u.id, title="Photosynthesis sketch", book_id=book.id, chapter=chno, paper="grid",
                 pages=[{"strokes": [stroke([(200, 520), (260, 360), (420, 300), (560, 360), (480, 480), (200, 520)], "#2e7d32"),
                                     stroke([(90, 120), (130, 160), (170, 120), (130, 80), (90, 120)], "#e0a800"),
                                     stroke([(160, 160), (300, 330)], "#e0a800")]}],
                 video={"id": v["id"], "list": "", "title": v["title"]}))


def _earlier_results(db, mates, book: Book, ch: dict | None):
    """Classmates' finished tests on the demo chapter, so the teacher's class view has results before the demo student's appears."""
    if not ch:
        return
    qs = [q.id for q in db.query(ChapterQuestion).filter(ChapterQuestion.book_id == book.id, ChapterQuestion.chapter == ch["number"],
                                                         ChapterQuestion.status == "approved", ChapterQuestion.fixed_set == "demo")
          .order_by(ChapterQuestion.fixed_order)]
    if not qs:
        return
    for i, (m, score) in enumerate(mates):
        if db.query(ChapterAttempt).filter(ChapterAttempt.user_id == m.id).first():
            continue
        at = datetime.utcnow() - timedelta(days=2 + i)
        db.add(ChapterAttempt(user_id=m.id, book_id=book.id, chapter=ch["number"], level="quick", question_ids=qs, total=len(qs), score=min(score, len(qs)),
                              wrong=qs[min(score, len(qs)):], answers={}, seconds=90 + 20 * i, started_at=at, finished_at=at + timedelta(minutes=2)))
    db.add_all([StudentProgress(user_id=m.id, book_id=book.id, percent=20 + 15 * i, minutes=25 + 10 * i, last_read=datetime.utcnow() - timedelta(days=i + 1),
                                sections=[], position={}) for i, (m, _) in enumerate(mates)
                if not db.query(StudentProgress).filter_by(user_id=m.id, book_id=book.id).first()])


def _universe(db):
    """Journeys need a published star map. A real install already has one; an empty one gets the starter registry."""
    from . import universe as U
    try:
        if U.current_version(db) == 0:
            from .universe_seed import load_starter
            from .universe_demo import DEMO_RULES
            if not db.get(Setting, "universe"):
                db.add(Setting(key="universe", value=DEMO_RULES)); db.flush()
            load_starter(db)
            U.publish(db, by="EduVerse starter registry", note="Starter registry for the demo")
    except Exception:
        db.rollback()
    try:   # the Transformer paper's stars (Data and AI), once
        from .universe_seed import load_paper_topics
        if load_paper_topics(db):
            U.publish(db, by="EduVerse curated", note="Data and AI: Attention Is All You Need")
    except Exception as e:
        db.rollback(); print(f"[EV DEMO] could not add the Transformer stars: {e}", flush=True)


# ---------------------------------------------------------------- reset
def demo_user_ids(db: Session) -> list[int]:
    s = school(db)
    q = db.query(User.id).filter(User.email.in_([REVIEWER]))
    ids = {i for (i,) in q}
    if s:
        ids |= {i for (i,) in db.query(User.id).filter(User.school_id == s.id)}
    return sorted(ids)


def reset_demo(db: Session) -> dict:
    """Delete everything the demo people made since the seed (and their earlier tries), then seed again."""
    import time
    t0 = time.time()
    ids = demo_user_ids(db)
    gone = 0
    if ids:
        tables = {t.name: t for t in Base.metadata.sorted_tables}
        # rows to delete, per table: first anything owned by a demo user, then anything pointing at those rows
        doomed: dict[str, set] = {}
        for t in tables.values():
            if t.name in KEEP or "user_id" not in t.c or len(t.primary_key.columns) != 1:
                continue
            pk = list(t.primary_key.columns)[0]
            doomed[t.name] = {r for (r,) in db.execute(select(pk).where(t.c.user_id.in_(ids)))}
        changed = True
        while changed:
            changed = False
            for t in tables.values():
                if t.name in KEEP or len(t.primary_key.columns) != 1:
                    continue
                pk = list(t.primary_key.columns)[0]
                for fk in t.foreign_keys:
                    parent = fk.column.table.name
                    if doomed.get(parent) and fk.column.primary_key:
                        more = {r for (r,) in db.execute(select(pk).where(fk.parent.in_(doomed[parent])))} - doomed.setdefault(t.name, set())
                        if more:
                            doomed[t.name] |= more; changed = True
        for t in reversed(Base.metadata.sorted_tables):
            if t.name in KEEP:
                continue
            if "user_id" in t.c and len(t.primary_key.columns) != 1:
                gone += db.execute(delete(t).where(t.c.user_id.in_(ids))).rowcount or 0
            elif doomed.get(t.name):
                pk = list(t.primary_key.columns)[0]
                gone += db.execute(delete(t).where(pk.in_(doomed[t.name]))).rowcount or 0
        for u in db.query(User).filter(User.id.in_(ids)):
            u.profile = {}
            u.token_version = u.token_version or 0
    db.commit()
    out = seed_demo(db)
    return {"deleted": gone, **out, "seconds": round(time.time() - t0, 2)}

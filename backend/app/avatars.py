"""Student avatars: which pictures exist, which a student has earned, and which one they show.

The pictures themselves live in frontend/src/avatars.jsx. This module holds only the ids and how each is unlocked,
because the progress that earns them is on the server already, and a second copy of that logic on the client
would drift from it. backend/tests/test_avatars.py checks that the two lists name the same ids with the same rules.

Earned is for keeps: once a rule is met it is recorded in User.profile["avatars_earned"], so a broken streak never
takes away a picture a student has chosen. Nothing here is a schema change: profile is a JSON column already.
"""
from .models import ChapterAttempt, StudentProgress, User

FREE = [f"a{n:02d}" for n in range(1, 23)]                       # 22, always available
EARNED = {"e01": "unit", "e02": "unit", "e03": "unit", "e04": "unit",
          "e05": "streak7", "e06": "streak7", "e07": "streak7",
          "e08": "stars3", "e09": "stars3", "e10": "stars3"}    # 10, earned
CATALOGUE = {**{i: None for i in FREE}, **EARNED}

RULES = {                                                         # what the picker says earns them
    "unit": "Finish every topic in a unit",
    "streak7": "Read seven days in a row",
    "stars3": "Get three stars in a unit test",
}


def default_for(user: User) -> str:
    """A student who has never chosen still has a picture: one of the free ones, the same every time, and different
    for different students so a class is not a row of identical faces."""
    return FREE[(user.id or 0) % len(FREE)]


def _chapters_of(db, book_id: int):
    """The chapters of the version a student reads, or [] if it cannot be read. Replaced in tests."""
    from . import content as C
    from .models import Book
    b = db.get(Book, book_id)
    if not b or not C.reader_key(b):
        return []
    try:
        return C.load_ro(b, C.reader_key(b)).get("chapters", [])
    except Exception:
        return []


def _finished_a_unit(db, user: User) -> bool:
    """A unit counts as finished as the learning map counts it: every numbered section opened."""
    for p in db.query(StudentProgress).filter(StudentProgress.user_id == user.id):
        seen = set(p.sections or [])
        for ch in _chapters_of(db, p.book_id):
            secs = [s["id"] for s in ch.get("sections", []) if s.get("number")]
            if secs and all(s in seen for s in secs):
                return True
    return False


def _three_stars(db, user: User) -> bool:
    """A unit test with three stars, as the map gives them (the Daily 5 spans the book and is not a unit's test)."""
    from .routers.student import _test_stars
    return any(_test_stars(a.score, a.total) == 3 for a in db.query(ChapterAttempt).filter(
        ChapterAttempt.user_id == user.id, ChapterAttempt.finished_at.isnot(None), ChapterAttempt.level != "daily"))


def earned(db, user: User) -> set:
    """Rules this student has met, now or before. A newly met rule is recorded in their profile (the caller commits)."""
    from .routers.student import streak_days
    prof = dict(user.profile or {})
    have = set(prof.get("avatars_earned") or [])
    checks = {"unit": lambda: _finished_a_unit(db, user), "streak7": lambda: streak_days(db, user.id) >= 7,
              "stars3": lambda: _three_stars(db, user)}
    new = {rule for rule, met in checks.items() if rule not in have and met()}
    if new:
        prof["avatars_earned"] = sorted(have | new)
        user.profile = prof
    return have | new


def unlocked(db, user: User) -> list[str]:
    rules = earned(db, user)
    return [i for i, rule in CATALOGUE.items() if rule is None or rule in rules]


def current(db, user: User, open_ids=None) -> str:
    """The picture this student shows: their choice if it still exists and is theirs, else their default."""
    chosen = (user.profile or {}).get("avatar")
    ok = open_ids if open_ids is not None else unlocked(db, user)
    return chosen if chosen in CATALOGUE and chosen in ok else default_for(user)

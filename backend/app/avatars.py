"""Student avatars: which pictures exist, which a student has earned, and which one they show.

The pictures themselves live in frontend/src/avatars.jsx. This module holds only the ids and how each is unlocked,
because the progress that earns them is on the server already, and a second copy of that logic on the client
would drift from it. backend/tests/test_avatars.py checks that the two lists name the same ids with the same rules.

Earned is for keeps: once a rule is met it is recorded in User.profile["avatars_earned"], so a broken streak never
takes away a picture a student has chosen. Nothing here is a schema change: profile is a JSON column already.
"""
from .models import ChapterAttempt, StudentProgress, User

FREE = [f"a{n:02d}" for n in range(1, 31)]                       # 30, always available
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


def _closest_unit(db, user: User) -> tuple[int, int]:
    """(sections opened, sections in it) for the unit this student is closest to finishing, counted as the learning
    map counts it: numbered sections only. (0, 0) when they have opened no book yet."""
    best = (0, 0)
    for p in db.query(StudentProgress).filter(StudentProgress.user_id == user.id):
        seen = set(p.sections or [])
        for ch in _chapters_of(db, p.book_id):
            secs = [s["id"] for s in ch.get("sections", []) if s.get("number")]
            if not secs:
                continue
            done = sum(s in seen for s in secs)
            # the largest share done; between equal shares, the one with fewer sections left
            if not best[1] or (done / len(secs), done - len(secs)) > (best[0] / best[1], best[0] - best[1]):
                best = (done, len(secs))
    return best


def _best_stars(db, user: User) -> int:
    """The most stars any unit test has given this student, as the map gives them (the Daily 5 spans the book and is
    not a unit's test)."""
    from .routers.student import _test_stars
    return max((_test_stars(a.score, a.total) for a in db.query(ChapterAttempt).filter(
        ChapterAttempt.user_id == user.id, ChapterAttempt.finished_at.isnot(None), ChapterAttempt.level != "daily")), default=0)


def progress(db, user: User) -> dict:
    """Where this student stands on each rule: {rule: {value, target, kind}}. kind "count" reads "1 of 7"; kind
    "best" is a high-water mark ("best so far 2"). A unit's target is that unit's own number of sections."""
    from .routers.student import streak_days
    done, total = _closest_unit(db, user)
    return {"unit": {"value": done, "target": total, "kind": "count"},
            "streak7": {"value": streak_days(db, user.id), "target": 7, "kind": "count"},
            "stars3": {"value": _best_stars(db, user), "target": 3, "kind": "best"}}


def earned(db, user: User, now: dict | None = None) -> set:
    """Rules this student has met, now or before. A newly met rule is recorded in their profile (the caller commits).
    now: progress() already worked out, to save working it out twice."""
    prof = dict(user.profile or {})
    have = set(prof.get("avatars_earned") or [])
    now = now or progress(db, user)
    met = lambda r: now[r]["target"] > 0 and now[r]["value"] >= now[r]["target"]
    new = {rule for rule in RULES if rule not in have and met(rule)}
    if new:
        prof["avatars_earned"] = sorted(have | new)
        user.profile = prof
    return have | new


def unlocked(db, user: User, rules: set | None = None) -> list[str]:
    rules = earned(db, user) if rules is None else rules
    return [i for i, rule in CATALOGUE.items() if rule is None or rule in rules]


def current(db, user: User, open_ids=None) -> str:
    """The picture this student shows: their choice if it still exists and is theirs, else their default."""
    chosen = (user.profile or {}).get("avatar")
    if chosen and chosen.startswith("p-"):           # their own avatar, drawn from their photo (portrait.py)
        from .portrait import avatar_id
        return chosen if chosen == avatar_id(user) else default_for(user)
    ok = open_ids if open_ids is not None else unlocked(db, user)
    return chosen if chosen in CATALOGUE and chosen in ok else default_for(user)

"""The revision schedule (app/study.py): schedule() is its only copy, rate() applies it, and preview() shows the four
outcomes on each card before a grade is pressed. The preview must be exactly what rating then does.

Run either way, from the repository root or from backend/:
    python backend/tests/test_schedule_preview.py
    python -m pytest backend/tests/test_schedule_preview.py
"""
import os
import sys
from types import SimpleNamespace

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))   # backend/, so "app" imports

from app import study as S  # noqa: E402


class _NoDB:   # rate() counts the day for the streak; this test only cares where the card goes
    def get(self, *a): return SimpleNamespace(cards=0)
    def add(self, *a): pass


def card(step, reps, lapses=0):
    return SimpleNamespace(step=step, reps=reps, lapses=lapses, status="active", due="", user_id=1)


def test_schedule_numbers_unchanged():
    # (step, reps) -> days for again, hard, good, easy: the values rate() gave before it was split out
    want = {(0, 0): [0, 1, 3, 7], (0, 2): [1, 1, 3, 7], (2, 3): [1, 3, 14, 30], (5, 8): [1, 30, 60, 60]}
    for (step, reps), days in want.items():
        p = S.preview(card(step, reps))
        assert [p[g]["days"] for g in S.GRADES] == days, (step, reps, p)
    assert S.preview(card(4, 5))["good"]["retired"] and S.preview(card(3, 5))["easy"]["retired"]
    assert not S.preview(card(3, 5))["good"]["retired"] and not S.preview(card(5, 8))["hard"]["retired"]


def test_preview_is_what_rate_does():
    for step in range(len(S.STEPS)):
        for reps in (0, 1, 4):
            for g in S.GRADES:
                c = card(step, reps, lapses=2)
                p = S.preview(c)[g]
                S.rate(_NoDB(), c, g)
                assert c.due == S.in_days(p["days"]), (step, reps, g)
                assert (c.status == "done") == p["retired"], (step, reps, g)


if __name__ == "__main__":
    for t in (test_schedule_numbers_unchanged, test_preview_is_what_rate_does):
        t(); print("PASS", t.__name__)

"""Home's "Due today": the due cards grouped by what they are about (routers/study.py, due_groups). A mistake's topic is
after the " · " in its where, a saved explanation's is the first term of its path, a word card's is the word itself,
and notes are one group. The four biggest come first.

Run either way, from the repository root or from backend/:
    python backend/tests/test_due_groups.py
    python -m pytest backend/tests/test_due_groups.py
"""
import os
import sys
from types import SimpleNamespace as Card

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))   # backend/, so "app" imports

from app.routers.study import due_groups  # noqa: E402


def test_groups_by_topic_and_kind():
    cards = ([Card(kind="mistake", where="Chapter test · 2.3 Distance and displacement", front="q", lapses=1)] * 3
             + [Card(kind="mistake", where="Daily 5 · 2.3 Distance and displacement", front="q", lapses=0)]
             + [Card(kind="saved", where="Displacement › vector", front="Displacement", lapses=0)] * 2
             + [Card(kind="word", where="A word you opened often", front="velocity", lapses=0)]
             + [Card(kind="note", where="Your note", front="my note", lapses=0)] * 2
             + [Card(kind="word", where="A word you opened often", front="speed", lapses=0)])
    g = due_groups(cards)
    assert [(x["where"], x["kind"], x["count"]) for x in g] == [
        ("2.3 Distance and displacement", "mistake", 4), ("Displacement", "saved", 2), ("Your notes", "note", 2), ("speed", "word", 1)]
    assert g[0]["lapses"] == 3


def test_nothing_due():
    assert due_groups([]) == []


if __name__ == "__main__":
    for t in (test_groups_by_topic_and_kind, test_nothing_due):
        t(); print("PASS", t.__name__)

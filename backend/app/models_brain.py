"""Second brain tables (personal learning, Jan 2027).

Everything here belongs to one learner and is private to them. It sits beside the Knowledge Universe and does not touch
it: that map is shared and reviewed, this one is whatever the learner is learning, from anywhere.

goal (CTO, CMO) -> skills (a skill shared by two goals is one row) -> ideas (one thing learned, with its source).
Skills are also topics, and topics sit inside each other (AWS, then ECS, then T3 and T4). A topic exists only because the
learner studied something in it or listed it under a goal: nothing ever fills in the rest of a subject.
A skill's level is never stored: it is worked out from what the learner kept, explained and used (brain.levels).
"""
from datetime import datetime
from sqlalchemy import String, Integer, DateTime, ForeignKey, Text, UniqueConstraint, Index
from sqlalchemy.orm import Mapped, mapped_column
from .db import Base


def now():
    return datetime.utcnow()


class BrainKey(Base):
    """A learner's own API key. key_enc is encrypted (hardening.seal) and never leaves the server."""
    __tablename__ = "brain_keys"
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), primary_key=True)
    provider: Mapped[str] = mapped_column(String(20), primary_key=True)     # anthropic | openai
    key_enc: Mapped[str] = mapped_column(Text)
    hint: Mapped[str] = mapped_column(String(8), default="")                # last 4 characters, to recognise it
    model: Mapped[str] = mapped_column(String(80), default="")
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=now)


class BrainPref(Base):
    __tablename__ = "brain_prefs"
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), primary_key=True)
    provider: Mapped[str] = mapped_column(String(20), default="")           # which of their keys Eddy uses
    token_limit: Mapped[int] = mapped_column(Integer, default=500000)       # a month; 0 = no limit


class BrainUsage(Base):
    __tablename__ = "brain_usage"
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), primary_key=True)
    month: Mapped[str] = mapped_column(String(7), primary_key=True)         # 2027-01
    provider: Mapped[str] = mapped_column(String(20), primary_key=True)
    tokens_in: Mapped[int] = mapped_column(Integer, default=0)
    tokens_out: Mapped[int] = mapped_column(Integer, default=0)
    calls: Mapped[int] = mapped_column(Integer, default=0)


class BrainGoal(Base):
    __tablename__ = "brain_goals"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    title: Mapped[str] = mapped_column(String(80))
    why: Mapped[str] = mapped_column(String(300), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now)


class BrainSkill(Base):
    __tablename__ = "brain_skills"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    name: Mapped[str] = mapped_column(String(80))
    parent_id: Mapped[int | None] = mapped_column(ForeignKey("brain_skills.id"), nullable=True)   # the topic it sits inside
    key: Mapped[str] = mapped_column(String(80))                            # normalised name: one row per skill per learner
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now)
    __table_args__ = (UniqueConstraint("user_id", "key"),)


class BrainGoalSkill(Base):
    __tablename__ = "brain_goal_skills"
    goal_id: Mapped[int] = mapped_column(ForeignKey("brain_goals.id"), primary_key=True)
    skill_id: Mapped[int] = mapped_column(ForeignKey("brain_skills.id"), primary_key=True)


class BrainSource(Base):
    """Something saved to learn from: a link, a transcript, pasted text, a note, or a piece of real work."""
    __tablename__ = "brain_sources"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    kind: Mapped[str] = mapped_column(String(10))                           # youtube | reel | link | text | note | work
    title: Mapped[str] = mapped_column(String(200), default="")
    url: Mapped[str] = mapped_column(String(800), default="")
    text: Mapped[str] = mapped_column(Text, default="")                     # transcript or pasted text
    notes: Mapped[str] = mapped_column(Text, default="")                    # what the learner wrote while watching
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now)


class BrainThread(Base):
    """One conversation with Eddy."""
    __tablename__ = "brain_threads"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    title: Mapped[str] = mapped_column(String(120), default="New talk")
    skill_id: Mapped[int | None] = mapped_column(ForeignKey("brain_skills.id"), nullable=True)
    mined_to: Mapped[int] = mapped_column(Integer, default=0)               # last message already looked through for ideas
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=now)


class BrainMessage(Base):
    __tablename__ = "brain_messages"
    id: Mapped[int] = mapped_column(primary_key=True)
    thread_id: Mapped[int] = mapped_column(ForeignKey("brain_threads.id"), index=True)
    who: Mapped[str] = mapped_column(String(6))                             # me | eddy
    text: Mapped[str] = mapped_column(Text)
    at: Mapped[datetime] = mapped_column(DateTime, default=now)


class BrainIdea(Base):
    """One thing learned. Eddy suggests it; it reaches the map only once the learner keeps it."""
    __tablename__ = "brain_ideas"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    skill_id: Mapped[int | None] = mapped_column(ForeignKey("brain_skills.id"), nullable=True, index=True)
    skill_hint: Mapped[str] = mapped_column(String(80), default="")         # a new skill Eddy proposes, made when the idea is kept
    path: Mapped[str] = mapped_column(String(300), default="")              # where Eddy thinks it goes: "AWS > ECS > Launch types"
    unsure: Mapped[int] = mapped_column(Integer, default=0)                 # 1: Eddy could not tell, so the learner decides
    kind: Mapped[str] = mapped_column(String(8), default="note")            # note | work (used in real work)
    text: Mapped[str] = mapped_column(String(500))
    status: Mapped[str] = mapped_column(String(10), default="suggested")    # suggested | kept
    source_id: Mapped[int | None] = mapped_column(ForeignKey("brain_sources.id"), nullable=True)
    thread_id: Mapped[int | None] = mapped_column(ForeignKey("brain_threads.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now)
    __table_args__ = (Index("ix_brain_ideas_user_status", "user_id", "status"),)


class BrainChallenge(Base):
    """A real task on one skill. result: '' until answered, then not_yet | understood | applied."""
    __tablename__ = "brain_challenges"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    skill_id: Mapped[int] = mapped_column(ForeignKey("brain_skills.id"), index=True)
    question: Mapped[str] = mapped_column(Text)
    answer: Mapped[str] = mapped_column(Text, default="")
    result: Mapped[str] = mapped_column(String(12), default="")
    feedback: Mapped[str] = mapped_column(Text, default="")
    push: Mapped[str] = mapped_column(Text, default="")                     # Eddy's next question: where the answer is weak
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now)
    answered_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)


class BrainTeach(Base):
    """Teach-back: the learner explains a topic, Eddy finds what is missing or wrong, asks one follow up, and decides.
    A recap is the short form for a fading star: one question, one answer."""
    __tablename__ = "brain_teach"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    skill_id: Mapped[int] = mapped_column(ForeignKey("brain_skills.id"), index=True)
    mode: Mapped[str] = mapped_column(String(8), default="teach")           # teach | recap
    question: Mapped[str] = mapped_column(Text, default="")                 # the follow up, or the recap question
    first: Mapped[str] = mapped_column(Text, default="")                    # the explanation (teach only)
    second: Mapped[str] = mapped_column(Text, default="")                   # the answer to question
    notes: Mapped[str] = mapped_column(Text, default="")                    # JSON: right, gaps, wrong, feedback
    result: Mapped[str] = mapped_column(String(8), default="")              # '' while open | passed | not_yet
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now)
    ended_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)

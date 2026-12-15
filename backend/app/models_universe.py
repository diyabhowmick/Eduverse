"""Knowledge Universe tables (spec: EduVerse Knowledge Universe, Dec 13 2026).

Two layers. The global graph (galaxies, constellations, stars, moons, links, positions, versions) is shared by every
learner, curated by reviewers and published in numbered versions. The personal layer (one row per star a learner has
touched, plus append-only evidence) is only state, so mastery can always be recomputed from evidence.

Names follow the spec's glossary: domain = galaxy, area = constellation, concept = star (tier major or sub),
item = moon, edge = link. Ids are integers, as everywhere else in EduVerse.
"""
from datetime import datetime
from sqlalchemy import String, Integer, Float, Boolean, DateTime, ForeignKey, JSON, Text, UniqueConstraint, Index
from sqlalchemy.orm import Mapped, mapped_column
from .db import Base


def now():
    return datetime.utcnow()


# ---------------- global graph ----------------
class UDomain(Base):
    """A galaxy. Fixed list, defined by the product (universe_seed.DOMAINS)."""
    __tablename__ = "u_domains"
    id: Mapped[int] = mapped_column(primary_key=True)
    key: Mapped[str] = mapped_column(String(40), unique=True)
    name: Mapped[str] = mapped_column(String(80))
    colour: Mapped[str] = mapped_column(String(9))
    order: Mapped[int] = mapped_column(Integer, default=0)


class UArea(Base):
    """A constellation inside a galaxy. Curated once, extended by reviewers."""
    __tablename__ = "u_areas"
    id: Mapped[int] = mapped_column(primary_key=True)
    domain_id: Mapped[int] = mapped_column(ForeignKey("u_domains.id"), index=True)
    key: Mapped[str] = mapped_column(String(60), unique=True)
    name: Mapped[str] = mapped_column(String(80))
    order: Mapped[int] = mapped_column(Integer, default=0)
    hints: Mapped[list] = mapped_column(JSON, default=list)        # words that place a concept here when no model is used


class UConcept(Base):
    """A star: one canonical concept shared across books, boards and classes."""
    __tablename__ = "u_concepts"
    id: Mapped[int] = mapped_column(primary_key=True)
    area_id: Mapped[int] = mapped_column(ForeignKey("u_areas.id"), index=True)
    name: Mapped[str] = mapped_column(String(160))
    slug: Mapped[str] = mapped_column(String(180), unique=True)
    tier: Mapped[str] = mapped_column(String(8), default="sub")             # major | sub
    score: Mapped[float] = mapped_column(Float, default=0)
    signals: Mapped[dict] = mapped_column(JSON, default=dict)               # R C A E G and why
    status: Mapped[str] = mapped_column(String(10), default="draft", index=True)   # draft | approved | rejected | retired
    core: Mapped[bool] = mapped_column(Boolean, default=False)              # a reviewer marked it a chapter's core concept
    summary: Mapped[str] = mapped_column(Text, default="")
    est_minutes: Mapped[int] = mapped_column(Integer, default=10)
    checks: Mapped[int] = mapped_column(Integer, default=0)                 # approved check questions that test it
    origin: Mapped[str] = mapped_column(String(12), default="book")         # book | llm | curated | reviewer
    note: Mapped[str] = mapped_column(Text, default="")                     # reviewer note (curated concepts need one)
    merged_into: Mapped[int | None] = mapped_column(Integer, nullable=True) # redirect after a merge or retire
    graph_version: Mapped[int] = mapped_column(Integer, default=0)          # 0 until a version publishes it
    changed: Mapped[bool] = mapped_column(Boolean, default=True)            # an edit waiting for the next publish
    reviewed_by: Mapped[str] = mapped_column(String(160), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now)


class UAlias(Base):
    __tablename__ = "u_aliases"
    id: Mapped[int] = mapped_column(primary_key=True)
    concept_id: Mapped[int] = mapped_column(ForeignKey("u_concepts.id"), index=True)
    alias: Mapped[str] = mapped_column(String(160))
    key: Mapped[str] = mapped_column(String(160), index=True)              # normalised, for matching
    lang: Mapped[str] = mapped_column(String(10), default="en")
    __table_args__ = (UniqueConstraint("concept_id", "key"),)


class UItem(Base):
    """A moon: a definition, formula, term, example, fact, figure, question or video that belongs to one star."""
    __tablename__ = "u_items"
    id: Mapped[int] = mapped_column(primary_key=True)
    concept_id: Mapped[int] = mapped_column(ForeignKey("u_concepts.id"), index=True)
    kind: Mapped[str] = mapped_column(String(12))
    body: Mapped[str] = mapped_column(Text)
    source_ref: Mapped[dict] = mapped_column(JSON, default=dict)          # {book_id, chapter, section, page, block}
    status: Mapped[str] = mapped_column(String(10), default="draft")


class UOccurrence(Base):
    """Where a concept is taught: links a star to the book page."""
    __tablename__ = "u_occurrences"
    id: Mapped[int] = mapped_column(primary_key=True)
    concept_id: Mapped[int] = mapped_column(ForeignKey("u_concepts.id"), index=True)
    book_id: Mapped[int] = mapped_column(ForeignKey("books.id"), index=True)
    chapter: Mapped[int] = mapped_column(Integer, default=0)
    section: Mapped[str] = mapped_column(String(80), default="")
    section_title: Mapped[str] = mapped_column(String(200), default="")
    page_from: Mapped[int] = mapped_column(Integer, default=0)
    page_to: Mapped[int] = mapped_column(Integer, default=0)
    board: Mapped[str] = mapped_column(String(80), default="")
    grade: Mapped[str] = mapped_column(String(20), default="")
    medium: Mapped[str] = mapped_column(String(40), default="")
    depth: Mapped[str] = mapped_column(String(10), default="core")         # intro | core | revisit
    __table_args__ = (UniqueConstraint("concept_id", "book_id", "section"), Index("ix_uocc_book_section", "book_id", "section"))


EDGE_TYPES = ("prereq", "builds_on", "applies_in", "part_of", "related", "contrasts")


class UEdge(Base):
    """A typed link between two stars. Nothing proposed by a model or a learner reaches the map unapproved."""
    __tablename__ = "u_edges"
    id: Mapped[int] = mapped_column(primary_key=True)
    src_id: Mapped[int] = mapped_column(ForeignKey("u_concepts.id"), index=True)
    dst_id: Mapped[int] = mapped_column(ForeignKey("u_concepts.id"), index=True)
    type: Mapped[str] = mapped_column(String(12))
    weight: Mapped[float] = mapped_column(Float, default=0.5)
    origin: Mapped[str] = mapped_column(String(10), default="book")         # book | reviewer | llm | learner | curated
    reason: Mapped[str] = mapped_column(Text, default="")
    confidence: Mapped[float] = mapped_column(Float, default=1.0)
    status: Mapped[str] = mapped_column(String(10), default="draft", index=True)   # draft | approved | rejected
    graph_version: Mapped[int] = mapped_column(Integer, default=0)
    changed: Mapped[bool] = mapped_column(Boolean, default=True)
    __table_args__ = (UniqueConstraint("src_id", "dst_id", "type"),)


class ULayout(Base):
    """A star's position. Written once when it is first published, then pinned: no learner's map ever jumps."""
    __tablename__ = "u_layout"
    concept_id: Mapped[int] = mapped_column(ForeignKey("u_concepts.id"), primary_key=True)
    x: Mapped[float] = mapped_column(Float)
    y: Mapped[float] = mapped_column(Float)
    z: Mapped[float] = mapped_column(Float, default=0)
    graph_version: Mapped[int] = mapped_column(Integer)


class UVersion(Base):
    """One published version of the global graph."""
    __tablename__ = "u_versions"
    id: Mapped[int] = mapped_column(primary_key=True)                      # the version number
    published_at: Mapped[datetime] = mapped_column(DateTime, default=now)
    by: Mapped[str] = mapped_column(String(160), default="")
    note: Mapped[str] = mapped_column(Text, default="")
    counts: Mapped[dict] = mapped_column(JSON, default=dict)


class URun(Base):
    """One content pipeline run over a book: draft stars, moons and links for a reviewer."""
    __tablename__ = "u_runs"
    id: Mapped[int] = mapped_column(primary_key=True)
    book_id: Mapped[int] = mapped_column(ForeignKey("books.id"), index=True)
    status: Mapped[str] = mapped_column(String(10), default="running")      # running | done | failed
    mode: Mapped[str] = mapped_column(String(8), default="rules")           # llm | rules
    progress: Mapped[str] = mapped_column(String(200), default="")
    stats: Mapped[dict] = mapped_column(JSON, default=dict)
    flags: Mapped[list] = mapped_column(JSON, default=list)                 # density budget and quality notes, per chapter
    error: Mapped[str] = mapped_column(Text, default="")
    by: Mapped[str] = mapped_column(String(160), default="")
    started_at: Mapped[datetime] = mapped_column(DateTime, default=now)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)


# ---------------- personal layer ----------------
SEEN, LEARNING, UNDERSTOOD, STRONG, FADING = 0, 1, 2, 3, 4


class ULearnerConcept(Base):
    """One row per star a learner has touched. Unseen stars have no row."""
    __tablename__ = "u_learner_concepts"
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), primary_key=True)
    concept_id: Mapped[int] = mapped_column(ForeignKey("u_concepts.id"), primary_key=True)
    state: Mapped[int] = mapped_column(Integer, default=SEEN)
    mastery: Mapped[float] = mapped_column(Float, default=0)
    stability_days: Mapped[float] = mapped_column(Float, default=3.0)
    assessed: Mapped[bool] = mapped_column(Boolean, default=False)         # at least one assessment evidence
    reviews: Mapped[int] = mapped_column(Integer, default=0)               # spaced reviews passed
    first_lit_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    last_evidence_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    last_assess_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    review_due_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    source: Mapped[str] = mapped_column(String(10), default="book")


class UEvidence(Base):
    """Append only. Mastery is always recomputable from these rows."""
    __tablename__ = "u_evidence"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    concept_id: Mapped[int] = mapped_column(ForeignKey("u_concepts.id"))
    kind: Mapped[str] = mapped_column(String(20))
    score: Mapped[float | None] = mapped_column(Float, nullable=True)
    weight: Mapped[float] = mapped_column(Float)
    at: Mapped[datetime] = mapped_column(DateTime, default=now)
    context: Mapped[dict] = mapped_column(JSON, default=dict)
    __table_args__ = (Index("ix_uev_user_concept_at", "user_id", "concept_id", "at"),)


class UStarNote(Base):
    """A learner's own note or video on a star (spec: note, kind text | video_ref, with a transcript). Private."""
    __tablename__ = "u_star_notes"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    concept_id: Mapped[int] = mapped_column(ForeignKey("u_concepts.id"), index=True)
    kind: Mapped[str] = mapped_column(String(8), default="text")          # text | video
    body: Mapped[str] = mapped_column(Text, default="")
    url: Mapped[str] = mapped_column(String(500), default="")
    title: Mapped[str] = mapped_column(String(200), default="")
    transcript: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=now)

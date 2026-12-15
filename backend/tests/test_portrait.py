"""Avatar from a photo: once per student, photo never kept, a failed drawing does not spend the try."""
import io, os, sys
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import pytest
from PIL import Image
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool
from app.models import Base, User, School
from app import portrait as P, storage, avatars as A


def photo(w=640, h=800, fmt="JPEG"):
    im = Image.new("RGB", (w, h), (200, 160, 130)); b = io.BytesIO(); im.save(b, fmt); return b.getvalue()


@pytest.fixture
def env(tmp_path, monkeypatch):
    monkeypatch.setenv("EDUVERSE_PORTRAIT_MOCK", "1")
    store = storage.LocalStorage(tmp_path)
    monkeypatch.setattr(storage, "get_storage", lambda: store)
    e = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    Base.metadata.create_all(e)
    db = sessionmaker(bind=e, autoflush=False, expire_on_commit=False)()
    u = User(id=7, email="s@x", name="S", password_hash="-", role="student"); db.add(u); db.commit()
    return db, u, tmp_path


def test_once_only_and_it_becomes_the_avatar(env):
    db, u, root = env
    out = P.make(db, u, photo(), adult=True)
    assert out["used"] and out["avatar"].startswith("p-") and out["mock"]
    assert A.current(db, u) == out["avatar"]
    files = [p for p in root.rglob("*") if p.is_file()]
    assert len(files) == 1 and files[0].suffix == ".webp"            # only the drawing; the photo was never written
    assert Image.open(files[0]).size == (256, 256)
    with pytest.raises(P.PortraitError) as e:
        P.make(db, u, photo(), adult=True)
    assert e.value.status == 409


def test_a_failed_drawing_does_not_spend_the_try(env, monkeypatch):
    db, u, _ = env
    def boom(*a, **k): raise P.PortraitError("The image service did not answer. Try again; your one try is not used", 502)
    monkeypatch.setattr(P, "_call", boom)
    with pytest.raises(P.PortraitError):
        P.make(db, u, photo(), adult=True)
    assert not P.state(u)["used"] and not P.state(u)["busy_since"]


@pytest.mark.parametrize("data,words", [(b"not an image", "not a photo"), (photo(100, 100), "too small"), (b"", "Choose a photo")])
def test_bad_photos_are_refused_before_any_call(env, data, words):
    db, u, _ = env
    with pytest.raises(P.PortraitError) as e:
        P.make(db, u, data, adult=True)
    assert words in str(e.value) and not P.state(u)["used"]


def test_delete_keeps_the_try_spent_and_an_admin_can_allow_one_more(env):
    db, u, root = env
    P.make(db, u, photo(), adult=True)
    P.remove(db, u)
    assert not [p for p in root.rglob("*") if p.is_file()]
    assert P.state(u)["used"] and A.current(db, u) == A.default_for(u)
    P.allow_again(db, u)
    assert P.make(db, u, photo(fmt="PNG"), adult=True)["used"] and P.state(u)["tries"] == 2


def test_another_students_drawing_cannot_be_chosen(env):
    db, u, _ = env
    P.make(db, u, photo(), adult=True)
    other = User(id=8, email="o@x", name="O", password_hash="-", role="student", profile={"avatar": P.avatar_id(u)})
    db.add(other); db.commit()
    assert A.current(db, other) == A.default_for(other)


def test_a_learner_without_a_school_must_confirm_they_are_an_adult(env):
    db, u, _ = env
    assert P.status(db, u)["confirm"] == "adult"
    with pytest.raises(P.PortraitError) as e:
        P.make(db, u, photo())
    assert e.value.status == 403 and not P.state(u)["used"]


def test_a_school_student_needs_the_switch_on_and_a_parents_consent(env):
    db, _, _ = env
    sch = School(id=1, name="S", board="TN"); db.add(sch)
    kid = User(id=20, email="k@x", name="K", password_hash="-", role="student", school_id=1); db.add(kid); db.commit()
    st = P.status(db, kid)
    assert not st["available"] and "not turned on" in st["why"]
    sch.rules = {"photo_avatars": {"enabled": True}}; db.commit()
    st = P.status(db, kid)
    assert not st["available"] and "parent" in st["why"]
    with pytest.raises(P.PortraitError):
        P.make(db, kid, photo(), adult=True)            # saying "adult" does not replace a parent's consent
    P.set_consent(kid, True, "admin@school"); db.commit()
    assert P.status(db, kid)["available"] and P.status(db, kid)["confirm"] is None
    assert P.make(db, kid, photo())["used"]
    P.set_consent(kid, False, "admin@school"); P.remove(db, kid)
    assert not P.state(kid)["token"] and not P.status(db, kid)["available"]

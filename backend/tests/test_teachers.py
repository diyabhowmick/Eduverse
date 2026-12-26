"""A school admin's teachers (routers/school.py, the teachers group) and linking them to classes (PUT /classes/{cid}).
Real app over HTTP, throwaway in-memory database.

Run either way, from the repository root or from backend/:
    python backend/tests/test_teachers.py
    python -m pytest backend/tests/test_teachers.py
"""
import os
import sys
from datetime import date

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))   # backend/, so "app" imports

from fastapi.testclient import TestClient                  # noqa: E402
from sqlalchemy import create_engine                       # noqa: E402
from sqlalchemy.orm import sessionmaker                    # noqa: E402
from sqlalchemy.pool import StaticPool                     # noqa: E402

from app.db import get_db                                  # noqa: E402
from app.main import app                                   # noqa: E402
from app.models import Assignment, AuditLog, Base, Book, ClassRoom, School, User   # noqa: E402
from app.security import current_user, check_pw            # noqa: E402


class World:
    def __init__(self):
        engine = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
        Base.metadata.create_all(engine)
        self.db = db = sessionmaker(bind=engine)()
        self.school = School(name="Here", board="TN"); self.away = School(name="Elsewhere", board="TN")
        db.add_all([self.school, self.away]); db.flush()
        self.admin = User(email="a@x", name="Admin", password_hash="-", role="admin", school_id=self.school.id)
        self.their_teacher = User(email="far@x", name="Far Away", password_hash="-", role="teacher", school_id=self.away.id)
        db.add_all([self.admin, self.their_teacher]); db.flush()
        self.klass = ClassRoom(school_id=self.school.id, grade="8", section="A", class_teacher="Lakshmi Iyer")
        self.klass2 = ClassRoom(school_id=self.school.id, grade="9", section="B")
        db.add_all([self.klass, self.klass2]); db.commit()
        self.me = self.admin
        app.dependency_overrides[get_db] = lambda: self.db
        app.dependency_overrides[current_user] = lambda: self.me
        self.http = TestClient(app)

    def close(self):
        app.dependency_overrides.clear()

    def add(self, name="Meena Raj", email="  Meena@School.Example ", phone="98400"):
        return self.http.post("/api/school/teachers", json={"name": name, "email": email, "phone": phone})

    def put_class(self, c, **kw):
        return self.http.put(f"/api/school/classes/{c.id}", json={"grade": c.grade, "section": c.section, **kw})

    def classes(self):
        return {c["id"]: c for c in self.http.get("/api/school/classes").json()}


def world(fn):
    def run():
        w = World()
        try:
            fn(w)
        finally:
            w.close()
    run.__name__ = fn.__name__
    return run


@world
def test_create_a_teacher_once_with_a_temporary_password(w):
    r = w.add(); assert r.status_code == 200, r.text
    t = r.json()
    assert (t["name"], t["email"], t["phone"], t["status"], t["classes"]) == ("Meena Raj", "meena@school.example", "98400", "active", 0)
    u = w.db.get(User, t["id"])
    assert (u.role, u.school_id) == ("teacher", w.school.id)
    assert check_pw(t["temp_password"], u.password_hash) and len(t["temp_password"]) >= 12
    assert w.db.query(AuditLog).filter(AuditLog.action == "teacher.create").count() == 1
    assert w.add(email="MEENA@school.example").status_code == 409                   # the same email, however typed
    assert "temp_password" not in w.http.get("/api/school/teachers").json()[0]      # shown once, at creation only


@world
def test_the_list_is_this_schools_teachers_with_their_class_counts(w):
    t = w.add().json()
    w.klass.teacher_id = t["id"]; w.klass2.teacher_id = t["id"]; w.db.commit()
    rows = w.http.get("/api/school/teachers").json()
    assert [(r["name"], r["classes"], r["class_names"]) for r in rows] == [("Meena Raj", 2, ["Class 8 A", "Class 9 B"])]


@world
def test_another_schools_teacher_is_404_everywhere(w):
    tid = w.their_teacher.id
    assert w.http.patch(f"/api/school/teachers/{tid}", json={"status": "suspended"}).status_code == 404
    assert w.http.post(f"/api/school/teachers/{tid}/reset-password").status_code == 404
    assert w.http.delete(f"/api/school/teachers/{tid}").status_code == 404
    assert w.db.get(User, tid).status == "active"
    student = User(email="s@x", name="Stu", password_hash="-", role="student", school_id=w.school.id); w.db.add(student); w.db.commit()
    assert w.http.patch(f"/api/school/teachers/{student.id}", json={"status": "suspended"}).status_code == 404   # not a teacher


@world
def test_suspend_reactivate_and_reset(w):
    t = w.add().json()
    assert w.http.patch(f"/api/school/teachers/{t['id']}", json={"status": "suspended"}).json()["status"] == "suspended"
    assert w.http.patch(f"/api/school/teachers/{t['id']}", json={"status": "gone"}).status_code == 422
    assert w.http.patch(f"/api/school/teachers/{t['id']}", json={"status": "active"}).json()["status"] == "active"
    u = w.db.get(User, t["id"]); before = u.token_version
    r = w.http.post(f"/api/school/teachers/{t['id']}/reset-password").json()
    w.db.refresh(u)
    assert r["email"] == "meena@school.example" and check_pw(r["temp_password"], u.password_hash)
    assert u.token_version == before + 1                                            # every session ended


@world
def test_delete_waits_until_the_classes_are_reassigned(w):
    t = w.add().json()
    w.klass.teacher_id = t["id"]; w.klass2.teacher_id = t["id"]; w.db.commit()
    b = Book(title="Science 8", subject="Science", board="TN", grade="8"); w.db.add(b); w.db.flush()
    w.db.add(Assignment(class_id=w.klass.id, book_id=b.id, chapter=1, kind="read", due_on=date.today(), created_by=t["id"]))
    w.db.commit()
    r = w.http.delete(f"/api/school/teachers/{t['id']}")
    assert r.status_code == 409 and r.json()["detail"] == "This teacher has 2 classes. Reassign them first.", r.text
    w.put_class(w.klass, teacher_id=None); w.put_class(w.klass2, teacher_id=None)
    assert w.http.delete(f"/api/school/teachers/{t['id']}").status_code == 200
    assert w.db.get(User, t["id"]) is None
    assert w.db.query(Assignment).one().created_by == w.admin.id                    # the class keeps its assignment


@world
def test_a_class_is_linked_to_a_teacher_of_the_same_school_only(w):
    t = w.add().json()
    assert w.put_class(w.klass, teacher_id=t["id"]).status_code == 200
    assert w.db.get(ClassRoom, w.klass.id).teacher_id == t["id"]
    assert w.put_class(w.klass, teacher_id=w.their_teacher.id).status_code == 422   # another school's teacher
    assert w.put_class(w.klass, teacher_id=w.admin.id).status_code == 422           # not a teacher
    assert w.put_class(w.klass).status_code == 200                                  # teacher_id left out: unchanged
    assert w.db.get(ClassRoom, w.klass.id).teacher_id == t["id"]
    assert w.put_class(w.klass, teacher_id=None).status_code == 200                 # null: unlinked
    assert w.db.get(ClassRoom, w.klass.id).teacher_id is None


@world
def test_who_teaches_a_class_the_linked_name_first_and_the_old_text_kept_read_only(w):
    assert w.classes()[w.klass.id]["teacher"] == "Lakshmi Iyer"                      # nothing linked: the old text
    t = w.add(name="Meena Raj").json()
    w.put_class(w.klass, teacher_id=t["id"], class_teacher="Typed Over")
    c = w.classes()[w.klass.id]
    assert (c["teacher"], c["teacher_id"], c["class_teacher"]) == ("Meena Raj", t["id"], "Lakshmi Iyer")   # text untouched
    assert w.classes()[w.klass2.id]["teacher"] == ""


if __name__ == "__main__":
    tests = [v for k, v in dict(globals()).items() if k.startswith("test_")]
    for t in tests:
        t(); print("ok ", t.__name__)
    print(f"{len(tests)} passed")

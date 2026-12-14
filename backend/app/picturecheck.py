"""Pictures to check (v61): split, cut off or broken pictures, found before a student meets them.

For every figure in a book under review it looks at the picture file itself and, where M1 recorded it
(figure_places.json from the book's latest M1 run), at where the picture sat on the printed page:

  missing      the picture file is not in storage
  unreadable   the file is there but does not open as a picture
  blank        the picture is one flat colour
  tiny         smaller than 48 pixels on a side
  thin         a sliver, six times longer than it is wide: usually one strip of a picture that was cut up
  edge         it runs to the edge of the printed page, so part of it may be on the next or previous page
  joined       M1 joined it from two pages; check that it really is one picture
  touching     the next picture on the same page touches it: two pieces of one picture?
  one_caption  it has no caption and the picture right after it has one: two pieces under one caption?

A reviewer clears an item with "Looks right" (kept in book.json, book.pictures_ok), joins the two pieces, re-crops,
or deletes the picture. What it learns about each picture file is cached by file name (names are content hashes, so a
file never changes under its name)."""
import io
import json
import threading

KINDS = {
    "missing": "The picture file is missing, so students would see an empty box",
    "unreadable": "The picture file is damaged and does not open",
    "blank": "The picture is one flat colour, with nothing on it",
    "tiny": "The picture is very small",
    "thin": "A thin strip: often one piece of a picture that was cut up",
    "edge": "It runs to the edge of the printed page: part of it may be on the next or previous page",
    "joined": "Joined from two pages when the book was read: check it is one picture",
    "touching": "The next picture on this page touches it: two pieces of one picture?",
    "one_caption": "No caption of its own, and the picture right after it has one: two pieces of one figure?",
}
SERIOUS = {"missing", "unreadable", "blank"}


def _store():
    from .storage import get_storage
    return get_storage()


def places_for(book) -> dict:
    """{image hash: {page, bbox, page_w, page_h, flags}} from the book's latest finished M1 run, or {}."""
    from .db import SessionLocal
    from .models import Job
    db = SessionLocal()
    try:
        j = (db.query(Job).filter(Job.book_id == book.id, Job.status == "done", Job.extras_key != "")
             .order_by(Job.id.desc()).first())
        if not j:
            return {}
        try:
            return json.loads(_store().get(f"{j.extras_key}/figure_places.json"))
        except Exception:
            return {}
    finally:
        db.close()


def _hash_of(image: str) -> str:
    name = (image or "").rsplit("/", 1)[-1].rsplit(".", 1)[0]
    return name.rsplit("_", 1)[-1]          # images/<hash>.png, or a reviewer crop images/crop_p3_<hash>.png


def look(data: bytes | None) -> dict:
    """What can be told from the file alone."""
    if data is None:
        return {"missing": True}
    try:
        from PIL import Image
        im = Image.open(io.BytesIO(data)); im.load()
        w, h = im.size
        lo, hi = im.convert("L").getextrema()
        return {"w": w, "h": h, "flat": hi - lo < 8}
    except Exception:
        return {"unreadable": True}


def _figures(data):
    """(chapter, parent list, index, block) for every figure, in reading order."""
    for ch in data["chapters"]:
        def walk(lst):
            for i, b in enumerate(lst):
                if b.get("type") == "box":
                    yield from walk(b.get("children") or [])
                elif b.get("type") == "figure":
                    yield ch, lst, i, b
        yield from walk(ch["blocks"])


def place_of(blk, places) -> dict | None:
    """Where this picture sits on its page: the reviewer's own crop box first, else M1's record. Fractions of the page."""
    c = blk.get("crop")
    if c and c.get("box"):
        return {"page": c["page"], "box": c["box"], "flags": []}
    p = places.get(_hash_of(blk.get("image")))
    if not p or not p.get("page_w") or not p.get("page_h"):
        return None
    x0, y0, x1, y1 = p["bbox"]
    return {"page": p["page"], "box": [x0 / p["page_w"], y0 / p["page_h"], x1 / p["page_w"], y1 / p["page_h"]], "flags": p.get("flags") or []}


def _gap(a, b):
    dx = max(0.0, max(a[0], b[0]) - min(a[2], b[2]))
    dy = max(0.0, max(a[1], b[1]) - min(a[3], b[3]))
    return max(dx, dy)


def check(book, data: dict, places: dict | None = None, read=None) -> list:
    """The pictures a reviewer should look at, in reading order."""
    store = _store()
    key = book.content_key
    cache_key = f"{key}/picture_files.json"
    try:
        cache = json.loads(store.get(cache_key))
    except Exception:
        cache = {}
    if read is None:
        def read(rel):
            try:
                return store.get(f"{key}/{rel}")
            except Exception:
                return None
    places = places_for(book) if places is None else places
    ok = set((data.get("book") or {}).get("pictures_ok") or [])
    figs = list(_figures(data))
    fresh = False
    out = []
    for n, (ch, lst, i, blk) in enumerate(figs):
        img = blk.get("image") or ""
        info = cache.get(img)
        if info is None:
            info = look(read(img) if img else None)
            if not info.get("missing"):           # a missing file may still arrive; do not remember it as missing
                cache[img] = info; fresh = True
        kinds, partner = [], None
        if info.get("missing"): kinds.append("missing")
        elif info.get("unreadable"): kinds.append("unreadable")
        else:
            if info.get("flat"): kinds.append("blank")
            w, h = info.get("w", 0), info.get("h", 0)
            if min(w, h) < 48: kinds.append("tiny")
            elif max(w, h) >= 6 * max(1, min(w, h)): kinds.append("thin")
        pl = place_of(blk, places)
        if pl:
            x0, y0, x1, y1 = pl["box"]
            if min(x0, y0, 1 - x1, 1 - y1) <= 0.012: kinds.append("edge")
            if "figure_joined_across_pages" in pl["flags"]: kinds.append("joined")
        nxt = figs[n + 1] if n + 1 < len(figs) else None
        if nxt and nxt[3].get("page") == blk.get("page"):
            other = nxt[3]
            pn = place_of(other, places)
            adjacent = nxt[1] is lst and nxt[2] == i + 1          # nothing printed between them
            if pl and pn and _gap(pl["box"], pn["box"]) <= 0.02:
                kinds.append("touching"); partner = other
            elif adjacent and not (blk.get("caption") or "").strip() and (other.get("caption") or "").strip():
                kinds.append("one_caption"); partner = other
        if not kinds or (blk["id"] in ok and not (set(kinds) & SERIOUS)):
            continue
        out.append({"id": blk["id"], "page": blk.get("page"), "chapter": ch["number"], "chapter_title": ch.get("title"),
                    "image": img, "caption": blk.get("caption") or "", "kinds": kinds, "why": [KINDS[k] for k in kinds],
                    "serious": bool(set(kinds) & SERIOUS),
                    "partner": {"id": partner["id"], "image": partner.get("image"), "page": partner.get("page")} if partner else None,
                    "next": ({"id": nxt[3]["id"], "image": nxt[3].get("image"), "page": nxt[3].get("page")} if nxt else None),
                    "box": pl["box"] if pl else None})
    if fresh:
        try:
            store.put(cache_key, json.dumps(cache).encode())
        except Exception:
            pass
    return out


def sweep(session_factory) -> None:
    """At startup: look at the picture files of every book once, so the review list opens fast and broken files are
    known before anyone opens the book."""
    from .models import Book
    from . import content as C
    db = session_factory()
    try:
        for b in [x for x in db.query(Book).all() if x.content_key]:
            try:
                check(b, C.load(b))
            except Exception:
                continue
    finally:
        db.close()


def sweep_later(session_factory):
    threading.Thread(target=sweep, args=(session_factory,), daemon=True, name="picture-check").start()

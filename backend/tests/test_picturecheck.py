"""Pictures to check, joining two pictures and undoing it (v61)."""
import io, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import pytest
from PIL import Image, ImageDraw
from fastapi import HTTPException
from app import picturecheck as P


def png(w, h, fill="white", draw=True):
    im = Image.new("RGB", (w, h), fill)
    if draw:
        ImageDraw.Draw(im).ellipse((w * .2, h * .2, w * .8, h * .8), fill="green")
    b = io.BytesIO(); im.save(b, "PNG"); return b.getvalue()


class FakeStore:
    def __init__(self): self.d = {}
    def get(self, k):
        if k not in self.d: raise FileNotFoundError(k)
        return self.d[k]
    def put(self, k, v): self.d[k] = v


class Book:
    id = 1; content_key = "books/1/v1"; original_key = "books/1/original.docx"; status = "in_review"


@pytest.fixture
def store(monkeypatch):
    s = FakeStore()
    monkeypatch.setattr(P, "_store", lambda: s)
    return s


def fig(i, image, page, caption="", number=""):
    return {"type": "figure", "id": i, "image": image, "page": page, "caption": caption, "number": number, "width": 1, "height": 1}


def book_data():
    return {"book": {}, "chapters": [{"number": 1, "title": "Plants", "blocks": [
        fig("ok1", "images/aaaaaaaaaaaa.png", 1, "Fig 1.1 A leaf", "1.1"),
        {"type": "paragraph", "id": "p1", "text": "Text", "page": 1},
        fig("miss", "images/bbbbbbbbbbbb.png", 2, "Fig 1.2"),
        {"type": "paragraph", "id": "p2", "text": "Text", "page": 2},
        fig("thin", "images/cccccccccccc.png", 3, "Fig 1.3"),
        {"type": "paragraph", "id": "p3", "text": "Text", "page": 3},
        fig("top", "images/dddddddddddd.png", 4),
        fig("bottom", "images/eeeeeeeeeeee.png", 4, "Fig 1.4 A tree", "1.4"),
        {"type": "paragraph", "id": "p4", "text": "Text", "page": 4},
        fig("cut", "images/ffffffffffff.png", 5, "Fig 1.5"),
        fig("flat", "images/111111111111.png", 6, "Fig 1.6"),
    ]}]}


def test_finds_what_a_reviewer_should_see(store):
    k = Book.content_key
    store.put(f"{k}/images/aaaaaaaaaaaa.png", png(400, 300))
    store.put(f"{k}/images/cccccccccccc.png", png(700, 60))
    store.put(f"{k}/images/dddddddddddd.png", png(400, 150))
    store.put(f"{k}/images/eeeeeeeeeeee.png", png(400, 150))
    store.put(f"{k}/images/ffffffffffff.png", png(400, 300))
    store.put(f"{k}/images/111111111111.png", png(300, 300, draw=False))
    places = {"ffffffffffff": {"page": 5, "bbox": [50, 700, 545, 842], "page_w": 595, "page_h": 842, "flags": []},
              "aaaaaaaaaaaa": {"page": 1, "bbox": [100, 100, 400, 300], "page_w": 595, "page_h": 842, "flags": []}}
    items = {x["id"]: x for x in P.check(Book, book_data(), places)}
    assert "ok1" not in items
    assert items["miss"]["kinds"] == ["missing"] and items["miss"]["serious"]
    assert "thin" in items["thin"]["kinds"]
    assert items["top"]["kinds"] == ["one_caption"] and items["top"]["partner"]["id"] == "bottom"
    assert "edge" in items["cut"]["kinds"]
    assert items["flat"]["kinds"] == ["blank"]
    # the file facts are cached by file name, so the second look opens nothing
    assert json.loads(store.get(f"{k}/picture_files.json"))["images/cccccccccccc.png"]["w"] == 700


def test_looks_right_clears_all_but_broken(store):
    k = Book.content_key
    for h in ("aaaaaaaaaaaa", "cccccccccccc", "dddddddddddd", "eeeeeeeeeeee", "ffffffffffff", "111111111111"):
        store.put(f"{k}/images/{h}.png", png(400, 300))
    d = book_data(); d["book"]["pictures_ok"] = ["top", "miss"]
    ids = {x["id"] for x in P.check(Book, d, {})}
    assert "top" not in ids and "miss" in ids          # a missing file cannot be waved through


def test_join_and_undo(store, monkeypatch):
    from app.routers import reviewtools as RT
    from app import content as C
    k = Book.content_key
    store.put(f"{k}/images/dddddddddddd.png", png(400, 150))
    store.put(f"{k}/images/eeeeeeeeeeee.png", png(400, 150))
    saved = {"data": book_data()}
    monkeypatch.setattr(C, "_store", lambda: store)
    monkeypatch.setattr(C, "load", lambda b: json.loads(json.dumps(saved["data"])))
    monkeypatch.setattr(C, "save", lambda b, d: saved.__setitem__("data", d))
    monkeypatch.setattr(RT, "get_book", lambda db, bid, me: Book)
    monkeypatch.setattr(RT, "editable", lambda b: None)
    monkeypatch.setattr(RT, "log", lambda *a, **k: None)
    monkeypatch.setattr(P, "places_for", lambda b: {})

    class DB:
        def commit(self): pass

    class Me: email = "r@x"
    r = RT.join_figures(1, RT.JoinIn(a="top", b="bottom"), DB(), Me)
    blocks = saved["data"]["chapters"][0]["blocks"]
    ids = [b["id"] for b in blocks]
    assert "bottom" not in ids and r["method"] == "put together one under the other"
    top = next(b for b in blocks if b["id"] == "top")
    assert (top["width"], top["height"]) == (400, 300) and top["caption"] == "Fig 1.4 A tree"
    RT.unjoin_figures(1, "top", DB(), Me)
    blocks = saved["data"]["chapters"][0]["blocks"]
    assert [b["id"] for b in blocks][6:8] == ["top", "bottom"]
    assert next(b for b in blocks if b["id"] == "top")["image"] == "images/dddddddddddd.png"
    with pytest.raises(HTTPException):
        RT.unjoin_figures(1, "top", DB(), Me)

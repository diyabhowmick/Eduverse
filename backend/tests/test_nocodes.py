"""No QR codes or barcodes in books, review crops or question papers (v60)."""
import io, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import pytest
from PIL import Image, ImageDraw
from app import nocodes as N


def png(im):
    b = io.BytesIO(); im.save(b, "PNG"); return b.getvalue()


def qr(text="https://example.org/scan-me", scale=6, border=4):
    segno = pytest.importorskip("segno")
    b = io.BytesIO(); segno.make(text, error="m", micro=False).save(b, kind="png", scale=scale, border=border); return b.getvalue()


def diagram():
    im = Image.new("RGB", (500, 360), "white"); d = ImageDraw.Draw(im)
    d.ellipse((150, 60, 330, 240), outline="green", width=6); d.rectangle((225, 240, 255, 340), fill="brown")
    d.line((40, 200, 140, 150), fill="black", width=3); return png(im)


def photo():
    import numpy as np
    rng = np.random.default_rng(1)
    a = (np.linspace(0, 255, 400)[None, :, None] * .6 + rng.normal(0, 12, (300, 400, 3))).clip(0, 255).astype("uint8")
    return png(Image.fromarray(a))


def test_finds_qr_codes_even_cropped_tight_or_small():
    assert N.is_code_image(qr())
    assert N.is_code_image(qr(border=0))        # no quiet zone
    assert N.is_code_image(qr(scale=2))         # tiny print


def test_unreadable_code_still_caught():
    from PIL import ImageFilter
    im = Image.open(io.BytesIO(qr())).convert("L")
    im = im.crop((0, 0, im.width, int(im.height * .8)))        # a corner cut off: no longer readable
    assert N.looks_like_code(im.resize((im.width, im.width)))


def test_leaves_real_figures_alone():
    assert not N.is_code_image(diagram())
    assert not N.is_code_image(photo())
    assert not N.is_code_image(None)


def test_words_say_code():
    assert N.is_code_image(None, "Scan the QR code to watch the video")
    assert N.is_code_image(None, "A barcode")
    assert not N.is_code_image(None, "Parts of a plant")


def test_strip_book_drops_codes_everywhere_and_keeps_the_rest():
    imgs = {"images/q.png": qr(), "images/d.png": diagram(), "images/q2.png": qr("x")}
    data = {"book": {}, "chapters": [{"blocks": [
        {"type": "paragraph", "text": "Hello"},
        {"type": "figure", "image": "images/q.png", "caption": ""},
        {"type": "figure", "image": "images/d.png", "caption": "Parts of a plant", "number": "1.1"},
        {"type": "figure", "image": "images/x.png", "caption": "", "desc": {"summary": "A QR code linking to a video"}},
        {"type": "box", "children": [{"type": "figure", "image": "images/q2.png"}, {"type": "paragraph", "text": "In a box"}]},
    ]}]}
    n = N.strip_book(data, imgs.get)
    blocks = data["chapters"][0]["blocks"]
    assert n == 3
    assert [b["type"] for b in blocks] == ["paragraph", "figure", "box"] and blocks[1]["image"] == "images/d.png"
    assert [b["type"] for b in blocks[2]["children"]] == ["paragraph"]


def test_flow_pages_lose_codes():
    imgs = {"flow_images/a.png": qr(), "flow_images/b.png": diagram()}
    pages = {"1": [{"kind": "image", "src": "flow_images/a.png"}, {"kind": "image", "src": "flow_images/b.png"},
                   {"kind": "desc", "text": "QR code for the e-content"}, {"kind": "text", "text": "Plants"}]}
    assert N.strip_flow_pages(pages, imgs.get) == 2
    assert [i.get("src") or i["kind"] for i in pages["1"]] == ["flow_images/b.png", "text"]


def test_stored_books_cleaned_once(tmp_path):
    from app import storage
    st = storage.LocalStorage(tmp_path)
    st.put("books/1/v1/images/q.png", qr())
    st.put("books/1/v1/book.json", json.dumps({"book": {}, "chapters": [{"blocks": [{"type": "figure", "image": "images/q.png"}]}]}).encode())

    class B: content_key = "books/1/v1"
    assert N.clean_stored_book(B, st) == 1
    data = json.loads(st.get("books/1/v1/book.json"))
    assert data["chapters"][0]["blocks"] == [] and data["book"]["codes_removed"]
    assert N.clean_stored_book(B, st) == 0


def test_converter_drops_codes():
    from app import m1  # noqa: F401  puts M1 on the path
    from eduverse_book2docx import figures as F
    assert F.is_machine_code(Image.open(io.BytesIO(qr())))
    assert not F.is_machine_code(Image.open(io.BytesIO(diagram())))

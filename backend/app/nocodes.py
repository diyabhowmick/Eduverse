"""No QR codes or barcodes anywhere in EduVerse (v60).

Printed textbooks carry QR codes ("scan to watch") and barcodes. They teach nothing on a screen, so they are taken out:
at conversion (M1), when a converted book is put in the review queue, from books already in the system, and from
question-paper figures. A picture counts as a code when OpenCV finds a QR code or a barcode in it, when its description
says it is one, or when it looks like one (square, half dark, switching cell to cell) and the book gives it no caption."""
import io
import json
import re
import threading

import numpy as np

_WORDS = re.compile(r"\b(qr[\s-]*codes?|qrcodes?|bar[\s-]*codes?|data\s*matrix|scan\s+(this|the|me|here)|dial\s*code)\b", re.I)


def _gray(data: bytes):
    from PIL import Image
    im = Image.open(io.BytesIO(data))
    im.load()
    if im.mode in ("RGBA", "LA", "P"):
        bg = Image.new("RGB", im.size, (255, 255, 255)); im = im.convert("RGBA"); bg.paste(im, mask=im.split()[3]); im = bg
    return im.convert("L")


def looks_like_code(g) -> bool:
    """A code OpenCV cannot read (a blurred scan, a cut-off corner): almost only black and white, square once the white
    margin is trimmed, about half dark, and switching between dark and light all over. A photo is not black and white,
    a diagram is mostly white, so neither passes."""
    from PIL import Image
    if max(g.size) > 512:
        g = g.copy(); g.thumbnail((512, 512))
    a = np.asarray(g, dtype=np.uint8)
    ys, xs = np.nonzero(a < 128)
    if len(xs) < 50:
        return False
    a = a[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
    h, w = a.shape
    if w < 20 or h < 20 or not .75 <= w / h <= 1.33:
        return False
    if float((np.abs(a.astype(np.int16) - 127) > 80).mean()) < .85:     # greys: a photo or a shaded drawing
        return False
    bw = np.asarray(Image.fromarray(a).resize((64, 64), Image.BILINEAR)) >= 128
    dark = 1 - float(bw.mean())
    if not .3 <= dark <= .7:
        return False
    flips = float((bw[:, 1:] != bw[:, :-1]).mean() + (bw[1:, :] != bw[:-1, :]).mean()) / 2
    return flips > .12


def found_by_opencv(g) -> bool:
    import cv2
    a = np.asarray(g, dtype=np.uint8)
    long = max(a.shape)
    if long > 1600:
        f = 1600 / long; a = cv2.resize(a, None, fx=f, fy=f, interpolation=cv2.INTER_AREA)
    if long < 300:
        f = -(-300 // long); a = cv2.resize(a, None, fx=f, fy=f, interpolation=cv2.INTER_NEAREST)
    a = cv2.copyMakeBorder(a, 16, 16, 16, 16, cv2.BORDER_CONSTANT, value=255)   # a quiet zone, which crops often cut off
    try:
        ok, pts = cv2.QRCodeDetector().detect(a)
        if ok and pts is not None and len(pts):
            return True
    except Exception:
        pass
    try:
        r = cv2.barcode.BarcodeDetector().detect(a)
        ok, pts = r[0], r[1]
        if ok and pts is not None and len(pts):
            return True
    except Exception:
        pass
    return False


def is_code_image(data: bytes | None, words: str = "", captioned: bool = False) -> bool:
    if words and _WORDS.search(words):
        return True
    if not data:
        return False
    try:
        g = _gray(data)
    except Exception:
        return False
    if found_by_opencv(g):
        return True
    return looks_like_code(g) and not captioned


def says_code(text: str) -> bool:
    return bool(text and _WORDS.search(text))


# ---------- books ----------
def _figure_words(b: dict) -> str:
    d = b.get("desc") or {}
    return " ".join(str(x) for x in [b.get("caption"), b.get("alt"), d.get("summary"), d.get("label"), d.get("type")] if x)


def strip_book(data: dict, read) -> int:
    """Drops every figure that is a code from a book.json, in place. read(rel_path) -> bytes or None. Returns the count."""
    n = 0

    def keep(b) -> bool:
        nonlocal n
        if b.get("type") != "figure":
            return True
        if not says_code(_figure_words(b)):
            # A figure the book numbers and captions is a figure, unless it really scans as a code.
            img = read(b["image"]) if b.get("image") else None
            if not is_code_image(img, captioned=bool((b.get("caption") or "").strip() and b.get("number"))):
                return True
        n += 1
        return False

    def clean(blocks):
        out = []
        for b in blocks or []:
            if b.get("type") == "box":
                b["children"] = clean(b.get("children"))
            if keep(b):
                out.append(b)
        return out

    for ch in data.get("chapters") or []:
        ch["blocks"] = clean(ch.get("blocks"))
    return n


def strip_flow_pages(pages: dict, read) -> int:
    """The reviewer's left pane: the M1 extraction page by page. Drops code pictures and descriptions of codes."""
    n = 0
    for p, items in pages.items():
        kept = []
        for it in items:
            if it.get("kind") == "image" and is_code_image(read(it.get("src") or "")):
                n += 1; continue
            if it.get("kind") == "desc" and says_code(it.get("text", "")):
                n += 1; continue
            kept.append(it)
        pages[p] = kept
    return n


def clean_stored_book(book, store) -> int:
    """Strips codes from a book already in storage. Marks it so it is done once."""
    key = book.content_key
    if not key:
        return 0
    try:
        data = json.loads(store.get(f"{key}/book.json"))
    except Exception:
        return 0
    if (data.get("book") or {}).get("codes_removed"):
        return 0

    def read(rel):
        try:
            return store.get(f"{key}/{rel}")
        except Exception:
            return None
    n = strip_book(data, read)
    data.setdefault("book", {})["codes_removed"] = True
    store.put(f"{key}/book.json", json.dumps(data, ensure_ascii=False).encode())
    try:
        pages = json.loads(store.get(f"{key}/flow_pages.json"))
        if strip_flow_pages(pages, read):
            store.put(f"{key}/flow_pages.json", json.dumps(pages, ensure_ascii=False).encode())
    except Exception:
        pass
    return n


def clean_all(session_factory) -> int:
    """Every book once, in the background at startup."""
    from .models import Book
    from . import content, storage
    total = 0
    db = session_factory()
    try:
        store = storage.get_storage()
        for b in [x for x in db.query(Book).all() if x.content_key]:
            try:
                c = clean_stored_book(b, store)
                if c:
                    total += c
                    content._RO.pop(b.content_key, None)
            except Exception:
                continue
    finally:
        db.close()
    return total


def clean_all_later(session_factory):
    threading.Thread(target=clean_all, args=(session_factory,), daemon=True, name="remove-codes").start()

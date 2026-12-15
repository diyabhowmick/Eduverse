"""Whiteboard rules: what a board may hold, so one learner cannot fill the database."""
W, H = 1600, 1100                     # the page every board is drawn on; the screen scales it
PAPERS = ("plain", "lines", "grid", "dots")
TOOLS = ("pen", "hl")                 # freehand: pen, highlighter (the eraser removes strokes, it is not saved)
SHAPES = ("line", "arrow", "rect", "ellipse")   # two points: from, to
MAX_TEXT = 500
MAX_PAGES = 30
MAX_STROKES = 4000                    # per page
MAX_POINTS = 120_000                  # per board, a point is x, y, pressure
MAX_THUMB = 80_000
MAX_BOARDS = 200
MAX_IMAGES = 40                       # pictures pasted on one board (v69); the files live in storage, the page keeps a link
import re as _re
IMG_SRC = _re.compile(r"^/api/boards/\d+/images/[a-f0-9]{32}\.(jpg|png|webp|gif)$")


class BoardError(Exception):
    def __init__(self, msg, status=422):
        super().__init__(msg); self.status = status


def _colour(c):
    c = str(c or "")
    if len(c) == 7 and c[0] == "#" and all(ch in "0123456789abcdefABCDEF" for ch in c[1:]):
        return c.lower()
    raise BoardError("A stroke has a colour that is not a #rrggbb value")


def clean_pages(pages):
    """Checks and tidies the pages a browser sent. Returns the cleaned list or raises BoardError."""
    if not isinstance(pages, list) or not pages:
        raise BoardError("A board needs at least one page")
    if len(pages) > MAX_PAGES:
        raise BoardError(f"A board can have up to {MAX_PAGES} pages")
    out, total = [], 0
    for pg in pages:
        strokes = (pg or {}).get("strokes", []) if isinstance(pg, dict) else None
        if not isinstance(strokes, list):
            raise BoardError("A page is not in the expected shape")
        if len(strokes) > MAX_STROKES:
            raise BoardError(f"A page can have up to {MAX_STROKES} strokes. Add a new page")
        kept = []
        for s in strokes:
            if not isinstance(s, dict):
                raise BoardError("A stroke is not in the expected shape")
            t = s.get("t", "pen")
            if t not in TOOLS + SHAPES + ("text", "img"):
                raise BoardError("Unknown tool on a stroke")
            p = s.get("p", [])
            if t == "img":                                         # a pasted picture: its box and the link to its file
                src = str(s.get("u") or "")
                if not IMG_SRC.match(src) or not isinstance(p, list) or len(p) != 6:
                    raise BoardError("A picture on the board is not in the expected shape")
                try:
                    box = [round(max(-W, min(2 * W, float(p[i]))), 1) if i % 3 == 0 else round(max(-H, min(2 * H, float(p[i]))), 1) if i % 3 == 1 else 0.5
                           for i in range(6)]
                except (TypeError, ValueError):
                    raise BoardError("A picture has a position that is not a number")
                kept.append({"t": "img", "c": "#000000", "s": 1, "p": box, "u": src})
                continue
            if not isinstance(p, list) or len(p) < 3 or len(p) % 3:
                continue                                           # a dot with no points: drop it
            if (t in SHAPES and len(p) != 6) or (t == "text" and len(p) != 3):
                raise BoardError("A shape needs two points and a text one")
            text = ""
            if t == "text":
                text = str(s.get("x") or "")[:MAX_TEXT].strip()
                if not text:
                    continue
            try:
                pts = [round(max(-50, min(W + 50, float(p[i]))), 1) if i % 3 == 0 else
                       round(max(-50, min(H + 50, float(p[i]))), 1) if i % 3 == 1 else
                       round(max(0.0, min(1.0, float(p[i]))), 2) for i in range(len(p))]
            except (TypeError, ValueError):
                raise BoardError("A stroke has a point that is not a number")
            size = s.get("s", 3)
            if not isinstance(size, (int, float)) or not 0.5 <= size <= 60:
                raise BoardError("A stroke size must be between 0.5 and 60")
            total += len(pts) // 3
            row = {"t": t, "c": _colour(s.get("c")), "s": round(float(size), 1), "p": pts}
            if text:
                row["x"] = text
            kept.append(row)
        out.append({"strokes": kept})
    if sum(1 for pg in out for s in pg["strokes"] if s["t"] == "img") > MAX_IMAGES:
        raise BoardError(f"A board can hold up to {MAX_IMAGES} pictures")
    if total > MAX_POINTS:
        raise BoardError("This board is full. Start a new board")
    return out


def clean_thumb(t):
    t = t or ""
    if not t:
        return ""
    if not t.startswith("data:image/png;base64,") and not t.startswith("data:image/jpeg;base64,"):
        raise BoardError("The preview must be a PNG or JPEG data URL")
    if len(t) > MAX_THUMB:
        return ""                                                  # too big: keep the board, skip the preview
    return t


def summary(b):
    return {"id": b.id, "title": b.title, "book_id": b.book_id, "chapter": b.chapter, "paper": b.paper,
            "pages": len(b.pages or []), "thumb": b.thumb, "rev": b.rev, "shared": bool(b.shared), "video": b.video or {},
            "updated_at": b.updated_at.isoformat() if b.updated_at else None}


def full(b):
    return {**summary(b), "w": W, "h": H, "data": b.pages or [{"strokes": []}]}

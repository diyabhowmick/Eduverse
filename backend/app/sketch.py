"""Sketch a picture (v65): turn any picture we already have into pencil strokes, so the screen can draw it in front of
the student the way a teacher sketches on a board, and then fade the real picture in.

No AI. Plain image processing, the same every time for the same picture:
  1. the picture is made smaller (640 px on its long side) and smoothed with an edge-keeping filter, so a photo's
     texture (grass, skin, paper grain) does not become a thousand scribbles but its outlines stay sharp;
  2. Canny finds the edges, with thresholds taken from the picture itself, not fixed numbers;
  3. the edges are traced into lines a pen can follow, each pixel once, and smoothed to fewer points;
  4. the lines are put in the order a person would draw them: the longest outline first, then always the nearest
     line next, preferring long ones, so the pen does not jump about;
  5. short specks are dropped and the total is capped, so every picture sketches in a few seconds.

v66: the strokes no longer draw lines of their own. They uncover the picture, so what appears is the picture itself:
  * pencil: a pencil drawing made from the picture (its grey, divided by a blurred negative of itself: the classic
    "colour dodge" that turns a photo into graphite lines and soft shading). The outline strokes uncover its lines;
    hatching then uncovers its shading, darkest parts first;
  * grid: how dark and how colourful each 40 px cell of the picture is, so the screen knows where to hatch and where
    to paint, without having to read the picture's pixels (it may come from another server, which browsers forbid
    reading);
  * the colour picture is then painted in with broad strokes over the cells that have colour.

Output: {"v": 2, "w", "h", "strokes": [[x0, y0, x1, y1, ...], ...], "points", "pencil": data URL,
         "grid": {"cell", "cols", "rows", "dark": [0-255 per cell], "colour": [0-255 per cell]}}, in the small
picture's pixels."""
import io
import math

import numpy as np

LONG = 640
MAX_STROKES = 1400
MAX_POINTS = 16000
MIN_RUN = 6


def _load(data: bytes):
    from PIL import Image
    im = Image.open(io.BytesIO(data))
    im.load()
    if im.mode in ("RGBA", "LA", "P"):
        im = im.convert("RGBA")
        bg = Image.new("RGB", im.size, (255, 255, 255)); bg.paste(im, mask=im.split()[3]); im = bg
    im = im.convert("RGB")
    w, h = im.size
    f = LONG / max(w, h)
    if f < 1:
        im = im.resize((max(1, round(w * f)), max(1, round(h * f))), Image.LANCZOS)
    return np.asarray(im)


def _edges(rgb):
    import cv2
    bgr = rgb[:, :, ::-1].copy()
    smooth = cv2.bilateralFilter(bgr, 9, 60, 60)
    gray = cv2.cvtColor(smooth, cv2.COLOR_BGR2GRAY)
    med = float(np.median(gray))
    lo, hi = int(max(10, 0.6 * med * 0.5)), int(min(255, max(40, 1.2 * med * 0.6)))
    e = cv2.Canny(gray, lo, hi, L2gradient=True)
    # A busy photo still gives too many edges: raise the bar until about 9% of the picture or less is edge.
    tries = 0
    while e.mean() / 255 > 0.09 and tries < 4:
        lo, hi = int(lo * 1.5), int(min(255, hi * 1.5)); tries += 1
        e = cv2.Canny(cv2.GaussianBlur(gray, (5, 5), 0), lo, hi, L2gradient=True)
    return e


def _runs(edges):
    """Edge pixels into open lines, each pixel used once."""
    import cv2
    contours, _ = cv2.findContours(edges, cv2.RETR_LIST, cv2.CHAIN_APPROX_NONE)
    seen = np.zeros(edges.shape, dtype=bool)
    runs = []
    for c in contours:
        cur = []
        for x, y in c[:, 0, :]:
            if seen[y, x]:
                if len(cur) >= MIN_RUN:
                    runs.append(cur)
                cur = []
                continue
            seen[y, x] = True
            cur.append((int(x), int(y)))
        if len(cur) >= MIN_RUN:
            runs.append(cur)
    out = []
    for r in runs:
        a = np.array(r, dtype=np.int32).reshape(-1, 1, 2)
        s = cv2.approxPolyDP(a, 0.9, False)[:, 0, :]
        if len(s) >= 2:
            out.append((s, len(r)))
    return out


def _order(runs):
    """Longest outline first, then the nearest line next, favouring long ones."""
    if not runs:
        return []
    starts = np.array([r[0][0] for r in runs], dtype=float)
    ends = np.array([r[0][-1] for r in runs], dtype=float)
    bonus = 0.35 * np.minimum(np.array([r[1] for r in runs], dtype=float), 120)
    left = np.ones(len(runs), dtype=bool)
    first = int(np.argmax([r[1] for r in runs]))
    order = [(first, False)]
    left[first] = False
    pen = ends[first]
    for _ in range(len(runs) - 1):
        ds = np.hypot(*(starts - pen).T); de = np.hypot(*(ends - pen).T)
        d = np.minimum(ds, de) - bonus
        d[~left] = np.inf
        i = int(np.argmin(d)); flip = bool(de[i] < ds[i])
        order.append((i, flip)); left[i] = False
        pen = starts[i] if flip else ends[i]
    return order


CELL = 40


def _pencil(rgb):
    """The picture as a graphite drawing, and its JPEG as a data URL."""
    import base64
    import cv2
    gray = cv2.cvtColor(rgb[:, :, ::-1].copy(), cv2.COLOR_BGR2GRAY)
    blur = cv2.GaussianBlur(255 - gray, (0, 0), sigmaX=6)
    sk = cv2.divide(gray, 255 - blur, scale=256)
    # a little more weight in the lines and the darks, as a soft pencil would give
    lut = np.array([min(255, int(255 * (i / 255) ** 1.6)) for i in range(256)], dtype=np.uint8)
    sk = cv2.LUT(sk, lut)
    # The dodge keeps lines but leaves flat dark areas (soil, a black coat) white. A pencil shades them: lay the
    # picture's own tone over it, lightened, as soft graphite with a faint paper grain.
    tone = 0.42 + 0.58 * (cv2.GaussianBlur(gray, (0, 0), sigmaX=1.2).astype(np.float32) / 255)
    grain = 1 - 0.05 * np.random.default_rng(7).random(gray.shape, dtype=np.float32)
    sk = np.clip(sk.astype(np.float32) * tone * grain, 0, 255).astype(np.uint8)
    ok, jpg = cv2.imencode(".jpg", sk, [cv2.IMWRITE_JPEG_QUALITY, 82])
    return sk, "data:image/jpeg;base64," + base64.b64encode(jpg.tobytes()).decode()


def _grid(rgb, pencil):
    import cv2
    h, w = pencil.shape
    cols, rows = -(-w // CELL), -(-h // CELL)
    hsv = cv2.cvtColor(rgb[:, :, ::-1].copy(), cv2.COLOR_BGR2HSV)
    dark, colour = [], []
    for r in range(rows):
        for c in range(cols):
            y0, x0 = r * CELL, c * CELL
            p = pencil[y0:y0 + CELL, x0:x0 + CELL]
            q = hsv[y0:y0 + CELL, x0:x0 + CELL]
            dark.append(int(255 - p.mean()))
            # colour: saturation where the cell is not near white or near black
            v = q[:, :, 2].astype(float); sat = q[:, :, 1].astype(float)
            colour.append(int((sat * ((v > 40) & (v < 250))).mean()))
    return {"cell": CELL, "cols": cols, "rows": rows, "dark": dark, "colour": colour}


def sketch(data: bytes) -> dict:
    rgb = _load(data)
    h, w = rgb.shape[:2]
    runs = _runs(_edges(rgb))
    # keep the longest lines within the budget, then order those
    runs.sort(key=lambda r: -r[1])
    kept, total = [], 0
    for pts, n in runs:
        if len(kept) >= MAX_STROKES or total + len(pts) > MAX_POINTS:
            break
        kept.append((pts, n)); total += len(pts)
    strokes = []
    for i, flip in _order(kept):
        pts = kept[i][0][::-1] if flip else kept[i][0]
        strokes.append([int(v) for p in pts for v in p])
    pencil, url = _pencil(rgb)
    return {"v": 2, "w": int(w), "h": int(h), "strokes": strokes, "points": total, "pencil": url, "grid": _grid(rgb, pencil)}

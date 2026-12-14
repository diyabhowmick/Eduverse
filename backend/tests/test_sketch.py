"""Sketch a picture (v65): pencil strokes from any picture, no AI, same every time."""
import io, math, os, sys
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import numpy as np
from PIL import Image, ImageDraw
from app.sketch import sketch, MAX_POINTS, LONG


def png(im):
    b = io.BytesIO(); im.save(b, "PNG"); return b.getvalue()


def diagram():
    im = Image.new("RGB", (1000, 700), (250, 248, 240)); d = ImageDraw.Draw(im)
    d.line((500, 600, 500, 250), fill=(40, 120, 40), width=14)
    for x, y in [(380, 330), (620, 300), (360, 450), (640, 430)]:
        d.ellipse((x - 80, y - 35, x + 80, y + 35), fill=(50, 160, 60), outline=(20, 90, 30), width=3)
    d.ellipse((440, 170, 560, 290), fill=(230, 190, 40))
    return png(im)


def test_draws_the_outlines_in_one_pass_and_small():
    r = sketch(diagram())
    assert max(r["w"], r["h"]) == LONG and r["strokes"] and r["points"] <= MAX_POINTS
    # every stroke is x, y pairs inside the picture
    for s in r["strokes"]:
        assert len(s) >= 4 and len(s) % 2 == 0
        assert all(0 <= s[i] < r["w"] and 0 <= s[i + 1] < r["h"] for i in range(0, len(s), 2))
    # the first stroke is the longest outline
    lens = [sum(math.hypot(s[i + 2] - s[i], s[i + 3] - s[i + 1]) for i in range(0, len(s) - 2, 2)) for s in r["strokes"]]
    assert lens[0] == max(lens)


def test_same_picture_same_sketch():
    assert sketch(diagram()) == sketch(diagram())


def test_photo_grain_is_not_scribbled():
    a = np.random.default_rng(1).normal(128, 40, (700, 1000, 3)).clip(0, 255).astype("uint8")
    r = sketch(png(Image.fromarray(a)))
    assert r["points"] < 600


def test_blank_and_tiny_pictures():
    assert sketch(png(Image.new("RGB", (300, 200), "white")))["strokes"] == []
    assert sketch(png(Image.new("RGBA", (8, 8), (0, 0, 0, 0))))["strokes"] == []


def test_pencil_drawing_and_grid_come_with_it():
    import base64
    r = sketch(diagram())
    assert r["v"] == 2 and r["pencil"].startswith("data:image/jpeg;base64,")
    pen = Image.open(io.BytesIO(base64.b64decode(r["pencil"].split(",", 1)[1])))
    assert pen.size == (r["w"], r["h"]) and pen.mode == "L"
    g = r["grid"]
    assert len(g["dark"]) == len(g["colour"]) == g["cols"] * g["rows"]
    assert max(g["colour"]) > 16          # the green leaves and the yellow flower get painted
    grey = sketch(png(Image.open(io.BytesIO(diagram())).convert("L").convert("RGB")))
    assert max(grey["grid"]["colour"]) <= 16   # a black and white picture is not painted

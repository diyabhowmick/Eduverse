"""My avatar from a photo: a student takes a selfie or uploads a photo once, and an image model draws it as an avatar in
the same style as the EduVerse avatar set.

Rules
- Once per student. The try is spent only when a drawing comes back; a failed call can be tried again. A school admin
  (or the super admin) can give one more try.
- The photo is never stored. It is read, squared, sent to the image model with the style reference, and dropped. Only
  the drawing is kept, at 256 px, under a random token, so classmates can see it the way they see any avatar.
- The student must agree, each time, that the photo goes to the school's image service (OpenAI or Gemini, set in M2
  settings by the super admin; the same keys as figure redraw).
- EDUVERSE_PORTRAIT_MOCK=1 draws locally with no service, for demos and tests, and says so in the result.
"""
import base64
import io
import os
import secrets
from datetime import datetime, timedelta
from pathlib import Path

from PIL import Image, ImageFilter, ImageOps, ImageEnhance, ImageDraw

STYLE_REF = Path(__file__).parent / "assets" / "avatar_style.png"
KEY = "avatars/p/{token}.webp"
MAX_BYTES = 10 * 1024 * 1024
BUSY_FOR = timedelta(minutes=5)

PROMPT = (
    "The first image is a photo of a student. The second image shows four example avatars. Draw ONE new avatar of the "
    "person in the photo, in exactly the style of the examples: a friendly hand-drawn cartoon portrait with clean dark "
    "outlines, soft flat shading, big kind eyes and a gentle smile, head and shoulders, centred, facing the viewer, on a "
    "soft mint green circular background with white outside the circle. Keep what makes them recognisable from the "
    "photo: face shape, skin tone, hair style and colour, glasses, beard, head covering, earrings and the colour of their "
    "top. Make it warm and respectful, right for a school app. One person only, no text, no logo, no border, nothing "
    "else in the picture."
)


class PortraitError(Exception):
    def __init__(self, msg: str, status: int = 422):
        super().__init__(msg)
        self.status = status


# ---------------- state, kept in the student's profile (a JSON column, so no schema change) ----------------
def state(user) -> dict:
    p = (user.profile or {}).get("portrait") or {}
    return {"token": p.get("token"), "made_at": p.get("made_at"), "used": bool(p.get("used")), "busy_since": p.get("busy_since"),
            "tries": int(p.get("tries") or 1), "mock": bool(p.get("mock"))}


def avatar_id(user) -> str | None:
    t = state(user)["token"]
    return f"p-{t}" if t else None


def _save(user, **change):
    prof = dict(user.profile or {})
    p = dict(prof.get("portrait") or {})
    p.update(change)
    prof["portrait"] = {k: v for k, v in p.items() if v is not None}
    user.profile = prof


def school_rule(db, user) -> dict:
    """The student's school's switch for this feature. Off until the school turns it on."""
    if not user.school_id:
        return {}
    from .models import School
    s = db.get(School, user.school_id)
    return ((s.rules if s else None) or {}).get("photo_avatars") or {"enabled": False}


def consent(user) -> dict | None:
    """Parental consent the school has on file for this student (DPDP Act: a child's photo needs a parent's yes)."""
    return (user.profile or {}).get("parent_consent_photo")


def allowed(db, user) -> tuple[bool, str, str | None]:
    """(may use it, why not, what the student must confirm themselves). A school student needs the school's switch on
    and a parent's consent recorded by the school. A learner with no school confirms they are 18 or older."""
    if user.school_id:
        if not school_rule(db, user).get("enabled"):
            return False, "Your school has not turned on avatars from photos yet", None
        if not consent(user):
            return False, "Your school needs your parent's permission first. Ask your teacher to record it", None
        return True, "", None
    return True, "", "adult"


def config(db) -> tuple[dict | None, str]:
    """The image model settings to draw with, or (None, why not)."""
    if os.getenv("EDUVERSE_PORTRAIT_MOCK") == "1":
        return {"provider": "mock"}, ""
    from .models import Setting
    s = db.get(Setting, "portrait")
    if s and s.value and s.value.get("enabled") is False:
        return None, "Avatars from photos are turned off for your school"
    from . import m2
    cfg = m2.with_env(m2.settings_of(db))
    if cfg["provider"] not in ("openai", "gemini"):
        return None, "Avatars from photos need OpenAI or Gemini as the image service"
    ok, why = m2.ready(cfg)
    return (cfg, "") if ok else (None, "Avatars from photos are not set up yet. Ask your school to add the image service key")


def status(db, user) -> dict:
    st = state(user)
    ok, why_not, confirm = allowed(db, user)
    cfg, why = config(db) if ok else (None, why_not)
    name = {"openai": "OpenAI", "gemini": "Google Gemini", "mock": "a local demo drawing"}.get((cfg or {}).get("provider"), "")
    return {"available": cfg is not None, "why": why, "used": st["used"], "avatar": avatar_id(user), "made_at": st["made_at"],
            "service": name, "mock": st["mock"], "confirm": confirm, "parent_consent": bool(consent(user)),
            "blocked": None if cfg else ("school" if user.school_id and not school_rule(db, user).get("enabled") else "consent" if not ok else "service")}


# ---------------- the picture ----------------
def square(data: bytes, size: int = 1024) -> bytes:
    """The photo turned upright, centre-squared and sized for the model, as PNG. Raises PortraitError if it is not one."""
    if not data:
        raise PortraitError("Choose a photo first")
    if len(data) > MAX_BYTES:
        raise PortraitError("That photo is over 10 MB. Try a smaller one")
    try:
        im = Image.open(io.BytesIO(data))
        im.load()
    except Exception:
        raise PortraitError("That file is not a photo we can read. Use a JPG, PNG or WebP")
    if im.width < 160 or im.height < 160:
        raise PortraitError("That photo is too small. Use one at least 160 pixels across")
    im = ImageOps.exif_transpose(im).convert("RGB")          # drops every other piece of metadata too
    im = ImageOps.fit(im, (size, size), Image.LANCZOS, centering=(0.5, 0.42))
    out = io.BytesIO(); im.save(out, "PNG")
    return out.getvalue()


def _call(photo_png: bytes, cfg: dict) -> bytes:
    """The photo and the style reference to the image model, the drawing back."""
    import requests
    name = cfg["provider"]
    if name == "mock":
        return _mock(photo_png)
    p = cfg["providers"][name]; t = int(cfg.get("timeout_s", 180)); base = p["base_url"].rstrip("/")
    style = STYLE_REF.read_bytes()
    if name == "openai":
        files = [("image[]", ("photo.png", photo_png, "image/png")), ("image[]", ("style.png", style, "image/png"))]
        data = {"model": p["model"] or "gpt-image-1", "prompt": PROMPT, "n": "1", "size": "1024x1024", "input_fidelity": "high"}
        if p.get("quality"):
            data["quality"] = p["quality"]
        r = requests.post(base + "/images/edits", data=data, files=files, timeout=t, headers={"Authorization": f"Bearer {p['api_key']}"})
        if r.status_code == 400 and "input_fidelity" in r.text:
            data.pop("input_fidelity")
            r = requests.post(base + "/images/edits", data=data, files=files, timeout=t, headers={"Authorization": f"Bearer {p['api_key']}"})
        _check(r)
        item = r.json()["data"][0]
        return base64.b64decode(item["b64_json"]) if item.get("b64_json") else requests.get(item["url"], timeout=t).content
    if name == "gemini":
        model = p["model"] if (p.get("model") or "").startswith("gemini") else "gemini-2.5-flash-image"
        r = requests.post(f"{base}/models/{model}:generateContent", headers={"x-goog-api-key": p["api_key"]}, timeout=t, json={
            "contents": [{"parts": [{"inlineData": {"mimeType": "image/png", "data": base64.b64encode(photo_png).decode()}},
                                    {"inlineData": {"mimeType": "image/png", "data": base64.b64encode(style).decode()}},
                                    {"text": PROMPT}]}],
            "generationConfig": {"responseModalities": ["IMAGE"], "imageConfig": {"aspectRatio": "1:1"}}})
        _check(r)
        for part in ((r.json().get("candidates") or [{}])[0].get("content") or {}).get("parts", []):
            if part.get("inlineData"):
                return base64.b64decode(part["inlineData"]["data"])
        raise PortraitError("The image service could not draw this photo. Try a clear photo of just your face", 502)
    raise PortraitError("Avatars from photos need OpenAI or Gemini as the image service", 503)


def _check(r):
    if r.status_code == 200:
        return
    text = (r.text or "")[:400].lower()
    if r.status_code == 400 and any(w in text for w in ("safety", "moderation", "policy", "blocked")):
        raise PortraitError("The image service would not draw this photo. Try a clear photo of just your face", 422)
    if r.status_code in (401, 403):
        raise PortraitError("The image service key is not working. Ask your school to check it", 503)
    if r.status_code == 429:
        raise PortraitError("The image service is busy. Try again in a minute; your one try is not used", 503)
    raise PortraitError("The image service did not answer. Try again; your one try is not used", 502)


def _mock(photo_png: bytes) -> bytes:
    """No service: a posterised cartoon of the photo on the mint circle, clearly not the real thing."""
    im = Image.open(io.BytesIO(photo_png)).convert("RGB").resize((512, 512), Image.LANCZOS)
    im = im.filter(ImageFilter.MedianFilter(7)).filter(ImageFilter.SMOOTH_MORE)
    im = ImageEnhance.Color(im).enhance(1.25)
    im = ImageOps.posterize(im, 3)
    edges = im.convert("L").filter(ImageFilter.FIND_EDGES).point(lambda v: 255 if v > 40 else 0)
    im.paste((40, 36, 34), mask=edges)
    bg = Image.new("RGB", (512, 512), "white")
    ImageDraw.Draw(bg).ellipse((6, 6, 506, 506), fill=(205, 240, 214))
    mask = Image.new("L", (512, 512), 0); ImageDraw.Draw(mask).ellipse((40, 40, 472, 472), fill=255)
    bg.paste(im.resize((432, 432)), (40, 40), mask.crop((40, 40, 472, 472)))
    out = io.BytesIO(); bg.save(out, "PNG")
    return out.getvalue()


def finish(drawn: bytes) -> bytes:
    """The model's drawing as a 256 px WebP, the size of every other avatar."""
    try:
        im = Image.open(io.BytesIO(drawn)).convert("RGB")
    except Exception:
        raise PortraitError("The image service sent back something that is not a picture. Try again; your one try is not used", 502)
    im = ImageOps.fit(im, (256, 256), Image.LANCZOS)
    out = io.BytesIO(); im.save(out, "WEBP", quality=88, method=6)
    return out.getvalue()


# ---------------- the one try ----------------
def make(db, user, data: bytes, adult: bool = False) -> dict:
    """Draw this student's avatar from a photo, once. Sets it as their avatar. The photo is not kept."""
    from .storage import get_storage
    ok, why_not, confirm = allowed(db, user)
    if not ok:
        raise PortraitError(why_not, 403)
    if confirm == "adult" and not adult:
        raise PortraitError("Confirm that you are 18 or older. Under 18, ask your school to turn this on with your parent's permission", 403)
    st = state(user)
    if st["used"]:
        raise PortraitError("You have already made your avatar from a photo. It can be made only once", 409)
    if st["busy_since"]:
        try:
            if datetime.utcnow() - datetime.fromisoformat(st["busy_since"]) < BUSY_FOR:
                raise PortraitError("Your avatar is already being drawn. Give it a minute", 409)
        except ValueError:
            pass
    cfg, why = config(db)
    if not cfg:
        raise PortraitError(why, 503)
    photo = square(data)                       # in memory only
    _save(user, busy_since=datetime.utcnow().isoformat()); db.commit()
    try:
        picture = finish(_call(photo, cfg))
    except PortraitError:
        _save(user, busy_since=None); db.commit()
        raise
    except Exception as e:
        _save(user, busy_since=None); db.commit()
        import logging
        logging.getLogger("eduverse.portrait").warning("portrait failed for user %s: %s", user.id, str(e)[:200])
        raise PortraitError("The image service did not answer. Try again; your one try is not used", 502)
    finally:
        del photo
    store = get_storage()
    old = st["token"]
    token = secrets.token_hex(12)
    store.put(KEY.format(token=token), picture)
    if old:
        try:
            store.delete(KEY.format(token=old))
        except Exception:
            pass
    _save(user, token=token, used=True, made_at=datetime.utcnow().isoformat() + "Z", busy_since=None,
          mock=cfg["provider"] == "mock")
    prof = dict(user.profile or {}); prof["avatar"] = f"p-{token}"; user.profile = prof
    db.commit()
    return status(db, user)


def remove(db, user) -> dict:
    """Delete the drawing. The one try stays used; the student goes back to a picture from the set."""
    from .storage import get_storage
    st = state(user)
    if st["token"]:
        try:
            get_storage().delete(KEY.format(token=st["token"]))
        except Exception:
            pass
    prof = dict(user.profile or {})
    if prof.get("avatar") == f"p-{st['token']}":
        prof.pop("avatar", None)
    user.profile = prof
    _save(user, token=None, made_at=None, mock=None)
    db.commit()
    return status(db, user)


def allow_again(db, user) -> dict:
    """An admin gives the student one more try (a bad photo, a new look). The old drawing stays until replaced."""
    st = state(user)
    _save(user, used=False, busy_since=None, tries=st["tries"] + 1)
    db.commit()
    return status(db, user)


def set_consent(user, on: bool, by: str):
    """The school records (or withdraws) a parent's consent. Withdrawing also deletes the drawing, as the parent asked."""
    prof = dict(user.profile or {})
    if on:
        prof["parent_consent_photo"] = {"by": by, "at": datetime.utcnow().isoformat() + "Z"}
    else:
        prof.pop("parent_consent_photo", None)
    user.profile = prof


def admin_view(user) -> dict:
    st = state(user)
    return {"made": bool(st["token"]), "used": st["used"], "consent": bool(consent(user)), "tries": st["tries"]}

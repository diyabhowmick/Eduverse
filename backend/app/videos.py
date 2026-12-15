"""YouTube player (v59). EduVerse only plays YouTube's own player; nothing is uploaded or copied. This module reads a
link the learner pasted and keeps a short list of what they played, in their profile."""
import re
from datetime import datetime
from urllib.parse import urlparse, parse_qs

MAX_RECENT = 20
_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")
_LIST = re.compile(r"^[A-Za-z0-9_-]{10,64}$")
_HOSTS = {"youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be", "www.youtube-nocookie.com", "youtube-nocookie.com"}


class VideoError(Exception):
    pass


def _seconds(t: str) -> int:
    """'90', '1m30s', '1h2m3s' -> seconds."""
    t = (t or "").strip().lower()
    if t.isdigit():
        return int(t)
    m = re.fullmatch(r"(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?", t)
    if not m or not any(m.groups()):
        return 0
    h, mi, s = (int(x or 0) for x in m.groups())
    return h * 3600 + mi * 60 + s


def parse(link: str) -> dict:
    """A YouTube link (or a bare video id) -> {"id", "list", "start"}. Raises VideoError for anything else."""
    link = (link or "").strip()
    if _ID.match(link):
        return {"id": link, "list": "", "start": 0}
    if not re.match(r"^https?://", link, re.I):
        link = "https://" + link
    u = urlparse(link)
    host = (u.hostname or "").lower()
    if host not in _HOSTS:
        raise VideoError("Paste a link from youtube.com or youtu.be")
    q = parse_qs(u.query)
    parts = [p for p in u.path.split("/") if p]
    vid = ""
    if host == "youtu.be":
        vid = parts[0] if parts else ""
    elif q.get("v"):
        vid = q["v"][0]
    elif len(parts) >= 2 and parts[0] in ("embed", "shorts", "live", "v"):
        vid = parts[1]
    lst = (q.get("list") or [""])[0]
    if vid and not _ID.match(vid):
        raise VideoError("That YouTube link has a video id that does not look right")
    if lst and not _LIST.match(lst):
        lst = ""
    if not vid and not lst:
        raise VideoError("That link is not a YouTube video or playlist")
    start = _seconds((q.get("t") or q.get("start") or [""])[0])
    return {"id": vid, "list": lst, "start": min(start, 24 * 3600)}


def key(v: dict) -> str:
    return v["id"] or "list:" + v["list"]


def recent(user) -> list:
    return list(((user.profile or {}).get("videos") or {}).get("recent") or [])


def remember(user, v: dict, title: str = "") -> dict:
    item = {**v, "title": (title or "").strip()[:200], "at": datetime.utcnow().isoformat(timespec="seconds")}
    rows = [r for r in recent(user) if key(r) != key(v)]
    if not item["title"]:
        old = next((r for r in recent(user) if key(r) == key(v)), None)
        item["title"] = (old or {}).get("title", "")
    rows = [item, *rows][:MAX_RECENT]
    prof = dict(user.profile or {}); prof["videos"] = {**(prof.get("videos") or {}), "recent": rows}; user.profile = prof
    return item


def forget(user, k: str | None):
    rows = [] if k is None else [r for r in recent(user) if key(r) != k]
    prof = dict(user.profile or {}); prof["videos"] = {**(prof.get("videos") or {}), "recent": rows}; user.profile = prof


def school_rule(db, user) -> dict:
    """On unless the learner's school has turned it off. Off for a class during its exam window, unless the school
    chose to keep videos on in exams."""
    if not user.school_id:
        return {"enabled": True}
    from .models import School
    s = db.get(School, user.school_id)
    rule = {"enabled": True, "off_in_exams": True, **(((s.rules if s else None) or {}).get("youtube") or {})}
    if not rule["enabled"]:
        return {**rule, "why": "school"}
    if rule["off_in_exams"]:
        from .routers.student import rules_for
        exam = rules_for(db, user).get("exam_mode")
        if exam:
            return {**rule, "enabled": False, "why": "exam", "exam": exam}
    return rule


def title_of(v: dict) -> str:
    """YouTube's public oEmbed title, or "" if it cannot be reached in a few seconds."""
    try:
        import requests
        url = f"https://www.youtube.com/watch?v={v['id']}" if v["id"] else f"https://www.youtube.com/playlist?list={v['list']}"
        r = requests.get("https://www.youtube.com/oembed", params={"url": url, "format": "json"}, timeout=4)
        return (r.json().get("title") or "")[:200] if r.ok else ""
    except Exception:
        return ""


def clean_video(v) -> dict:
    """The video a note or board was made beside: only its YouTube id, playlist and title are kept."""
    if not isinstance(v, dict):
        return {}
    vid, lst = str(v.get("id") or "")[:20], str(v.get("list") or "")[:64]
    ok = lambda s: all(c.isalnum() or c in "-_" for c in s)
    if not (vid or lst) or not ok(vid) or not ok(lst):
        return {}
    return {"id": vid, "list": lst, "title": str(v.get("title") or "")[:200]}

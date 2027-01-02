"""The AI layer of the second brain. It only ever uses the learner's own key: there is no fallback to EduVerse's key.

To add a provider (Gemini next): one entry in PROVIDERS, one branch each in _models and _ask."""
import json
import re
import threading
import urllib.error
import urllib.request
from datetime import datetime

from fastapi import HTTPException

from . import hardening as H
from .models import BrainKey, BrainPref, BrainUsage

PROVIDERS = {"anthropic": "Claude", "openai": "ChatGPT"}
BASE = {"anthropic": "https://api.anthropic.com/v1", "openai": "https://api.openai.com/v1"}
TIMEOUT = 90
_SLOTS = threading.BoundedSemaphore(8)      # slow answers must not use up every thread of the server


def _headers(provider, key):
    h = {"Content-Type": "application/json"}
    if provider == "anthropic":
        return {**h, "x-api-key": key, "anthropic-version": "2023-06-01"}
    return {**h, "Authorization": "Bearer " + key}


def _http(provider, key, path, body=None, timeout=TIMEOUT):
    """One request. Every failure becomes a sentence the learner can act on; the key is never part of it."""
    name = PROVIDERS[provider]
    req = urllib.request.Request(BASE[provider] + path, json.dumps(body).encode() if body is not None else None, _headers(provider, key))
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read())
    except urllib.error.HTTPError as e:
        try:
            msg = str((json.loads(e.read()).get("error") or {}).get("message") or "")
        except Exception:
            msg = ""
        low = msg.lower()
        if e.code in (401, 403):
            raise HTTPException(422, f"{name} did not accept this API key. Check it, or make a new one, and save it again.")
        if "credit" in low or "quota" in low or "billing" in low:
            raise HTTPException(402, f"Your {name} API account has no credit left. Add credit there and try again. A {name} subscription does not include API credit.")
        if e.code == 429:
            raise HTTPException(429, f"{name} is limiting requests on your key. Wait a minute and try again.")
        if e.code == 404 or "model" in low:
            raise HTTPException(422, f"{name} could not use the chosen model. Pick another one in AI settings.")
        print(f"[EV BRAIN] {provider} answered {e.code}", flush=True)
        raise HTTPException(502, f"{name} could not answer just now ({e.code}). Try again in a moment.")
    except (urllib.error.URLError, TimeoutError, OSError, ValueError):
        raise HTTPException(502, f"{name} could not be reached. Try again in a moment.")


# what a key can list but cannot chat with
_NOT_CHAT = re.compile(r"audio|realtime|image|tts|whisper|transcri|embed|moderation|dall|instruct|search|codex|sora|babbage|davinci|computer", re.I)


def models(provider, key) -> list[str]:
    """The models this key can use, newest first. Also the key check: it costs nothing."""
    data = _http(provider, key, "/models" + ("?limit=100" if provider == "anthropic" else ""), timeout=20).get("data") or []
    if provider == "openai":
        data = [m for m in data if re.match(r"(gpt-|o\d|chatgpt)", m.get("id", "")) and not _NOT_CHAT.search(m["id"])]
        data.sort(key=lambda m: -(m.get("created") or 0))
    return [m["id"] for m in data if m.get("id")][:40]


def pick_model(provider, ids: list[str]) -> str:
    """A sensible start: the newest mid-priced model. The learner can change it."""
    want = ("sonnet",) if provider == "anthropic" else ("mini",)
    return next((i for i in ids if any(w in i for w in want)), ids[0] if ids else "")


def _ask(provider, key, model, system, turns, max_tokens, as_json):
    """Returns (text, tokens in, tokens out). turns: [{"role": "user"|"assistant", "content": str}]"""
    if provider == "anthropic":
        d = _http(provider, key, "/messages", {"model": model, "max_tokens": max_tokens, "system": system, "messages": turns})
        u = d.get("usage") or {}
        return "".join(b.get("text", "") for b in d.get("content") or [] if b.get("type") == "text"), u.get("input_tokens"), u.get("output_tokens")
    body = {"model": model, "messages": [{"role": "system", "content": system}] + turns}
    if as_json:
        body["response_format"] = {"type": "json_object"}
    d = _http(provider, key, "/chat/completions", body)
    u = d.get("usage") or {}
    return (((d.get("choices") or [{}])[0].get("message") or {}).get("content") or ""), u.get("prompt_tokens"), u.get("completion_tokens")


def month() -> str:
    return datetime.utcnow().strftime("%Y-%m")


def used(db, uid) -> int:
    return sum((r.tokens_in or 0) + (r.tokens_out or 0) for r in db.query(BrainUsage).filter_by(user_id=uid, month=month()))


def active(db, uid) -> BrainKey | None:
    p = db.get(BrainPref, uid)
    k = db.get(BrainKey, (uid, p.provider)) if p and p.provider else None
    return k or db.query(BrainKey).filter_by(user_id=uid).first()


def ask(db, uid, system, turns, max_tokens=1200, as_json=False) -> str:
    k = active(db, uid)
    if not k:
        raise HTTPException(409, "Add your own Claude or ChatGPT API key first, in AI settings.")
    key = H.unseal(k.key_enc)
    if not key:
        raise HTTPException(409, "Your saved API key can no longer be read. Enter it again in AI settings.")
    p = db.get(BrainPref, uid)
    limit = p.token_limit if p else 500000
    if limit and used(db, uid) >= limit:
        raise HTTPException(402, "You have reached the monthly limit you set. Raise it in AI settings to go on.")
    H.guard(f"brain-ai:{uid}", 20, 60, "Eddy needs a moment. Try again in a minute.")
    provider, model = k.provider, k.model
    db.commit()                              # gives the database connection back while the model thinks
    if not _SLOTS.acquire(timeout=20):
        raise HTTPException(503, "Eddy is talking with many people right now. Try again in a moment.")
    try:
        text, tin, tout = _ask(provider, key, model, system, turns, max_tokens, as_json)
    finally:
        _SLOTS.release()
    u = db.get(BrainUsage, (uid, month(), provider))
    if not u:
        u = BrainUsage(user_id=uid, month=month(), provider=provider, tokens_in=0, tokens_out=0, calls=0)
        db.add(u)
    u.tokens_in += int(tin or 0); u.tokens_out += int(tout or 0); u.calls += 1
    db.commit()
    if not text.strip():
        raise HTTPException(502, f"{PROVIDERS[provider]} sent back an empty answer. Try again.")
    return text.strip()


def ask_json(db, uid, system, prompt, max_tokens=1800) -> dict:
    text = ask(db, uid, system + "\nAnswer with one JSON object and nothing else.", [{"role": "user", "content": prompt}], max_tokens, True)
    m = re.search(r"\{.*\}", text, re.S)
    try:
        d = json.loads(m.group(0)) if m else None
    except ValueError:
        d = None
    if not isinstance(d, dict):
        raise HTTPException(502, "Eddy's answer came back garbled. Try again.")
    return d

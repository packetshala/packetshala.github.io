"""Google Gemini as a second AI provider for the PacketShala assistant (REST API).

Gemini has a free tier (a limited number of requests per minute and per day,
set by Google per project). Model names change often, so PacketShala asks the API
which models exist and picks the newest "Flash" model unless the user chose one;
if a chosen model disappears, it picks again by itself.
"""
from __future__ import annotations

import json
import re
import time
from typing import Any, Iterator

import httpx2

BASE = "https://generativelanguage.googleapis.com/v1beta"
SKIP = ("embedding", "image", "tts", "live", "audio", "aqa", "robotics", "computer-use", "veo", "imagen", "learnlm", "vision")


class GeminiError(Exception):
    def __init__(self, code: int, msg: str, model_missing: bool = False, try_other: bool = False):
        super().__init__(msg)
        self.code = code
        self.msg = msg
        self.model_missing = model_missing
        self.try_other = try_other  # another model may still answer (limit used up, or overloaded)


def make_http() -> httpx2.Client:
    return httpx2.Client(timeout=httpx2.Timeout(connect=15, read=180, write=60, pool=60), follow_redirects=True)


def clean_key(k: str) -> str:
    return k.strip().strip('"\'').strip()


def valid_key(k: str) -> bool:
    """Old keys start with AIza, new AI Studio "auth keys" with AQ. - accept any plausible token, Google decides."""
    return 20 <= len(k) <= 300 and all(33 <= ord(c) < 127 for c in k) and not k.startswith("sk-ant-")


def _limit_error(details: list[Any]) -> GeminiError:
    """Which free limit was hit: the one per day or the one per minute."""
    ds = [d for d in details if isinstance(d, dict)]
    ids = " ".join(str(v.get("quotaId", "")) for d in ds for v in d.get("violations", []) if isinstance(v, dict))
    if "perday" in ids.lower():
        return GeminiError(429, "Today's free Gemini questions are used up. The limit starts again at midnight Pacific time (about 1 pm in India).", try_other=True)
    m = next((re.fullmatch(r"(\d+)(\.\d+)?s", str(d["retryDelay"])) for d in ds if d.get("retryDelay")), None)
    wait = int(m.group(1)) + 1 if m else 0
    return GeminiError(429, f"Too many questions in a short time for the free tier of Gemini. Wait {f'{wait} seconds' if 0 < wait < 600 else 'a minute'} and ask again.", try_other=True)


def _error(r: httpx2.Response) -> GeminiError:
    try:
        r.read()
        j = r.json().get("error", {})
    except Exception:  # noqa: BLE001
        j = {}
    msg = str(j.get("message") or r.reason_phrase or "")
    reasons = " ".join(str(d.get("reason", "")) for d in j.get("details", []) if isinstance(d, dict))
    if "ACCESS_TOKEN_TYPE_UNSUPPORTED" in reasons and "API key not valid" not in msg:
        return GeminiError(401, "Google did not accept this kind of key. Copy the key again from aistudio.google.com (Get API key); if it keeps failing, create a new key there.")
    if "API_KEY_INVALID" in reasons or "API key not valid" in msg or ("API_KEY" in reasons and r.status_code in (400, 401)):
        return GeminiError(401, "The Gemini API key was rejected. Create a new key at aistudio.google.com (Get API key) and save it in Settings → AI assistant.")
    if r.status_code == 429:
        return _limit_error(j.get("details", []))
    if r.status_code == 403:
        return GeminiError(403, f"Google refused this key: {msg or 'permission denied'}. Make the key again at aistudio.google.com.")
    if r.status_code == 404:
        return GeminiError(404, "This Gemini model is no longer available.", model_missing=True)
    if r.status_code >= 500:
        return GeminiError(503, "Gemini is busy or having a problem. Try again in a minute.", try_other=True)
    return GeminiError(400 if r.status_code < 500 else 502, f"Gemini rejected the request: {msg or r.status_code}")


def _send(method: str, path: str, key: str, body: Any = None, stream: bool = False) -> tuple[httpx2.Client, httpx2.Response]:
    http = make_http()
    try:
        req = http.build_request(method, f"{BASE}/{path}", headers={"x-goog-api-key": key}, json=body)
        r = http.send(req, stream=stream)
    except httpx2.HTTPError:
        http.close()
        raise GeminiError(503, "Cannot reach Gemini. Check your internet connection.") from None
    if r.status_code != 200:
        err = _error(r)
        r.close()
        http.close()
        raise err
    return http, r


# ---------------------------------------------------------------------------
# models
# ---------------------------------------------------------------------------
def _version(mid: str) -> tuple[float, ...]:
    m = re.search(r"gemini-(\d+)(?:\.(\d+))?", mid)
    return (int(m.group(1)), int(m.group(2) or 0)) if m else (0, 0)


def list_models(key: str) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    token = ""
    for _ in range(10):
        http, r = _send("GET", f"models?pageSize=1000{'&pageToken=' + token if token else ''}", key)
        try:
            j = r.json()
        finally:
            r.close()
            http.close()
        for m in j.get("models", []):
            mid = str(m.get("name", "")).removeprefix("models/")
            if not mid.startswith("gemini") or "generateContent" not in m.get("supportedGenerationMethods", []):
                continue
            if any(s in mid for s in SKIP):
                continue
            out.append({"id": mid, "label": m.get("displayName") or mid})
        token = j.get("nextPageToken") or ""
        if not token:
            break
    out.sort(key=lambda m: (_version(m["id"]), "preview" not in m["id"], m["id"]), reverse=True)
    return out


def pick_default(models: list[dict[str, Any]]) -> str | None:
    """Newest stable Flash (best free-tier choice), then Flash-Lite, then anything."""
    ids = [m["id"] for m in models]
    stable = [i for i in ids if not re.search(r"preview|exp|latest", i)]

    def best(cands: list[str]) -> str | None:
        return max(cands, key=_version) if cands else None

    for pool in (stable, ids):
        for pred in (lambda i: "flash" in i and "lite" not in i, lambda i: "flash" in i):
            got = best([i for i in pool if pred(i)])
            if got:
                return got
    return ids[0] if ids else None


def pick_lite(models: list[dict[str, Any]], exclude: str) -> str | None:
    """Newest stable Flash-Lite: it has its own free limit."""
    ids = [m["id"] for m in models if "flash-lite" in m["id"] and m["id"] != exclude and not re.search(r"preview|exp|latest", m["id"])]
    return max(ids, key=_version) if ids else None


_auto: dict[str, Any] = {"key": None, "model": None, "at": 0.0}


def resolve_model(key: str, chosen: str | None, refresh: bool = False, exclude: str | None = None) -> str:
    if chosen and chosen != "auto" and not refresh:
        return chosen
    if not refresh and _auto["key"] == key and _auto["model"] and time.time() - _auto["at"] < 24 * 3600:
        return _auto["model"]
    model = pick_default([m for m in list_models(key) if m["id"] != exclude])
    if not model:
        raise GeminiError(404, "No Gemini text model is available for this key.")
    _auto.update(key=key, model=model, at=time.time())
    return model


# ---------------------------------------------------------------------------
# chat
# ---------------------------------------------------------------------------
def body_for(system: str, messages: list[dict[str, Any]]) -> dict[str, Any]:
    return {
        "systemInstruction": {"parts": [{"text": system}]},
        "contents": [{"role": "model" if m["role"] == "assistant" else "user", "parts": [{"text": m["content"]}]} for m in messages],
    }


STOP = {"STOP": "end_turn", "MAX_TOKENS": "max_tokens", "SAFETY": "refusal", "PROHIBITED_CONTENT": "refusal", "BLOCKLIST": "refusal", "SPII": "refusal", "RECITATION": "refusal"}


def open_stream(key: str, model: str, system: str, messages: list[dict[str, Any]]) -> tuple[httpx2.Client, httpx2.Response]:
    return _send("POST", f"models/{model}:streamGenerateContent?alt=sse", key, body_for(system, messages), stream=True)


def events(http: httpx2.Client, r: httpx2.Response, model: str, line: Any, fallback: bool = False) -> Iterator[bytes]:
    """Turn Gemini's server-sent events into PacketShala's NDJSON chat lines."""
    stop = None
    usage: dict[str, Any] = {}
    version = model
    try:
        for raw in r.iter_lines():
            if not raw.startswith("data:"):
                continue
            try:
                j = json.loads(raw[5:].strip())
            except ValueError:
                continue
            if j.get("error"):
                yield line({"error": f"Gemini error: {j['error'].get('message', 'unknown')}"})
                return
            if (j.get("promptFeedback") or {}).get("blockReason"):
                stop = "refusal"
            for c in j.get("candidates", [])[:1]:
                for p in (c.get("content") or {}).get("parts", []):
                    if p.get("text") and not p.get("thought"):
                        yield line({"t": p["text"]})
                if c.get("finishReason"):
                    stop = STOP.get(c["finishReason"], "end_turn")
            usage = j.get("usageMetadata") or usage
            version = j.get("modelVersion") or version
        yield line({
            "done": True,
            "stop": stop or "end_turn",
            "model": f"Gemini · {version}",
            "fallback": fallback,
            "usage": {
                "input": usage.get("promptTokenCount", 0) or 0,
                "output": (usage.get("candidatesTokenCount", 0) or 0) + (usage.get("thoughtsTokenCount", 0) or 0),
                "cache_read": 0,
                "cache_write": 0,
            },
        })
    except httpx2.HTTPError:
        yield line({"error": "The connection to Gemini was lost. Ask again."})
    finally:
        r.close()
        http.close()


def generate(key: str, model: str, system: str, text: str) -> dict[str, Any]:
    http, r = _send("POST", f"models/{model}:generateContent", key, body_for(system, [{"role": "user", "content": text}]))
    try:
        return r.json()
    finally:
        r.close()
        http.close()

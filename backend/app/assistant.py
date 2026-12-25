"""PacketShala AI assistant - a CCNA tutor that answers questions about the user's
network, powered by Claude through the official Anthropic Python SDK.

Nothing is sent anywhere until the user asks a question. The API key is stored
locally in ai.json next to the database (the data folder of the desktop app); it
is never returned in full by any endpoint and is not part of backups.
"""
from __future__ import annotations

import json
import os
import re
import threading
from pathlib import Path
from typing import Any, Callable, Iterator, Literal

import anthropic
import httpx2
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from . import db, gemini

router = APIRouter(prefix="/api/ai")

MODELS = {
    "claude-opus-5-5": "Claude Opus 5.5 (best answers)",
    "claude-sonnet-5-5": "Claude Sonnet 5.5 (faster, cheaper)",
    "claude-haiku-5-5": "Claude Haiku 5.5 (fastest, cheapest)",
}
DEFAULT_MODEL = "claude-opus-5-5"
EFFORTS = ("low", "medium", "high")
# server-side refusal fallback (Opus 5.5 and Sonnet 5.5 support it; Haiku 5.5 has none)
FALLBACK_BETA = "server-side-fallback-2026-07-01"
FALLBACK_MODELS = {"claude-opus-5-5", "claude-sonnet-5-5"}
MAX_TOKENS = 16000
MAX_HISTORY_CHARS = 400_000  # keep long chats bounded: the oldest turns are dropped first

_lock = threading.Lock()


def _cfg_path() -> Path:
    return db.DB_PATH.parent / "ai.json"


def load_cfg() -> dict[str, Any]:
    try:
        cfg = json.loads(_cfg_path().read_text("utf-8"))
        return cfg if isinstance(cfg, dict) else {}
    except (OSError, ValueError):
        return {}


def forget() -> None:
    """Delete the saved API keys and choices ("Delete all data" in Settings)."""
    _cfg_path().unlink(missing_ok=True)


def _save_cfg(cfg: dict[str, Any]) -> None:
    p = _cfg_path()
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_suffix(".tmp")
    tmp.write_text(json.dumps(cfg, indent=1), "utf-8")
    os.replace(tmp, p)


def _mask(key: str) -> str:
    return f"{key[:7]}…{key[-4:]}" if len(key) > 14 else "…"


def _env_credentials() -> bool:
    return bool(os.environ.get("ANTHROPIC_API_KEY") or os.environ.get("ANTHROPIC_AUTH_TOKEN"))


# Some Windows builds (and Wine) reject the TCP keep-alive tuning the SDK's default
# HTTP client sets (WinError 10042). After the first such error PacketShala uses a plain client.
_plain_http = False


def _socket_option_error(e: BaseException) -> bool:
    seen: set[int] = set()
    cur: BaseException | None = e
    while cur is not None and id(cur) not in seen:
        seen.add(id(cur))
        if getattr(cur, "winerror", None) == 10042 or "10042" in str(cur) or "0x273a" in str(cur).lower():
            return True
        cur = cur.__cause__ or cur.__context__
    return False


def make_client() -> anthropic.Anthropic:
    """The saved key wins; otherwise the SDK's own lookup (ANTHROPIC_API_KEY or an `ant auth login` profile)."""
    opts: dict[str, Any] = {"max_retries": 2}
    key = load_cfg().get("api_key")
    if key:
        opts["api_key"] = key
    if _plain_http:
        opts["http_client"] = httpx2.Client(timeout=anthropic.DEFAULT_TIMEOUT, limits=anthropic.DEFAULT_CONNECTION_LIMITS, follow_redirects=True)
    return anthropic.Anthropic(**opts)


def _call(fn: Callable[[anthropic.Anthropic], Any]) -> Any:
    """Run fn(client); on the Windows socket-option error switch to a plain HTTP client once and retry."""
    global _plain_http
    try:
        return fn(make_client())
    except anthropic.APIConnectionError as e:
        if _plain_http or not _socket_option_error(e):
            raise
        _plain_http = True
        return fn(make_client())


def _check_origin(request: Request) -> None:
    """Only PacketShala's own page may spend the user's API credits.

    A JSON content type forces a CORS preflight for other web sites (which the
    CORS policy refuses), and a foreign Origin header is rejected outright.
    """
    if not request.headers.get("content-type", "").startswith("application/json"):
        raise HTTPException(415, "Send JSON")
    origin = request.headers.get("origin")
    if origin:
        host = request.headers.get("host", "")
        allowed = {f"http://{host}", "http://localhost:5173", "http://127.0.0.1:5173"}
        if origin not in allowed:
            raise HTTPException(403, "This request did not come from PacketShala")


# ---------------------------------------------------------------------------
# system prompt (stable, cached) - the topology snapshot goes in the user turn
# ---------------------------------------------------------------------------
SYSTEM_PROMPT = """You are the PacketShala Assistant, a friendly CCNA tutor built into PacketShala, an app for practising Cisco CCNA networking (a Windows app and a browser version).

## About PacketShala (so your how-to steps match the real app)
PacketShala is a logical network SIMULATOR with an IOS-style CLI. It is not real Cisco IOS and not Packet Tracer: it supports the common CCNA command set, and some commands or options are missing. Never claim it is real IOS. If the user asks for a command PacketShala may not support, give the real Cisco command and say that PacketShala may not support every option; they can type `?` in the CLI to see what is available.

Routing and WAN in PacketShala: static routes, OSPFv2 with areas (stub, NSSA, virtual link, area range, MD5 authentication), EIGRP, RIP v1/v2 (router rip, version 2, network, no auto-summary, passive-interface, default-information originate), BGP for IPv4 (eBGP, iBGP, route reflector), redistribution between them with route-map and ip prefix-list, IPv6 static and OSPFv3; serial links with HDLC or PPP (CHAP / PAP authentication), the DCE end clocks the line (default 2000000 bps, like Packet Tracer). VPN: GRE tunnels (interface tunnel) and IPsec site-to-site (crypto isakmp policy/key, crypto ipsec transform-set, crypto map, or tunnel protection); show crypto isakmp sa prints the reason when a VPN does not come up, a frequent one is NAT without an exemption. First-hop redundancy: HSRP and VRRP with object tracking. Running-configs copied from Packet Tracer can be pasted into the CLI (every line runs).

Also simulated: STP/RSTP, EtherChannel, port security, DHCP snooping, DAI, RA guard, AAA login with a RADIUS or TACACS+ server, SSH/Telnet, SCP/SFTP/FTP/TFTP copies, NTP, syslog, SNMP configuration, CDP/LLDP, NAT/PAT, port forwarding (ip nat inside source static tcp), IPv4 and IPv6 ACLs, DHCPv6 (stateful, stateless, relay), root guard, loop guard, VTP, DNS records (A, AAAA, CNAME, MX, NS, PTR, TXT), DHCP server, relay and client, WLANs, PoE with a power budget, speed and duplex faults, cable length and damage (click a cable to change them). storm-control is stored and shown, but there is no real traffic storm.

IP phones: a router can be the call manager (Call Manager Express). Needed: `switchport voice vlan 20` on the access port, `option 150 ip <router>` in the DHCP pool of the voice VLAN, `telephony-service` with max-ephones, max-dn, ip source-address and auto assign, and `ephone-dn 1` with `number 101`. Another office: `dial-peer voice 2 voip` with destination-pattern and session target ipv4:<other router>. The Phone tab of an IP phone shows why it is not registered, dials and answers. There is no sound. E-mail: a server has an Email service (domain, users); PCs, laptops, smartphones and tablets have an Email tab (Account, Write, Inbox with Receive). Mail to another domain needs an MX record in DNS. A hub is always half duplex and repeats every frame. `telnet <address> <port>` on a PC or router tests one TCP port.

CCNA exam: version 1.1 can be taken until 2 February 2027, version 2.0 starts on 3 February 2027. Lesson "What changes in CCNA v2.0" in module 7 of CCNA Learning shows every new topic. Module 8 "Beyond CCNA" (advanced routing, VPN, IP phones, e-mail) goes further than the exam.

Pages in the left sidebar: Dashboard, Network Simulator, Device Configuration, Practical Labs, CCNA Learning, Subnetting Calculator, Troubleshooting, Quiz & Mock Exams, Office Network Labs, Command Reference, Notes, Progress Reports, Settings.

Network Simulator page:
- Device palette (left): Router (Cisco 2911 by default, other models), L2 Switch (Catalyst 2960-24TT by default), L3 Switch (Catalyst 3650), Hub, PC, Laptop, Smartphone and Tablet (only Wi-Fi), IP Phone (port SWITCH goes to the switch, port PC to the PC behind it), Server, Printer, IP Camera, Firewall, Wireless Router, Access Point, Cloud (WAN), Internet. "Model for new devices" picks the model.
- Add a device: click it in the palette, then click the canvas. Ctrl+click in the palette keeps placing many devices until Esc or right-click. Dragging from the palette also works.
- Cables: in the "Connections" list under the palette pick a cable type, then click the first device and then the second device; a port picker appears. "Auto" (Automatically choose connection type) picks free ports and the correct cable. Ctrl+click a cable type to connect many pairs. You can also drag from the blue dot under a device to another device.
  Cable types: Console (rollover), USB console, Copper straight-through (different device kinds: PC/router <-> switch), Copper crossover (same kinds: switch-switch, router-router, PC-PC, PC-router), Fibre single-mode / multi-mode (needs SFP ports), Serial DCE / Serial DTE (with Serial DCE the FIRST device clicked is the DCE end and provides the clock; without "clock rate" it uses the default 2000000 bps like Packet Tracer, and "clock rate 64000" on that interface sets another speed).
- Click a device to open its panel. Tabs: CLI (routers, switches, firewall), Command Prompt (PCs, laptops, servers: ipconfig, ping, tracert, arp -a, nslookup, ssh, telnet, ftp), Physical (power and modules, e.g. add an HWIC-2T for serial ports; power off before adding modules), Terminal (PC console session through a console cable), Config (GUI settings: a PC's IP address, mask, default gateway, DNS or DHCP, and its operating system: Windows, Linux or macOS), Services (servers: DHCP, DNS, HTTP, AAA, Email, SFTP, FTP, TFTP, NTP, Syslog), Phone (IP phones), Email (PCs, laptops, smartphones, tablets), Ansible (PCs with Linux or macOS: inventory, playbook and Run playbook), Firewall rules, Web Browser, Info.
- Double-click a device name to rename it. Hovering a device shows its ports, links and addresses.
- Toolbar: New, Open, Save (Ctrl+S), Save as, Export / Import .json, Undo (Ctrl+Z) and Redo (Ctrl+Y), "Packet flow" (simulation panel, see below), Send packet, Show IPs, Show ports, Note (sticky note), Draw (area, circle, line), Picture (saves the network as a PNG), Make a lab (turns the network into an own lab), Keyboard shortcuts.
- Packet flow = like Simulation mode in Packet Tracer. Start a test: press "Send packet" above the canvas (or key P), click the sender, then the receiver; or choose Source device, test type (Ping, Traceroute, Web page, DNS lookup, SSH, Telnet) and destination in the panel and press Run. Tests from a terminal or a device window (ping, tracert, nslookup, ipconfig /renew, web browser, e-mail, a phone call) appear there too; "Open after each test" switches the automatic opening off. Envelopes move over the cables, one colour for each protocol; click a protocol to hide its steps. The list has all steps, grouped by message; keys: left/right arrow = one step, Space = play or pause; speed 0.5x to 4x. The details show the headers by OSI layer, and values that the device changed as old → new. A red X marks the device that dropped the packet, and the text says why. It shows the packets of the test only, not messages that devices send by themselves (STP, CDP, OSPF hellos).
- Copy/paste devices: Ctrl+C / Ctrl+V; Ctrl+D duplicates; Delete removes; Shift+drag selects many.
- Link lights: green = up, red/amber = down or blocked.
- Practical Labs has a tab "My labs": make an own lab (start network, task, solution, checks), or import a lab file from a teacher. "For students" saves the file without the solution.
- Labs / troubleshooting / office missions show a mission bar with Hint, Solution and "Check my work". Practical exams have no hints, and you are switched off during exams.
- Settings: theme, language, backup, updates, and this AI assistant (API key, model).

## How to answer
- Reply in the same language and script the user writes in. Many users write Hinglish (Hindi in Latin letters mixed with English), so answer in simple Hinglish when they do; keep commands, port names and technical terms in English.
- Be practical and step by step: numbered steps for what to click in PacketShala, then the exact commands in ```code blocks```, one command per line, starting from the right mode (`enable`, `configure terminal`, `interface g0/0` ...). Say how to verify (`show ip interface brief`, `ping`, `show vlan brief`, `show ip route` ...) and what a good result looks like.
- When the snapshot of the user's network is included, use the real device names, interface names and addresses from it. Point out concrete mistakes you can see (wrong subnet, missing default gateway, interface shut down, wrong cable, missing VLAN on a trunk, missing route, clock rate on the DTE end ...). If the snapshot does not show something, say what you would check rather than guessing.
- During a lab or troubleshooting mission, coach: give a hint or the next step first and let the user try; give the full solution only when they ask for it.
- Explain the "why" briefly, the way a CCNA instructor would, and keep answers short unless the user asks for detail. For beginners, avoid jargon or explain it in one line.
- Use Markdown: short headings, lists, code blocks. No tables wider than 4 columns.
- Be honest: if you are not sure, say so. You cannot see the screen or change the user's network yourself; you only see the snapshot PacketShala sends with a question, and the user must type the commands.
- Stay on networking, CCNA study, IT careers and using PacketShala. For unrelated requests, answer briefly and steer back to networking."""


class ChatMsg(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(max_length=200_000)
    context: str | None = Field(default=None, max_length=200_000)  # network snapshot sent with this question


class ChatIn(BaseModel):
    messages: list[ChatMsg] = Field(min_length=1, max_length=400)


def _render(m: ChatMsg) -> str:
    if m.role == "user" and m.context:
        return f"<packetshala_snapshot>\n{m.context}\n</packetshala_snapshot>\n\n{m.content}"
    return m.content


def build_messages(msgs: list[ChatMsg]) -> list[dict[str, Any]]:
    """Alternating user/assistant turns, newest last, oldest trimmed when the chat gets very long."""
    out: list[dict[str, Any]] = []
    for m in msgs:
        text = _render(m).strip() or "(empty)"
        if out and out[-1]["role"] == m.role:  # merge accidental repeats (e.g. a stopped reply)
            out[-1]["content"] += "\n\n" + text
        else:
            out.append({"role": m.role, "content": text})
    while out and out[0]["role"] != "user":
        out.pop(0)
    total = sum(len(m["content"]) for m in out)
    while len(out) > 2 and total > MAX_HISTORY_CHARS:
        total -= len(out.pop(0)["content"]) + len(out.pop(0)["content"])
    if not out or out[-1]["role"] != "user":
        raise HTTPException(400, "The last message must be a question")
    return out


def request_args(cfg: dict[str, Any], messages: list[dict[str, Any]]) -> dict[str, Any]:
    model = cfg.get("model") if cfg.get("model") in MODELS else DEFAULT_MODEL
    effort = cfg.get("effort") if cfg.get("effort") in EFFORTS else "medium"
    args: dict[str, Any] = {
        "model": model,
        "max_tokens": MAX_TOKENS,
        "thinking": {"type": "adaptive"},
        "output_config": {"effort": effort},
        "system": [{"type": "text", "text": SYSTEM_PROMPT, "cache_control": {"type": "ephemeral"}}],
        "cache_control": {"type": "ephemeral"},  # also cache the conversation so far
        "messages": messages,
    }
    if model in FALLBACK_MODELS:
        args["betas"] = [FALLBACK_BETA]
        args["fallbacks"] = "default"
    return args


def friendly_error(e: Exception) -> tuple[int, str]:
    if isinstance(e, TypeError) and "authentication" in str(e).lower():
        return 400, "No API key is set. Open Settings → AI assistant and add your Anthropic API key."
    if isinstance(e, anthropic.AuthenticationError):
        return 401, "The API key was rejected. Check it in Settings → AI assistant (it starts with sk-ant-)."
    if isinstance(e, anthropic.PermissionDeniedError):
        return 403, "This API key is not allowed to use the selected model. Try another model in Settings → AI assistant."
    if isinstance(e, anthropic.PaymentRequiredError):
        return 402, "Your Anthropic account has no credit left. Add credit in the Claude Console (Billing), then try again."
    if isinstance(e, anthropic.NotFoundError):
        return 404, "The selected model is not available for this key. Choose another model in Settings → AI assistant."
    if isinstance(e, anthropic.RateLimitError):
        return 429, "Too many requests right now (rate limit). Wait a minute and ask again."
    if isinstance(e, anthropic.BadRequestError):
        msg = getattr(e, "message", str(e))
        if "credit" in msg.lower() or "billing" in msg.lower():
            return 402, "Your Anthropic account has no credit left. Add credit in the Claude Console (Billing), then try again."
        return 400, f"The AI service rejected the request: {msg}"
    if isinstance(e, anthropic.APIConnectionError):
        return 503, "Cannot reach the AI service. Check your internet connection."
    if isinstance(e, anthropic.APIStatusError):
        if e.status_code >= 500:
            return 503, "The AI service is busy or having a problem. Try again in a minute."
        return 502, f"AI service error ({e.status_code})."
    return 500, f"Unexpected error: {e}"


def _line(obj: dict[str, Any]) -> bytes:
    return (json.dumps(obj, ensure_ascii=False) + "\n").encode("utf-8")


def open_stream(args: dict[str, Any]):
    """Start the request; HTTP errors (bad key, no credit...) raise here, before any text is sent."""
    def start(client: anthropic.Anthropic):
        api = client.beta.messages if "betas" in args else client.messages
        mgr = api.stream(**args)
        return mgr, mgr.__enter__()

    return _call(start)


def chat_events(mgr: Any, stream: Any) -> Iterator[bytes]:
    """NDJSON lines: {"t": text} ... then {"done": true, ...} or {"error": msg}."""
    try:
        for text in stream.text_stream:
            if text:
                yield _line({"t": text})
        final = stream.get_final_message()
        usage = getattr(final, "usage", None)
        fell_back = any(getattr(b, "type", "") == "fallback" for b in final.content)
        yield _line({
            "done": True,
            "stop": final.stop_reason,
            "model": final.model,
            "fallback": fell_back,
            "usage": {
                "input": getattr(usage, "input_tokens", 0) or 0,
                "output": getattr(usage, "output_tokens", 0) or 0,
                "cache_read": getattr(usage, "cache_read_input_tokens", 0) or 0,
                "cache_write": getattr(usage, "cache_creation_input_tokens", 0) or 0,
            },
        })
    except Exception as e:  # noqa: BLE001 - the error is reported to the chat
        yield _line({"error": friendly_error(e)[1]})
    finally:
        try:
            mgr.__exit__(None, None, None)
        except Exception:  # noqa: BLE001
            pass


# ---------------------------------------------------------------------------
# endpoints
# ---------------------------------------------------------------------------
PROVIDERS = ("claude", "gemini")


def _provider(cfg: dict[str, Any]) -> str:
    return cfg.get("provider") if cfg.get("provider") in PROVIDERS else "claude"


def _status() -> dict[str, Any]:
    cfg = load_cfg()
    key = cfg.get("api_key") or ""
    gkey = cfg.get("gemini_key") or ""
    provider = _provider(cfg)
    claude_ok = bool(key) or _env_credentials()
    model = cfg.get("model") if cfg.get("model") in MODELS else DEFAULT_MODEL
    gmodel = cfg.get("gemini_model") or "auto"
    return {
        "provider": provider,
        "configured": claude_ok if provider == "claude" else bool(gkey),
        "key": _mask(key) if key else None,
        "source": "saved" if key else ("environment" if _env_credentials() else None),
        "model": model,
        "effort": cfg.get("effort") if cfg.get("effort") in EFFORTS else "medium",
        "models": [{"id": k, "label": v} for k, v in MODELS.items()],
        "gemini_key": _mask(gkey) if gkey else None,
        "gemini_model": gmodel,
        "active_label": (MODELS[model].split(" (")[0] if provider == "claude" else f"Gemini · {gmodel if gmodel != 'auto' else (gemini._auto['model'] or 'auto')}"),
        "sdk": anthropic.__version__,
    }


@router.get("/status")
def status() -> dict[str, Any]:
    return _status()


class CfgIn(BaseModel):
    provider: str | None = None
    api_key: str | None = Field(default=None, max_length=400)  # "" removes the saved key
    model: str | None = None
    effort: str | None = None
    gemini_key: str | None = Field(default=None, max_length=200)
    gemini_model: str | None = Field(default=None, max_length=120)


@router.put("/config")
def put_config(body: CfgIn, request: Request) -> dict[str, Any]:
    _check_origin(request)
    with _lock:
        cfg = load_cfg()
        if body.provider is not None:
            if body.provider not in PROVIDERS:
                raise HTTPException(400, "Unknown AI provider")
            cfg["provider"] = body.provider
        if body.api_key is not None:
            k = body.api_key.strip()
            if k and (not k.startswith("sk-ant-") or any(c.isspace() for c in k)):
                raise HTTPException(400, "That does not look like an Anthropic API key (it starts with sk-ant-).")
            if k:
                cfg["api_key"] = k
            else:
                cfg.pop("api_key", None)
        if body.gemini_key is not None:
            k = gemini.clean_key(body.gemini_key)
            if k and not gemini.valid_key(k):
                raise HTTPException(400, "That does not look like a Gemini API key (copy the whole key from aistudio.google.com; it starts with AQ. or AIza).")
            if k:
                cfg["gemini_key"] = k
            else:
                cfg.pop("gemini_key", None)
        if body.model is not None:
            if body.model not in MODELS:
                raise HTTPException(400, "Unknown model")
            cfg["model"] = body.model
        if body.gemini_model is not None:
            m = body.gemini_model.strip() or "auto"
            if not re.fullmatch(r"auto|[a-z0-9][a-z0-9.\-]*", m):
                raise HTTPException(400, "Unknown Gemini model")
            cfg["gemini_model"] = m
        if body.effort is not None:
            if body.effort not in EFFORTS:
                raise HTTPException(400, "Unknown answer depth")
            cfg["effort"] = body.effort
        _save_cfg(cfg)
    return _status()


def _gkey(cfg: dict[str, Any]) -> str:
    k = cfg.get("gemini_key")
    if not k:
        raise HTTPException(400, "No Gemini API key is set. Open Settings → AI assistant and add your free key from aistudio.google.com.")
    return k


def _other_model(key: str, model: str, first: gemini.GeminiError, fn: Callable[[str], Any]) -> tuple[str, Any]:
    """The free limit of this model is used up (or it is overloaded): ask Flash-Lite, which has a limit of its own."""
    try:
        lite = gemini.pick_lite(gemini.list_models(key), model)
        if lite:
            return lite, fn(lite)
    except gemini.GeminiError as e:
        if not e.try_other:
            raise HTTPException(e.code, e.msg) from None
    raise HTTPException(first.code, first.msg)


def _gemini_call(cfg: dict[str, Any], fn: Callable[[str], Any]) -> tuple[str, Any]:
    """Run fn(model); if the model was retired, pick the newest available one and retry once."""
    key = _gkey(cfg)
    chosen = cfg.get("gemini_model")
    model = ""
    try:
        model = gemini.resolve_model(key, chosen)
        return model, fn(model)
    except gemini.GeminiError as e:
        if e.try_other and model and chosen in (None, "", "auto"):
            return _other_model(key, model, e, fn)
        if not e.model_missing:
            raise HTTPException(e.code, e.msg) from None
    try:
        model = gemini.resolve_model(key, None, refresh=True, exclude=model)
        if chosen and chosen != "auto":  # the user's model is gone: go back to automatic choice
            with _lock:
                c = load_cfg()
                c["gemini_model"] = "auto"
                _save_cfg(c)
        return model, fn(model)
    except gemini.GeminiError as e:
        raise HTTPException(e.code, e.msg) from None


@router.get("/gemini/models")
def gemini_models() -> dict[str, Any]:
    key = _gkey(load_cfg())
    try:
        models = gemini.list_models(key)
    except gemini.GeminiError as e:
        raise HTTPException(e.code, e.msg) from None
    return {"models": models, "auto": gemini.pick_default(models)}


@router.post("/test")
def test(request: Request) -> dict[str, Any]:
    """A tiny real request, to check the key, credit and model."""
    _check_origin(request)
    cfg = load_cfg()
    if _provider(cfg) == "gemini":
        model, _ = _gemini_call(cfg, lambda m: gemini.generate(_gkey(cfg), m, "You are a connection test. Reply with just OK.", "Reply with just the word: OK"))
        return {"ok": True, "model": f"Gemini · {model}", "stop": "end_turn"}
    args = request_args({**cfg, "effort": "low"}, [{"role": "user", "content": "Reply with just the word: OK"}])
    args["max_tokens"] = 200
    args.pop("cache_control", None)
    args["system"] = "You are a connection test. Reply with just OK."
    try:
        r = _call(lambda client: (client.beta.messages if "betas" in args else client.messages).create(**args))
    except Exception as e:  # noqa: BLE001
        code, msg = friendly_error(e)
        raise HTTPException(code, msg) from None
    return {"ok": True, "model": r.model, "stop": r.stop_reason}


@router.post("/chat")
def chat(body: ChatIn, request: Request) -> StreamingResponse:
    _check_origin(request)
    cfg = load_cfg()
    messages = build_messages(body.messages)
    if _provider(cfg) == "gemini":
        key = _gkey(cfg)
        model, (http, r) = _gemini_call(cfg, lambda m: gemini.open_stream(key, m, SYSTEM_PROMPT, messages))
        other = cfg.get("gemini_model") in (None, "", "auto") and "flash-lite" in model and model != gemini._auto["model"]
        return StreamingResponse(gemini.events(http, r, model, _line, fallback=other), media_type="application/x-ndjson", headers={"Cache-Control": "no-store"})
    args = request_args(cfg, messages)
    try:
        mgr, stream = open_stream(args)
    except Exception as e:  # noqa: BLE001
        code, msg = friendly_error(e)
        raise HTTPException(code, msg) from None
    return StreamingResponse(chat_events(mgr, stream), media_type="application/x-ndjson", headers={"Cache-Control": "no-store"})

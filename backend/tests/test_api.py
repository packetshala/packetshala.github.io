import os
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))  # makes "app" importable from any folder

os.environ["PACKETSHALA_DB"] = os.path.join(tempfile.mkdtemp(), "test.db")

from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402


def client():
    c = TestClient(app, base_url="http://127.0.0.1:8000")
    c.__enter__()
    return c


def test_health_and_settings():
    c = client()
    assert c.get("/api/health").json()["ok"] is True
    c.put("/api/settings", json={"theme": "dark", "language": "hi"})
    assert c.get("/api/settings").json() == {"theme": "dark", "language": "hi"}


def test_projects_crud():
    c = client()
    p = c.post("/api/projects", json={"name": "Lab A", "data": {"devices": {"a": {}}, "links": []}}).json()
    assert p["devices"] == 1
    assert c.get(f"/api/projects/{p['id']}").json()["data"]["devices"] == {"a": {}}
    c.put(f"/api/projects/{p['id']}", json={"name": "Lab B"})
    d = c.post(f"/api/projects/{p['id']}/duplicate").json()
    assert d["name"] == "Lab B (copy)"
    names = [x["name"] for x in c.get("/api/projects").json()]
    assert "Lab B" in names and "Lab B (copy)" in names
    c.delete(f"/api/projects/{d['id']}")
    assert all(x["id"] != d["id"] for x in c.get("/api/projects").json())


def test_progress_quiz_activity_notes_backup():
    c = client()
    assert c.put("/api/progress/lab/lab01", json={"status": "completed"}).json()["completed_at"]
    c.put("/api/progress/topic/m1-osi", json={"bookmarked": True})
    c.put("/api/progress/trouble/t1", json={"solved": True, "hints_used": 2, "attempt": True})
    prog = c.get("/api/progress").json()
    assert prog["labs"][0]["status"] == "completed"
    assert prog["topics"][0]["bookmarked"] == 1
    assert prog["trouble"][0]["hints_used"] == 2
    a = c.post("/api/quiz-attempts", json={"mode": "topic", "title": "OSI", "total": 4, "correct": 3, "details": [{"topic": "osi", "ok": True}]}).json()
    assert a["percent"] == 75.0
    c.post("/api/activity/heartbeat", json={"minutes": 2})
    act = c.get("/api/activity?days=7").json()
    assert act["total_minutes"] >= 2 and len(act["series"]) == 7
    n = c.post("/api/notes", json={"title": "VLAN cmds", "content": "switchport access vlan 10", "tags": "vlan"}).json()
    assert c.get("/api/notes?q=access").json()[0]["id"] == n["id"]
    backup = c.get("/api/backup").json()
    assert backup["tables"]["notes"][0]["title"] == "VLAN cmds"
    c.post("/api/reset", json={"scope": "all"})
    assert c.get("/api/notes").json() == []
    r = c.post("/api/backup/import", json=backup).json()
    assert r["imported"]["notes"] == 1
    assert c.get("/api/notes").json()[0]["title"] == "VLAN cmds"
    assert c.post("/api/backup/import", json={"foo": 1}).status_code == 400


def _fake_exe(version: str, product: str = "PacketShala") -> bytes:
    def s(k, v):
        return k.encode("utf-16-le") + b"\x00\x00" + b"\x00\x00" + v.encode("utf-16-le") + b"\x00\x00"
    return b"MZ" + b"\x00" * 1_200_000 + s("ProductName", product) + s("ProductVersion", version)


def test_desktop_update(tmp_path, monkeypatch):
    import io
    import zipfile

    c = client()
    assert c.get("/api/app/info").json()["desktop"] is False
    assert c.post("/api/app/update", content=b"x").status_code == 400  # browser mode: no in-app update
    exe = tmp_path / "PacketShala.exe"
    exe.write_bytes(b"old")
    monkeypatch.setenv("PACKETSHALA_EXE", str(exe))
    assert c.get("/api/app/info").json()["desktop"] is True
    assert c.post("/api/app/update", content=b"hello").status_code == 400
    assert c.post("/api/app/update", content=_fake_exe("9.9.9", "Other")).status_code == 400
    r = c.post("/api/app/update", content=_fake_exe("9.0.0")).json()
    assert r["new"] == "9.0.0" and r["newer"] is True
    assert (tmp_path / "PacketShala.new.exe").read_bytes()[:2] == b"MZ"
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("PacketShala.exe", _fake_exe("1.0.0"))
    r = c.post("/api/app/update", content=buf.getvalue()).json()
    assert r["new"] == "1.0.0" and r["newer"] is False
    # the app is being renamed: a PacketShala update (zip with PacketShala.exe) is accepted too
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("README.txt", "x")
        z.writestr("PacketShala.exe", _fake_exe("1.7.0", "PacketShala"))
    r = c.post("/api/app/update", content=buf.getvalue()).json()
    assert r["new"] == "1.7.0" and r["product"] == "PacketShala"
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("Other.exe", _fake_exe("1.7.0", "PacketShala"))
    assert c.post("/api/app/update", content=buf.getvalue()).status_code == 400


def test_real_exe_version():
    from app.desktop import exe_info

    exe = Path(__file__).resolve().parents[2] / "PacketShala.exe"
    if exe.exists():
        assert exe_info(exe.read_bytes())["ProductName"] == "PacketShala"


def test_update_script():
    from app.desktop import update_script

    b = update_script(Path("C:/PacketShala/PacketShala.new.exe"), Path("C:/PacketShala/PacketShala.exe"))
    assert b"\r\r" not in b and b.count(b"\r\n") == b.count(b"\n")
    assert b"move /y" in b and b"timeout" not in b and b.startswith(b"@echo off")


def test_update_rename_to_packetshala():
    from app.desktop import update_script, update_target

    old = Path("C:/Apps/NetLab.exe")  # installed before the rename
    new = Path("C:/Apps/PacketShala.new.exe")
    target = Path("C:/Apps/PacketShala.exe")
    assert update_target(old, "NetLab") == old
    assert update_target(old, "PacketShala") == target
    assert update_target(target, "PacketShala") == target
    assert update_target(Path("C:/x/Mine.exe"), "PacketShala") == Path("C:/x/Mine.exe")  # a renamed EXE keeps its name
    b = update_script(new, old, target).decode()
    assert b.count("\r\n") == b.count("\n") and "\r\r" not in b
    # the new EXE is moved in before the old one is deleted, and only the new one is started
    # (str() of a path uses \ on Windows and / elsewhere, as the script does)
    assert b.index(f'move /y "{new}" "{target}"') < b.index(f'del /f /q "{old}"')
    assert f'start "" "{target}"' in b and f'start "" "{old}"' not in b


def test_update_in_folders_with_special_characters():
    """"New folder (2)", "R&D" or "100%": backend/packaging/test_update.ps1 does the whole update on Windows."""
    from app.desktop import script_command, update_script

    home = Path("C:/New folder (2)/R&D 100%")
    exe = home / "PacketShala (1).exe"  # the name a browser gives to a second download
    assert script_command(home / "u.bat") == f'cmd /d /s /c ""{home / "u.bat"}""'
    b = update_script(home / "PacketShala.new.exe", exe).decode()
    assert f'start "" "{str(exe).replace("%", "%%")}"' in b and "100%%" in b


def test_data_from_netlab_days(tmp_path, monkeypatch):
    """Data of NetLab 1.6.x (NetLab-data, netlab.db, old backups, old EXE names) is taken over."""
    import importlib
    import io
    import sqlite3
    import sys
    import zipfile

    from app import db, desktop

    # database file
    d = tmp_path / "data"
    d.mkdir()
    con = sqlite3.connect(d / "netlab.db")
    con.execute("CREATE TABLE t (x)")
    con.commit()
    con.close()  # Windows cannot rename an open file
    db._rename_old_db(d / "packetshala.db")
    assert (d / "packetshala.db").exists() and not (d / "netlab.db").exists()
    db._rename_old_db(d / "packetshala.db")  # second start: nothing to do
    assert (d / "packetshala.db").exists()

    # data folder next to the EXE
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    launcher = importlib.import_module("packetshala_launcher")
    (tmp_path / "NetLab-data").mkdir()
    (tmp_path / "NetLab-data" / "netlab.db").write_text("x")
    monkeypatch.setattr(launcher, "exe_dir", lambda: tmp_path)
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path / "local"))
    got = launcher.data_dir()
    assert got == tmp_path / "PacketShala-data" and (got / "netlab.db").exists() and not (tmp_path / "NetLab-data").exists()

    # backups made by NetLab
    c = client()
    backup = c.get("/api/backup").json()
    assert backup["app"] == "PacketShala"
    backup["app"] = "NetLab"
    assert c.post("/api/backup/import", json=backup).status_code == 200

    # a NetLab ZIP / EXE can still be installed from a file (e.g. going back a version)
    exe = tmp_path / "PacketShala.exe"
    exe.write_bytes(b"old")
    monkeypatch.setenv("PACKETSHALA_EXE", str(exe))
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("NetLab.exe", _fake_exe("1.6.3", "NetLab"))
    r = c.post("/api/app/update", content=buf.getvalue()).json()
    assert r["product"] == "NetLab" and r["newer"] is False
    assert desktop.update_target(exe, "NetLab") == exe

def test_online_update(tmp_path, monkeypatch):
    """Check / download against a fake GitHub release (no network)."""
    import io
    import json
    import time
    import zipfile

    from app import desktop

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("PacketShala.exe", _fake_exe("99.0.0"))
    zbytes = buf.getvalue()
    release = {
        "tag_name": "v99.0.0",
        "name": "PacketShala 99.0.0",
        "body": "- new things",
        "html_url": "https://github.com/x/y/releases/tag/v99.0.0",
        "assets": [
            {"name": "PacketShala.exe", "browser_download_url": "https://example/exe", "size": 1},  # for the website
            {"name": "PacketShala-Windows.zip", "browser_download_url": "https://example/zip", "size": len(zbytes)},
        ],
    }

    class Resp(io.BytesIO):
        headers: dict = {}

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

    def fake_open(url, timeout=20):
        if "api.github.com" in url:
            return Resp(json.dumps(release).encode())
        r = Resp(zbytes)
        r.headers = {"Content-Length": str(len(zbytes))}
        return r

    monkeypatch.setattr(desktop, "_open", fake_open)
    c = client()
    r = c.get("/api/app/update/check").json()
    assert r["newer"] is True and r["latest"]["version"] == "99.0.0" and r["latest"]["asset"]["name"] == "PacketShala-Windows.zip"
    assert c.post("/api/app/update/download").status_code == 400  # browser mode

    exe = tmp_path / "PacketShala.exe"
    exe.write_bytes(b"old")
    monkeypatch.setenv("PACKETSHALA_EXE", str(exe))
    c.post("/api/app/update/download")
    for _ in range(50):
        st = c.get("/api/app/update/status").json()
        if st["state"] in ("ready", "error"):
            break
        time.sleep(0.05)
    assert st["state"] == "ready", st
    assert st["result"]["new"] == "99.0.0" and st["result"]["newer"] is True
    assert (tmp_path / "PacketShala.new.exe").read_bytes()[:2] == b"MZ"

    # a release without a usable file
    release["assets"] = []
    assert c.post("/api/app/update/download").status_code == 502

    # GitHub not reachable
    import urllib.error

    def offline(url, timeout=20):
        raise urllib.error.URLError("no network")

    monkeypatch.setattr(desktop, "_open", offline)
    r = c.get("/api/app/update/check")
    assert r.status_code == 502 and "internet" in r.json()["detail"]


def _sse(events):
    return "".join(f"event: {e['type']}\ndata: {__import__('json').dumps(e)}\n\n" for e in events).encode()


def _fake_claude(monkeypatch, handler):
    import anthropic
    import httpx2

    from app import assistant

    def make():
        return anthropic.Anthropic(api_key="sk-ant-test", base_url="http://claude.test", max_retries=0, http_client=httpx2.Client(transport=httpx2.MockTransport(handler)))

    monkeypatch.setattr(assistant, "make_client", make)


def test_ai_assistant(monkeypatch):
    import json

    import httpx2

    c = client()
    st = c.get("/api/ai/status").json()
    assert st["model"] == "claude-opus-5-5" and st["key"] is None
    # key validation, masking, never returned in full, not in settings or backups
    assert c.put("/api/ai/config", json={"api_key": "hello"}).status_code == 400
    st = c.put("/api/ai/config", json={"api_key": "sk-ant-api03-abcdefghijklmnop1234", "model": "claude-sonnet-5-5", "effort": "high"}).json()
    assert st["configured"] and st["key"] == "sk-ant-…1234" and st["model"] == "claude-sonnet-5-5" and st["effort"] == "high"
    assert "abcdefghijklmnop" not in json.dumps(c.get("/api/ai/status").json())
    assert "sk-ant" not in c.get("/api/backup").text and "sk-ant" not in json.dumps(c.get("/api/settings").json())
    # requests from other web sites are refused
    assert c.put("/api/ai/config", content='{"model":"claude-haiku-5-5"}', headers={"content-type": "text/plain"}).status_code in (415, 422)
    assert c.post("/api/ai/chat", json={"messages": [{"role": "user", "content": "hi"}]}, headers={"origin": "http://evil.example"}).status_code == 403
    c.put("/api/ai/config", json={"model": "claude-opus-5-5", "effort": "medium"})

    seen = {}

    def ok(req: httpx2.Request):
        seen["body"] = json.loads(req.content)
        seen["beta"] = req.headers.get("anthropic-beta")
        msg = {"id": "msg_1", "type": "message", "role": "assistant", "model": "claude-opus-5-5", "content": [], "stop_reason": None, "stop_sequence": None, "usage": {"input_tokens": 50, "output_tokens": 1}}
        return httpx2.Response(200, headers={"content-type": "text/event-stream"}, content=_sse([
            {"type": "message_start", "message": msg},
            {"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}},
            {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": "Router aur PC "}},
            {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": "ko straight cable se jodo."}},
            {"type": "content_block_stop", "index": 0},
            {"type": "message_delta", "delta": {"stop_reason": "end_turn", "stop_sequence": None}, "usage": {"output_tokens": 12}},
            {"type": "message_stop"},
        ]))

    _fake_claude(monkeypatch, ok)
    body = {"messages": [
        {"role": "user", "content": "router kaise lagau?", "context": "Devices: R1 (router)"},
        {"role": "assistant", "content": "Palette se Router chuno."},
        {"role": "user", "content": "aur PC?"},
    ]}
    r = c.post("/api/ai/chat", json=body)
    assert r.status_code == 200 and r.headers["content-type"].startswith("application/x-ndjson")
    lines = [json.loads(x) for x in r.text.splitlines()]
    assert "".join(x.get("t", "") for x in lines) == "Router aur PC ko straight cable se jodo."
    assert lines[-1]["done"] and lines[-1]["stop"] == "end_turn" and lines[-1]["usage"]["output"] == 12
    sent = seen["body"]
    assert sent["model"] == "claude-opus-5-5" and sent["thinking"] == {"type": "adaptive"} and sent["output_config"] == {"effort": "medium"}
    assert sent["fallbacks"] == "default" and "server-side-fallback-2026-07-01" in seen["beta"]
    assert sent["system"][0]["cache_control"] == {"type": "ephemeral"} and "PacketShala" in sent["system"][0]["text"]
    assert [m["role"] for m in sent["messages"]] == ["user", "assistant", "user"]
    assert sent["messages"][0]["content"].startswith("<packetshala_snapshot>\nDevices: R1") and sent["messages"][2]["content"] == "aur PC?"
    # Haiku has no server-side fallback: plain messages endpoint, no beta header
    c.put("/api/ai/config", json={"model": "claude-haiku-5-5"})
    c.post("/api/ai/chat", json=body)
    assert "fallbacks" not in seen["body"] and not seen["beta"]
    c.put("/api/ai/config", json={"model": "claude-opus-5-5"})

    # errors become friendly messages with a proper status code
    def bad_key(req):
        return httpx2.Response(401, json={"type": "error", "error": {"type": "authentication_error", "message": "invalid x-api-key"}})

    _fake_claude(monkeypatch, bad_key)
    r = c.post("/api/ai/chat", json=body)
    assert r.status_code == 401 and "API key was rejected" in r.json()["detail"]
    assert c.post("/api/ai/test", json={}).status_code == 401

    def offline(req):
        raise httpx2.ConnectError("no route")

    _fake_claude(monkeypatch, offline)
    r = c.post("/api/ai/chat", json=body)
    assert r.status_code == 503 and "internet" in r.json()["detail"]
    # the last message must be a question
    assert c.post("/api/ai/chat", json={"messages": [{"role": "assistant", "content": "x"}]}).status_code == 400
    # removing the key
    assert c.put("/api/ai/config", json={"api_key": ""}).json()["key"] is None


def test_ai_windows_socket_option_fallback(monkeypatch):
    import anthropic
    import httpx2

    from app import assistant

    c = client()
    c.put("/api/ai/config", json={"api_key": "sk-ant-api03-abcdefghijklmnop1234", "model": "claude-opus-5-5"})
    monkeypatch.setattr(assistant, "_plain_http", False)

    def winerr(req):
        raise httpx2.ConnectError("[WinError 10042] Windows Error 0x273a")

    def ok(req):
        return httpx2.Response(200, json={"id": "m", "type": "message", "role": "assistant", "model": "claude-opus-5-5", "content": [{"type": "text", "text": "OK"}], "stop_reason": "end_turn", "stop_sequence": None, "usage": {"input_tokens": 5, "output_tokens": 1}})

    def make():
        h = ok if assistant._plain_http else winerr
        return anthropic.Anthropic(api_key="sk-ant-test", base_url="http://claude.test", max_retries=0, http_client=httpx2.Client(transport=httpx2.MockTransport(h)))

    monkeypatch.setattr(assistant, "make_client", make)
    r = c.post("/api/ai/test", json={})
    assert r.status_code == 200 and r.json()["ok"] and assistant._plain_http
    # the real make_client builds a plain client after the switch
    monkeypatch.undo()
    monkeypatch.setattr(assistant, "_plain_http", True)
    assert isinstance(assistant.make_client()._client, httpx2.Client)
    c.put("/api/ai/config", json={"api_key": ""})


def test_ai_gemini(monkeypatch):
    import json

    import httpx2

    from app import gemini

    c = client()
    gemini._auto.update(key=None, model=None, at=0.0)
    assert c.put("/api/ai/config", json={"provider": "gemini", "gemini_key": "sk-ant-wrong"}).status_code == 400
    assert c.put("/api/ai/config", json={"provider": "gemini", "gemini_key": "short"}).status_code == 400
    # new-format AI Studio keys (AQ.) are accepted, surrounding spaces / quotes are removed
    st = c.put("/api/ai/config", json={"provider": "gemini", "gemini_key": ' "AQ.Ab8RN6LnewFormatKeyNewFormatKey9876" '}).json()
    assert st["gemini_key"].startswith("AQ.Ab8R") and st["gemini_key"].endswith("9876")
    st = c.put("/api/ai/config", json={"provider": "gemini", "gemini_key": "AIzaSyTestTestTestTestTestTestTest1234", "gemini_model": "auto"}).json()
    assert st["provider"] == "gemini" and st["configured"] and st["gemini_key"].endswith("1234") and "TestTest" not in json.dumps(st)
    assert "AIza" not in c.get("/api/backup").text

    calls = []
    retired = {"gemini-3.8-flash"}

    def handler(req: httpx2.Request):
        calls.append((req.method, req.url.path, req.headers.get("x-goog-api-key")))
        p = req.url.path
        if p.endswith("/models"):
            return httpx2.Response(200, json={"models": [
                {"name": "models/gemini-3.8-flash", "displayName": "Gemini 3.8 Flash", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-3.6-flash", "displayName": "Gemini 3.6 Flash", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-3.9-flash-preview", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-3.5-flash-lite", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-3.1-pro", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/gemini-3.8-flash-image", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/text-embedding-9", "supportedGenerationMethods": ["embedContent"]},
            ]})
        model = p.split("/models/")[1].split(":")[0]
        if model in retired:
            return httpx2.Response(404, json={"error": {"code": 404, "message": "not found", "status": "NOT_FOUND"}})
        if model == "gemini-3.5-flash-lite":
            return httpx2.Response(429, json={"error": {"code": 429, "message": "quota", "status": "RESOURCE_EXHAUSTED"}})
        body = json.loads(req.content)
        assert body["systemInstruction"]["parts"][0]["text"].startswith("You are")
        if p.endswith(":generateContent"):
            return httpx2.Response(200, json={"candidates": [{"content": {"parts": [{"text": "OK"}]}, "finishReason": "STOP"}]})
        assert [x["role"] for x in body["contents"]] == ["user", "model", "user"]
        assert body["contents"][0]["parts"][0]["text"].startswith("<packetshala_snapshot>")
        chunks = [
            {"candidates": [{"content": {"parts": [{"text": "thinking...", "thought": True}], "role": "model"}}]},
            {"candidates": [{"content": {"parts": [{"text": "Straight cable "}], "role": "model"}}]},
            {"candidates": [{"content": {"parts": [{"text": "use karo."}], "role": "model"}, "finishReason": "STOP"}], "usageMetadata": {"promptTokenCount": 900, "candidatesTokenCount": 20, "thoughtsTokenCount": 30}, "modelVersion": model},
        ]
        return httpx2.Response(200, headers={"content-type": "text/event-stream"}, content="".join(f"data: {json.dumps(x)}\r\n\r\n" for x in chunks).encode())

    monkeypatch.setattr(gemini, "make_http", lambda: httpx2.Client(transport=httpx2.MockTransport(handler)))
    m = c.get("/api/ai/gemini/models").json()
    ids = [x["id"] for x in m["models"]]
    assert "gemini-3.8-flash-image" not in ids and "text-embedding-9" not in ids and "gemini-3.1-pro" in ids
    assert m["auto"] == "gemini-3.8-flash"  # newest stable Flash, not preview, not lite

    body = {"messages": [
        {"role": "user", "content": "router aur PC?", "context": "Devices: R1"},
        {"role": "assistant", "content": "..."},
        {"role": "user", "content": "kaunsi cable?"},
    ]}
    # 3.8 Flash was retired after the list: PacketShala picks again and uses the next newest Flash
    retired.add("x")
    r = c.post("/api/ai/chat", json=body)
    assert r.status_code == 200, r.text
    lines = [json.loads(x) for x in r.text.splitlines()]
    assert "".join(x.get("t", "") for x in lines) == "Straight cable use karo."  # thoughts are not shown
    assert lines[-1]["done"] and lines[-1]["model"] == "Gemini · gemini-3.6-flash" and lines[-1]["usage"] == {"input": 900, "output": 50, "cache_read": 0, "cache_write": 0}
    assert all(k == "AIzaSyTestTestTestTestTestTestTest1234" for _, _, k in calls)
    # a model the user picked that disappeared: back to automatic
    c.put("/api/ai/config", json={"gemini_model": "gemini-3.8-flash"})
    assert c.post("/api/ai/test", json={}).json()["model"] == "Gemini · gemini-3.6-flash"
    assert c.get("/api/ai/status").json()["gemini_model"] == "auto"
    # free-tier limit -> friendly 429
    c.put("/api/ai/config", json={"gemini_model": "gemini-3.5-flash-lite"})
    r = c.post("/api/ai/chat", json=body)
    assert r.status_code == 429 and "free tier" in r.json()["detail"]
    # back to Claude; no Gemini key -> clear message
    c.put("/api/ai/config", json={"gemini_key": ""})
    assert "No Gemini API key" in c.post("/api/ai/test", json={}).json()["detail"]
    c.put("/api/ai/config", json={"provider": "claude", "gemini_model": "auto"})


def test_ai_gemini_free_limit(monkeypatch):
    """When the free limit of Flash is used up, the automatic choice asks Flash-Lite, which has its own limit."""
    import json

    import httpx2

    from app import gemini

    def limit(quota: str):
        return httpx2.Response(429, json={"error": {"code": 429, "message": "quota", "details": [
            {"@type": "type.googleapis.com/google.rpc.QuotaFailure", "violations": [{"quotaId": quota}]},
            {"@type": "type.googleapis.com/google.rpc.RetryInfo", "retryDelay": "34.2s"},
        ]}})

    answers = {"gemini-3.6-flash": limit("GenerateRequestsPerDayPerProjectPerModel-FreeTier")}
    asked = []

    def handler(req: httpx2.Request):
        p = req.url.path
        if p.endswith("/models"):
            return httpx2.Response(200, json={"models": [{"name": f"models/{n}", "supportedGenerationMethods": ["generateContent"]} for n in ("gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-3.4-flash-lite")]})
        model = p.split("/models/")[1].split(":")[0]
        asked.append(model)
        return answers.get(model) or httpx2.Response(200, content=("data: " + json.dumps({"candidates": [{"content": {"parts": [{"text": "OK"}]}, "finishReason": "STOP"}], "modelVersion": model}) + "\n\n").encode())

    monkeypatch.setattr(gemini, "make_http", lambda: httpx2.Client(transport=httpx2.MockTransport(handler)))
    gemini._auto.update(key=None, model=None, at=0.0)
    c = client()
    c.put("/api/ai/config", json={"provider": "gemini", "gemini_key": "AIzaSyTestTestTestTestTestTestTest1234", "gemini_model": "auto"})
    ask = lambda: c.post("/api/ai/chat", json={"messages": [{"role": "user", "content": "hi"}]})  # noqa: E731
    last = json.loads(ask().text.splitlines()[-1])
    assert asked == ["gemini-3.6-flash", "gemini-3.5-flash-lite"]
    assert last["done"] and last["fallback"] is True and last["model"] == "Gemini · gemini-3.5-flash-lite"
    # both used up: say which limit it was
    answers["gemini-3.5-flash-lite"] = limit("GenerateRequestsPerDayPerProjectPerModel-FreeTier")
    r = ask()
    assert r.status_code == 429 and "Today's free Gemini questions are used up" in r.json()["detail"]
    # a model the user picked is not changed
    c.put("/api/ai/config", json={"gemini_model": "gemini-3.6-flash"})
    answers["gemini-3.6-flash"] = limit("GenerateRequestsPerMinutePerProjectPerModel-FreeTier")
    asked.clear()
    r = ask()
    assert r.status_code == 429 and "Wait 35 seconds" in r.json()["detail"] and asked == ["gemini-3.6-flash"]
    c.put("/api/ai/config", json={"gemini_key": "", "provider": "claude", "gemini_model": "auto"})


def test_only_this_app_may_call():
    """A web page of another site, open on the same computer, must not reach the local server."""
    c = client()
    own = {"Origin": "http://127.0.0.1:8000"}
    assert c.get("/api/health", headers=own).status_code == 200
    assert c.post("/api/notes", json={"title": "mine"}, headers=own).status_code == 200
    assert c.get("/api/health", headers={"Origin": "http://localhost:5173"}).status_code == 200  # npm run dev
    before = len(c.get("/api/notes").json())
    for bad in ({"Origin": "https://example.com"}, {"Origin": "null"}, {"Origin": "http://127.0.0.1:9999"}, {"Host": "example.com:8000"}, {"Host": "127.0.0.1.example.com:8000"}, {"Host": ""}):
        for r in (c.get("/api/projects", headers=bad), c.post("/api/notes", json={"title": "x"}, headers=bad), c.post("/api/app/update", content=b"MZ", headers=bad), c.post("/api/app/update/apply", headers=bad)):
            assert r.status_code == 403, bad
    assert len(c.get("/api/notes").json()) == before
    for good in ("localhost:8000", "127.0.0.1", "[::1]:8000"):
        assert c.get("/api/health", headers={"Host": good}).status_code == 200


def test_store_edition_never_updates_itself(tmp_path, monkeypatch):
    from app import desktop

    def no_internet(*_a, **_k):
        raise AssertionError("the Store edition must not ask GitHub")

    monkeypatch.setattr(desktop, "_open", no_internet)
    exe = tmp_path / "PacketShala.exe"
    exe.write_bytes(b"old")
    monkeypatch.setenv("PACKETSHALA_EXE", str(exe))  # even if it were set
    c = client()
    assert c.get("/api/app/info").json()["store"] is False
    monkeypatch.setenv("PACKETSHALA_STORE", "1")
    i = c.get("/api/app/info").json()
    assert i["store"] is True and i["desktop"] is True
    calls = [c.post("/api/app/update", content=_fake_exe("99.0.0")), c.get("/api/app/update/check"), c.post("/api/app/update/download"), c.get("/api/app/update/status"), c.post("/api/app/update/apply")]
    assert [r.status_code for r in calls] == [400] * 5
    assert "Microsoft Store" in calls[0].json()["detail"]
    assert sorted(x.name for x in tmp_path.iterdir()) == ["PacketShala.exe"] and exe.read_bytes() == b"old"


def test_delete_all_data_forgets_the_ai_key():
    from app import assistant

    c = client()
    c.put("/api/ai/config", json={"provider": "gemini", "gemini_key": "AQ.NotARealKeyNotARealKeyNotARealKey1"})
    assert assistant._cfg_path().exists()
    c.post("/api/reset", json={"scope": "progress"})
    assert assistant._cfg_path().exists()  # only the progress was reset
    c.post("/api/reset", json={"scope": "all"})
    assert not assistant._cfg_path().exists()
    assert c.get("/api/ai/status").json()["gemini_key"] is None


def _serve_health(db_path: str):
    """A stand-in for another running PacketShala: answers /api/health with its data file."""
    import json
    import threading
    from http.server import BaseHTTPRequestHandler, HTTPServer

    class H(BaseHTTPRequestHandler):
        def do_GET(self):
            body = json.dumps({"ok": True, "version": "1.9.6", "db": db_path}).encode()
            self.send_response(200)
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *_a):
            pass

    s = HTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    return s


def test_copies_with_other_data_are_left_alone(tmp_path):
    import socket

    import packetshala_launcher as L

    mine, other = tmp_path / "me" / "packetshala.db", tmp_path / "someone-else" / "packetshala.db"
    s = _serve_health(str(other))
    try:
        port = s.server_address[1]
        got, running = L.find_port(port, mine)
        assert running is False and got > port  # another person's copy is open: use the next free port
        assert L.find_port(port, other) == (port, True)  # the same copy is open: show it again
    finally:
        s.shutdown()
        s.server_close()
    with socket.socket() as fresh:  # a port nobody has used yet
        fresh.bind(("127.0.0.1", 0))
        port = fresh.getsockname()[1]
    assert L.find_port(port, mine) == (port, False)  # nobody there


def test_data_folder(tmp_path, monkeypatch):
    import packetshala_launcher as L

    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path / "local"))
    monkeypatch.setattr(L, "exe_dir", lambda: tmp_path / "app")
    (tmp_path / "app").mkdir()
    assert L.store_family() is None  # not a Store package
    assert L.data_dir() == tmp_path / "app" / "PacketShala-data"  # GitHub download: next to the EXE
    d = L.data_dir("12345Someone.PacketShala_abc")  # Store: the package's own folder, nothing next to the EXE
    assert d == tmp_path / "local" / "Packages" / "12345Someone.PacketShala_abc" / "LocalState" and d.is_dir()

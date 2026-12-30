"""PacketShala backend - FastAPI application.

Serves the REST API under /api and the built React frontend (frontend/dist)
for every other path, so the whole app runs from one local server:

    python -m uvicorn app.main:app --port 8000      (run inside backend/)
"""
from __future__ import annotations

import json
import os
import re
from contextlib import asynccontextmanager
from datetime import date, timedelta
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import db

APP_VERSION = "2.12.0"
# PACKETSHALA_DIST is set by the Windows PacketShala.exe launcher (files bundled inside the EXE)
FRONTEND_DIST = Path(os.environ.get("PACKETSHALA_DIST") or Path(__file__).resolve().parents[2] / "frontend" / "dist")

@asynccontextmanager
async def lifespan(_app: FastAPI):
    db.init_db()
    yield


DEV_ORIGINS = ["http://localhost:5173", "http://127.0.0.1:5173"]  # "npm run dev"
LOCAL_NAMES = {"127.0.0.1", "localhost", "[::1]"}


class OnlyThisApp:
    """Answer only PacketShala's own window.

    The server listens on 127.0.0.1, which no other computer can reach. But a web page that is open
    in a browser on this computer can still send requests there. Such a request names the page's
    site in Origin or, when the site points its own name at 127.0.0.1, in Host: refuse both.
    """

    def __init__(self, inner: Any):
        self.inner = inner

    async def __call__(self, scope: Any, receive: Any, send: Any) -> None:
        if scope["type"] == "http":
            headers = dict(scope["headers"])
            host = headers.get(b"host", b"").decode("latin-1").lower()
            origin = headers.get(b"origin", b"").decode("latin-1").lower()
            if re.sub(r":\d+$", "", host) not in LOCAL_NAMES or (origin and origin not in (f"http://{host}", *DEV_ORIGINS)):
                await JSONResponse({"detail": "PacketShala answers only its own window."}, 403)(scope, receive, send)
                return
        await self.inner(scope, receive, send)


app = FastAPI(title="PacketShala API", version=APP_VERSION, lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=DEV_ORIGINS, allow_methods=["*"], allow_headers=["*"])
app.add_middleware(OnlyThisApp)  # added last, so it runs first

from . import assistant, desktop  # noqa: E402

app.include_router(desktop.router)
app.include_router(assistant.router)


# ---------------------------------------------------------------------------
# models
# ---------------------------------------------------------------------------
class ProjectIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    kind: str = "project"
    description: str = ""
    data: dict[str, Any]


class ProjectPatch(BaseModel):
    name: str | None = None
    description: str | None = None
    data: dict[str, Any] | None = None


class LabStatus(BaseModel):
    status: str = Field(pattern="^(not_started|in_progress|completed)$")


class TopicStatus(BaseModel):
    completed: bool | None = None
    bookmarked: bool | None = None


class TroubleStatus(BaseModel):
    solved: bool | None = None
    hints_used: int | None = None
    attempt: bool = False


class QuizAttemptIn(BaseModel):
    mode: str
    title: str
    total: int
    correct: int
    duration_sec: int = 0
    details: list[dict[str, Any]] = []


class Heartbeat(BaseModel):
    minutes: int = Field(default=1, ge=0, le=10)


class EventIn(BaseModel):
    type: str
    ref: str = ""
    label: str = ""


class NoteIn(BaseModel):
    title: str = Field(min_length=1, max_length=300)
    content: str = ""
    kind: str = "note"
    tags: str = ""
    topic_id: str = ""


class ResetIn(BaseModel):
    scope: str = Field(pattern="^(progress|all)$")


# ---------------------------------------------------------------------------
@app.get("/api/health")
def health() -> dict[str, Any]:
    return {"ok": True, "version": APP_VERSION, "db": str(db.DB_PATH)}


# ---- settings --------------------------------------------------------------
@app.get("/api/settings")
def get_settings() -> dict[str, Any]:
    with db.connect() as con:
        return {r["key"]: json.loads(r["value"]) for r in db.rows(con, "SELECT key, value FROM settings")}


@app.put("/api/settings")
def put_settings(body: dict[str, Any]) -> dict[str, Any]:
    with db.connect() as con:
        for k, v in body.items():
            con.execute("INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", (k, db.dumps(v)))
    return get_settings()


# ---- projects --------------------------------------------------------------
def _project_out(r: dict[str, Any], with_data: bool) -> dict[str, Any]:
    out = {k: r[k] for k in ("id", "name", "kind", "description", "created_at", "updated_at")}
    data = json.loads(r["data"])
    out["devices"] = len(data.get("devices", {}))
    out["links"] = len(data.get("links", []))
    if with_data:
        out["data"] = data
    return out


@app.get("/api/projects")
def list_projects(kind: str | None = None) -> list[dict[str, Any]]:
    with db.connect() as con:
        if kind:
            rs = db.rows(con, "SELECT * FROM projects WHERE kind=? ORDER BY updated_at DESC", (kind,))
        else:
            rs = db.rows(con, "SELECT * FROM projects ORDER BY updated_at DESC")
    return [_project_out(r, False) for r in rs]


@app.post("/api/projects")
def create_project(p: ProjectIn) -> dict[str, Any]:
    with db.connect() as con:
        cur = con.execute("INSERT INTO projects(name, kind, description, data) VALUES(?,?,?,?)", (p.name, p.kind, p.description, db.dumps(p.data)))
        r = db.one(con, "SELECT * FROM projects WHERE id=?", (cur.lastrowid,))
    return _project_out(r, True)


@app.get("/api/projects/{pid}")
def get_project(pid: int) -> dict[str, Any]:
    with db.connect() as con:
        r = db.one(con, "SELECT * FROM projects WHERE id=?", (pid,))
    if not r:
        raise HTTPException(404, "project not found")
    return _project_out(r, True)


@app.put("/api/projects/{pid}")
def update_project(pid: int, p: ProjectPatch) -> dict[str, Any]:
    with db.connect() as con:
        r = db.one(con, "SELECT * FROM projects WHERE id=?", (pid,))
        if not r:
            raise HTTPException(404, "project not found")
        con.execute(
            "UPDATE projects SET name=?, description=?, data=?, updated_at=datetime('now') WHERE id=?",
            (p.name or r["name"], p.description if p.description is not None else r["description"], db.dumps(p.data) if p.data is not None else r["data"], pid),
        )
        r = db.one(con, "SELECT * FROM projects WHERE id=?", (pid,))
    return _project_out(r, True)


@app.post("/api/projects/{pid}/duplicate")
def duplicate_project(pid: int) -> dict[str, Any]:
    with db.connect() as con:
        r = db.one(con, "SELECT * FROM projects WHERE id=?", (pid,))
        if not r:
            raise HTTPException(404, "project not found")
        cur = con.execute("INSERT INTO projects(name, kind, description, data) VALUES(?,?,?,?)", (r["name"] + " (copy)", r["kind"], r["description"], r["data"]))
        n = db.one(con, "SELECT * FROM projects WHERE id=?", (cur.lastrowid,))
    return _project_out(n, False)


@app.delete("/api/projects/{pid}")
def delete_project(pid: int) -> dict[str, Any]:
    with db.connect() as con:
        con.execute("DELETE FROM projects WHERE id=?", (pid,))
    return {"ok": True}


# ---- progress --------------------------------------------------------------
@app.get("/api/progress")
def get_progress() -> dict[str, Any]:
    with db.connect() as con:
        return {
            "labs": db.rows(con, "SELECT * FROM lab_progress"),
            "topics": db.rows(con, "SELECT * FROM topic_progress"),
            "trouble": db.rows(con, "SELECT * FROM trouble_progress"),
        }


@app.put("/api/progress/lab/{lab_id}")
def set_lab(lab_id: str, s: LabStatus) -> dict[str, Any]:
    with db.connect() as con:
        con.execute(
            """INSERT INTO lab_progress(lab_id, status, attempts, completed_at) VALUES(?,?,1, CASE WHEN ?='completed' THEN datetime('now') END)
               ON CONFLICT(lab_id) DO UPDATE SET status=excluded.status, attempts=attempts+1,
               completed_at=CASE WHEN excluded.status='completed' THEN COALESCE(completed_at, datetime('now')) ELSE NULL END,
               updated_at=datetime('now')""",
            (lab_id, s.status, s.status),
        )
        return db.one(con, "SELECT * FROM lab_progress WHERE lab_id=?", (lab_id,))


@app.put("/api/progress/topic/{topic_id}")
def set_topic(topic_id: str, s: TopicStatus) -> dict[str, Any]:
    with db.connect() as con:
        cur = db.one(con, "SELECT * FROM topic_progress WHERE topic_id=?", (topic_id,)) or {"completed": 0, "bookmarked": 0}
        completed = int(s.completed) if s.completed is not None else cur["completed"]
        bookmarked = int(s.bookmarked) if s.bookmarked is not None else cur["bookmarked"]
        con.execute(
            """INSERT INTO topic_progress(topic_id, completed, bookmarked, completed_at) VALUES(?,?,?, CASE WHEN ?=1 THEN datetime('now') END)
               ON CONFLICT(topic_id) DO UPDATE SET completed=excluded.completed, bookmarked=excluded.bookmarked,
               completed_at=CASE WHEN excluded.completed=1 THEN COALESCE(completed_at, datetime('now')) ELSE NULL END, updated_at=datetime('now')""",
            (topic_id, completed, bookmarked, completed),
        )
        return db.one(con, "SELECT * FROM topic_progress WHERE topic_id=?", (topic_id,))


@app.put("/api/progress/trouble/{pid}")
def set_trouble(pid: str, s: TroubleStatus) -> dict[str, Any]:
    with db.connect() as con:
        cur = db.one(con, "SELECT * FROM trouble_progress WHERE problem_id=?", (pid,)) or {"solved": 0, "hints_used": 0, "attempts": 0}
        solved = int(s.solved) if s.solved is not None else cur["solved"]
        hints = max(cur["hints_used"], s.hints_used or 0)
        attempts = cur["attempts"] + (1 if s.attempt else 0)
        con.execute(
            """INSERT INTO trouble_progress(problem_id, solved, hints_used, attempts, solved_at) VALUES(?,?,?,?, CASE WHEN ?=1 THEN datetime('now') END)
               ON CONFLICT(problem_id) DO UPDATE SET solved=excluded.solved, hints_used=excluded.hints_used, attempts=excluded.attempts,
               solved_at=CASE WHEN excluded.solved=1 THEN COALESCE(solved_at, datetime('now')) ELSE NULL END, updated_at=datetime('now')""",
            (pid, solved, hints, attempts, solved),
        )
        return db.one(con, "SELECT * FROM trouble_progress WHERE problem_id=?", (pid,))


# ---- quiz ------------------------------------------------------------------
@app.post("/api/quiz-attempts")
def add_attempt(a: QuizAttemptIn) -> dict[str, Any]:
    pct = round(100.0 * a.correct / a.total, 1) if a.total else 0.0
    with db.connect() as con:
        cur = con.execute(
            "INSERT INTO quiz_attempts(mode, title, total, correct, percent, duration_sec, details) VALUES(?,?,?,?,?,?,?)",
            (a.mode, a.title, a.total, a.correct, pct, a.duration_sec, db.dumps(a.details)),
        )
        r = db.one(con, "SELECT * FROM quiz_attempts WHERE id=?", (cur.lastrowid,))
    r["details"] = json.loads(r["details"])
    return r


@app.get("/api/quiz-attempts")
def list_attempts(limit: int = 200) -> list[dict[str, Any]]:
    with db.connect() as con:
        rs = db.rows(con, "SELECT * FROM quiz_attempts ORDER BY id DESC LIMIT ?", (limit,))
    for r in rs:
        r["details"] = json.loads(r["details"])
    return rs


# ---- activity / events -----------------------------------------------------
@app.post("/api/activity/heartbeat")
def heartbeat(h: Heartbeat) -> dict[str, Any]:
    today = date.today().isoformat()
    with db.connect() as con:
        con.execute("INSERT INTO activity(day, minutes) VALUES(?, ?) ON CONFLICT(day) DO UPDATE SET minutes=minutes+excluded.minutes", (today, h.minutes))
        return db.one(con, "SELECT * FROM activity WHERE day=?", (today,))


@app.get("/api/activity")
def get_activity(days: int = 30) -> dict[str, Any]:
    start = (date.today() - timedelta(days=days - 1)).isoformat()
    with db.connect() as con:
        rs = {r["day"]: r["minutes"] for r in db.rows(con, "SELECT * FROM activity WHERE day>=?", (start,))}
        total = db.one(con, "SELECT COALESCE(SUM(minutes),0) AS t FROM activity")["t"]
    series = []
    for i in range(days):
        d = (date.today() - timedelta(days=days - 1 - i)).isoformat()
        series.append({"day": d, "minutes": rs.get(d, 0)})
    return {"total_minutes": total, "series": series}


@app.post("/api/events")
def add_event(e: EventIn) -> dict[str, Any]:
    with db.connect() as con:
        con.execute("INSERT INTO events(type, ref, label) VALUES(?,?,?)", (e.type, e.ref, e.label))
        con.execute("DELETE FROM events WHERE id NOT IN (SELECT id FROM events ORDER BY id DESC LIMIT 500)")
    return {"ok": True}


@app.get("/api/events")
def list_events(limit: int = 20) -> list[dict[str, Any]]:
    with db.connect() as con:
        return db.rows(con, "SELECT * FROM events ORDER BY id DESC LIMIT ?", (limit,))


# ---- notes -----------------------------------------------------------------
@app.get("/api/notes")
def list_notes(q: str = "", kind: str = "") -> list[dict[str, Any]]:
    sql = "SELECT * FROM notes WHERE 1=1"
    params: list[Any] = []
    if q:
        sql += " AND (title LIKE ? OR content LIKE ? OR tags LIKE ?)"
        params += [f"%{q}%"] * 3
    if kind:
        sql += " AND kind=?"
        params.append(kind)
    sql += " ORDER BY updated_at DESC"
    with db.connect() as con:
        return db.rows(con, sql, tuple(params))


@app.post("/api/notes")
def create_note(n: NoteIn) -> dict[str, Any]:
    with db.connect() as con:
        cur = con.execute("INSERT INTO notes(title, content, kind, tags, topic_id) VALUES(?,?,?,?,?)", (n.title, n.content, n.kind, n.tags, n.topic_id))
        return db.one(con, "SELECT * FROM notes WHERE id=?", (cur.lastrowid,))


@app.put("/api/notes/{nid}")
def update_note(nid: int, n: NoteIn) -> dict[str, Any]:
    with db.connect() as con:
        if not db.one(con, "SELECT id FROM notes WHERE id=?", (nid,)):
            raise HTTPException(404, "note not found")
        con.execute("UPDATE notes SET title=?, content=?, kind=?, tags=?, topic_id=?, updated_at=datetime('now') WHERE id=?", (n.title, n.content, n.kind, n.tags, n.topic_id, nid))
        return db.one(con, "SELECT * FROM notes WHERE id=?", (nid,))


@app.delete("/api/notes/{nid}")
def delete_note(nid: int) -> dict[str, Any]:
    with db.connect() as con:
        con.execute("DELETE FROM notes WHERE id=?", (nid,))
    return {"ok": True}


# ---- backup / reset --------------------------------------------------------
@app.get("/api/backup")
def export_backup() -> JSONResponse:
    out: dict[str, Any] = {"app": "PacketShala", "version": APP_VERSION, "exported": date.today().isoformat(), "tables": {}}
    with db.connect() as con:
        for t in db.TABLES:
            out["tables"][t] = db.rows(con, f"SELECT * FROM {t}")
    return JSONResponse(out, headers={"Content-Disposition": f'attachment; filename="packetshala-backup-{date.today().isoformat()}.json"'})


@app.post("/api/backup/import")
def import_backup(body: dict[str, Any]) -> dict[str, Any]:
    if body.get("app") not in ("PacketShala", "NetLab") or not isinstance(body.get("tables"), dict):
        raise HTTPException(400, "This file is not a PacketShala backup")
    counts = {}
    with db.connect() as con:
        for t in db.TABLES:
            rs = body["tables"].get(t)
            if rs is None:
                continue
            cols = {r["name"] for r in db.rows(con, f"PRAGMA table_info({t})")}
            con.execute(f"DELETE FROM {t}")
            for r in rs:
                keys = [k for k in r if k in cols]
                if not keys:
                    continue
                con.execute(f"INSERT INTO {t}({','.join(keys)}) VALUES({','.join('?' * len(keys))})", tuple(r[k] for k in keys))
            counts[t] = len(rs)
    return {"ok": True, "imported": counts}


@app.post("/api/reset")
def reset(r: ResetIn) -> dict[str, Any]:
    tables = ["lab_progress", "topic_progress", "trouble_progress", "quiz_attempts", "activity", "events"]
    if r.scope == "all":
        tables = db.TABLES
        assistant.forget()  # the saved AI key and model choice
    with db.connect() as con:
        for t in tables:
            con.execute(f"DELETE FROM {t}")
    return {"ok": True, "cleared": tables}


# ---------------------------------------------------------------------------
# frontend (single page app)
# ---------------------------------------------------------------------------
if (FRONTEND_DIST / "assets").exists():
    app.mount("/assets", StaticFiles(directory=FRONTEND_DIST / "assets"), name="assets")


@app.get("/{path:path}", include_in_schema=False)
def spa(path: str):
    if path.startswith("api/"):
        raise HTTPException(404, "unknown API endpoint")
    f = FRONTEND_DIST / path
    if path and f.is_file() and FRONTEND_DIST in f.resolve().parents:
        return FileResponse(f)
    index = FRONTEND_DIST / "index.html"
    if index.exists():
        return FileResponse(index)
    return JSONResponse(
        {"error": "Frontend not built. Run BUILD_FRONTEND.bat (needs Node.js) or use the release ZIP that already contains frontend/dist."},
        status_code=503,
    )

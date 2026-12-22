"""Desktop-app helpers: app info and installing an update of PacketShala.exe.

Two ways to get an update:
* "Install update from file": the user picks PacketShala.exe / PacketShala-Windows.zip.
* "Check for updates": PacketShala asks GitHub for the latest release of
  UPDATE_REPO and downloads its PacketShala-Windows.zip. GitHub is contacted only
  when the user presses the button.

Only active inside the Windows PacketShala.exe downloaded from GitHub (the launcher sets
PACKETSHALA_EXE). In the Microsoft Store edition (PACKETSHALA_STORE=1) the Store installs
updates: the app cannot change itself there and every update route is refused.
An update is a newer PacketShala.exe (or the PacketShala-Windows.zip that contains it).
The new file is saved next to the running EXE, a tiny batch script waits for
PacketShala to close, swaps the files and starts the new version. The data folder
(PacketShala-data) is not touched, so progress, notes and labs are kept.
"""
from __future__ import annotations

import io
import os
import re
import subprocess
import threading
import time
import zipfile
from pathlib import Path

import json
import ssl
import urllib.error
import urllib.request

from fastapi import APIRouter, Depends, HTTPException, Request

router = APIRouter(prefix="/api/app")

# where released versions are published (GitHub releases, public repository)
UPDATE_REPO = os.environ.get("PACKETSHALA_UPDATE_REPO", "packetshala/packetshala.github.io")
UA = {"User-Agent": "PacketShala-updater", "Accept": "application/vnd.github+json"}


def exe_path() -> Path | None:
    p = os.environ.get("PACKETSHALA_EXE")
    return Path(p) if p else None


def is_store() -> bool:
    """True in the Microsoft Store edition."""
    return os.environ.get("PACKETSHALA_STORE") == "1"


def not_in_store() -> None:
    if is_store():
        raise HTTPException(400, "This PacketShala comes from the Microsoft Store, which installs its updates.")


def _u16(s: str) -> bytes:
    return s.encode("utf-16-le")


def exe_info(data: bytes) -> dict[str, str]:
    """Read ProductName / ProductVersion from a Windows EXE version resource."""
    out: dict[str, str] = {}
    for key in ("ProductName", "ProductVersion"):
        i = data.rfind(_u16(key) + b"\x00\x00")
        if i < 0:
            continue
        j = i + len(_u16(key)) + 2
        while j < len(data) - 1 and data[j:j + 2] == b"\x00\x00":  # padding
            j += 2
        end = data.find(b"\x00\x00", j)
        while end > 0 and (end - j) % 2:  # align to a UTF-16 boundary
            end = data.find(b"\x00\x00", end + 1)
        try:
            out[key] = data[j:end].decode("utf-16-le")[:40]
        except UnicodeDecodeError:
            pass
    return out


def _ver(v: str) -> tuple[int, ...]:
    return tuple(int(x) for x in re.findall(r"\d+", v)[:3]) or (0,)


@router.get("/info")
def info():
    from .main import APP_VERSION
    from . import db

    exe = exe_path()
    return {
        "version": APP_VERSION,
        "desktop": exe is not None or is_store(),
        "store": is_store(),
        "exe": str(exe) if exe else None,
        "db": str(db.DB_PATH),
    }


class UpdateError(Exception):
    pass


# The app was called NetLab up to version 1.6.x. A PacketShala update installed
# over NetLab.exe replaces it with PacketShala.exe (see update_target).
PRODUCTS = ("PacketShala", "NetLab")


def stage_update(data: bytes, current: str, exe: Path) -> dict:
    """Check that data is a PacketShala.exe (or a ZIP with one) and save it as PacketShala.new.exe."""
    if data[:2] == b"PK":
        try:
            z = zipfile.ZipFile(io.BytesIO(data))
            names = z.namelist()
            name = next((n for n in names if n.lower().endswith("packetshala.exe")), None) or next(
                (n for n in names if n.lower().endswith("netlab.exe")), None
            )
            if not name:
                raise UpdateError("This ZIP does not contain PacketShala.exe.")
            data = z.read(name)
        except zipfile.BadZipFile:
            raise UpdateError("The ZIP file is damaged. Download it again.")
    if data[:2] != b"MZ" or len(data) < 1_000_000:
        raise UpdateError("This is not a PacketShala.exe file.")
    meta = exe_info(data)
    if meta.get("ProductName") not in PRODUCTS:
        raise UpdateError("This EXE is not PacketShala. Choose PacketShala.exe or PacketShala-Windows.zip.")
    new_v = meta.get("ProductVersion", "?")
    (exe.parent / "PacketShala.new.exe").write_bytes(data)
    return {"ok": True, "current": current, "new": new_v, "newer": _ver(new_v) > _ver(current), "product": meta.get("ProductName")}


@router.post("/update", dependencies=[Depends(not_in_store)])
async def upload_update(request: Request):
    """Body = the raw bytes of PacketShala.exe or PacketShala-Windows.zip."""
    from .main import APP_VERSION

    exe = exe_path()
    if not exe:
        raise HTTPException(400, "Updates can be installed only in the PacketShala.exe desktop app. With START.bat, copy the new files instead.")
    try:
        return stage_update(await request.body(), APP_VERSION, exe)
    except UpdateError as e:
        raise HTTPException(400, str(e))


# ---------------------------------------------------------------------------
# Online update (GitHub releases)
# ---------------------------------------------------------------------------
def _open(url: str, timeout: float = 20):
    ctx = ssl.create_default_context()  # Windows: uses the system certificate store
    return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=timeout, context=ctx)


def latest_release() -> dict:
    try:
        with _open(f"https://api.github.com/repos/{UPDATE_REPO}/releases/latest") as r:
            rel = json.load(r)
    except urllib.error.HTTPError as e:
        if e.code == 404:
            raise UpdateError("No release has been published yet.")
        if e.code == 403:
            raise UpdateError("GitHub is busy (too many checks from this network). Try again in an hour.")
        raise UpdateError(f"GitHub answered {e.code}.")
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        raise UpdateError(f"Cannot reach GitHub. Check the internet connection. ({getattr(e, 'reason', e)})")
    assets = rel.get("assets") or []
    asset = next((a for a in assets if a["name"].lower().endswith(".zip") and "windows" in a["name"].lower()), None) or next(
        (a for a in assets if a["name"].lower().endswith(".exe")), None
    )
    return {
        "version": str(rel.get("tag_name", "")).lstrip("vV"),
        "name": rel.get("name") or rel.get("tag_name"),
        "notes": (rel.get("body") or "")[:4000],
        "page": rel.get("html_url"),
        "published": rel.get("published_at"),
        "asset": asset and {"url": asset["browser_download_url"], "size": asset.get("size", 0), "name": asset["name"]},
    }


@router.get("/update/check", dependencies=[Depends(not_in_store)])
def check_update():
    from .main import APP_VERSION

    try:
        rel = latest_release()
    except UpdateError as e:
        raise HTTPException(502, str(e))
    return {
        "current": APP_VERSION,
        "latest": rel,
        "newer": _ver(rel["version"]) > _ver(APP_VERSION),
        "desktop": exe_path() is not None,
        "repo": UPDATE_REPO,
    }


# download progress, polled by the Settings page
_dl: dict = {"state": "idle", "done": 0, "total": 0, "error": None, "result": None}
_dl_lock = threading.Lock()


def _download(url: str, total: int, current: str, exe: Path):
    try:
        buf = io.BytesIO()
        with _open(url, timeout=60) as r:
            total = int(r.headers.get("Content-Length") or total or 0)
            _dl.update(total=total)
            while True:
                chunk = r.read(256 * 1024)
                if not chunk:
                    break
                buf.write(chunk)
                _dl["done"] = buf.tell()
        _dl["state"] = "checking"
        _dl.update(state="ready", result=stage_update(buf.getvalue(), current, exe))
    except UpdateError as e:
        _dl.update(state="error", error=str(e))
    except Exception as e:  # network errors, disk full ...
        _dl.update(state="error", error=f"Download failed: {e}")


@router.post("/update/download", dependencies=[Depends(not_in_store)])
def download_update():
    """Start downloading the latest release in the background; poll /update/status."""
    from .main import APP_VERSION

    exe = exe_path()
    if not exe:
        raise HTTPException(400, "Online update works only in the PacketShala.exe desktop app.")
    with _dl_lock:
        if _dl["state"] in ("downloading", "checking"):
            return dict(_dl)
        try:
            rel = latest_release()
        except UpdateError as e:
            raise HTTPException(502, str(e))
        if not rel["asset"]:
            raise HTTPException(502, "The latest release has no PacketShala-Windows.zip to download.")
        _dl.update(state="downloading", done=0, total=rel["asset"]["size"], error=None, result=None, version=rel["version"])
        threading.Thread(target=_download, args=(rel["asset"]["url"], rel["asset"]["size"], APP_VERSION, exe), daemon=True).start()
        return dict(_dl)


@router.get("/update/status", dependencies=[Depends(not_in_store)])
def update_status():
    return dict(_dl)


def update_target(exe: Path, product: str | None) -> Path:
    """Where the new EXE goes: NetLab.exe (the old name) becomes PacketShala.exe when the update is PacketShala."""
    if product == "PacketShala" and exe.name.lower() == "netlab.exe":
        return exe.parent / "PacketShala.exe"
    return exe


def update_script(new: Path, exe: Path, target: Path | None = None) -> bytes:
    """Batch file: wait until the app has closed, swap the EXE, start the new one, delete itself."""
    new, exe, target = (str(p).replace("%", "%%") for p in (new, exe, target or exe))  # in a batch file % starts a variable
    if target == exe:  # same name: the move succeeds once the running EXE has closed
        swap = f'move /y "{new}" "{exe}" >nul 2>&1\r\nif not errorlevel 1 goto start\r\n'
    else:  # new name: move the new EXE in, then delete the old one (possible once it has closed)
        swap = (  # the new file is put in place first, so a failure never leaves the user without the app
            f'if exist "{new}" move /y "{new}" "{target}" >nul 2>&1\r\n'
            f'if exist "{new}" goto again\r\n'
            f'del /f /q "{exe}" >nul 2>&1\r\n'
            f'if exist "{exe}" goto again\r\n'
            "goto start\r\n"
            ":again\r\n"
        )
    text = (
        "@echo off\r\n"
        "chcp 65001 >nul\r\n"  # paths may contain non-English letters
        "set N=0\r\n"
        ":wait\r\n"
        "ping -n 2 127.0.0.1 >nul\r\n"  # 1 s delay ("timeout" fails without a console)
        + swap
        + "set /a N+=1\r\n"
        "if %N% lss 60 goto wait\r\n"
        "exit /b 1\r\n"
        ":start\r\n"
        f'start "" "{target}"\r\n'
        '(goto) 2>nul & del "%~f0"\r\n'
    )
    return text.encode("utf-8")  # bytes: exactly one CR LF per line


def script_command(bat: Path) -> str:
    """Command line that runs the batch file, whatever its folder is called.

    ["cmd", "/c", path] split the command at an "&": in a folder such as "R&D" PacketShala 1.9.6 closed for the
    update and did not come back. /s and a second pair of quotes keep the path in one piece.
    """
    return f'cmd /d /s /c ""{bat}""'


@router.post("/update/apply", dependencies=[Depends(not_in_store)])
def apply_update():
    exe = exe_path()
    new = exe.parent / "PacketShala.new.exe" if exe else None
    if not exe or not new or not new.exists():
        raise HTTPException(400, "No update has been uploaded.")
    bat = exe.parent / "PacketShala-update.bat"
    target = update_target(exe, exe_info(new.read_bytes()).get("ProductName"))
    bat.write_bytes(update_script(new, exe, target))
    env = dict(os.environ)
    env["PYINSTALLER_RESET_ENVIRONMENT"] = "1"  # the new EXE must unpack itself afresh
    for k in ("PACKETSHALA_EXE", "PACKETSHALA_DIST", "PACKETSHALA_DB", "NETLAB_EXE", "NETLAB_DIST", "NETLAB_DB"):
        env.pop(k, None)
    flags = 0x00000008 | 0x00000200 | 0x08000000  # DETACHED_PROCESS | NEW_PROCESS_GROUP | NO_WINDOW
    subprocess.Popen(script_command(bat), cwd=str(exe.parent), env=env, creationflags=flags, close_fds=True)

    def _quit():
        time.sleep(1.2)
        os._exit(0)  # closes the window and the server; the script then swaps the EXE

    threading.Thread(target=_quit, daemon=True).start()
    return {"ok": True, "restarting": True}

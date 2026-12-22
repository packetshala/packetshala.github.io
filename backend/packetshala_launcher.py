"""PacketShala.exe launcher (Windows desktop app).

Built with PyInstaller into PacketShala.exe, which contains Python, the backend
and the built user interface. Double-click it: the local server starts inside
the app and PacketShala opens in its own window (Microsoft Edge WebView2, which is
part of Windows 10/11). If WebView2 is missing, it opens in the default browser.

There are two editions:
* the download from GitHub: one PacketShala.exe that can update itself. Data is kept
  next to it in PacketShala-data\\ (in %LOCALAPPDATA%\\PacketShala if that folder is read-only);
* the Microsoft Store package (store/): Windows keeps its program folder read-only, so data is
  in the package's own LocalState folder, and only the Store updates it.
"""
from __future__ import annotations

import json
import os
import socket
import sys
import threading
import time
import traceback
import urllib.request
import webbrowser
from pathlib import Path

TITLE = "PacketShala - CCNA Practice & Simulation"
FROZEN = getattr(sys, "frozen", False)
PORT, STORE_PORT = 8000, 8321  # apart, so both editions can be open on one computer


def exe_dir() -> Path:
    return Path(sys.executable).resolve().parent if FROZEN else Path(__file__).resolve().parent


def resource_dir() -> Path:
    # inside the EXE PyInstaller unpacks bundled files to sys._MEIPASS
    return Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent.parent))


def store_family() -> str | None:
    """Package family name when this is the Microsoft Store edition, else None."""
    if os.name != "nt" or not (exe_dir() / "AppxManifest.xml").is_file():
        return None
    import ctypes

    ask = ctypes.windll.kernel32.GetCurrentPackageFamilyName
    size = ctypes.c_uint32(0)
    if ask(ctypes.byref(size), None) != 122:  # ERROR_INSUFFICIENT_BUFFER: there is a name of this size
        return None
    name = ctypes.create_unicode_buffer(size.value)
    return name.value if ask(ctypes.byref(size), name) == 0 else None


def data_dir(family: str | None = None) -> Path:
    local = Path(os.environ.get("LOCALAPPDATA", Path.home()))
    if family:  # the package's own data folder; Windows deletes it when the app is uninstalled
        d = local / "Packages" / family / "LocalState"
        d.mkdir(parents=True, exist_ok=True)
        return d
    dirs = []
    # up to 1.6.x the app was called NetLab: its data folder is renamed (or, if that fails, used as it is)
    for new, old in ((exe_dir() / "PacketShala-data", exe_dir() / "NetLab-data"), (local / "PacketShala", local / "NetLab")):
        if old.is_dir() and not new.exists():
            try:
                old.rename(new)
            except OSError:
                new = old
        dirs.append(new)
    for d in dirs:
        try:
            d.mkdir(parents=True, exist_ok=True)
            probe = d / ".write-test"
            probe.write_text("ok")
            probe.unlink()
            return d
        except OSError:
            continue
    raise SystemExit("PacketShala cannot find a folder where it may save data.")


def message(text: str, ask: bool = False) -> bool:
    """Native Windows message box (there is no console window)."""
    if os.name == "nt":
        import ctypes

        flags = (0x1 if ask else 0x0) | 0x40  # OKCANCEL / OK + information icon
        return ctypes.windll.user32.MessageBoxW(None, text, TITLE, flags) == 1
    print(text)
    return True


def running_db(port: int) -> str | None:
    """Data file of the PacketShala that answers on this port; None if there is none."""
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/health", timeout=1.5) as r:
            h = json.load(r)
        return str(h["db"]) if h.get("ok") else None
    except Exception:
        return None


def same_file(a: str | None, b: Path) -> bool:
    return a is not None and os.path.normcase(os.path.abspath(a)) == os.path.normcase(os.path.abspath(b))


def port_free(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        try:
            s.bind(("127.0.0.1", port))
            return True
        except OSError:
            return False


def find_port(first: int, db: Path) -> tuple[int, bool]:
    """The port to use, and whether this copy of PacketShala (same data file) already runs there.

    Another copy may be open too: the other edition, a second folder, or another Windows user on
    this computer. It has its own data, so it is left alone and the next free port is used.
    """
    free = None
    for port in range(first, first + 100):
        if port_free(port):
            free = free or port
        elif same_file(running_db(port), db):
            return port, True
        if port >= first + 9 and free:
            break
    return free or first, False


def open_window(url: str, data: Path) -> bool:
    """Show PacketShala in its own window. Returns False if WebView2 is not available."""
    if os.environ.get("PACKETSHALA_NO_WINDOW"):  # set PACKETSHALA_NO_WINDOW=1 to use the browser instead
        return False
    try:
        import webview

        webview.settings["ALLOW_DOWNLOADS"] = True  # topology / notes / backup exports
        webview.settings["OPEN_EXTERNAL_LINKS_IN_BROWSER"] = True
        webview.create_window(TITLE, url, width=1440, height=900, min_size=(560, 480), maximized=True, text_select=True)
        webview.start(gui="edgechromium", private_mode=False, storage_path=str(data / "webview"))
        return True
    except Exception:
        traceback.print_exc()
        return False


def main() -> None:
    family = store_family()
    data = data_dir(family)
    if (data / "netlab.log").exists() and not (data / "packetshala.log").exists():  # log of the NetLab days
        try:
            (data / "netlab.log").rename(data / "packetshala.log")
        except OSError:
            pass
    if sys.stdout is None or sys.stderr is None:  # windowed EXE: keep a log instead of a console
        log = open(data / "packetshala.log", "a", encoding="utf-8", buffering=1)
        sys.stdout = sys.stderr = log
    print(f"\n--- PacketShala start {time.strftime('%Y-%m-%d %H:%M:%S')}{' (Microsoft Store)' if family else ''}")
    if not family:
        for left in ("PacketShala-update.bat", "PacketShala.new.exe", "NetLab-update.bat", "NetLab.new.exe"):  # leftovers of a finished update
            try:
                (exe_dir() / left).unlink(missing_ok=True)
            except OSError:
                pass

    os.environ.setdefault("PACKETSHALA_DB", str(data / "packetshala.db"))
    db = Path(os.environ["PACKETSHALA_DB"])
    port, running = find_port(int(os.environ.get("PACKETSHALA_PORT") or (STORE_PORT if family else PORT)), db)
    if running:  # this copy is open already: just show another window of it
        url = f"http://127.0.0.1:{port}"
        if not open_window(url, data):
            webbrowser.open(url)
        return

    res = resource_dir()
    os.environ["PACKETSHALA_DIST"] = str(res / "frontend" / "dist")
    if family:
        os.environ["PACKETSHALA_STORE"] = "1"  # no self-update
    elif FROZEN:
        os.environ["PACKETSHALA_EXE"] = str(Path(sys.executable).resolve())
    sys.path.insert(0, str(res / "backend"))

    from app.main import app  # noqa: E402  (after the environment is set)
    import uvicorn  # noqa: E402

    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning"))
    t = threading.Thread(target=server.run, daemon=True)
    t.start()
    for _ in range(150):
        if same_file(running_db(port), db):
            break
        if not t.is_alive():
            message(f"PacketShala could not start its local server. See {data / 'packetshala.log'}.")
            return
        time.sleep(0.1)

    url = f"http://127.0.0.1:{port}"
    print(f"PacketShala running at {url}, data {os.environ['PACKETSHALA_DB']}")
    if os.environ.get("PACKETSHALA_HEADLESS"):  # automated build checks: serve only, until the process is stopped
        t.join()
        return
    if not open_window(url, data):
        # no WebView2: use the browser; this box keeps PacketShala running until OK is clicked
        webbrowser.open(url)
        message(
            "PacketShala is open in your web browser (the Microsoft Edge WebView2 runtime needed for the app window was not found).\n\n"
            "Keep this box open while you practise. Click OK to stop PacketShala."
        )
    server.should_exit = True
    t.join(timeout=3)


if __name__ == "__main__":
    try:
        main()
    except SystemExit:
        raise
    except Exception:
        traceback.print_exc()
        message("PacketShala stopped because of an error:\n\n" + traceback.format_exc()[-1500:])

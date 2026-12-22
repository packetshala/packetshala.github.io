"""Put the Microsoft Store package together (used by .github/workflows/store.yml).

    python store/make_layout.py manifest OUT_DIR    AppxManifest.xml (filled in) and Assets\\ -> OUT_DIR
    python store/make_layout.py filename            name of the package file

The three identity values come from Partner Center (Product management > Product identity) and are
kept in store/identity.json. They are not secret: every published package contains them. Until they
are filled in ("from_partner_center": true) the package is only good for testing, and its file name says so.
"""
from __future__ import annotations

import json
import re
import shutil
import sys
from pathlib import Path
from xml.etree import ElementTree
from xml.sax.saxutils import escape

STORE = Path(__file__).resolve().parent
QUOTES = {'"': "&quot;"}


def version() -> str:
    text = (STORE.parent / "backend" / "app" / "main.py").read_text("utf-8")
    return re.search(r'APP_VERSION = "(\d+\.\d+\.\d+)"', text)[1]


def identity() -> dict:
    i = json.loads((STORE / "identity.json").read_text("utf-8"))
    if not re.fullmatch(r"[A-Za-z0-9.-]{3,50}", i["name"]):
        raise SystemExit(f'store/identity.json: "name" must look like 12345Publisher.PacketShala, not {i["name"]!r}')
    if not i["publisher"].startswith("CN="):
        raise SystemExit(f'store/identity.json: "publisher" must start with CN=, not {i["publisher"]!r}')
    if not i["publisher_display_name"].strip():
        raise SystemExit('store/identity.json: "publisher_display_name" is empty')
    return i


def manifest() -> str:
    i = identity()
    text = (STORE / "AppxManifest.xml").read_text("utf-8")
    for word, value in {
        "{NAME}": i["name"],
        "{PUBLISHER}": i["publisher"],
        "{PUBLISHER_DISPLAY_NAME}": i["publisher_display_name"],
        "{VERSION}": version() + ".0",  # the Store keeps the fourth number for itself: it must be 0
    }.items():
        text = text.replace(word, escape(value, QUOTES))
    ElementTree.fromstring(text.encode("utf-8"))  # still valid XML
    return text


def filename() -> str:
    return f"PacketShala-{version()}-Store.msix" if identity()["from_partner_center"] else f"PacketShala-{version()}-TEST-do-not-upload.msix"


def main(argv: list[str]) -> None:
    if argv[:1] == ["filename"]:
        print(filename())
    elif argv[:1] == ["manifest"] and len(argv) == 2:
        out = Path(argv[1])
        out.mkdir(parents=True, exist_ok=True)
        (out / "AppxManifest.xml").write_text(manifest(), "utf-8", newline="\n")
        shutil.copytree(STORE / "Assets", out / "Assets", dirs_exist_ok=True)
        print("manifest and icons for", identity()["name"], version(), "->", out)
    else:
        raise SystemExit(__doc__)


if __name__ == "__main__":
    main(sys.argv[1:])

#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 Tessellate contributors
# SPDX-License-Identifier: GPL-2.0-or-later
"""Packages Tessellate as a KWin script, and reloads it into a test session.

  package  build/tessellate/ (the package folder) and build/tessellate.kwinscript
           (the same, zipped, for kpackagetool6 and the KDE Store), from package/
           and the bundle build/main.mjs (`make build`). KPlugin.Version comes
           from package.json.
  dev      packages, then loads the package into the headless KWin of a running
           `make session` (its session.json) in place of the previous load.

Standard library only; D-Bus goes through `gdbus`, as in test/hw-check.
"""

import argparse
import json
import os
import shutil
import sys
import tempfile
import time
import zipfile
from pathlib import Path

REPO = Path(__file__).absolute().parents[1]
BUILD = REPO / "build"
STAGE = BUILD / "tessellate"
ARCHIVE = BUILD / "tessellate.kwinscript"
PLUGIN = "tessellate"
# Logged by the controller once it runs (src/controller/index.ts).
STARTED = "Tessellate started"

# test/hw-check isn't a package (its name has a hyphen), so its modules are
# imported from its directory, as .devcontainer/post_create.py does.
sys.path.insert(0, str(REPO / "test/hw-check"))
from probe import ProbeError, bus_call, gv_string, wait_for  # noqa: E402


def package() -> None:
    bundle = BUILD / "main.mjs"
    if not bundle.is_file():
        sys.exit(f"{bundle} is missing: run `make build` first")
    shutil.rmtree(STAGE, ignore_errors=True)
    shutil.copytree(REPO / "package", STAGE)
    (STAGE / "contents/code").mkdir()
    shutil.copyfile(bundle, STAGE / "contents/code/main.mjs")
    shutil.copytree(REPO / "LICENSES", STAGE / "LICENSES")
    metadata = json.loads((STAGE / "metadata.json").read_text())
    metadata["KPlugin"]["Version"] = json.loads((REPO / "package.json").read_text())["version"]
    (STAGE / "metadata.json").write_text(json.dumps(metadata, indent=4, ensure_ascii=False) + "\n")

    # Sorted, with fixed timestamps, so the same sources give the same archive.
    with zipfile.ZipFile(ARCHIVE, "w", zipfile.ZIP_DEFLATED) as archive:
        for file in sorted(p for p in STAGE.rglob("*") if p.is_file()):
            info = zipfile.ZipInfo(file.relative_to(STAGE).as_posix(), date_time=(1980, 1, 1, 0, 0, 0))
            info.external_attr = 0o644 << 16
            archive.writestr(info, file.read_bytes(), zipfile.ZIP_DEFLATED)
    print(f"Packaged {ARCHIVE.relative_to(REPO)} (version {metadata['KPlugin']['Version']})")


def dev(session_file: Path) -> None:
    """Loads a fresh copy of the package: KWin's QML engine caches components
    by URL, so loading from the same path again would run the old version
    (KWIN-NOTES.md 56)."""
    if not session_file.is_file():
        sys.exit(f"{session_file} not found: start `make session` first")
    session = json.loads(session_file.read_text())
    os.environ.update(session["env"])
    runtime = Path(session["env"]["XDG_RUNTIME_DIR"])
    log = Path(session["log"])

    package()
    bus_call("org.kde.KWin", "/Scripting", "org.kde.kwin.Scripting.unloadScript", gv_string(PLUGIN))
    for old in runtime.glob("tessellate-dev-*"):
        shutil.rmtree(old, ignore_errors=True)
    copy = Path(tempfile.mkdtemp(prefix="tessellate-dev-", dir=runtime)) / PLUGIN
    shutil.copytree(STAGE, copy)

    log_start = log.stat().st_size
    main_qml = gv_string(str(copy / "contents/ui/main.qml"))
    reply = bus_call("org.kde.KWin", "/Scripting", "org.kde.kwin.Scripting.loadDeclarativeScript", main_qml, gv_string(PLUGIN))
    script_id = reply.strip("(),").removeprefix("int32 ")
    if not script_id.isdigit():
        sys.exit(f"KWin refused to load {copy}: {reply}")
    bus_call("org.kde.KWin", f"/Scripting/Script{script_id}", "org.kde.kwin.Script.run")

    def new_output() -> str:
        with log.open("rb") as f:
            f.seek(log_start)
            return f.read().decode(errors="replace")

    try:
        wait_for("the script to start", lambda: STARTED in new_output(), timeout=10)
    except ProbeError:
        sys.exit(f"Tessellate did not start. KWin's output since loading it:\n{new_output()}")
    print(f"Reloaded Tessellate in the session ({time.strftime('%H:%M:%S')}). KWin log: {log}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("package", help="build build/tessellate.kwinscript")
    dev_parser = commands.add_parser("dev", help="package and reload into a running `make session`")
    dev_parser.add_argument("--session", type=Path, default=REPO / "test-artifacts/manual/session.json", help="written by `make session`")
    args = parser.parse_args()
    if args.command == "package":
        package()
        return
    try:
        dev(args.session)
    except ProbeError as error:
        sys.exit(f"{error}\nIs `make session` still running?")


if __name__ == "__main__":
    main()

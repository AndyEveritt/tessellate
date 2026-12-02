#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 Tessellate contributors
# SPDX-License-Identifier: GPL-2.0-or-later
"""Packages Tessellate as a KWin script, and loads it into a running KWin.

  package  build/tessellate/ (the package folder) and build/tessellate.kwinscript
           (the same, zipped, for kpackagetool6 and the KDE Store), from package/
           and the bundle build/main.mjs (`make build`). KPlugin.Version comes
           from package.json.
  load     loads the built package into the KWin of this session (your desktop:
           no logout needed), in place of any Tessellate running there.
  unload   unloads Tessellate from this session and removes the loaded copies.
  dev      packages, then loads the package into the headless KWin of a running
           `make session` (its session.json), as `load` does.

KWin runs every copy under the id `tessellate`, the installed one's, so its
settings apply and KWin never runs two (KWIN-NOTES.md 72). Standard library
only; D-Bus goes through `gdbus`, as in test/hw-check. `load` and `unload`
run on the host.
"""

import argparse
import contextlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import zipfile
from collections.abc import Iterator
from pathlib import Path

REPO = Path(__file__).absolute().parents[1]
BUILD = REPO / "build"
STAGE = BUILD / "tessellate"
ARCHIVE = BUILD / "tessellate.kwinscript"
PLUGIN = "tessellate"
# Logged by the controller once it runs (src/controller/index.ts).
STARTED = "Tessellate started"
COPY_PREFIX = "tessellate-dev-"
SOURCES = ("src", "package", "package.json")

# test/hw-check isn't a package (its name has a hyphen), so its modules are
# imported from its directory, as .devcontainer/post_create.py does.
sys.path.insert(0, str(REPO / "test/hw-check"))
from probe import ProbeError, bus_call, gv_string, wait_for  # noqa: E402


@contextlib.contextmanager
def package_lock() -> Iterator[None]:
    """Holds the lock on build/'s package that the integration tests share
    (test/harness/package.ts), when they run this script: its path is in
    TESSELLATE_PACKAGE_LOCK, empty or unset when the caller holds it already
    or no test runs. A directory, made atomically."""
    lock = os.environ.get("TESSELLATE_PACKAGE_LOCK", "")
    if not lock:
        yield
        return
    Path(lock).parent.mkdir(parents=True, exist_ok=True)
    deadline = time.monotonic() + 120
    while True:
        try:
            Path(lock).mkdir()
            break
        except FileExistsError:
            if time.monotonic() > deadline:
                raise ProbeError(f"{lock} is still held; remove it if no test is running") from None
            time.sleep(0.2)
    try:
        yield
    finally:
        Path(lock).rmdir()


def package() -> None:
    """Writes build/tessellate/ and the archive next to them, then swaps each
    in with a rename, so a reader never sees a half-written package."""
    bundle = BUILD / "main.mjs"
    if not bundle.is_file():
        sys.exit(f"{bundle} is missing: run `make build` first")
    with package_lock():
        stage = Path(tempfile.mkdtemp(prefix=".tessellate-", dir=BUILD))
        try:
            version = stage_package(bundle, stage / PLUGIN)
            archive = stage / ARCHIVE.name
            write_archive(stage / PLUGIN, archive)
            archive.replace(ARCHIVE)
            old = stage / "old"
            if STAGE.exists():
                STAGE.rename(old)
            (stage / PLUGIN).rename(STAGE)
        finally:
            shutil.rmtree(stage, ignore_errors=True)
    print(f"Packaged {ARCHIVE.relative_to(REPO)} (version {version})")


def stage_package(bundle: Path, folder: Path) -> str:
    """The package folder at `folder`; returns its version."""
    shutil.copytree(REPO / "package", folder)
    (folder / "contents/code").mkdir()
    shutil.copyfile(bundle, folder / "contents/code/main.mjs")
    shutil.copytree(REPO / "LICENSES", folder / "LICENSES")
    metadata = json.loads((folder / "metadata.json").read_text())
    version: str = json.loads((REPO / "package.json").read_text())["version"]
    metadata["KPlugin"]["Version"] = version
    (folder / "metadata.json").write_text(json.dumps(metadata, indent=4, ensure_ascii=False) + "\n")
    return version


def write_archive(folder: Path, path: Path) -> None:
    """Sorted, with fixed timestamps, so the same sources give the same archive."""
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as archive:
        for file in sorted(p for p in folder.rglob("*") if p.is_file()):
            info = zipfile.ZipInfo(file.relative_to(folder).as_posix(), date_time=(1980, 1, 1, 0, 0, 0))
            info.external_attr = 0o644 << 16
            archive.writestr(info, file.read_bytes(), zipfile.ZIP_DEFLATED)


def script_loaded() -> bool:
    return bus_call("org.kde.KWin", "/Scripting", "org.kde.kwin.Scripting.isScriptLoaded", gv_string(PLUGIN)) == "(true,)"


def unload_all(runtime: Path) -> None:
    """Unloads Tessellate, whichever copy runs, and removes the loaded copies."""
    bus_call("org.kde.KWin", "/Scripting", "org.kde.kwin.Scripting.unloadScript", gv_string(PLUGIN))
    # KWin deletes the script later (deleteLater); until then it refuses to load another.
    wait_for("Tessellate to unload", lambda: not script_loaded(), timeout=10)
    for old in runtime.glob(COPY_PREFIX + "*"):
        shutil.rmtree(old, ignore_errors=True)


def load_copy(runtime: Path) -> Path:
    """Loads a fresh copy of build/tessellate/ in place of any running
    Tessellate and returns its folder. KWin's QML engine caches components by
    URL, so loading from the same path again would run the old version
    (KWIN-NOTES.md 56)."""
    unload_all(runtime)
    copy = Path(tempfile.mkdtemp(prefix=COPY_PREFIX, dir=runtime)) / PLUGIN
    with package_lock():
        shutil.copytree(STAGE, copy)
    main_qml = gv_string(str(copy / "contents/ui/main.qml"))
    reply = bus_call("org.kde.KWin", "/Scripting", "org.kde.kwin.Scripting.loadDeclarativeScript", main_qml, gv_string(PLUGIN))
    script_id = reply.strip("(),").removeprefix("int32 ")
    if not script_id.isdigit():
        raise ProbeError(f"KWin refused to load {copy}: {reply}")
    bus_call("org.kde.KWin", f"/Scripting/Script{script_id}", "org.kde.kwin.Script.run")
    return copy


def dev(session_file: Path) -> None:
    if not session_file.is_file():
        sys.exit(f"{session_file} not found: start `make session` first")
    session = json.loads(session_file.read_text())
    os.environ.update(session["env"])
    log = Path(session["log"])

    package()
    log_start = log.stat().st_size
    load_copy(Path(session["env"]["XDG_RUNTIME_DIR"]))

    def new_output() -> str:
        with log.open("rb") as f:
            f.seek(log_start)
            return f.read().decode(errors="replace")

    try:
        wait_for("the script to start", lambda: STARTED in new_output(), timeout=10)
    except ProbeError:
        sys.exit(f"Tessellate did not start. KWin's output since loading it:\n{new_output()}")
    print(f"Reloaded Tessellate in the session ({time.strftime('%H:%M:%S')}). KWin log: {log}")


def check_built() -> None:
    """Exits unless build/ has a package newer than every source file."""
    if not ARCHIVE.is_file() or not (STAGE / "contents/code/main.mjs").is_file():
        sys.exit("No package in build/: run `make package` in the devcontainer first.")
    built = ARCHIVE.stat().st_mtime
    for name in SOURCES:
        path = REPO / name
        for file in [path] if path.is_file() else path.rglob("*"):
            if file.is_file() and not file.name.endswith((".test.ts", ".testing.ts")) and file.stat().st_mtime > built:
                sys.exit(f"{file.relative_to(REPO)} is newer than the package: run `make package` in the devcontainer first.")


def journal(*args: str) -> str | None:
    """Output of `journalctl --user`, or None if there is no user journal to read."""
    try:
        done = subprocess.run(["journalctl", "--user", "--no-pager", *args], capture_output=True, text=True, timeout=10, check=False)
    except OSError, subprocess.TimeoutExpired:
        return None
    return done.stdout if done.returncode == 0 else None


def runtime_dir() -> Path:
    if "XDG_RUNTIME_DIR" not in os.environ:
        sys.exit("XDG_RUNTIME_DIR is not set: run this in a terminal of your Plasma session.")
    return Path(os.environ["XDG_RUNTIME_DIR"])


def load() -> None:
    check_built()
    # The cursor of the newest entry, printed after it; later entries follow the load.
    head = journal("--lines=1", "--show-cursor") or ""
    cursor = head.rpartition("-- cursor: ")[2].strip() if "-- cursor: " in head else None
    copy = load_copy(runtime_dir())
    if not script_loaded():
        raise ProbeError("KWin did not keep Tessellate loaded")
    if cursor is None:
        print(f"Loaded Tessellate from {copy}. There is no user journal to confirm that it started.")
        return

    def since_load() -> list[str]:
        return (journal(f"--after-cursor={cursor}", "--output=cat") or "").splitlines()

    with contextlib.suppress(ProbeError):
        wait_for("the script to start", lambda: any(STARTED in line for line in since_load()), timeout=5)
    # QML and JavaScript warnings and errors name the file they come from.
    problems = [line for line in since_load() if str(copy) in line]
    if problems:
        sys.exit("Tessellate loaded with errors (it stays loaded until `unload`):\n" + "\n".join(problems))
    if any(STARTED in line for line in since_load()):
        print(f"Loaded Tessellate from {copy}; it started. Its messages: journalctl --user -f -g Tessellate")
    else:
        print(f"Loaded Tessellate from {copy}, but the journal does not show that it started; see journalctl --user -g Tessellate")


def installed_and_enabled() -> bool:
    """Whether an installed Tessellate is enabled in kwinrc, so KWin loads it at login."""
    home = Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local/share")
    dirs = [home, *map(Path, (os.environ.get("XDG_DATA_DIRS") or "/usr/local/share:/usr/share").split(":"))]
    if not any((d / "kwin/scripts" / PLUGIN / "metadata.json").is_file() for d in dirs):
        return False
    try:
        done = subprocess.run(
            ["kreadconfig6", "--file", "kwinrc", "--group", "Plugins", "--key", f"{PLUGIN}Enabled"],
            capture_output=True,
            text=True,
            check=False,
        )
    except OSError:
        return False
    return done.stdout.strip() == "true"


def unload() -> None:
    unload_all(runtime_dir())
    print("Unloaded Tessellate; nothing of it runs in KWin now.")
    if installed_and_enabled():
        print(
            "The installed copy is enabled, so KWin loads it again at the next login. To disable it:\n"
            f"  kwriteconfig6 --file kwinrc --group Plugins --key {PLUGIN}Enabled false"
        )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("package", help="build build/tessellate.kwinscript")
    commands.add_parser("load", help="load the built package into this session's KWin")
    commands.add_parser("unload", help="unload Tessellate from this session's KWin")
    dev_parser = commands.add_parser("dev", help="package and reload into a running `make session`")
    dev_parser.add_argument("--session", type=Path, default=REPO / "test-artifacts/manual/session.json", help="written by `make session`")
    args = parser.parse_args()
    try:
        match args.command:
            case "package":
                package()
            case "load":
                load()
            case "unload":
                unload()
            case _:
                dev(args.session)
    except ProbeError as error:
        hint = "Is `make session` still running?" if args.command == "dev" else "Is KWin running in this session?"
        sys.exit(f"{error}\n{hint}")


if __name__ == "__main__":
    main()

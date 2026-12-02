#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 Tessellate contributors
# SPDX-License-Identifier: GPL-2.0-or-later
"""Packages Tessellate as a KWin script and its tessellate-anim effect, and loads
them into a running KWin.

  package  build/tessellate/ (the package folder) and build/tessellate.kwinscript
           (the same, zipped, for kpackagetool6 and the KDE Store), from package/
           and the bundle build/main.mjs (`make build`); and the effect's,
           build/tessellate-anim/ and build/tessellate-anim.kwinscript, from
           package-anim/ and build/effect.js; and the panel applet's,
           build/tessellate-toggle/ and build/tessellate-toggle.plasmoid, from
           applet/ and build/applet.mjs. KPlugin.Version comes from
           package.json.
  load     loads the built packages into the KWin of this session (your desktop:
           no logout needed), in place of any Tessellate running there.
  unload   unloads Tessellate and its effect from this session and removes the
           loaded copies.
  dev      packages, then loads the package into the headless KWin of a running
           `make session` (its session.json), as `load` does.
  applet   shows the built panel applet in a window of its own (plasmawindowed),
           from a fresh copy, until the window is closed. An applet goes in a
           panel only as the user adds it, so `load` doesn't load it.

KWin runs every copy under the id `tessellate`, the installed one's, so its
settings apply and KWin never runs two (KWIN-NOTES.md 72). Whenever KWin
reconfigures (any settings page's Apply), it unloads that id if an installed
copy is disabled (KWIN-NOTES.md 158): so while a copy runs, an installed one
is enabled in kwinrc, and `unload` puts the setting back. KWin loads an
effect only by id, from the packages on its data paths: `load` copies the
effect into $XDG_DATA_HOME/kwin/effects under the id tessellate-anim-dev, so an
installed tessellate-anim is never overwritten, and unloads the installed one
meanwhile (Tessellate doesn't load it while the dev copy runs). Standard library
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
# Logged by the controller once it runs, and when it stops (src/controller/index.ts).
STARTED = "Tessellate started"
STOPPED = "Tessellate stopped"
# In a loaded copy's folder: what kwinrc's [Plugins] tessellateEnabled was before load_copy enabled it.
ENABLED_BEFORE = "enabled-before.json"
COPY_PREFIX = "tessellate-dev-"
SOURCES = ("src", "package", "package-anim", "applet", "package.json")
EFFECT = "tessellate-anim"
EFFECT_STAGE = BUILD / EFFECT
EFFECT_ARCHIVE = BUILD / f"{EFFECT}.kwinscript"
EFFECT_DEV = f"{EFFECT}-dev"
EFFECT_SOURCE = REPO / "src/effect/main.ts"
# The panel applet (applet/): its folder and archive in build/; its id is in applet/metadata.json.
APPLET = "tessellate-toggle"
APPLET_STAGE = BUILD / APPLET
APPLET_ARCHIVE = BUILD / f"{APPLET}.plasmoid"
APPLET_ID = "org.tessellate.toggle"
APPLET_COPY_PREFIX = "tessellate-applet-dev-"

# test/hw-check isn't a package (its name has a hyphen), so its modules are
# imported from its directory, as .devcontainer/post_create.py does.
sys.path.insert(0, str(REPO / "test/hw-check"))
from probe import ProbeError, bus_call, gv_string, wait_for  # noqa: E402


@contextlib.contextmanager
def package_lock() -> Iterator[None]:
    """Holds the lock on build/'s package that the integration tests share
    (test/harness/package.ts withLock, which says how), when they run this
    script: its path is in TESSELLATE_PACKAGE_LOCK, empty or unset when the
    caller holds it already or no test runs."""
    lock = Path(os.environ.get("TESSELLATE_PACKAGE_LOCK", ""))
    if not lock.name:
        yield
        return
    lock.parent.mkdir(parents=True, exist_ok=True)
    me = holder_entry(os.getpid()) or f"{os.getpid()}-0"
    deadline = time.monotonic() + 120
    while not try_lock(lock, me):
        if time.monotonic() > deadline:
            raise ProbeError(f"{lock} is still held, by {', '.join(holders(lock)) or 'nobody named'}")
        time.sleep(0.2)
    try:
        yield
    finally:
        (lock / me).unlink()
        with contextlib.suppress(OSError):
            lock.rmdir()


def holder_entry(pid: int) -> str | None:
    """A process's entry in a lock, `<pid>-<start>`: its start time (field 22
    of /proc/<pid>/stat, after the command name in parentheses) tells it from
    a later process given the same pid. None if it is gone."""
    try:
        stat = Path(f"/proc/{pid}/stat").read_text()
    except OSError:
        return None
    fields = stat[stat.rindex(")") + 2 :].split(" ")
    return f"{pid}-{fields[19]}" if len(fields) > 19 else None


def holders(lock: Path) -> list[str]:
    try:
        return [p.name for p in lock.iterdir()]
    except OSError:
        return []


def try_lock(lock: Path, me: str) -> bool:
    """Takes the lock as withLock does; else lets go of it for a holder that
    is gone."""
    made = Path(tempfile.mkdtemp(prefix=f"{lock.name}.", dir=lock.parent))
    (made / me).touch()
    try:
        made.rename(lock)
        return True
    except OSError:
        shutil.rmtree(made, ignore_errors=True)
    if not Path("/proc/self/stat").exists():
        return False
    for entry in holders(lock):
        pid, _, start = entry.partition("-")
        if pid.isdigit() and start.isdigit() and holder_entry(int(pid)) != entry:
            with contextlib.suppress(OSError):
                (lock / entry).unlink()
                lock.rmdir()
    return False


def package() -> None:
    """Writes build/tessellate/, build/tessellate-anim/, build/tessellate-toggle/
    and their archives next to them, then swaps each in with a rename, so a
    reader never sees a half-written package."""
    bundles = (BUILD / "main.mjs", BUILD / "effect.js", BUILD / "applet.mjs")
    for bundle in bundles:
        if not bundle.is_file():
            sys.exit(f"{bundle} is missing: run `make build` first")
    with package_lock():
        stage = Path(tempfile.mkdtemp(prefix=".tessellate-", dir=BUILD))
        try:
            version = stage_package(REPO / "package", bundles[0].read_bytes(), "main.mjs", stage / PLUGIN)
            stage_package(REPO / "package-anim", effect_header() + bundles[1].read_bytes(), "main.js", stage / EFFECT)
            stage_package(REPO / "applet", bundles[2].read_bytes(), "applet.mjs", stage / APPLET)
            built = (
                (stage / PLUGIN, ARCHIVE, STAGE),
                (stage / EFFECT, EFFECT_ARCHIVE, EFFECT_STAGE),
                (stage / APPLET, APPLET_ARCHIVE, APPLET_STAGE),
            )
            for folder, archive, target in built:
                write_archive(folder, stage / archive.name)
                (stage / archive.name).replace(archive)
                if target.exists():
                    target.rename(stage / f"old-{target.name}")
                folder.rename(target)
        finally:
            shutil.rmtree(stage, ignore_errors=True)
    archives = ", ".join(str(a.relative_to(REPO)) for a in (ARCHIVE, EFFECT_ARCHIVE, APPLET_ARCHIVE))
    print(f"Packaged {archives} (version {version})")


def effect_header() -> bytes:
    """The effect source's SPDX lines (KWin's maximise effect's copyright among them), for the bundle."""
    lines = [line for line in EFFECT_SOURCE.read_text().splitlines() if line.startswith("// SPDX-")]
    return ("\n".join(lines) + "\n").encode()


def stage_package(source: Path, bundle: bytes, name: str, folder: Path) -> str:
    """The package folder at `folder`, from `source` and the bundle as contents/code/<name>; returns its version."""
    shutil.copytree(source, folder)
    (folder / "contents/code").mkdir()
    (folder / "contents/code" / name).write_bytes(bundle)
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
    """Unloads Tessellate, whichever copy runs, and its effect's dev copy, and removes the loaded copies.
    Tessellate unloads an installed tessellate-anim itself if it loaded it."""
    bus_call("org.kde.KWin", "/Scripting", "org.kde.kwin.Scripting.unloadScript", gv_string(PLUGIN))
    # KWin deletes the script later (deleteLater); until then it refuses to load another.
    wait_for("Tessellate to unload", lambda: not script_loaded(), timeout=10)
    for old in runtime.glob(COPY_PREFIX + "*"):
        with contextlib.suppress(OSError, ValueError):
            set_enabled(json.loads((old / ENABLED_BEFORE).read_text())["value"])
        shutil.rmtree(old, ignore_errors=True)
    # No /Effects without compositing: then no effect runs either.
    with contextlib.suppress(ProbeError):
        effects("unloadEffect", EFFECT_DEV)
    shutil.rmtree(effect_copy(), ignore_errors=True)


def effects(method: str, name: str) -> bool:
    """Calls org.kde.kwin.Effects.<method>(name); whether it replied true."""
    return bus_call("org.kde.KWin", "/Effects", f"org.kde.kwin.Effects.{method}", gv_string(name)) == "(true,)"


def data_home() -> Path:
    return Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local/share")


def effect_copy() -> Path:
    return data_home() / "kwin/effects" / EFFECT_DEV


def load_effect() -> str:
    """Loads build/tessellate-anim/ as tessellate-anim-dev, in place of a loaded tessellate-anim, from a copy
    in $XDG_DATA_HOME/kwin/effects (call unload_all first); says what it did. KWin evaluates an effect's
    code each time it loads it, so the same folder serves each build (unlike scripts, KWIN-NOTES.md 56)."""
    # A JavaScript effect KWin ships: KWin runs none where it doesn't animate (KWIN-NOTES.md 61).
    try:
        supported = effects("isEffectSupported", "maximize")
    except ProbeError:
        supported = False
    if not supported:
        return "KWin runs no JavaScript effects here (no animations), so the effect was not loaded."
    effects("unloadEffect", EFFECT)
    copy = effect_copy()
    copy.parent.mkdir(parents=True, exist_ok=True)
    with package_lock():
        shutil.copytree(EFFECT_STAGE, copy)
    metadata = json.loads((copy / "metadata.json").read_text())
    metadata["KPlugin"].update(Id=EFFECT_DEV, Name=metadata["KPlugin"]["Name"] + " (development copy)")
    (copy / "metadata.json").write_text(json.dumps(metadata, indent=4, ensure_ascii=False) + "\n")
    # KPackage lists packages once in the first 20 s after KWin first asks (KWIN-NOTES.md 61): a copy made
    # in that time is found only after it.
    wait_for(f"KWin to find {copy}", lambda: effects("loadEffect", EFFECT_DEV), timeout=30)
    return f"Loaded the effect from {copy}."


def plugins_entry(plugin: str = PLUGIN) -> str | None:
    """kwinrc's [Plugins] <plugin>Enabled, None if unset."""
    unset = "\x1funset"
    done = subprocess.run(
        ["kreadconfig6", "--file", "kwinrc", "--group", "Plugins", "--key", f"{plugin}Enabled", "--default", unset],
        capture_output=True,
        text=True,
        check=True,
    )
    value = done.stdout.removesuffix("\n")
    return None if value == unset else value


def kwin_enables(value: str | None) -> bool:
    """Whether KWin takes a [Plugins] entry for enabled (QVariant's toBool; unset: Tessellate's EnabledByDefault, false)."""
    return value is not None and value.strip().lower() not in ("", "0", "false")


def set_enabled(value: str | None) -> None:
    """Writes [Plugins] tessellateEnabled (None: deletes it), with no notification, so KWin doesn't reconfigure."""
    key = ["kwriteconfig6", "--file", "kwinrc", "--group", "Plugins", "--key", f"{PLUGIN}Enabled"]
    subprocess.run([*key, "--delete"] if value is None else [*key, value], check=True)


def keep_enabled(folder: Path) -> str:
    """Enables an installed Tessellate in kwinrc if it is disabled, so KWin keeps a copy loaded under its id
    through a reconfigure (KWIN-NOTES.md 158); records what it was in folder, for unload_all. Says what it did."""
    if not installed():
        return ""
    before = plugins_entry()
    if kwin_enables(before):
        return ""
    (folder / ENABLED_BEFORE).write_text(json.dumps({"value": before}))
    set_enabled("true")
    return (
        "The installed Tessellate was disabled: it is enabled in kwinrc while this copy runs, or KWin would stop"
        " this copy the next time it reconfigures. `unload` disables it again; log out without it and the"
        " installed copy starts at login."
    )


def load_copy(runtime: Path) -> tuple[Path, str]:
    """Loads the effect (load_effect, so Tessellate doesn't load its installed
    one), then a fresh copy of build/tessellate/ in place of any running
    Tessellate, with an installed copy enabled (keep_enabled); returns the
    copy's folder and what it did. KWin's QML engine caches components by
    URL, so loading from the same path again would run the old version
    (KWIN-NOTES.md 56)."""
    unload_all(runtime)
    effect = load_effect()
    folder = Path(tempfile.mkdtemp(prefix=COPY_PREFIX, dir=runtime))
    enabled = keep_enabled(folder)
    copy = folder / PLUGIN
    with package_lock():
        shutil.copytree(STAGE, copy)
    main_qml = gv_string(str(copy / "contents/ui/main.qml"))
    reply = bus_call("org.kde.KWin", "/Scripting", "org.kde.kwin.Scripting.loadDeclarativeScript", main_qml, gv_string(PLUGIN))
    script_id = reply.strip("(),").removeprefix("int32 ")
    if not script_id.isdigit():
        raise ProbeError(f"KWin refused to load {copy}: {reply}")
    bus_call("org.kde.KWin", f"/Scripting/Script{script_id}", "org.kde.kwin.Script.run")
    return copy, f"{effect} {enabled}".strip()


def dev(session_file: Path) -> None:
    if not session_file.is_file():
        sys.exit(f"{session_file} not found: start `make session` first")
    session = json.loads(session_file.read_text())
    os.environ.update(session["env"])
    log = Path(session["log"])

    package()
    log_start = log.stat().st_size
    _, effect = load_copy(Path(session["env"]["XDG_RUNTIME_DIR"]))

    def new_output() -> str:
        with log.open("rb") as f:
            f.seek(log_start)
            return f.read().decode(errors="replace")

    try:
        wait_for("the script to start", lambda: STARTED in new_output(), timeout=10)
    except ProbeError:
        sys.exit(f"Tessellate did not start. KWin's output since loading it:\n{new_output()}")
    print(f"Reloaded Tessellate in the session ({time.strftime('%H:%M:%S')}). {effect} KWin log: {log}")


def check_built() -> None:
    """Exits unless build/ has a package newer than every source file."""
    archives = (ARCHIVE, EFFECT_ARCHIVE, APPLET_ARCHIVE)
    if not all(a.is_file() for a in archives) or not (STAGE / "contents/code/main.mjs").is_file():
        sys.exit("No package in build/: run `make package` in the devcontainer first.")
    built = min(a.stat().st_mtime for a in archives)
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
    copy, effect = load_copy(runtime_dir())
    if not script_loaded():
        raise ProbeError("KWin did not keep Tessellate loaded")
    print(effect)
    if cursor is None:
        print(f"Loaded Tessellate from {copy}. There is no user journal to confirm that it started.")
        return

    def since_load() -> list[str]:
        return (journal(f"--after-cursor={cursor}", "--output=cat") or "").splitlines()

    with contextlib.suppress(ProbeError):
        wait_for("the script to start", lambda: any(STARTED in line for line in since_load()), timeout=5)
    lines = since_load()
    # QML and JavaScript warnings and errors name the file they come from.
    problems = [line for line in lines if str(copy) in line]
    if problems:
        sys.exit("Tessellate loaded with errors (it stays loaded until `unload`):\n" + "\n".join(problems))
    # The copy load_copy replaced logs that it stopped before this one starts.
    started = max((i for i, line in enumerate(lines) if STARTED in line), default=None)
    if (started is not None and any(STOPPED in line for line in lines[started:])) or not script_loaded():
        sys.exit("KWin has unloaded Tessellate since it loaded it; see journalctl --user -g Tessellate")
    if started is not None:
        print(f"Loaded Tessellate from {copy}; it started. Its messages: journalctl --user -f -g Tessellate")
    else:
        print(f"Loaded Tessellate from {copy}, but the journal does not show that it started; see journalctl --user -g Tessellate")


def installed(kind: str = "scripts", plugin: str = PLUGIN) -> bool:
    """Whether KWin finds an installed Tessellate (or, kind "effects", its effect) on its data paths (KWIN-NOTES.md 147)."""
    dirs = [data_home(), *map(Path, (os.environ.get("XDG_DATA_DIRS") or "/usr/local/share:/usr/share").split(":"))]
    return any((d / "kwin" / kind / plugin / "metadata.json").is_file() for d in dirs)


def installed_and_enabled(kind: str = "scripts", plugin: str = PLUGIN) -> bool:
    """Whether an installed Tessellate (or, kind "effects", its effect) is enabled in kwinrc, so KWin loads it at login."""
    try:
        return installed(kind, plugin) and plugins_entry(plugin) == "true"
    except OSError, subprocess.CalledProcessError:
        return False


def unload() -> None:
    unload_all(runtime_dir())
    print("Unloaded Tessellate; nothing of it runs in KWin now.")
    for kind, plugin in (("scripts", PLUGIN), ("effects", EFFECT)):
        if installed_and_enabled(kind, plugin):
            print(
                f"The installed {plugin} is enabled, so KWin loads it again at the next login. To disable it:\n"
                f"  kwriteconfig6 --file kwinrc --group Plugins --key {plugin}Enabled false"
            )


def try_applet() -> None:
    """Shows the build's panel applet in a window of its own (plasmawindowed, which shows its popup when
    the window has room for it), from a fresh copy on XDG_DATA_DIRS, until the window is closed. Plasma
    finds applets by id on its data paths, the user's own first, so an installed copy would hide it."""
    check_built()
    installed = data_home() / "plasma/plasmoids" / APPLET_ID
    if installed.exists():
        sys.exit(
            f"An installed {APPLET_ID} ({installed}) would be shown instead of the build: remove it first:\n"
            f"  kpackagetool6 --type=Plasma/Applet --remove {APPLET_ID}"
        )
    folder = Path(tempfile.mkdtemp(prefix=APPLET_COPY_PREFIX, dir=runtime_dir()))
    try:
        with package_lock():
            shutil.copytree(APPLET_STAGE, folder / "plasma/plasmoids" / APPLET_ID)
        dirs = os.environ.get("XDG_DATA_DIRS") or "/usr/local/share:/usr/share"
        print(f"Showing the panel applet from {folder}; close its window (or press Ctrl+C) to stop.")
        # Ctrl+C stops it too.
        with contextlib.suppress(KeyboardInterrupt):
            subprocess.run(["plasmawindowed", APPLET_ID], env={**os.environ, "XDG_DATA_DIRS": f"{folder}:{dirs}"}, check=False)
    finally:
        shutil.rmtree(folder, ignore_errors=True)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("package", help="build build/tessellate.kwinscript")
    commands.add_parser("load", help="load the built package into this session's KWin")
    commands.add_parser("unload", help="unload Tessellate from this session's KWin")
    commands.add_parser("applet", help="show the built panel applet in a window, until it is closed")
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
            case "applet":
                try_applet()
            case _:
                dev(args.session)
    except ProbeError as error:
        hint = "Is `make session` still running?" if args.command == "dev" else "Is KWin running in this session?"
        sys.exit(f"{error}\n{hint}")


if __name__ == "__main__":
    main()

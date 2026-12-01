#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 Tessellate contributors
# SPDX-License-Identifier: GPL-2.0-or-later
"""Real-hardware checks: the human checks of Phase 0 spikes S3, S4 and S7, and of
Tessellate's UI.

Some results only a person on a real Plasma 6.8 Wayland desktop with a GPU
can judge. Run this in a terminal on that desktop, outside the devcontainer:
  make hw-check [ARGS='--only ID,...']
  python3 test/hw-check/run.py [--only ID,...] [--list] [--report FILE]
It needs Python 3.14 (standard library only), gdbus and Qt 6's qml runtime.
It loads the test probe into your KWin, works on a virtual desktop it
creates (your own windows are never touched), opens its own test windows,
walks you through each check (steps.py) and writes your answers to
test-artifacts/hw-check/. Whatever happens, Ctrl+C included, it unloads the
probe, closes its windows and removes its desktop. Without a terminal on
stdin it reads answers from stdin instead (ui.py).
"""

import argparse
import os
import platform
import re
import shutil
import signal
import subprocess
import sys
from datetime import datetime
from pathlib import Path
from types import FrameType
from typing import NoReturn

from probe import REPO, Json, Probe, ProbeError, Windows, bus_call, items, name_has_owner, obj, resolve_qml, wait_for
from steps import STEPS, Check
from ui import Answer, Ui

DESKTOP_NAME = "Tessellate hw-check"


def fail(*lines: str) -> NoReturn:
    print("hw-check: " + "\n  ".join(lines), file=sys.stderr)
    sys.exit(1)


def prerequisites() -> str:
    """Checks what the script needs and returns the qml runtime. Installs nothing."""
    qml = resolve_qml()
    missing = [
        *([] if shutil.which("gdbus") else ["gdbus: sudo dnf install glib2"]),
        *([] if qml else ["Qt 6 qml runtime: sudo dnf install qt6-qtdeclarative-devel (installs qml-qt6)"]),
    ]
    if missing or qml is None:
        fail("missing:", *missing)
    if "WAYLAND_DISPLAY" not in os.environ or "XDG_RUNTIME_DIR" not in os.environ:
        fail("not in a Wayland session: run it in a terminal on your Plasma Wayland desktop.")
    if not name_has_owner("org.kde.KWin"):
        fail("KWin is not on this session bus: run it in a terminal on the desktop, not over ssh or in the devcontainer.")
    if "KDE" not in os.environ.get("XDG_CURRENT_DESKTOP", ""):
        print("Warning: XDG_CURRENT_DESKTOP is not KDE; is this Plasma?", file=sys.stderr)
    if not name_has_owner("org.kde.plasmashell"):
        print("Warning: plasmashell is not running: no task manager or Overview checks.", file=sys.stderr)
    return qml


def system_info(probe: Probe) -> list[str]:
    """KWin, Plasma, OS, GPU and outputs, for the report."""
    try:
        info = bus_call("org.kde.KWin", "/KWin", "org.kde.KWin.supportInformation").replace("\\n", "\n").replace("\\'", "'")
    except ProbeError:
        info = ""

    def field(name: str) -> str:
        found = re.search(rf"^{re.escape(name)}: *(.*)$", info, re.MULTILINE)
        return found[1] if found else "unknown"

    try:
        plasma = subprocess.run(["plasmashell", "--version"], capture_output=True, text=True, timeout=15, check=False).stdout.strip()
    except OSError, subprocess.TimeoutExpired:
        plasma = "plasmashell not found"
    try:
        os_name = platform.freedesktop_os_release().get("PRETTY_NAME", "unknown")
    except OSError:
        os_name = "unknown"
    outputs = []
    for screen in items(probe.invoke("screens")):
        s = obj(screen)
        g = obj(s.get("geometry"))
        outputs.append(f"{s.get('name')} {g.get('width')}x{g.get('height')}+{g.get('x')}+{g.get('y')} at scale {s.get('scale')}")
    return [
        f"KWin {field('KWin version')} (Qt {field('Qt Version')}); {plasma or 'Plasma version unknown'}",
        f"OS: {os_name}, kernel {platform.release()}",
        f"GPU: {field('OpenGL renderer string')} ({field('OpenGL vendor string')}; {field('OpenGL version string')});"
        f" compositing: {field('Compositing Type')}",
        f"Outputs (logical size): {'; '.join(outputs)}",
        f"plasmashell {'running' if name_has_owner('org.kde.plasmashell') else 'not running'}",
    ]


def write_report(path: Path, system: list[str], answers: list[Answer], notes: list[str], stopped: str) -> None:
    def cell(text: str) -> str:
        return text.replace("|", "\\|")

    lines = [
        f"# Tessellate hardware check, {datetime.now():%Y-%m-%d %H:%M}",
        "",
        "Human checks of Phase 0 spikes S3, S4 and S7 (PLAN.md, Roadmap) and of Tessellate's UI, by test/hw-check/run.py.",
        "",
        *[f"- {line}" for line in system],
        "",
        "| Check | | Answer | Note |",
        "| --- | --- | --- | --- |",
        *[f"| {a.id} | {cell(a.title)} | **{a.answer}** | {cell(a.note)} |" for a in answers],
    ]
    lines += ["", *[f"Note: {note}" for note in notes]] if notes else []
    if stopped:
        lines += ["", f"**{stopped}**"]
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("\n".join(lines) + "\n")


def keep_terminal(check: Check) -> tuple[str, dict[str, Json]] | None:
    """With the person's consent, keeps this terminal (the active window) visible on the
    check's desktop: kept above, on all desktops. Returns its id and old properties."""

    # The terminal that started the check is normally active already, but focus can
    # still be settling as the script starts (and is, in the headless itest).
    def active() -> dict[str, Json] | None:
        value = check.invoke("activeWindow")
        return obj(value) if value is not None else None

    try:
        window = wait_for("an active window", active, timeout=5)
    except ProbeError:
        return None
    if not check.ui.confirm("terminal", f"Keep this terminal ({window.get('caption')}) on top and on every desktop until the end?"):
        check.ui.say("Then move it to the new desktop yourself (window menu, Move to Desktop).")
        return None
    terminal = str(window.get("id"))
    old: dict[str, Json] = {"keepAbove": window.get("keepAbove"), "onAllDesktops": window.get("onAllDesktops")}
    check.invoke("setProps", caption=terminal, props={"keepAbove": True, "onAllDesktops": True})
    return terminal, old


def ensure_desktop(check: Check) -> str:
    """Switches to the check's desktop, first making it, or a new one if it is gone.
    Returns a note for the report when it was gone. Only the cleanup removes it, so
    something outside the check did, such as Overview's desktop bar, the pager or the
    Virtual Desktops settings (KWIN-NOTES 57 lists what can)."""
    note = ""
    if check.desktop not in items(check.invoke("desktops")):
        if check.desktop:
            note = f"the check's desktop was removed by something else before {check.ui.step}; made a new one"
            print(f"  The desktop '{DESKTOP_NAME}' is gone ({note}).", flush=True)
        desktop = check.invoke("createDesktop", name=DESKTOP_NAME)
        if not isinstance(desktop, str):
            raise ProbeError("KWin did not create a desktop")
        check.desktop = desktop
    check.invoke("setDesktop", **check.on_desktop())
    return note


def interrupt(signum: int, frame: FrameType | None) -> None:
    raise KeyboardInterrupt


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--only", help="comma-separated step ids (see --list)")
    parser.add_argument("--list", action="store_true", help="list the steps and exit")
    parser.add_argument("--report", type=Path, help="report file (default: test-artifacts/hw-check/<date>.md)")
    args = parser.parse_args()
    if args.list:
        for step_id, title, _ in STEPS:
            print(f"{step_id}\t{title}")
        return 0
    only = set(args.only.split(",")) if args.only else None
    steps = [s for s in STEPS if only is None or s[0] in only]
    if not steps:
        fail(f"no step matches --only {args.only} (see --list)")
    report: Path = args.report or REPO / f"test-artifacts/hw-check/{datetime.now():%Y-%m-%d-%H%M%S}.md"

    qml = prerequisites()
    report.parent.mkdir(parents=True, exist_ok=True)
    ui = Ui(interactive=sys.stdin.isatty())
    probe = Probe()
    check = Check(probe, Windows(qml, report.with_suffix(".log")), ui)
    signal.signal(signal.SIGTERM, interrupt)
    signal.signal(signal.SIGHUP, interrupt)
    status, stopped, home = 0, "", ""
    system: list[str] = []
    notes: list[str] = []
    terminal: tuple[str, dict[str, Json]] | None = None
    try:
        probe.load()
        system = system_info(probe)
        home = str(probe.invoke("currentDesktop"))
        terminal = keep_terminal(check)
        ensure_desktop(check)
        print(f"Switched to the desktop '{DESKTOP_NAME}'. Stay on it; Ctrl+C stops and cleans up.", flush=True)
        for n, (step_id, title, run) in enumerate(steps, 1):
            ui.step = step_id
            print(f"\n[{n}/{len(steps)}] {title}", flush=True)
            try:
                if note := ensure_desktop(check):
                    notes.append(note)
                check.begin()
                run(check)
            except ProbeError as error:
                print(f"  This step could not be set up: {error}", file=sys.stderr)
                ui.record(step_id, title, "error", str(error))
        ui.step = ""
        print("\nAll done, thank you.")
    except KeyboardInterrupt:
        status, stopped = 130, f"Interrupted during {ui.step or 'setup'}."
    except Exception as error:
        status, stopped = 1, f"Stopped during {ui.step or 'setup'}: {error}"
        print(f"hw-check: {error}", file=sys.stderr)
        if not isinstance(error, ProbeError):
            raise
    finally:
        signal.signal(signal.SIGINT, signal.SIG_IGN)
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        print("Cleaning up...", flush=True)
        cleanup(check, home, terminal)
        if system:
            write_report(report, system, ui.answers, notes, stopped)
            print(f"Report: {report}")
    return status


def cleanup(check: Check, home: str, terminal: tuple[str, dict[str, Json]] | None) -> None:
    """Puts everything back: the probe's hooks and overlays, foreign windows, test
    windows, the desktop, the terminal, the probe itself. Never raises a ProbeError."""
    if check.probe.loaded:
        check.reset()
        actions: list[tuple[str, dict[str, Json]]] = []
        if home:
            actions.append(("setDesktop", {"desktop": home}))
        if terminal:
            actions.append(("setProps", {"caption": terminal[0], "props": terminal[1]}))
        try:
            if check.desktop in items(check.invoke("desktops")):
                actions.append(("removeDesktop", check.on_desktop()))
        except ProbeError as error:
            print(f"  (cleanup: {error})", flush=True)
        for action, args in actions:
            try:
                check.probe.invoke(action, args)
            except ProbeError as error:
                print(f"  (cleanup: {error})", flush=True)
        check.probe.unload()
    check.windows.close_all()
    check.probe.remove_files()


if __name__ == "__main__":
    sys.exit(main())

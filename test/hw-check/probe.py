# SPDX-FileCopyrightText: 2026 Tessellate contributors
# SPDX-License-Identifier: GPL-2.0-or-later
"""KWin, the test probe and test windows, driven from Python for run.py.

run.py runs on a desktop without Node, so this mirrors the TypeScript harness
as minimally as possible; change them together:
  Bus, gv_string              test/harness/dbus.ts, session.ts
  Probe                       test/harness/probe.ts
  resolve_qml, Windows        test/harness/clients.ts
Standard library only; D-Bus goes through the `gdbus` binary, as in the harness.
"""

import contextlib
import json
import os
import re
import shutil
import subprocess
import tempfile
import time
from collections.abc import Callable
from pathlib import Path
from typing import cast

type Json = bool | int | float | str | list[Json] | dict[str, Json] | None

REPO = Path(__file__).resolve().parents[2]
PROBE_QML = REPO / "test/fixtures/probe-script/contents/ui/main.qml"
FRAME_QML = REPO / "package/contents/ui/FocusFrame.qml"
FRAME_QML_FILES = [FRAME_QML, FRAME_QML.parent / "Stacking.qml"]
TEST_WINDOW_QML = REPO / "test/fixtures/test-window.qml"
PLUGIN = "tessellate-probe"
SHORTCUTS = ("TessellateProbe Dump", "TessellateProbe Run", "TessellateProbe Key Check")


class ProbeError(Exception):
    """A probe command failed, KWin did not answer, or a tool could not run.
    Whatever talks to KWin raises only this, so cleanup can rely on it."""


def gv_string(s: str) -> str:
    """A string as GVariant text, for gdbus arguments."""
    return "'" + s.replace("\\", "\\\\").replace("'", "\\'") + "'"


def bus_call(dest: str, path: str, method: str, *args: str) -> str:
    """Calls a D-Bus method on the session bus; returns gdbus's reply text."""
    command = ["gdbus", "call", "--session", "--timeout", "10", "--dest", dest, "--object-path", path, "--method", method]
    try:
        done = subprocess.run([*command, *args], capture_output=True, text=True, timeout=15, check=False)
    except (OSError, subprocess.TimeoutExpired) as error:
        raise ProbeError(f"{method}: {error}") from error
    if done.returncode != 0:
        raise ProbeError(f"{method}: {done.stderr.strip()}")
    return done.stdout.strip()


def script_objects() -> set[str]:
    """The scripts' objects KWin has under /Scripting on the bus, `Script<n>`."""
    try:
        done = subprocess.run(
            ["gdbus", "introspect", "--session", "--xml", "--dest", "org.kde.KWin", "--object-path", "/Scripting"],
            capture_output=True,
            text=True,
            timeout=15,
            check=True,
        )
    except (OSError, subprocess.SubprocessError) as error:
        raise ProbeError(f"introspecting /Scripting: {error}") from error
    return set(re.findall(r'<node name="(Script\d+)"', done.stdout))


def load_declarative_script(qml: Path, plugin: str) -> None:
    """Loads a declarative script into KWin under the name `plugin` and starts it. KWin numbers it by
    how many scripts it has, so after an unload it can take the number of one still running, whose
    object `Script.run` would reach (KWIN-NOTES.md 159): then Scripting.start(), which also starts
    every script not yet running, as KWin's own reconfigure does (158)."""
    before = script_objects()
    reply = bus_call("org.kde.KWin", "/Scripting", "org.kde.kwin.Scripting.loadDeclarativeScript", gv_string(str(qml)), gv_string(plugin))
    match = re.fullmatch(r"\((?:int32 )?(\d+),\)", reply)
    if not match:
        raise ProbeError(f"KWin refused to load {qml}: {reply}")
    if f"Script{match[1]}" in before:
        bus_call("org.kde.KWin", "/Scripting", "org.kde.kwin.Scripting.start")
    else:
        bus_call("org.kde.KWin", f"/Scripting/Script{match[1]}", "org.kde.kwin.Script.run")


def name_has_owner(name: str) -> bool:
    try:
        return bus_call("org.freedesktop.DBus", "/org/freedesktop/DBus", "org.freedesktop.DBus.NameHasOwner", gv_string(name)) == "(true,)"
    except ProbeError:
        return False


def kwin_shortcut(name: str) -> None:
    """Triggers a global shortcut of KWin's component, as a key press would."""
    bus_call("org.kde.kglobalaccel", "/component/kwin", "org.kde.kglobalaccel.Component.invokeShortcut", gv_string(name))


def ini_quote(text: str) -> str:
    return '"' + text.replace("\\", "\\\\").replace('"', '\\"') + '"'


def ini_unquote(value: str) -> str:
    """Undoes QSettings' quoting of a string value (as ini_quote does it)."""
    if len(value) >= 2 and value[0] == value[-1] == '"':
        value = value[1:-1]
    return re.sub(r"\\(.)", r"\1", value)


class Probe:
    """test/fixtures/probe-script loaded into the session's KWin (Probe in probe.ts)."""

    def __init__(self) -> None:
        runtime = Path(os.environ["XDG_RUNTIME_DIR"])
        self.command_file = runtime / "tessellate-probe-command.ini"
        self.result_file = runtime / "tessellate-probe-result.ini"
        # Ids start from the clock, so a result file left by an earlier run never matches.
        self.next_id = time.time_ns() // 1000
        self.loaded = False
        self.copy: Path | None = None

    def load(self) -> None:
        self.unload()  # left loaded by a run that was killed
        self.remove_files()
        # KWin's QML engine outlives scripts and caches components by URL, so
        # loading the same path again would run the probe as it was then.
        self.copy = Path(tempfile.mkdtemp(prefix="tessellate-probe-", dir=self.result_file.parent)) / "main.qml"
        shutil.copyfile(PROBE_QML, self.copy)
        # Tessellate's focus frame, for the probe's `qml` overlays, and the component it uses; fresh for the same reason.
        for qml in FRAME_QML_FILES:
            shutil.copyfile(qml, self.copy.parent / qml.name)
        load_declarative_script(self.copy, PLUGIN)
        self.loaded = True
        # Its shortcuts exist once the script has started.
        wait_for("the probe to start", lambda: self.invoke("clearEvents", timeout=1) is None, timeout=15)

    @property
    def frame_qml(self) -> str:
        """The loaded copy of FocusFrame.qml."""
        if not self.copy:
            raise ProbeError("the probe is not loaded")
        return str(self.copy.parent / FRAME_QML.name)

    def unload(self) -> None:
        """Unloads the probe and forgets its shortcuts, which kglobalaccel would keep."""
        calls: list[tuple[str, str, str, tuple[str, ...]]] = [
            ("org.kde.KWin", "/Scripting", "org.kde.kwin.Scripting.unloadScript", (gv_string(PLUGIN),)),
        ]
        calls += [("org.kde.kglobalaccel", "/kglobalaccel", "org.kde.KGlobalAccel.unregister", ("'kwin'", gv_string(s))) for s in SHORTCUTS]
        for dest, path, method, args in calls:
            with contextlib.suppress(ProbeError):
                bus_call(dest, path, method, *args)
        self.loaded = False

    def remove_files(self) -> None:
        for file in (self.command_file, self.command_file.with_suffix(".tmp"), self.result_file):
            file.unlink(missing_ok=True)
        if self.copy:
            shutil.rmtree(self.copy.parent, ignore_errors=True)
            self.copy = None

    def invoke(self, action: str, args: dict[str, Json] | None = None, timeout: float = 10) -> Json:
        """Runs a probe command and returns its value. The command goes in an
        INI file, never the same size twice in a row ("Commands" in the probe)."""
        self.next_id += 1
        command_id = self.next_id
        text = f"[General]\ncommand={ini_quote(json.dumps({'id': command_id, 'action': action, 'args': args or {}}))}\n".encode()
        if self.command_file.exists() and self.command_file.stat().st_size == len(text):
            text += b"\n"
        tmp = self.command_file.with_suffix(".tmp")
        try:
            tmp.write_bytes(text)
            tmp.replace(self.command_file)  # so the probe never reads half a file
        except OSError as error:
            raise ProbeError(f"cannot write the probe's command file: {error}") from error
        kwin_shortcut("TessellateProbe Run")
        deadline = time.monotonic() + timeout
        while (result := self.result()) is None or result.get("id") != command_id:
            if time.monotonic() > deadline:
                raise ProbeError(f"no result for {action} {args}")
            time.sleep(0.02)
        if result.get("ok") is not True:
            raise ProbeError(f"{action} {json.dumps(args)} failed: {result.get('error')}")
        return result.get("value")

    def result(self) -> dict[str, Json] | None:
        """The probe's last result, from its result file."""
        try:
            lines = self.result_file.read_text().splitlines()
        except FileNotFoundError:
            return None
        for line in lines:
            if line.startswith("result="):
                value = cast(Json, json.loads(ini_unquote(line.removeprefix("result="))))
                return value if isinstance(value, dict) else None
        return None


def wait_for[T](description: str, attempt: Callable[[], T | None], timeout: float = 10) -> T:
    """Retries `attempt` until it returns something truthy without a ProbeError."""
    deadline = time.monotonic() + timeout
    while True:
        try:
            value = attempt()
            if value:
                return value
        except ProbeError:
            pass
        if time.monotonic() > deadline:
            raise ProbeError(f"timed out waiting for {description}")
        time.sleep(0.1)


def obj(value: Json) -> dict[str, Json]:
    if not isinstance(value, dict):
        raise ProbeError(f"expected an object, got {value!r}")
    return value


def items(value: Json) -> list[Json]:
    if not isinstance(value, list):
        raise ProbeError(f"expected a list, got {value!r}")
    return value


def rect(value: Json) -> tuple[int, int, int, int]:
    """A probe rectangle as integer logical pixels (x, y, width, height)."""
    r = obj(value)
    x, y, w, h = (r.get(k) for k in ("x", "y", "width", "height"))
    if not all(isinstance(n, int | float) for n in (x, y, w, h)):
        raise ProbeError(f"expected a rectangle, got {value!r}")
    return int(cast(float, x)), int(cast(float, y)), int(cast(float, w)), int(cast(float, h))


def resolve_qml() -> str | None:
    """The Qt 6 qml runtime, found as resolveQmlRuntime() in clients.ts finds it.

    .devcontainer/post_create.py reports it too.
    """
    if env := os.environ.get("TESSELLATE_QML_BIN"):
        return env
    for name in ("qml6", "qml-qt6", "qml"):
        if found := shutil.which(name):
            return os.path.realpath(found)
    for path in ("/usr/lib/qt6/bin/qml", "/usr/lib64/qt6/bin/qml"):
        if os.access(path, os.X_OK):
            return path
    return None


# A Qt window that draws its own decorations: no server-side ones offered, Qt's Adwaita title bar.
CSD_ENV = {"QT_WAYLAND_DISABLED_INTERFACES": "zxdg_decoration_manager_v1", "QT_WAYLAND_DECORATION": "adwaita"}


class Windows:
    """Test windows (test/fixtures/test-window.qml), one qml process each."""

    def __init__(self, qml: str, log: Path) -> None:
        self.qml = qml
        self.log = log
        self.processes: list[subprocess.Popen[bytes]] = []

    def open(self, probe: Probe, title: str, *flags: str, csd: bool = False) -> None:
        """Opens a window and waits until KWin has mapped it (flags: --tw-...); with csd, it
        draws its own title bar, as GTK apps do (test/harness/clients.ts)."""
        env = {**os.environ, **(CSD_ENV if csd else {})}
        try:
            with self.log.open("ab") as log:
                self.processes.append(
                    subprocess.Popen(
                        [self.qml, str(TEST_WINDOW_QML), "--", f"--tw-title={title}", *flags],
                        env=env,
                        stdin=subprocess.DEVNULL,
                        stdout=log,
                        stderr=log,
                        start_new_session=True,
                    )
                )
        except OSError as error:
            raise ProbeError(f"cannot start window {title}: {error}") from error
        wait_for(f"window {title}", lambda: probe.invoke("window", {"caption": title}))

    def close_all(self) -> None:
        for process in self.processes:
            process.terminate()
        for process in self.processes:
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()
        self.processes = []

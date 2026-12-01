# SPDX-FileCopyrightText: 2026 Tessellate contributors
# SPDX-License-Identifier: GPL-2.0-or-later
"""The checklist: the human checks of spikes S3 and S4 (PLAN.md, Roadmap, Phase 0).

Each step sets up its scenario on the check's own desktop with the probe, as
spike-s3-hiding.itest.ts and spike-s4-tab-bar.itest.ts do, tells the person
what to do and what to look for, and asks. Check.reset() puts the desktop
back between steps.
"""

import time
from collections.abc import Callable
from dataclasses import dataclass, field

from probe import Json, Probe, ProbeError, Windows, items, obj, rect, wait_for
from ui import Ui

PREFIX = "tessellate-hw"
COLORS = ("#c0392b", "#27ae60", "#2980b9", "#8e44ad", "#d35400", "#16a085")
SMALL = ("--tw-width=300", "--tw-height=200")


@dataclass
class Check:
    """What the steps work with: the probe, test windows, the person, and the check's desktop."""

    probe: Probe
    windows: Windows
    ui: Ui
    desktop: str = ""
    #: Captions of the current stack's members (or window ids, for a real app).
    stack: list[str] = field(default_factory=list)
    overlays: list[str] = field(default_factory=list)
    #: Ids of windows that aren't ours but a step touched (with the person's consent).
    foreign: list[str] = field(default_factory=list)

    def on_desktop(self, **args: Json) -> dict[str, Json]:
        """Arguments addressing the check's desktop, so no other desktop's tiles are touched."""
        return {"desktop": self.desktop, **args}

    def invoke(self, action: str, **args: Json) -> Json:
        return self.probe.invoke(action, args)

    def reset(self) -> None:
        """Puts the check's desktop back as it was before a step. Never raises."""
        actions: list[tuple[str, dict[str, Json]]] = [("setStackHooks", {})]
        actions += [("destroyOverlay", {"id": o}) for o in self.overlays]
        for w in self.foreign:
            actions += [("setMinimized", {"caption": w, "minimized": False}), ("untile", {"caption": w})]
        self.stack, self.overlays, self.foreign = [], [], []
        for action, args in actions:
            try:
                self.probe.invoke(action, args)
            except ProbeError as error:
                print(f"  (cleanup: {error})", flush=True)
        self.windows.close_all()
        if self.desktop:
            try:
                self.probe.invoke("reset", self.on_desktop())
            except ProbeError as error:
                print(f"  (cleanup: {error})", flush=True)

    def open(self, title: str, *flags: str) -> None:
        self.windows.open(self.probe, title, *SMALL, *flags)

    def frame(self, caption: str) -> tuple[int, int, int, int]:
        return rect(obj(self.invoke("window", caption=caption)).get("frame"))

    def show(self, caption: str) -> None:
        """Activates a window, as a tab click will; the stack hooks then hide the others."""
        self.invoke("activate", caption=caption)

    def same_frames(self, *captions: str) -> bool:
        """Every window has the same frame, which isn't the 300x200 it opened with."""
        frames = {self.frame(c) for c in captions}
        return len(frames) == 1 and frames.pop()[2:] != (300, 200)

    def make_stack(self, mode: str, area: str, n: int, name: str) -> None:
        """n windows in one tile ("half": the left half, "full": the whole output), hidden by
        mode ("minimize" or "opacity") by the probe's stack hooks, which act like the
        controller; the first one shown."""
        at: list[Json] = []
        if area == "half":
            self.invoke("split", **self.on_desktop(dir="h"))
            at = [0]
        for i in range(1, n + 1):
            caption = f"{PREFIX}-{name}-{i}"
            self.stack.append(caption)
            self.open(caption, f"--tw-color={COLORS[i % len(COLORS)]}")
            self.invoke("manage", **self.on_desktop(at=at, caption=caption))
        wait_for("the stack to fill its tile", lambda: self.same_frames(*self.stack))
        self.hide_members(mode)
        self.ui.say(f"The stack: {' '.join(self.stack)}.")

    def hide_members(self, mode: str) -> None:
        members: list[Json] = list(self.stack)
        self.invoke("setStackHooks", members=members, mode=mode)
        self.show(self.stack[0])

    def cycle(self, rounds: int) -> None:
        """Shows each member in turn, `rounds` times."""
        for _ in range(rounds):
            for member in [*self.stack[1:], self.stack[0]]:
                self.show(member)
                time.sleep(self.ui.delay)


def s3_anim_half(c: Check) -> None:
    c.make_stack("minimize", "half", 3, "half")
    c.ui.say("The hidden members are minimised, as Tessellate will do (spike S3).")
    c.ui.pause("Watch the left half: the script switches tabs 6 times")
    c.cycle(2)
    c.ui.say(
        "Switch tabs yourself too, by clicking the members in the task manager.",
        "Look for: the minimise animation on every switch. Is it acceptable for tabs?",
        "Does the desktop or another window ever show through during a switch?",
    )
    c.ui.ask("s3-anim-half", "Minimise animation on tab switches, half-screen stack")


def s3_anim_opacity(c: Check) -> None:
    c.make_stack("opacity", "half", 3, "opacity")
    c.ui.say("Here hidden members are invisible (opacity 0) instead: no animation is expected.")
    c.ui.pause("Watch the left half: the script switches tabs 6 times")
    c.cycle(2)
    c.ui.say("If this looks much better than the previous check, say so: it argues for", "the fallback (PLAN.md, Window stacks).")
    c.ui.ask("s3-anim-opacity", "Opacity hiding, for comparison")


def s3_anim_monocle(c: Check) -> None:
    c.make_stack("minimize", "full", 5, "monocle")
    c.ui.pause("Watch: the script shows each of the 5 windows in turn")
    c.cycle(1)
    c.ui.say("Look for: the animation on every switch, over the whole screen. Acceptable?")
    c.ui.ask("s3-anim-monocle", "Minimise animation in monocle")


def s3_taskbar(c: Check) -> None:
    c.make_stack("minimize", "half", 3, "tasks")
    c.ui.say(
        "Look at the task manager: one entry per member; the hidden ones look minimised.",
        "Hover each entry: do the thumbnails show the window's content?",
        "Click a hidden member's entry: it should become the visible tab, the others hidden.",
        "Then click the visible member's entry: Plasma minimises it, so the stack shows",
        "nothing. Note how that feels; Tessellate decides later what to do then.",
    )
    c.ui.ask("s3-taskbar", "Task manager entries, thumbnails and clicks")


def s3_screencast(c: Check) -> None:
    c.make_stack("minimize", "half", 3, "cast")
    c.ui.say(
        "Start a screencast of one window (OBS Studio's window capture, or a video call",
        f"in a browser) and pick {c.stack[1]}, which is hidden. What does it show?",
        "Then also try sharing the whole screen.",
    )
    c.ui.pause("Press Enter while it records: the script switches tabs 6 times")
    c.cycle(2)
    c.ui.ask("s3-screencast", "Screencast of a hidden member and of the whole screen")


def s3_orca(c: Check) -> None:
    c.make_stack("minimize", "half", 3, "orca")
    c.ui.say("Start Orca (Meta+Alt+S, or run orca; sudo dnf install orca if it is missing).")
    c.ui.pause("Then listen: the script switches tabs 3 times")
    c.cycle(1)
    c.ui.say("Look for: Orca announces each newly shown window's title.")
    c.ui.ask("s3-orca", "Orca announces tab switches")


def s3_krunner(c: Check) -> None:
    c.make_stack("minimize", "half", 3, "krunner")
    c.ui.say(
        f"Open KRunner (Alt+Space), type krunner-2 and pick the window {PREFIX}-krunner-2.",
        "It should become the visible tab, and the other members hidden.",
    )
    c.ui.ask("s3-krunner", "KRunner window search selects a hidden member")
    c.ui.say(
        "Press Meta+D (Show Desktop), then Meta+D again. Only the visible tab should",
        "come back; the hidden members should stay minimised.",
    )
    c.ui.ask("s3-show-desktop", "Show Desktop and back with a stack")


def s3_real_apps(c: Check) -> None:
    c.ui.say(
        "Open one window of a real app on this desktop: Firefox, a GTK4 app, an Electron",
        "app (VS Code), or an Xwayland app (xterm). Only that window is touched; at the",
        "end it is unminimised and untiled, and moves to another desktop. Rerun this step",
        "for each app: make hw-check ARGS='--only s3-real-apps'",
    )
    c.ui.pause("Open it, then press Enter")
    found = items(c.invoke("desktopWindows", **c.on_desktop()))
    if not found or not isinstance(found[0], str):
        c.ui.record("s3-real-apps", "Real app after unminimise", "skip", "no app window on the desktop")
        return
    app = found[0]
    c.foreign.append(app)
    caption = str(obj(c.invoke("window", caption=app)).get("caption"))
    c.open(f"{PREFIX}-refit")
    c.stack = [f"{PREFIX}-refit", app]
    for member in c.stack:
        c.invoke("manage", **c.on_desktop(at=[], caption=member))
    # A real app may not fit its tile exactly (size increments, minimum sizes).
    wait_for("both windows to be tiled", lambda: all(obj(c.invoke("window", caption=m)).get("tiled") for m in c.stack))
    wait_for("the test window to fill its tile", lambda: c.frame(c.stack[0])[2:] != (300, 200))
    c.hide_members("minimize")
    _, _, w, h = c.frame(app)
    # Splitting re-manages both into the left half; the minimised app misses the resize.
    c.invoke("split", **c.on_desktop(dir="h"))
    c.ui.pause(f"The stack now fills the left half. Press Enter to show {caption}")
    c.show(app)
    c.ui.say(f"Does it fill the left half (right), or keep its old {w}x{h} size (stale)?")
    c.ui.ask("s3-real-apps-size", f"{caption}: size after unminimise")
    c.ui.pause("Press Enter to re-fit it (unmanage, then manage, as the driver will); watch for flicker")
    c.invoke("untile", caption=app)
    c.invoke("manage", **c.on_desktop(at=[0], caption=app))
    c.ui.ask("s3-real-apps-refit", f"{caption}: re-fit without flicker")


STEPS: list[tuple[str, str, Callable[[Check], None]]] = [
    ("s3-anim-half", "S3: tab switches in a half-screen stack (minimise)", s3_anim_half),
    ("s3-anim-opacity", "S3, to compare: the same stack hidden by opacity (the fallback)", s3_anim_opacity),
    ("s3-anim-monocle", "S3: tab switches in monocle, 5 windows (minimise)", s3_anim_monocle),
    ("s3-taskbar", "S3: the stack in the task manager", s3_taskbar),
    ("s3-screencast", "S3: screencasts of a hidden member and of the whole screen", s3_screencast),
    ("s3-orca", "S3: Orca announcing a tab switch", s3_orca),
    ("s3-krunner", "S3: KRunner window search and Show Desktop with a stack", s3_krunner),
    ("s3-real-apps", "S3: real apps after unminimise: stale size and re-fit flicker", s3_real_apps),
]

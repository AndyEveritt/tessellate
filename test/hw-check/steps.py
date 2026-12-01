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

from probe import Json, Probe, ProbeError, Windows, obj, rect, wait_for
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


STEPS: list[tuple[str, str, Callable[[Check], None]]] = [
    ("s3-anim-half", "S3: tab switches in a half-screen stack (minimise)", s3_anim_half),
]

# SPDX-FileCopyrightText: 2026 Tessellate contributors
# SPDX-License-Identifier: GPL-2.0-or-later
"""The checklist: the human checks of spikes S3, S4 and S7 (PLAN.md, Roadmap, Phase 0),
then of Tessellate's own UI (package/contents/ui), and of layout changes animated
by Geometry Change, the effect it recommends.

Each step sets up its scenario on the check's own desktop with the probe, as
spike-s3-hiding.itest.ts, spike-s4-tab-bar.itest.ts and
spike-s7-switchers.itest.ts do, tells the person what to do and what to look
for, and asks. Check.reset() puts the desktop back between steps.
"""

import os
import subprocess
import sys
import time
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass, field
from functools import partial
from pathlib import Path
from typing import cast
from xml.etree import ElementTree

from probe import REPO, Json, Probe, ProbeError, Windows, bus_call, gv_string, items, kwin_shortcut, obj, rect, wait_for
from ui import Ui

# tools/ isn't a package either: kwinscript loads and unloads Tessellate for the drag step.
sys.path.insert(0, str(REPO / "tools"))
import kwinscript

PREFIX = "tessellate-hw"
COLORS = ("#c0392b", "#27ae60", "#2980b9", "#8e44ad", "#d35400", "#16a085")
BAR = "tessellate-overlay-bar"
#: Flags of Tessellate's tab bar (PLAN.md, Tab-bar window).
BAR_FLAGS: list[Json] = ["FramelessWindowHint", "BypassWindowManagerHint"]
BAR_HEIGHT = 32
SMALL = ("--tw-width=300", "--tw-height=200")


@dataclass
class Check:
    """What the steps work with: the probe, test windows, the person, and the check's desktop."""

    probe: Probe
    windows: Windows
    ui: Ui
    desktop: str = ""
    #: The output the current step tiles on (begin() picks it).
    output: str = ""
    #: Captions of the current stack's members (or window ids, for a real app).
    stack: list[str] = field(default_factory=list)
    overlays: list[str] = field(default_factory=list)
    #: Ids of windows that aren't ours but a step touched (with the person's consent).
    foreign: list[str] = field(default_factory=list)
    #: The check loaded Tessellate (from build/) for a step, and unloads it in reset().
    tessellate: bool = False
    #: kwinrc [Script-tessellate] keys a step changed, with the values they had (None: unset); reset() puts them back.
    settings: dict[str, str | None] = field(default_factory=dict)
    #: A step applied the key preset: reset() restores Plasma's shortcuts before it unloads Tessellate.
    key_preset: bool = False
    #: Tessellate's saved state (state_file()) before the check loaded it, (None: no file), if it did; reset() puts it back.
    saved_state: tuple[bytes | None] | None = None

    def on_desktop(self, **args: Json) -> dict[str, Json]:
        """Arguments addressing the check's desktop, so no other desktop's tiles are touched."""
        return {"desktop": self.desktop, **args}

    def in_tiles(self, **args: Json) -> dict[str, Json]:
        """Arguments addressing the step's tiles: the check's desktop on the step's output.
        Without an output the probe takes the active one, which follows the pointer, so a
        step's split and manage could land on different outputs."""
        return self.on_desktop(output=self.output, **args)

    def begin(self) -> None:
        """Before a step: puts the desktop back and picks the output the step tiles on,
        the active one now. Windows that open on another output move to it when managed."""
        self.reset()
        output = self.invoke("activeScreen")
        if not isinstance(output, str):
            raise ProbeError("KWin has no active output")
        self.output = output

    def invoke(self, action: str, **args: Json) -> Json:
        return self.probe.invoke(action, args)

    def reset(self) -> None:
        """Puts the check's desktop back as it was before a step. Never raises."""
        actions: list[tuple[str, dict[str, Json]]] = [("setStackHooks", {})]
        actions += [("destroyOverlay", {"id": o}) for o in self.overlays]
        for w in self.foreign:
            actions += [("setMinimized", {"caption": w, "minimized": False}), ("untile", {"caption": w})]
        self.stack, self.overlays, self.foreign = [], [], []
        if self.key_preset:
            try:
                kwin_shortcut(KEY_PRESET_RESTORE)
                wait_for("Plasma's shortcuts restored", lambda: key_preset_record() == "")
            except ProbeError as error:
                print(f"  (cleanup: {error}; restore Plasma's shortcuts with Tessellate's Restore action)", flush=True)
            self.key_preset = False
        if self.tessellate:
            # Before the windows close: Tessellate puts back the layout it found and untiles them.
            try:
                kwinscript.unload_all(runtime())
            except ProbeError as error:
                print(f"  (cleanup: {error})", flush=True)
            self.tessellate = False
        if self.saved_state is not None:
            # What a step's Tessellate remembered (monocle on, a tree) mustn't reach the next step, or stay.
            put_back_state(self.saved_state[0])
            self.saved_state = None
        if self.settings:
            try:
                for key, value in self.settings.items():
                    write_setting(key, value)
                # KWin rereads kwinrc, and loads an installed, enabled Tessellate the step replaced.
                bus_call("org.kde.KWin", "/Scripting", "org.kde.kwin.Scripting.start")
            except ProbeError as error:
                print(f"  (cleanup: {error})", flush=True)
            self.settings = {}
        for action, args in actions:
            try:
                self.probe.invoke(action, args)
            except ProbeError as error:
                print(f"  (cleanup: {error})", flush=True)
        self.windows.close_all()
        if self.desktop:
            try:
                # Every output's tiles: the active output may have changed since a step split one.
                for screen in items(self.probe.invoke("screens")):
                    self.probe.invoke("reset", self.on_desktop(output=obj(screen).get("name")))
            except ProbeError as error:
                print(f"  (cleanup: {error})", flush=True)

    def open(self, title: str, *flags: str, csd: bool = False) -> None:
        self.windows.open(self.probe, title, *SMALL, *flags, csd=csd)

    def frame(self, caption: str) -> tuple[int, int, int, int]:
        return rect(obj(self.invoke("window", caption=caption)).get("frame"))

    def show(self, caption: str) -> None:
        """Activates a window, as a tab click will; the stack hooks then hide the others."""
        self.invoke("activate", caption=caption)

    def fills(self, caption: str, at: list[Json]) -> bool:
        """The window is in the tile at `at` on the step's output and fills it: inside it,
        short only by its padding (`fills` in the itests). KWin assigns the tile at once, but
        the frame only changes once the client has acked the new size: until then the
        window keeps its floating frame, which a bar placed then would be left on."""
        window = obj(self.invoke("window", caption=caption))
        tile = obj(self.invoke("tree", **self.in_tiles()))
        for i in at:
            tile = obj(items(tile.get("children"))[cast(int, i)])
        x, y, w, h = rect(window.get("frame"))
        tx, ty, tw, th = rect(tile.get("abs"))
        pad = cast(float, tile.get("padding"))
        # rect() truncates to whole pixels: allow 2 px either way.
        inside = x >= tx - 2 and y >= ty - 2 and x + w <= tx + tw + 2 and y + h <= ty + th + 2
        full = w >= tw - 2 * pad - 2 and h >= th - 2 * pad - 2
        return window.get("output") == self.output and window.get("tile") == at and inside and full

    def make_stack(self, mode: str, area: str, n: int, name: str) -> None:
        """n windows in one tile ("half": the left half, "full": the whole output), hidden by
        mode ("minimize" or "opacity") by the probe's stack hooks, which act like the
        controller; the first one shown."""
        at: list[Json] = []
        if area == "half":
            self.invoke("split", **self.in_tiles(dir="h"))
            at = [0]
        for i in range(1, n + 1):
            caption = f"{PREFIX}-{name}-{i}"
            self.stack.append(caption)
            self.open(caption, f"--tw-color={COLORS[i % len(COLORS)]}")
            self.invoke("manage", **self.in_tiles(at=at, caption=caption))
        wait_for("the stack to fill its tile", lambda: all(self.fills(c, at) for c in self.stack))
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

    def bar(
        self, overlay: str, box: tuple[int, int, int, int] | None = None, follow: str | None = None, tabs: list[Json] | None = None
    ) -> None:
        """A tab bar as Tessellate makes it, in the normal layer (PLAN.md, Tab-bar window):
        at `box` (x, y, width, height), or on the top edge of the window `follow`, moved
        with it whenever its geometry or output changes, as the driver will. `tabs` makes
        it a list of accessible tabs, the first one selected."""
        place: dict[str, Json]
        if follow is not None:
            place = {"follow": {"caption": follow, "height": BAR_HEIGHT}}
        elif box is not None:
            place = {"rect": dict(zip(("x", "y", "width", "height"), box, strict=True))}
        else:
            raise ValueError("a bar needs a box or a window to follow")
        self.invoke("createOverlay", id=overlay, flags=BAR_FLAGS, normalLayer=True, tabs=tabs or [], **place)
        if overlay not in self.overlays:
            self.overlays.append(overlay)
        wait_for(f"tab bar {overlay}", lambda: self.invoke("window", caption=f"tessellate-overlay-{overlay}"))

    def place_bar(self, tabs: list[Json] | None = None) -> None:
        """The bar over the tiled window's top 32 px, following it, and constrained to stay
        right above it."""
        self.bar("bar", follow=f"{PREFIX}-tiled", tabs=tabs)
        self.invoke("constrain", below=f"{PREFIX}-tiled", above=BAR)

    def tab_bar_stack(self, floating: bool = False, tabs: list[Json] | None = None) -> None:
        """A window tiled in the left half with its tab bar; with `floating`, also a
        floating window over the bar's right half."""
        self.invoke("split", **self.in_tiles(dir="h"))
        self.open(f"{PREFIX}-tiled")
        self.invoke("manage", **self.in_tiles(at=[0], caption=f"{PREFIX}-tiled"))
        wait_for("the window to fill its tile", lambda: self.fills(f"{PREFIX}-tiled", [0]))
        self.place_bar(tabs)
        if floating:
            x, y, w, h = self.frame(f"{PREFIX}-tiled")
            self.open(f"{PREFIX}-floating", "--tw-color=#27ae60")
            box: dict[str, Json] = {"x": x + w // 2, "y": y, "width": w * 3 // 4, "height": h // 2}
            self.invoke("setFrame", caption=f"{PREFIX}-floating", rect=box)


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
        c.invoke("manage", **c.in_tiles(at=[], caption=member))
    # A real app may not fit its tile exactly (size increments, minimum sizes).
    wait_for("both windows to be tiled", lambda: all(obj(c.invoke("window", caption=m)).get("tiled") for m in c.stack))
    wait_for("the test window to fill its tile", lambda: c.fills(c.stack[0], []))
    c.hide_members("minimize")
    _, _, w, h = c.frame(app)
    # Splitting re-manages both into the left half; the minimised app misses the resize.
    c.invoke("split", **c.in_tiles(dir="h"))
    c.ui.pause(f"The stack now fills the left half. Press Enter to show {caption}")
    c.show(app)
    c.ui.say(f"Does it fill the left half (right), or keep its old {w}x{h} size (stale)?")
    c.ui.ask("s3-real-apps-size", f"{caption}: size after unminimise")
    c.ui.pause("Press Enter to re-fit it (unmanage, then manage, as the driver will); watch for flicker")
    c.invoke("untile", caption=app)
    c.invoke("manage", **c.in_tiles(at=[0], caption=app))
    c.ui.ask("s3-real-apps-refit", f"{caption}: re-fit without flicker")


def s4_blink(c: Check) -> None:
    c.tab_bar_stack(floating=True)
    c.ui.say("The red bar (1 px white border) sits on the tiled window's top edge; the green", "floating window overlaps it.")
    c.ui.pause("Watch the bar: the script raises the tiled and the floating window in turn, 8 times")
    for _ in range(4):
        for window in ("tiled", "floating"):
            c.show(f"{PREFIX}-{window}")
            time.sleep(c.ui.delay)
    c.ui.say(
        "Click them in turn yourself too.",
        "Look for: the bar never blinks, and it is never drawn over the floating window,",
        "not even for one frame when the floating window is raised.",
    )
    c.ui.ask("s4-blink", "No blink or covered frame when raising in turn")


def s4_scale_mixed(c: Check) -> None:
    outputs = []
    for screen in items(c.invoke("screens")):
        s = obj(screen)
        x, y, _, _ = rect(s.get("geometry"))
        c.bar(f"bar-{s.get('name')}", (x + 40, y + 40, 360, BAR_HEIGHT))
        outputs.append(f"{s.get('name')} (scale {s.get('scale')})")
    c.ui.say(
        f"Each output shows a red bar named after it, near its top-left corner: {', '.join(outputs)}.",
        "Internal windows render at the largest output scale (KWIN-NOTES 46).",
        "Look closely: are the 1 px border and the text sharp on every output?",
    )
    c.ui.ask("s4-scale-mixed", "Bar is sharp on every output")


def s4_scale_runtime(c: Check) -> None:
    c.tab_bar_stack()
    c.ui.say(
        "In System Settings, Display & Monitor, change the scale of the output with the", "stack (for example 100% to 125%) and apply."
    )
    c.ui.pause("Then press Enter")
    c.ui.say("Look at the bar: is it sharp, and still exactly on the window's top edge?")
    c.ui.ask("s4-scale-runtime-kept", "Bar from before the scale change")
    c.ui.pause("Press Enter to recreate the bar, as Tessellate does after a scale change")
    c.invoke("destroyOverlay", id="bar")
    c.place_bar()
    c.ui.ask("s4-scale-runtime-new", "Bar recreated after the scale change")
    c.ui.say("You can set the scale back now.")


def s4_overview(c: Check) -> None:
    c.tab_bar_stack()
    # Internal windows start on all desktops (KWIN-NOTES 39); Tessellate puts each
    # bar on its stack's desktop (spike S7).
    c.invoke("setWindowDesktops", caption=BAR, desktops=[c.desktop])
    c.ui.say(
        "Open Overview (Meta+W). In the desktop bar at the top, the red bar should show",
        "on this desktop's thumbnail only, no longer on every desktop's.",
    )
    c.ui.ask("s4-overview", "Bar in Overview's desktop bar")


def s4_screencast(c: Check) -> None:
    c.tab_bar_stack()
    c.ui.say(
        "Click the tiled window, then in Spectacle take 'Active Window' and 'Window Under",
        "Cursor' over it: is the red bar in the pictures? Then share that window in a",
        "screencast (OBS Studio, or a video call): is the bar in it?",
    )
    c.ui.ask("s4-screencast", "Bar in single-window screenshots and screencasts")


def s4_pointer(c: Check) -> None:
    c.tab_bar_stack(floating=True)
    c.ui.say(
        "The bar is a stand-in with no tabs: it only shows what reaches it. It turns",
        "darker while pressed and writes the last event on itself (press/release 1 =",
        "left button, 4 = middle; wheel 120 per notch). Nothing else happens; that's right.",
        "Hover the bar: the pointer should become a pointing hand.",
        "Press on the bar, drag right and release outside it: no window should move.",
        "Scroll on it and middle-click it: nothing should be raised or activated.",
    )
    c.ui.pause("Then press Enter")
    events = Counter(str(obj(e).get("ev")) for e in items(c.invoke("overlayInput")))
    seen = ", ".join(f"{n} {ev}" for ev, n in sorted(events.items())) or "no events"
    c.ui.say(f"The bar got {seen}.", "OK if the pointer was a hand, the bar reacted and nothing else moved or was raised.")
    c.ui.ask("s4-pointer", "Hover, cursor shape and dragging on the bar", f"the bar got {seen}")


def s4_orca(c: Check) -> None:
    c.tab_bar_stack(tabs=["Firefox", "Terminal"])
    c.ui.say(
        "The bar now has two accessible tabs, Firefox (left half, selected) and Terminal,",
        "as Tessellate's will (page tabs on the accessibility bus, spike S7). It never takes",
        "keyboard focus, so Orca reads it only by mouse review or flat review. Start Orca",
        "(Meta+Alt+S), turn on its mouse review (Speak object under mouse, in Orca's",
        "preferences) and hover each half: Orca should say the tab's name and that it is a",
        "page tab (and selected, for Firefox). Clicking does nothing here; focus stays put.",
    )
    c.ui.ask("s4-orca", "Orca and the bar")


def ui_focus_frame(c: Check) -> None:
    """Tessellate's focus frame (FocusFrame.qml, as focus-frame.itest.ts shows it) around a
    tiled window on every output, then the selection highlight around two windows, then the
    move indicator flashed around them."""
    screens = [str(obj(s).get("name")) for s in items(c.invoke("screens"))]
    for output in screens:
        # PLAN.md's default gap; the frame needs at least its width plus 2 px.
        c.invoke("setPadding", **c.on_desktop(output=output, padding=8))
        c.invoke("split", **c.on_desktop(output=output, dir="h"))
    for output in screens:
        c.output = output
        caption = f"{PREFIX}-focus-{output}"
        c.open(caption, "--tw-color=#4d4d4d")
        c.invoke("manage", **c.in_tiles(at=[0], caption=caption))
        wait_for(f"{caption} to fill its tile", partial(c.fills, caption, [0]))
        c.show(caption)
        show_frame(c, f"frame-{output}", [caption])
    c.ui.say(
        "Each output has a window in its left half with Tessellate's focus frame: a 3 px",
        "border in the accent colour, in the gap around the window.",
        "In System Settings, Colors & Themes, switch between Breeze Light and Breeze Dark",
        "and try another accent colour: the border should follow without a restart.",
    )
    c.ui.ask("ui-focus-frame-look", "Focus frame visible and tasteful in light and dark colour schemes")
    c.ui.say(
        f"Outputs: {', '.join(screens)}. Look closely (KWin's Zoom, Meta+=, helps): are the",
        "border's edges sharp on every output, also on one with a different scale?",
    )
    c.ui.ask("ui-focus-frame-scale", "Focus frame sharp on every output (mixed scales)")
    c.ui.say(
        "Zoom in on the border: there should be a dark gap, the border, then the window,",
        "with no part of the window (title bar, edge, content) under the border.",
        "Click on the border: the click should reach whatever is under it.",
    )
    c.ui.ask("ui-focus-frame-content", "Focus frame never covers the window and lets clicks through")
    c.output = screens[0]
    second = f"{PREFIX}-focus-second"
    c.open(second, "--tw-color=#4d4d4d")
    c.invoke("manage", **c.in_tiles(at=[1], caption=second))
    wait_for(f"{second} to fill its tile", lambda: c.fills(second, [1]))
    first = f"{PREFIX}-focus-{screens[0]}"
    x, y, _, h = c.frame(first)
    x2, _, w2, _ = c.frame(second)
    show_frame(c, "selection", [first, second], (x, y, x2 + w2 - x, h), selection=True)
    c.ui.say(
        "Both windows on the first output are now selected: a thicker border around the two",
        "and a light accent tint over them. It should read as a selection, not as focus.",
    )
    c.ui.ask("ui-selection", "Selection highlight looks distinct from the focus frame")
    c.invoke("hideFrame", id="selection")
    flash_frame(c, "destination", [first, second], (x, y, x2 + w2 - x, h))
    c.ui.say(
        "The selection is gone. The move indicator, which Tessellate flashes around where a",
        "keyboard move put a window, just flashed over both windows: the selection's tint, with",
        "no border, for a moment (0.4 s at normal animation speed), then fading out. Press Enter to",
        "flash it again, as often as you like; try another animation speed in System",
        "Settings (General Behavior): it should follow it, and with Instant show briefly.",
    )
    c.ui.pause("Press Enter to flash it again")
    flash_frame(c, "destination", [first, second], (x, y, x2 + w2 - x, h))
    c.ui.ask("ui-move-indicator", "Move indicator noticeable, long enough to see, gone by itself without flicker")


def show_frame(c: Check, overlay: str, above: list[str], box: tuple[int, int, int, int] | None = None, selection: bool = False) -> None:
    """Shows a FocusFrame.qml around `box` (default: the first window's frame) on the check's
    desktop, kept above the windows `above`, as the controller will."""
    if overlay not in c.overlays:
        c.invoke("createOverlay", id=overlay, qml=c.probe.frame_qml, props={"selection": selection})
        c.overlays.append(overlay)
    x, y, w, h = box or c.frame(above[0])
    rect: dict[str, Json] = {"x": x, "y": y, "width": w, "height": h}
    desktops: list[Json] = [c.desktop]
    windows: list[Json] = list(above)
    c.invoke("showFrame", id=overlay, rect=rect, desktops=desktops, above=windows)
    wait_for(f"frame {overlay}", lambda: c.invoke("window", caption=f"tessellate-overlay-{overlay}"))


def flash_frame(c: Check, overlay: str, above: list[str], box: tuple[int, int, int, int]) -> None:
    """Flashes a FocusFrame.qml in the selection's tint, with no band, around `box` on the check's desktop, kept
    above the windows `above`, as the controller flashes the move indicator."""
    if overlay not in c.overlays:
        c.invoke("createOverlay", id=overlay, qml=c.probe.frame_qml, props={"selection": True, "bordered": False})
        c.overlays.append(overlay)
    x, y, w, h = box
    rect: dict[str, Json] = {"x": x, "y": y, "width": w, "height": h}
    desktops: list[Json] = [c.desktop]
    windows: list[Json] = list(above)
    c.invoke("flashFrame", id=overlay, rect=rect, desktops=desktops, above=windows)


def runtime() -> Path:
    return Path(os.environ.get("XDG_RUNTIME_DIR", "/tmp"))


def tiled(c: Check, caption: str) -> bool:
    return obj(c.invoke("window", caption=caption)).get("tile") is not None


def run_tessellate(c: Check) -> None:
    """Loads the build in build/ for the step, unless Tessellate already runs; reset() unloads it."""
    if not kwinscript.script_loaded():
        if not (kwinscript.STAGE / "contents/code/main.mjs").is_file():
            raise ProbeError("no Tessellate package in build/: run `make package` in the devcontainer first")
        keep_state(c)
        kwinscript.load_copy(runtime())
        c.tessellate = True


def state_file() -> Path:
    """Where Tessellate keeps what it remembers across logouts (StateStore.qml)."""
    return Path(os.environ.get("XDG_STATE_HOME") or Path.home() / ".local/state") / "tessellate/state.ini"


def keep_state(c: Check) -> None:
    """Records Tessellate's saved state before the check first loads it in a step."""
    if c.saved_state is None:
        file = state_file()
        c.saved_state = (file.read_bytes() if file.is_file() else None,)


def put_back_state(content: bytes | None) -> None:
    """Puts Tessellate's saved state back as keep_state found it (none: removed), whole. Never raises."""
    file = state_file()
    try:
        if content is None:
            file.unlink(missing_ok=True)
        else:
            temporary = file.with_name(file.name + ".hw-check")
            temporary.write_bytes(content)
            temporary.replace(file)
    except OSError as error:
        print(f"  (cleanup: {error})", flush=True)


def ui_drag(c: Check) -> None:
    """Tessellate itself (the build in build/, loaded for this step unless it already runs)
    with three windows: dragging them by the title bar rearranges the layout, the other
    windows making room live, the dragged window taking the size of where it will land
    (PLAN.md, Mouse interaction)."""
    run_tessellate(c)
    captions = [f"{PREFIX}-drag-{i}" for i in range(1, 4)]
    for i, caption in enumerate(captions):
        c.open(caption, f"--tw-color={COLORS[i]}")
        wait_for(f"Tessellate to tile {caption}", partial(tiled, c, caption))
    c.ui.say(
        "Tessellate runs and has tiled three windows. Drag one by its title bar over the others,",
        "slowly and fast. It keeps its tile's size as it leaves it (never the size it had before",
        "it was tiled), and no outline shows: once the other windows make room, it takes the",
        "size of the space it will land in, the pointer staying at the same place on it. The",
        "middle third of a window makes a stack (it takes a tab's size, below the tab bar);",
        "nearer an edge it splits that window; a band about 32 px inside a group's edge (or the",
        "screen's) inserts into or wraps the group. Over its own place it keeps its own size, and",
        "releasing there puts it back. Escape mid-drag cancels: the window takes its own size",
        "again and stays on the pointer until you release, then goes back (at a screen edge too).",
        "Try the other screen too. Does the window's change of size feel right, or would an",
        "outline read better? Does the title bar stay under the pointer after a large change?",
    )
    c.ui.ask("ui-drag-fit", "The dragged window takes its new place's size cleanly, with no flicker or lag, and no outline is missed")
    c.ui.say(
        "Live reflow: half a second after the pointer leaves the window's own place, the other",
        "windows close up and make room (an empty space) where it would land; after that each new",
        "place takes effect 150 ms after the pointer reaches it, so crossing a place quickly",
        "doesn't move the layout. A release always drops it where the pointer is, even before",
        "the layout has made room there: drag quickly and release at once, onto this screen and",
        "the other. Escape puts the layout back as it was. With Geometry Change enabled, nothing",
        "glides while you drag (the effect animates nothing while a window is moved): the other",
        "windows and the dragged one jump to their new sizes. Does the reflow feel calm, neither",
        "jumpy nor sluggish? Are the jumps acceptable? Are the two delays right? Does a quick",
        "drag land where released?",
    )
    c.ui.ask("ui-drag-reflow", "The other windows make room smoothly, the delays feel right, quick drags land where released")
    c.ui.say(
        "With a group of two windows beside a third, drag the third into the gap between the",
        "two until the empty space opens there: it stays while the pointer is within about",
        "80 px of that gap (over the gaps between windows only), so small wobbles don't flip it.",
        "Is that band too wide, too narrow, or right?",
    )
    c.ui.ask("ui-drag-band", "The 80 px band around a group's gap holds the place as it should")
    c.ui.say(
        "Now hold Shift while dragging, and drag to the screen's left, right and top edges:",
        "KWin has its own outlines there, which Tessellate hides. Look for one flashing, and",
        "check the window lands where it showed, at the size it had.",
    )
    c.ui.ask("ui-drag-kwin-snaps", "With Shift and at screen edges, no KWin outline shows and Tessellate's place wins")
    c.ui.say(
        "Press Meta+F (Tessellate: Float or Tile Window or Selection) mid-drag: the window takes",
        "the size it had floating at once, the other windows close up, and it drops floating at",
        "that size. Overall: does rearranging feel as you'd expect a tiler to?",
    )
    c.ui.ask("ui-drag-feel", "Dragging to rearrange feels natural")


def one_shown(c: Check, captions: list[str]) -> bool:
    """Tessellate has tiled every window in one tile and shows exactly one of them."""
    windows = [obj(c.invoke("window", caption=caption)) for caption in captions]
    tiles = {str(w.get("tile")) for w in windows}
    return None not in (w.get("tile") for w in windows) and len(tiles) == 1 and sum(not w.get("minimized") for w in windows) == 1


def ui_stacks(c: Check) -> None:
    """Tessellate's own stacks and monocle (the build in build/): one member shown, the
    others minimised (PLAN.md, Window stacks), with Plasma's task manager running."""
    run_tessellate(c)
    captions = [f"{PREFIX}-stack-{i}" for i in range(1, 4)]
    c.open(captions[0], f"--tw-color={COLORS[0]}")
    wait_for(f"Tessellate to tile {captions[0]}", partial(tiled, c, captions[0]))
    # Meta+S on the window just opened (and so active): a stack of one, its body under a
    # header tile (so in another tile); the next windows join it as they open.
    alone = obj(c.invoke("window", caption=captions[0])).get("tile")
    kwin_shortcut("Tessellate Toggle Stack")
    wait_for("a stack of one", lambda: obj(c.invoke("window", caption=captions[0])).get("tile") not in (None, alone))
    for i, caption in enumerate(captions[1:], 1):
        c.open(caption, f"--tw-color={COLORS[i]}")
        wait_for(f"{caption} in the stack", partial(one_shown, c, captions[: i + 1]))
    c.ui.say(
        "Tessellate runs, with a stack of three windows: one shows, the others are minimised.",
        "Switch tabs with Meta+/ and Meta+? (Next and Previous Window): the window shown",
        "changes, and the minimise animation plays under it. Does it fill the stack each time,",
        "without the desktop or another member showing through? How does switching feel?",
    )
    c.ui.ask("ui-stacks-switch", "Tab switches in a Tessellate stack (minimise)")
    c.ui.say(
        "In the task manager: one entry per member. Click a hidden member's entry: it becomes",
        "the tab shown. Click the shown member's entry: Plasma minimises it, and the next member",
        "shows with focus. Click its entry again: it comes back as the tab shown. Alt+Tab to a",
        "hidden member: it becomes the tab shown too.",
    )
    c.ui.ask("ui-stacks-taskbar", "Task manager and Alt+Tab select the tab; minimising shows the next")
    kwin_shortcut("Tessellate Toggle Monocle")
    c.ui.say(
        "Monocle (Meta+M) is on: one window fills the screen. Cycle with Meta+/, Meta+? and",
        "Meta+arrows: each shows the next window, the others minimised. Meta+M again ends it.",
    )
    c.ui.ask("ui-stacks-monocle", "Monocle shows one window and cycles")


def active_caption(c: Check) -> object:
    active = c.invoke("activeWindow")
    return obj(active).get("caption") if active else None


def ui_tab_bar(c: Check) -> None:
    """Tessellate's tab bar (TabBar.qml, as tab-bar.itest.ts drives it) on a stack of three
    windows: Meta+S on the first, then the others open into the stack."""
    run_tessellate(c)
    captions = [f"{PREFIX}-tabs-{i}" for i in range(1, 4)]
    c.open(captions[0], f"--tw-color={COLORS[0]}")
    wait_for(f"Tessellate to tile {captions[0]}", partial(tiled, c, captions[0]))
    c.show(captions[0])
    wait_for(f"{captions[0]} to have focus", lambda: active_caption(c) == captions[0])
    kwin_shortcut("Tessellate Toggle Stack")
    # A stack is a column of a header tile over a body tile holding the windows: one level deeper.
    wait_for("the stack", lambda: len(items(obj(c.invoke("window", caption=captions[0])).get("tile"))) > 1)
    for i, caption in enumerate(captions[1:], 1):
        c.open(caption, f"--tw-color={COLORS[i]}")
        wait_for(f"{caption} to join the stack", partial(same_tile, c, caption, captions[0]))
    c.ui.say(
        "Tessellate runs, with a stack of three windows: the tab bar sits on top of the window",
        "shown, a tab per window (icon and title), the selected tab underlined in the accent",
        "colour; the other two windows are minimised.",
        "In System Settings, Colors & Themes, switch between Breeze Light and Breeze Dark, try",
        "another accent colour, and a high-contrast scheme if you use one: the bar should follow.",
    )
    c.ui.ask("ui-tab-bar-look", "Tab bar fits the colour scheme, the selected tab underlined in the accent")
    c.ui.say(
        "Move the stack to each other output (focus a tab, Meta+U, then Meta+Ctrl+Alt+Left or",
        "Right), and if you can, change an output's scale (System Settings, Display): the bar",
        "should stay on the stack, sharp (text, icons, the underline and separators) everywhere.",
    )
    c.ui.ask("ui-tab-bar-scale", "Tab bar sharp and in place on every output (mixed scales, scale changes)")
    c.ui.say(
        "Drag a tab along the bar, slowly and fast, and drop it between two others: it follows",
        "the pointer and the tabs take the new order. Scroll over the bar: the tabs cycle.",
    )
    c.ui.ask("ui-tab-bar-drag", "Dragging tabs to reorder them, and scrolling, feel right")
    c.ui.say(
        "Drag a tab down out of the bar: a small copy of the tab follows the pointer, and KWin's",
        "outline shows where it will land, the zones as when dragging a window by its title bar",
        "(middle of a window: stack; near an edge: split; the other screen too). Release: the window leaves",
        "the stack and lands there, with focus. Drag one out and back over the bar: no outline,",
        "and releasing reorders it. Drag one out and press Escape: the drag ends. If Float is",
        "bound, press it mid-drag: the window drops floating under the pointer.",
    )
    c.ui.ask("ui-tab-bar-drag-out", "Dragging a tab out of the bar previews and drops like a window drag")
    # Geometry Change glided a ghost window moved on every motion, which left copies of it on a
    # GPU output (KWIN-NOTES.md 190): only a real desktop shows them.
    status = effect_status()
    c.ui.say(
        f"Now with layout animations as you have them ({status}; Geometry Change is where it showed):",
        "drag a tab out and move it fast, in circles and across the screen, then onto the other",
        "screen, and hold still. The copy of the tab stays right under the pointer, never lagging",
        "or gliding after it, and leaves no copies of itself or smears behind, during the drag",
        "or after the release or Escape.",
    )
    c.ui.ask("ui-tab-bar-ghost-trail", "The dragged tab's copy stays under the pointer and leaves no trail", auto=status)
    c.ui.say(
        "Hover a tab: a close button shows at its end, and the tab is tinted. Click it: that",
        "window closes. Middle-click another tab: it closes too. The pointer stays an arrow.",
    )
    c.ui.ask("ui-tab-bar-close", "Close button on hover, and middle click, close a tab's window")


#: Seconds between the OSD step's keys: Plasma's OSD shows each message for 1.8 s.
OSD_PAUSE = 2.5
#: What the OSD step presses, in order (shortcut names after "Tessellate ").
OSD_KEYS = (
    "Toggle Tiling",
    "Toggle Tiling",
    "Grow Selection",
    "Grow Selection",
    "Shrink Selection",
    "Shrink Selection",
    "Toggle Monocle",
    "Next",
    "Toggle Monocle",
)


def ui_osd(c: Check) -> None:
    """Tessellate's messages on Plasma's OSD (Osd.qml; PLAN.md, Visual integration): the step
    presses the keys in turn while the person watches, then the person tries them."""
    run_tessellate(c)
    captions = [f"{PREFIX}-osd-{i}" for i in range(1, 4)]
    for i, caption in enumerate(captions):
        c.open(caption, f"--tw-color={COLORS[i]}")
        wait_for(f"Tessellate to tile {caption}", partial(tiled, c, caption))
    c.ui.say(
        "Tessellate runs with three windows. Next, the check presses Tessellate's keys in turn; watch",
        "Plasma's OSD (the popup volume and brightness changes show) in the middle of the screen. In",
        "order, each with an icon for about 2 s: Tiling off, Tiling on, 2 windows selected, 3 windows",
        "selected, 2 windows selected, 1 window selected, Monocle 3 of 3, Monocle 1 of 3, Monocle off.",
    )
    c.ui.pause("Ready to watch?")
    c.show(captions[-1])
    wait_for(f"{captions[-1]} to have focus", lambda: active_caption(c) == captions[-1])
    for name in OSD_KEYS:
        kwin_shortcut(f"Tessellate {name}")
        time.sleep(OSD_PAUSE if c.ui.interactive else 0)
    c.ui.ask("ui-osd-look", "Each message showed in Plasma's OSD, in order, with a fitting icon and readable text")
    c.ui.say(
        "Now try them yourself: click a window, then Meta+Y twice, Meta+M with Meta+/ and Meta+?, and",
        "Meta+U and Meta+Shift+U. Each message should come at once, on the screen you work on. Other",
        "keys (Meta+arrows outside monocle, Meta+Shift+arrows, Meta+S), new windows and clicks show none.",
    )
    c.ui.ask("ui-osd-when", "Messages come at once, on the right screen, and only for those keys")


GEOMETRY_CHANGE = "kwin4_effect_geometry_change"


def effect_status() -> str:
    """Whether KWin runs Geometry Change (README.md, Animations)."""
    try:
        if kwinscript.effects("isEffectLoaded", GEOMETRY_CHANGE):
            return "Geometry Change loaded"
    except ProbeError:
        pass
    return "Geometry Change not loaded"


def rotations(c: Check, n: int) -> None:
    """Rotates the active window's group n times clockwise, a second or so apart (Meta+O)."""
    for _ in range(n):
        kwin_shortcut("Tessellate Toggle Orientation")
        time.sleep(c.ui.delay)


def open_tiled(c: Check, captions: list[str]) -> None:
    for i, caption in enumerate(captions):
        c.open(caption, f"--tw-color={COLORS[i % len(COLORS)]}")
        wait_for(f"Tessellate to tile {caption}", partial(tiled, c, caption))


def ui_animations(c: Check) -> None:
    """Geometry Change with Tessellate (the build in build/, loaded for this step unless
    Tessellate already runs, as `tools/kwinscript.py load` loads it): layout changes
    animate from the old frame to the new one (PLAN.md, Visual integration, Animations)."""
    run_tessellate(c)
    status = effect_status()
    if status != "Geometry Change loaded":
        c.ui.say(
            "Geometry Change isn't running, so nothing will animate: install it (System Settings,",
            "Window Management, Desktop Effects, Get New…, search Geometry Change) and tick it there,",
            "then run this step again with --only ui-animations. Without it, answer what you see.",
        )
    captions = [f"{PREFIX}-anim-{i}" for i in range(1, 7)]
    open_tiled(c, captions[:3])
    c.ui.say(
        f"Tessellate runs with three windows ({status}). Watch: the group rotates (Meta+O) four",
        "times, round to the start. Each window should glide and stretch from its old place to",
        "its new one, all ending together, smoothly at your screen's refresh rate. The focus frame",
        "glides with its window (its band may thicken or thin for a moment while the window grows",
        "or shrinks).",
    )
    rotations(c, 4)
    c.ui.ask("ui-animations-smooth", "Layout changes glide smoothly to the new place, no stutter, flicker or jump", auto=status)
    c.ui.say(
        "In System Settings, General Behavior, move Animation speed a few notches slower, then",
        "press Meta+O here: the glide should take longer. Set it to Instant: windows jump at once.",
        "Put it back as it was.",
    )
    c.ui.ask("ui-animations-speed", "The glide follows the Animation speed setting; Instant turns it off")
    open_tiled(c, captions[3:])
    c.ui.say(
        "Now six windows. Press Meta+O a few times, resize with Meta+Alt+Shift+arrows (hold one",
        "down too), and close one window: everything that moves animates. A second change mid-glide",
        "starts a new glide from the frame the first was going to, so it may jump.",
    )
    rotations(c, 2)
    c.ui.ask("ui-animations-many", "With six windows, rotations, resizes and a close still animate without stutter")
    c.ui.say(
        "Drag a window by its title bar over another and drop it; drag the edge between two",
        "windows. Nothing should animate while you drag: the windows follow the pointer at once.",
        "After a drop, the windows glide into their new tiles. Maximise one (double-click its",
        "title bar) and back: Geometry Change 1.5 glides it too, over KWin's own maximise animation.",
        "Minimise one and bring it back from the task manager: KWin's minimise animation (Squash).",
    )
    c.ui.ask("ui-animations-drag", "Nothing animates during drags and edge resizes; maximise and minimise look acceptable")


def ui_floating(c: Check) -> None:
    """Floating windows with Tessellate running (the build in build/ unless it already
    runs): they stay above their desktop's tiled windows, and the focus keys go between
    them and the tiled ones (PLAN.md D15; src/controller/layers.ts), and the focus frame goes
    round the active one."""
    run_tessellate(c)
    left, right, floating = (f"{PREFIX}-floating-{name}" for name in ("left", "right", "float"))
    c.open(left, f"--tw-color={COLORS[0]}", "--tw-dialog")
    wait_for(f"Tessellate to tile {left}", partial(tiled, c, left))
    open_tiled(c, [right])
    c.open(floating, f"--tw-color={COLORS[2]}")
    wait_for(f"Tessellate to tile {floating}", partial(tiled, c, floating))
    c.invoke("activate", caption=floating)
    kwin_shortcut("Tessellate Toggle Float")
    wait_for(f"{floating} floating", lambda: not tiled(c, floating))
    # Over the boundary between the two tiled windows, half on each; the dialog low in the
    # left window, right below its centre (KWin put it where the window was before it tiled).
    lx, ly, lw, lh = c.frame(left)
    box: dict[str, Json] = {"x": lx + lw - 200, "y": ly + lh // 2 - 150, "width": 400, "height": 300}
    c.invoke("setFrame", caption=floating, rect=box)
    low: dict[str, Json] = {"x": lx + lw // 2 - 160, "y": ly + lh - 250, "width": 320, "height": 200}
    c.invoke("setFrame", caption=f"{left} (dialog)", rect=low)
    c.ui.say(
        "Tessellate runs with two tiled windows: the left one has a dialog, and the window over",
        "the boundary between them was floated (Meta+F floats or tiles the active window).",
        "Click the left and the right window, choose them in the task manager and with Alt+Tab:",
        "the floating window and the dialog stay above both, with no flash of a tiled window",
        "over them. Drag a tiled window by its title bar: it goes over the floating window while",
        "it moves, and under it again once dropped.",
    )
    c.ui.ask("ui-floating-above", "Floating windows and dialogs stay above the tiled ones, whatever is clicked")
    c.ui.say(
        "Now use Tessellate's focus keys (Meta+arrows). From the left window, Right goes to the",
        "floating window, Right again to the right window; Left comes back the same way. From",
        "the left window, Down goes to its dialog (it floats, low in that window), and Up from",
        "the dialog back to the window. Where nothing is that way, focus goes on to the screen",
        "that way, if there is one.",
    )
    c.ui.ask("ui-floating-focus", "The focus keys reach the floating window and the dialog, and come back")
    c.invoke("activate", caption=floating)
    c.ui.say(
        "The floating window has focus: the focus frame goes round it, its corners round the",
        "window's, right above it and over the tiled windows. Press Meta+Shift+arrows to nudge it",
        "and Meta+Alt+Shift+arrows to resize it: the frame follows at once, with no jump. Drag it",
        "by its title bar: the frame goes while you drag and comes back round it where you drop",
        "it, and never shows where it was. Click a tiled window: the frame goes round that one,",
        "under the floating window and the dialog. Give the dialog focus: the frame goes round it.",
        "Maximise the floating window (double-click its title bar): no frame; restore it: back.",
    )
    c.ui.ask("ui-floating-frame", "The focus frame goes round the floating window and the dialog, follows them and hides while dragged")
    c.ui.say(
        "Press Meta+Y: tiling goes off on this desktop, the windows are untiled and the floating",
        "window stays on top. Click another window: it can now cover the floating one, as without",
        "Tessellate. Press Meta+Y again: they tile again, and the floating window is kept above.",
    )
    c.ui.ask("ui-floating-tiling-off", "With tiling off windows stack as usual; on again, floating ones stay above")


def kwinrc(*args: str) -> str:
    """Runs kreadconfig6 or kwriteconfig6 (args[0]) on kwinrc [Script-tessellate]; returns its output."""
    try:
        done = subprocess.run(
            [args[0], "--file", "kwinrc", "--group", "Script-tessellate", *args[1:]],
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired) as error:
        raise ProbeError(f"{args[0]}: {error}") from error
    if done.returncode != 0:
        raise ProbeError(f"{args[0]}: {done.stderr.strip()}")
    return done.stdout.strip()


def write_setting(key: str, value: str | None) -> None:
    # After --, so that a value such as -1 isn't taken for an option.
    kwinrc("kwriteconfig6", "--key", key, *(["--delete"] if value is None else ["--", value]))


def dim_inactive_loaded() -> bool:
    return bus_call("org.kde.KWin", "/Effects", "org.kde.kwin.Effects.isEffectLoaded", gv_string("diminactive")) == "(true,)"


def restart_tessellate(c: Check, **settings: str) -> None:
    """Loads the build in build/ (in place of any running Tessellate) with these
    [Script-tessellate] settings; reset() unloads it and puts the settings back."""
    if not (kwinscript.STAGE / "contents/code/main.mjs").is_file():
        raise ProbeError("no Tessellate package in build/: run `make package` in the devcontainer first")
    keep_state(c)
    for key, value in settings.items():
        if key not in c.settings:
            c.settings[key] = kwinrc("kreadconfig6", "--key", key) or None
        write_setting(key, value)
    kwinscript.unload_all(runtime())
    # KWin reads kwinrc again only here (KWIN-NOTES.md 56, 71); this may load an installed copy, which load_copy replaces.
    bus_call("org.kde.KWin", "/Scripting", "org.kde.kwin.Scripting.start")
    kwinscript.load_copy(runtime())
    c.tessellate = True


def ui_highlight_modes(c: Check) -> None:
    """The highlight setting's other modes (src/controller/highlight.ts, as highlight.itest.ts
    loads them): Tessellate from build/ with highlight DimInactive, Both and Off in turn, on two
    tiled windows; afterwards Dim Inactive is as it was before the step."""
    before = dim_inactive_loaded()
    captions = [f"{PREFIX}-highlight-{i}" for i in (1, 2)]
    modes = [
        (
            "DimInactive",
            "Highlight: DimInactive. There is no focus frame; KWin's Dim Inactive effect dims every",
            "window but the active one, on every desktop (it's global). Click each window in turn.",
            "Try its strength in System Settings, Window Management, Desktop Effects, Dim Inactive",
            "(the configure button): it changes at once. Is the active window clear, and not too dim?",
        ),
        (
            "Both",
            "Highlight: Both. The focus frame round the active window, and the others dimmed: the",
            "frame keeps its full accent colour (it isn't dimmed). Click each window in turn.",
        ),
        (
            "Off",
            "Highlight: Off. No frame and nothing dimmed: only the title bars tell the active window.",
            "Meta+U (Grow Selection) still shows the selection highlight; Meta+Shift+U ends it.",
        ),
    ]
    for n, (mode, *text) in enumerate(modes):
        restart_tessellate(c, highlight=mode)
        for i, caption in enumerate(captions):
            if n == 0:
                c.open(caption, f"--tw-color={COLORS[i]}")
            wait_for(f"Tessellate to tile {caption}", partial(tiled, c, caption))
        c.ui.say(*text)
        c.ui.ask(f"ui-highlight-{mode.lower()}", f"Highlight {mode} looks and works as described")
    kwinscript.unload_all(runtime())
    c.tessellate = False
    now = dim_inactive_loaded()
    state = {True: "loaded", False: "not loaded"}
    c.ui.say(
        f"Tessellate is unloaded. Dim Inactive was {state[before]} before this step and is {state[now]} now:",
        "they should match. (In System Settings, Desktop Effects, its checkbox never changed.)",
    )
    c.ui.ask("ui-highlight-restored", "Dim Inactive is as it was before Tessellate ran")


def set_settings(c: Check, **settings: str) -> None:
    """Writes these [Script-tessellate] settings, which a running Tessellate takes within a
    second (Config.qml); reset() puts them back."""
    for key, value in settings.items():
        if key not in c.settings:
            c.settings[key] = kwinrc("kreadconfig6", "--key", key) or None
        write_setting(key, value)


def ui_border_style(c: Check) -> None:
    """The frames' colour and corners (useAccentColor, borderColor, matchWindowCorners,
    borderRadius; as border-style.itest.ts and settings.itest.ts check them), and the focus
    frame never travelling between windows (frame-motion.itest.ts): Tessellate from build/,
    in place of any running copy, with a Breeze-decorated window and one drawing its own
    title bar."""
    restart_tessellate(c, useAccentColor="true", matchWindowCorners="true")
    breeze, own = f"{PREFIX}-border-1", f"{PREFIX}-border-2"
    c.open(breeze, f"--tw-color={COLORS[0]}")
    wait_for(f"Tessellate to tile {breeze}", partial(tiled, c, breeze))
    c.open(own, f"--tw-color={COLORS[1]}", csd=True)
    wait_for(f"Tessellate to tile {own}", partial(tiled, c, own))
    c.ui.say(
        f"Two tiled windows: {breeze} with Breeze's title bar, {own} drawing its own (as GTK apps",
        "do). Click each in turn and zoom in on the focus frame's corners (KWin's Zoom, Meta+=):",
        f"round {breeze}, the frame follows its rounded corners, with no gap and nothing of the",
        f"window under the band; round {own}, it is square. With another window decoration than",
        "Breeze, the frame is square for both. Open a real app that draws its own title bar (a",
        "GNOME app, say) on this desktop too: its frame is square, whatever its corners.",
    )
    c.ui.ask("ui-border-match", "With Match the windows, the frame rounds its corners as Breeze rounds the window's, tiled too")
    c.ui.say(
        "Click from one window to the other, and move focus with Meta+arrows: the frame should",
        "appear round the new window at once (fading in briefly), never travelling, growing or",
        "zooming across the screen. Open a new window (any app): the frame appears round it only",
        "once it is in its tile, not where it first showed.",
    )
    c.ui.ask("ui-frame-motion", "The frame never travels or zooms between windows; it appears in place")
    set_settings(c, useAccentColor="false", borderColor="#e91e63", matchWindowCorners="false", borderRadius="12")
    c.ui.say(
        "Now a custom colour, pink (#e91e63), and a 12 px radius: within a second the frame is",
        "pink with round corners. Meta+U selects both windows: the selection highlight is pink and",
        "round too (Meta+Shift+U twice ends it). Your settings are put back after this step.",
    )
    c.ui.ask("ui-border-custom", "A custom colour and radius apply at once, to the focus frame and the selection")


def setting_keys(main_xml: Path = REPO / "package/contents/config/main.xml") -> list[str]:
    """Tessellate's settings, as the settings page declares them."""
    entries = ElementTree.parse(main_xml).getroot().iter("{http://www.kde.org/standards/kcfg/1.0}entry")
    return [e.get("name", "") for e in entries]


def installed_package() -> Path | None:
    """The installed Tessellate, whose settings page KWin Scripts' Configure button opens; None if none is."""
    dirs = [kwinscript.data_home(), *map(Path, (os.environ.get("XDG_DATA_DIRS") or "/usr/local/share:/usr/share").split(":"))]
    return next((d / "kwin/scripts/tessellate" for d in dirs if (d / "kwin/scripts/tessellate/metadata.json").is_file()), None)


def ui_settings(c: Check) -> None:
    """The settings page (package/contents/config/main.xml and contents/ui/config.ui, as
    settings.itest.ts opens it): each setting, applied, takes effect at once in a running
    Tessellate (the build in build/ unless Tessellate already runs). The page is the
    installed copy's, so this needs Tessellate installed, from this build. Afterwards
    every setting is put back as it was."""
    installed = installed_package()
    page = installed and installed / "contents/config/main.xml"
    if not page or not page.is_file() or setting_keys(page) != setting_keys():
        c.ui.say(
            "The settings page is the installed Tessellate's, and none from this build is installed.",
            "Install it (AGENTS.md, Installing it: kpackagetool6 --install, or --upgrade), then run",
            "this step again with --only ui-settings.",
        )
        c.ui.record("ui-settings", "The settings page", "skip", "no Tessellate from this build installed")
        return
    for key in setting_keys():
        c.settings[key] = kwinrc("kreadconfig6", "--key", key) or None
    run_tessellate(c)
    captions = [f"{PREFIX}-settings-{i}" for i in (1, 2)]
    open_tiled(c, captions)
    c.ui.say(
        "Open System Settings, Window Management, KWin Scripts, and press Tessellate's Configure",
        "button. Read the page: every setting should say clearly what it does, the gap its",
        "minimum, the highlight that dimming is global, and the list what to put in it.",
    )
    c.ui.ask("ui-settings-page", "The settings page opens, its labels and notes are clear, and Defaults resets it")
    c.ui.say(
        "Now change each setting and press Apply each time; within a second, with no restart:",
        "  Gap 24: wider gaps between the two windows and at the screen's edges.",
        "  Border width 8: a thicker focus frame (and the gap at least 10).",
        "  Border colour: Accent colour off, #27ae60: a green frame; on again: the accent colour.",
        "  Corner radius: Match the windows off and 16 px (greyed out until then): round corners;",
        "    Match the windows on again: as round as the windows' corners.",
        "  Highlight: Dim the other windows (no frame, the other window dimmed), then None.",
        "  Keyboard resize step 200: Meta+Alt+Shift+Right moves the edge between them further.",
        "  Smallest tiled window 800 px wide: Meta+Alt+Shift+arrows stop sooner.",
        "  Largest tiled window: At most 600 px wide (back to the smallest's 360 first; the size",
        "    is greyed out until At most is checked): the two windows are 600 px wide each,",
        "    centred together; Meta+Alt+Shift+arrows move the edge between them but never the",
        "    outer edges, nor does dragging one; At most unchecked: they fill the screen.",
        "  Largest tiled window in % of screen: At most 30 with % of screen beside it: the two",
        "    windows are each 30% of the screen wide (gap included), centred; 50: they fill it;",
        "    px again: the px size shows as it was.",
        "  Moving past the layout's edge: on, Meta+Shift+Right on the right window moves it to",
        "    the next screen (with two screens); off, it stays.",
        "  Hide the title bars of tiled windows: on, both lose their title bars and fill their",
        "    tiles, Meta+drag still moves one, and Meta+F gives a floated one its title bar back;",
        "    off, both have theirs again.",
        "  New windows join the active stack: off, a window opened beside a stack (Meta+S) isn't",
        "    added to it.",
        "  Move the pointer to the focused window: on, with the pointer over neither window,",
        "    focusing the other one with Tessellate's keys (Meta+arrows with the tiling keys) puts",
        "    the pointer at its centre, and over the window already it stays; off, it never moves.",
        "    A click never moves it.",
        "  Windows that default to floating: org.qt-project.qml (these test windows' class): both",
        "    float, and Meta+F tiles one again.",
        "  Log every layout change: journalctl --user -f -g 'Tessellate debug' shows each change.",
        "Everything is put back as it was after this step.",
    )
    c.ui.ask("ui-settings-apply", "Each setting takes effect as described as soon as Apply is pressed")


KEY_PRESET_APPLY = "Tessellate Apply Key Preset"
KEY_PRESET_RESTORE = "Tessellate Restore Plasma Shortcuts"


def key_preset_record() -> str:
    """The key preset's record in Tessellate's state file ([KeyPreset] record in
    $XDG_CONFIG_HOME/tessellaterc, written by QtCore's Settings): its raw text, "" if none."""
    path = Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config") / "tessellaterc"
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except OSError:
        return ""
    group = ""
    for line in lines:
        if line.startswith("["):
            group = line.strip()
        elif group == "[KeyPreset]" and line.startswith("record="):
            return line.removeprefix("record=").strip()
    return ""


def ui_key_preset(c: Check) -> None:
    """The opt-in key preset (KeyPreset.qml, as key-preset.itest.ts drives it):
    Tessellate's Apply action opens the consent dialog; the person reads it and presses
    Apply, tries the keys, and checks System Settings; then runs Restore from KRunner, as
    the dialog says, and checks every shortcut is as before. Skipped if the preset is
    already applied on this desktop, so the person's own preset is never undone."""
    if key_preset_record():
        c.ui.say(
            "Tessellate's tiling keys are applied on this desktop already. To check them, restore Plasma's",
            'shortcuts first (KRunner: "Tessellate: Restore Plasma Shortcuts").',
        )
        c.ui.record("ui-key-preset", "The tiling keys", "skip", "already applied here")
        return
    run_tessellate(c)
    captions = [f"{PREFIX}-keys-{i}" for i in (1, 2)]
    open_tiled(c, captions)
    c.ui.say(
        "First, open System Settings, Shortcuts, KWin, and note Quick Tile Window to the Left/Right,",
        "Move Window to Next Screen and Window One Desktop to the Left: Restore must put them back.",
        'Next the check opens Tessellate\'s "Tiling Keys" dialog, as its "Apply Tiling Keys" action does',
        "(and as Tessellate does on its first start). Read it, then press Apply in it.",
    )
    kwin_shortcut(KEY_PRESET_APPLY)
    c.key_preset = True
    c.ui.pause("Pressed Apply in the dialog (after reading it)?")
    wait_for("the preset applied (its record complete)", lambda: '\\"complete\\":true' in key_preset_record(), timeout=30)
    c.ui.ask("ui-key-preset-dialog", "The dialog says plainly which keys change and what they did; it looks like Plasma's dialogs")
    c.ui.say(
        'Plasma\'s OSD said "Tiling keys applied". Click a window, then try: Meta+Left and Meta+Right move',
        "the focus between the two windows; Meta+Shift+Left swaps them; Meta+G still opens Overview's",
        "grid. With tiling off (Meta+Y), Meta+Left quick-tiles as before. In System Settings, Shortcuts,",
        "KWin (reopen it): Tessellate's focus, move, move to desktop and switch desktop actions have the",
        "keys, and the Plasma actions you noted don't.",
    )
    c.ui.ask("ui-key-preset-keys", "Each key does what it says, and System Settings shows the new bindings")
    c.ui.say(
        "Now restore Plasma's shortcuts as a user would: open KRunner (Alt+Space), type Restore Plasma,",
        'and run "Tessellate: Restore Plasma Shortcuts - KWin". The OSD says "Plasma shortcuts restored".',
    )
    c.ui.pause("Ran it from KRunner?")
    wait_for("Plasma's shortcuts restored (the record removed)", lambda: key_preset_record() == "", timeout=30)
    c.key_preset = False
    c.ui.say(
        "Reopen System Settings, Shortcuts, KWin: every action you noted has its keys back, exactly as",
        "before, and Tessellate's focus, move, move to desktop and switch desktop actions have none.",
        "Meta+Left quick-tiles again.",
    )
    c.ui.ask("ui-key-preset-restored", "Every shortcut is back as it was before the check applied the preset")


def installed_applet() -> Path | None:
    """The installed panel applet, the one a panel's Add Widgets lists; None if none is."""
    dirs = [kwinscript.data_home(), *map(Path, (os.environ.get("XDG_DATA_DIRS") or "/usr/local/share:/usr/share").split(":"))]
    found = (d / "plasma/plasmoids" / kwinscript.APPLET_ID for d in dirs)
    return next((a for a in found if (a / "metadata.json").is_file()), None)


def ui_applet(c: Check) -> None:
    """The panel applet (applet/, as applet.itest.ts drives it): the person adds it to a panel
    and checks its icon follows Meta+Y, a click toggles tiling, its popup works with the mouse
    and the keyboard, and it looks right; Tessellate is the build in build/ unless it already
    runs. Add Widgets lists installed applets only, so this needs the applet installed from
    this build (skipped otherwise). The popup's settings are put back afterwards."""
    installed = installed_applet()
    built = kwinscript.APPLET_STAGE / "contents/code/applet.mjs"
    if not installed or not built.is_file() or (installed / "contents/code/applet.mjs").read_bytes() != built.read_bytes():
        c.ui.say(
            "The panel applet from this build isn't installed. Install it (AGENTS.md, Installing it):",
            "  kpackagetool6 --type=Plasma/Applet --install build/tessellate-toggle.plasmoid   (or --upgrade)",
            "after an upgrade restart Plasma's shell (systemctl --user restart plasma-plasmashell), then",
            "run this step again with --only ui-applet.",
        )
        c.ui.record("ui-applet", "The panel applet", "skip", "the applet from this build isn't installed")
        return
    for key in ("gap", "highlight"):
        c.settings[key] = kwinrc("kreadconfig6", "--key", key) or None
    run_tessellate(c)
    open_tiled(c, [f"{PREFIX}-applet-{i}" for i in (1, 2)])
    c.ui.say(
        "Add the Tessellate Tiling widget to a panel on this screen: right-click the panel, Add or",
        "Manage Widgets…, search for Tessellate, and drag it onto the panel (or enable it in the",
        "system tray's settings, Entries). Its icon shows three tiles while this desktop tiles.",
    )
    c.ui.pause("Added it?")
    c.ui.say(
        "Press Meta+Y: within about two seconds the icon shows two overlapping windows (tiling off),",
        "and Meta+Y again the tiles. Hover it: the tooltip says which, and that a click toggles. With",
        "several screens, a panel on each shows its own screen's state.",
    )
    c.ui.ask("ui-applet-icon", "The icon follows Meta+Y, and its tooltip says the state")
    c.ui.say(
        "Click a window, then click the icon: tiling turns off at once (the icon changes at once, the",
        "windows float), and a click again tiles them. With the panel focused (Meta+Alt+P), Space does",
        "the same.",
    )
    c.ui.ask("ui-applet-click", "A click on the icon toggles tiling on this desktop, at once")
    c.ui.say(
        "Right-click the icon, Tiling Options…: the popup. With the keyboard only: Tab goes through",
        "Tile this desktop, Gap, Highlight, Apply Tiling Keys…, Restore Plasma Shortcuts and the",
        "shortcut list (arrows walk it), Shift+Tab back. Space on Tile this desktop toggles tiling;",
        "Up on Gap widens the gaps at once; Highlight takes effect too.",
        "The shortcut list shows Meta+Y and Tessellate's other keys as System Settings, Shortcuts,",
        "KWin has them (rebind one there: the list follows). Configure… (top right) opens",
        "Tessellate's settings page. Apply Tiling Keys… opens the tiling keys' dialog (press Not Now).",
        "The settings you change here are put back after this step.",
    )
    c.ui.ask("ui-applet-popup", "The popup works with the mouse and the keyboard, and each control does what it says")
    c.ui.say(
        "Look at the icon and popup in your colour scheme, then in another (System Settings, Colours",
        "& Themes: Breeze Dark, or a high-contrast one) and, if you have Orca, let it read the icon",
        "(its state) and the popup's controls.",
    )
    c.ui.ask("ui-applet-look", "They look like Plasma's own, in each scheme; Orca reads the state and every control")
    c.ui.say("Now remove the widget from the panel (right-click it, Remove Tessellate Tiling).")
    c.ui.pause("Removed it?")


def all_tiled(c: Check, captions: list[str]) -> bool:
    """Every window tiled by Tessellate and none minimised: what the environment checks look for after each change."""
    windows = [obj(c.invoke("window", caption=caption)) for caption in captions]
    return all(w.get("tile") is not None and not w.get("minimized") for w in windows)


def env_matrix(c: Check) -> None:
    """The environment matrix's checks that need real hardware (docs/manual-testing/
    environment-matrix.md): a monitor unplugged and plugged in, lock and unlock, suspend
    and resume, with Tessellate (the build in build/) tiling windows on every screen.
    After each the step checks itself that every window is still tiled, then asks how
    it looked."""
    run_tessellate(c)
    captions = [f"{PREFIX}-env-{i}" for i in range(1, 5)]
    open_tiled(c, captions)
    c.ui.say(
        "Tessellate tiles four windows on this desktop. Move two of them to your other monitor",
        "(Meta+Ctrl+Alt+arrow, or Window to Next Screen), and note both layouts. Then unplug that",
        "monitor (or switch it off at its button): its windows should be tiled on the screens left.",
        "Plug it in again: they should go back to it, in the layout they had. With one monitor,",
        "skip the questions about it.",
    )
    c.ui.pause("Done unplugging and plugging back in?")
    wait_for("every window tiled", partial(all_tiled, c, captions))
    c.ui.ask("env-hotplug", "Unplugged: every window tiled on the screens left; plugged in: each back, its layout as before")
    c.ui.say(
        "Lock the screen (Meta+L), wait a few seconds, and unlock. Then suspend (the power menu,",
        "Sleep), wake the machine and unlock. Every window should be where it was, filling its",
        "tile, the focus frame round the window that has focus, and new windows still tiled.",
    )
    c.ui.pause("Locked, unlocked, suspended and resumed?")
    wait_for("every window tiled", partial(all_tiled, c, captions))
    c.ui.ask("env-lock-suspend", "After unlock and after resume: every window where it was, the frame right, nothing flickering")


def same_tile(c: Check, caption: str, other: str) -> bool:
    """Both windows in one tile: a stack's body."""
    tile = obj(c.invoke("window", caption=caption)).get("tile")
    return tile is not None and tile == obj(c.invoke("window", caption=other)).get("tile")


STEPS: list[tuple[str, str, Callable[[Check], None]]] = [
    ("s3-anim-half", "S3: tab switches in a half-screen stack (minimise)", s3_anim_half),
    ("s3-anim-opacity", "S3, to compare: the same stack hidden by opacity (the fallback)", s3_anim_opacity),
    ("s3-anim-monocle", "S3: tab switches in monocle, 5 windows (minimise)", s3_anim_monocle),
    ("s3-taskbar", "S3: the stack in the task manager", s3_taskbar),
    ("s3-screencast", "S3: screencasts of a hidden member and of the whole screen", s3_screencast),
    ("s3-orca", "S3: Orca announcing a tab switch", s3_orca),
    ("s3-krunner", "S3: KRunner window search and Show Desktop with a stack", s3_krunner),
    ("s3-real-apps", "S3: real apps after unminimise: stale size and re-fit flicker", s3_real_apps),
    ("s4-blink", "S4: the tab bar while the stack and a floating window are raised in turn", s4_blink),
    ("s4-scale-mixed", "S4: the tab bar on every output (mixed scales)", s4_scale_mixed),
    ("s4-scale-runtime", "S4: the tab bar after a runtime scale change", s4_scale_runtime),
    ("s4-overview", "S4: the tab bar in Overview's desktop bar", s4_overview),
    ("s4-screencast", "S4: the tab bar in screenshots and screencasts", s4_screencast),
    ("s4-pointer", "S4: hover, cursor shape and dragging on the tab bar", s4_pointer),
    ("s4-orca", "S4: Orca and the tab bar", s4_orca),
    ("ui-focus-frame", "UI: the focus frame and the selection highlight", ui_focus_frame),
    ("ui-drag", "UI: dragging tiled windows to rearrange them, with Tessellate running", ui_drag),
    ("ui-stacks", "UI: Tessellate's stacks and monocle: tab switches, task manager, Alt+Tab", ui_stacks),
    ("ui-tab-bar", "UI: a stack's tab bar, with Tessellate running", ui_tab_bar),
    ("ui-osd", "UI: Tessellate's messages on Plasma's OSD (tiling, monocle, selection)", ui_osd),
    ("ui-animations", "UI: layout animations (Geometry Change), with Tessellate running", ui_animations),
    ("ui-floating", "UI: floating windows above tiled ones, the focus keys and the frame, with Tessellate running", ui_floating),
    ("ui-highlight-modes", "UI: the highlight setting's Dim Inactive, Both and Off modes, with Tessellate running", ui_highlight_modes),
    ("ui-border-style", "UI: the frames' colour and corners, and the focus frame never travelling", ui_border_style),
    ("ui-settings", "UI: the settings page (KWin Scripts, Configure), each setting applied while Tessellate runs", ui_settings),
    ("ui-key-preset", "UI: the tiling keys: their dialog, the keys applied, and Plasma's shortcuts restored", ui_key_preset),
    ("ui-applet", "UI: the panel applet: its icon, a click, its popup with the keyboard, and its look", ui_applet),
    ("env-matrix", "Environment: a monitor unplugged and plugged in, lock, suspend and resume, with Tessellate running", env_matrix),
]

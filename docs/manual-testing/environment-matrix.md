<!--
SPDX-FileCopyrightText: 2026 Tessellate contributors
SPDX-License-Identifier: GPL-2.0-or-later
-->

# Environment matrix manual testing

What to try on a real Plasma 6.8 desktop for each release candidate (PLAN.md, Testing strategy, Environment matrix). The headless tests already cover what a virtual KWin can do:

- monitors unplugged and plugged in (outputs disabled and enabled), scale and rotation changed at runtime: `hotplug.itest.ts`;
- screens at scales 1, 1.5 and 2 side by side, one of them portrait, with Polonium's bugs about vertical monitors and screens: `screens-mixed.itest.ts`;
- 1 to 20 virtual desktops, added and removed with windows on them, and Activities: `desktops-activities.itest.ts`;
- lock and unlock, and suspend and resume as far as KWin's screen locker sees them (a stand-in logind): `lock-suspend.itest.ts`;
- a KWin crash and a plain restart: `crash.itest.ts`;
- a tile's direction changed while it has children: `layout-direction.itest.ts`.

This list is for what only real hardware shows: real connectors and docks, GPUs, a real suspend, the real lock screen, and how it all feels. Plan for about an hour; skip what your hardware can't do, and say so in your notes.

## Set up

1. In the devcontainer: `make package`.
2. On the host, from the repository: `python3 tools/kwinscript.py load` (or install the build, `AGENTS.md`, Installing it).
3. The guided part: `python3 test/hw-check/run.py --only env-matrix`. It opens four test windows, asks you to unplug and plug a monitor, lock, suspend and resume, checks after each that every window is still tiled, and writes your answers to `test-artifacts/hw-check/`.
4. Use real apps for the rest: a browser, a terminal, a file manager, an Electron app, an X11 app if you have one.

## Checklist

### Monitor hotplug

- [ ] Two monitors, windows tiled on both. Unplug the external one (the cable, not the power button): its windows are tiled on the screen left, each beside the window focused there; nothing overlaps or floats, and no window is off screen.
- [ ] Plug it back in: its windows go back to it, in the layout they had (same arrangement and sizes), and the laptop's layout is as it was (docs/questions.md Q20).
- [ ] The same with its power button, and with the laptop lid closed and opened (a laptop with an external monitor).
- [ ] A dock with two monitors: undock and dock again. Note whether the connector names change (`kscreen-doctor -o`): Tessellate keys layouts by connector name, so swapped names put each layout on the other monitor (Polonium #235, below).
- [ ] Unplug while dragging a window, and while a selection (Meta+U) is on the monitor that goes: nothing gets stuck; Escape and the next key work.
- [ ] A monitor plugged in for the first time: new windows tile there.
- [ ] Each time, Tessellate keeps running (`journalctl --user -b -g Tessellate` shows no errors, and Meta+arrows still work).

### Scale factors and rotation

- [ ] Monitors at 1.0, 1.5 and 2.0 (System Settings → Display): windows fill their tiles on each, the gaps look even, and the focus frame, tab bars and move flash are crisp and in place.
- [ ] Change a monitor's scale while windows are tiled on it: they re-fit, nothing is lost.
- [ ] Drag a window between monitors of different scales, slowly and fast: it lands where you release it, at the new scale.
- [ ] Rotate a monitor (Display → Orientation) to portrait and back: each window keeps its place in the layout and fills its tile. The layout isn't turned to match (a row stays a row); say if you'd want it to be.
- [ ] A monitor in portrait from the start: new windows split it top to bottom.

### Virtual desktops

- [ ] Twenty desktops (System Settings → Virtual Desktops), windows on several. Switch through all of them with the keyboard, the pager and Overview: each layout is as you left it, never a window at the wrong size or in the corner.
- [ ] Remove a desktop with windows on it: they move to another desktop and are tiled there.
- [ ] Switch from an empty desktop to one with windows, with a floating panel: every window is shown, in its tile (Polonium #182).
- [ ] Minimise a window on one desktop and switch to another: it never shows up there (Polonium #172).
- [ ] Per-screen desktops off and on (Virtual Desktops → "Show on all screens"), if your Plasma has it.

### Activities

- [ ] Two activities with windows tiled on each: switching keeps each layout.
- [ ] A window set to all activities (its menu → Activities → All): tiled on each (Polonium #222).
- [ ] Stop an activity with windows on it, start it again: they come back tiled.
- [ ] Remove an activity with windows that are only on it: no error, and its windows go where Plasma puts them, tiled.

### Lock and unlock

- [ ] Meta+L with windows tiled on every screen, wait, unlock: every window where it was, filling its tile. Note which window has focus after unlocking: KWin can give it to a window on another screen (`KWIN-NOTES.md` 164), with or without Tessellate.
- [ ] Nothing of Tessellate (the focus frame, a tab bar, the move flash) shows on the lock screen.
- [ ] Lock with a stack and monocle on screen: after unlocking the right member shows.
- [ ] Unplug a monitor while locked, unlock: its windows tiled on the screens left.

### Suspend and resume

- [ ] Suspend (Sleep) with windows tiled on every screen, resume, unlock: every window where it was.
- [ ] With an external monitor that wakes late (or a dock): its windows come back to it once it is on (Polonium #190).
- [ ] Suspend while dragging a window, or with a dialog open: nothing stuck after resume.
- [ ] Hibernate, if your machine can.

### KWin crash recovery

- [ ] Note your own custom-tile layout (Meta+T) on a desktop before Tessellate first runs. With Tessellate tiling, restart KWin as a crash would: `kill -9 $(pidof kwin_wayland)` (Plasma restarts it; your apps may close). Tessellate starts again, and reopened apps get their layout back.
- [ ] Then `unload` (or disable Tessellate): your own layout is back, not Tessellate's (`KWIN-NOTES.md` 160).
- [ ] The same after a logout and login.
- [ ] `kwin_wayland --replace` from a terminal, if you use it: the same.

### Real GPUs

- [ ] Intel, AMD and NVIDIA (proprietary driver) if you have them: tiling, the focus frame and the layout animations (with Geometry Change) look right, with no flicker when windows re-fit.
- [ ] A hybrid laptop (two GPUs), with the external monitor on the discrete one: hotplug and suspend as above.

## Not fixed, for you to decide

- Polonium #235: layouts are kept by connector name (`DP-1`), which some firmware and docks swap between boots. KWin keys its own output settings by the monitor's EDID. Tessellate could key by the monitor (`Output.manufacturer`, `model`, `serialNumber`) instead; say if your hardware swaps names.
- KWin gives focus after unlocking to a window of the last screen it showed the lock screen's focus on, not to the one that had it (`KWIN-NOTES.md` 164). Tessellate could give focus back to the window active before locking.

## Questions waiting for you

`docs/questions.md` Q20–Q21:

- **Q20:** a monitor unplugged and plugged in again: its windows and layout come back.
- **Q21:** a tile's direction changed by another script: put right on Tessellate's next write.

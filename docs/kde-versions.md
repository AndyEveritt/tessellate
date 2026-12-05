<!--
SPDX-FileCopyrightText: 2026 Tessellate contributors
SPDX-License-Identifier: GPL-2.0-or-later
-->

# Tessellate on older Plasma versions

Tessellate is written for Plasma 6.8. This page says what works on older versions, what works differently, and what can't work there, with how hard each remaining gap would be to close. It is the result of running the whole integration suite against each version's KWin (`make itest PLASMA=<version>`, AGENTS.md: Older Plasma versions) and of reading KWin's source from 6.3.5 to 6.8.3.

Each fix below keeps 6.8 exactly as it was: it tests for what the running KWin has, and the 6.8 suite passes unchanged (63 files, 473 tests) after every one.

## Summary

| Plasma | KWin tested | Status | CI |
| --- | --- | --- | --- |
| 6.8 | 6.8.3 | Supported: everything | `test` job |
| 6.7 | 6.7.5 (Qt 6.12.0) | Works; one applet path unconfirmed | `older-plasma (6.7)` |
| 6.6 | 6.6.5 (Qt 6.11.1) | Works, with gaps: windows under panels, an Xwayland drag (below) | `older-plasma (6.6)` |
| 6.5 | not built yet | Likely to work with small fixes (from the source) | none yet |
| 6.4 | not built | Stacks and tab bars not possible; much else likely works | none |
| 6.3 | not built | Not practical: no tiling per virtual desktop | none |

Latest results on `feat/older-plasma`: 6.7 fails 1 test of 473 (the applet's context menu used with the keyboard; the applet's Configure test after it also failed in 2 of 3 runs), 6.6 fails 2 (that one and an Xwayland window's drag). Every other test passes or is skipped by name, giving the reason (the KWin version, or no OpenGL).

Not tested on any older version: anything that needs OpenGL in a headless session. Before 6.8 KWin composites with QPainter there (no udmabuf device), so it takes no screenshots and runs no Overview, no JavaScript effects and no Geometry Change. Those 47 tests are skipped on 6.7 and older, saying so (`itWithOpenGL`); what they check (colours on screen, Overview, animations) is for the real-hardware checks (`make hw-check`) on those versions.

## Plasma 6.7

| Feature | On 6.7 | Fix | Difficulty / fragility |
| --- | --- | --- | --- |
| Focus frame and tab bars in Overview | Shown as windows in Overview's grid: KWin marks internal windows `skipSwitcher` only from 6.8.0 | Done: Tessellate marks its own (`Stacking.adopt`, KWIN-NOTES.md 39) | Small / low |
| Focus frame position | A pixel too low at the bottom: KWin reports some frames a rounding error off whole pixels (784.0000000000001 px high) | Done: the frame snaps such edges (KWIN-NOTES.md 202) | Small / low |
| Hidden stack members | KWin resizes a minimised window with its tile (6.8 doesn't); Tessellate's 6.8 workaround is harmless here | None needed (KWIN-NOTES.md 51) | n/a |
| Pointer follows focus | Works on 6.7.2 and later. On 6.7.0 and 6.7.1 KWin's "Center Pointer" actions exist only while the Zoom effect is loaded (it is by default) | Not done: load Zoom as Tessellate loads Dim Inactive, or say so in the README | Small to medium / medium |
| Panel applet: Tiling Options… from the context menu with the keyboard | Fails in the headless test: the popup doesn't open after Down and Return in the menu. The popup itself works (opened by its key, every other applet test passes) | Not done: check on a real 6.7 desk (hw-check's `ui-applet`), to tell an applet bug from the test's key input into a panel's menu | Unknown until checked |
| Everything else | Same as 6.8 | | |

## Plasma 6.6

Everything listed for 6.7 applies, and:

| Feature | On 6.6 | Fix | Difficulty / fragility |
| --- | --- | --- | --- |
| Everything (each tick) | Threw: no `currentDesktopForScreen` or `setCurrentDesktopForScreen` (per-screen desktops came in 6.7.0) | Done: one current desktop for every screen where they're missing (`Places`, KWIN-NOTES.md 201) | Small / low |
| Clicks on the focused window's edge, under a dragged tab | Taken by the focus frame and the tab ghost: KWin ignores `Qt.WindowTransparentForInput` before 6.7.0 | Done: both windows also set `outputOnly`, which every version honours (KWIN-NOTES.md 9) | Small / low |
| Tab bar: the wheel | Took eight notches per tab: KWin passed 15 per notch before 6.7.0 | Done: the notch follows the KWin (KWIN-NOTES.md 42) | Small / low (keyed on the per-screen desktop methods, both new in 6.7.0) |
| Unplugging the monitor at 0,0 and plugging it back in | KWin puts it back at 0,0, over the other monitor, which it had moved there; windows are then reported on the wrong screen | Can't be fixed in Tessellate: where outputs go is KWin's (KWIN-NOTES.md 203). The tests from that step on run on 6.7 and later only. To check on a real desk (hw-check's `env-matrix`) | Not possible in Tessellate |
| Dragging an Xwayland window out of its tile | In the headless test KWin doesn't untile it at the start of the drag; Wayland windows drag as on 6.8 | Not done: investigate (KWin's mid-move handling changed in 6.7, b65a268207) | Unknown; likely medium |
| Tiles beside a panel | Tiled windows run under the panel: KWin 6.6 lays the tiles over the whole output, not the area beside panels (6.7.0 changed it, ed85f31856). Seen in the applet test: on a 1600x900 screen with a 40 px panel at the bottom, windows 884 px high, ending at y=892 (844 on 6.7) | Not done: Tessellate keeps its tree inside the output's maximise area (`clientArea`), leaving a margin tile or padding where panels are, on KWin before 6.7, with a test | Medium / medium |
| Key preset by name in KRunner | KRunner's Shortcuts runner is off by default on 6.5 and 6.6 | Docs: say so in the README | Small / low |

## Plasma 6.5 (from the source; not built yet)

All of 6.6's, and:

- **Title bars (`hideTitleBars`)**: the signal is `noBorderChanged`, not `decorationPolicyChanged`. Small / low: connect to whichever exists.
- **Saved layouts (`held.ts`)**: KWin saves one padding for all screens, not one per screen and desktop, so after a restart every screen gets Tessellate's gap as padding. Small to medium / medium: compare tiles without padding there, and write the user's padding back when restoring.
- **Tests**: KWin 6.5 has no custom output modes, so the tests can't give screens different sizes (multi-screen, hotplug, screens-mixed, stack-resize, pointer-fractional). Those would run on 6.6 and later only, or with same-sized screens. Not possible headless.
- **Focus in stacks**: `requestFocus` didn't activate the window by itself before 6.6. To test.

Estimated cost to support: a root (one line in `tools/plasma_root.py`), a CI matrix entry, the two fixes above, and a run to find what the source reading missed. Medium.

## Plasma 6.4 (from the source)

All of 6.5's, and:

- **Stacks and tab bars: not possible.** KWin 6.4 gives every tile a fixed minimum of 15% of the screen and no way to change it, so a stack's header tile (the tab bar's height) can't exist, nor can deep nesting or more than six columns. Doing it without tiles (headers as windows over the body) would be a rewrite of the stack. Large / high.
- **Stacking above other windows**: no `workspace.constrain`, so the focus frame, tab bars and floating windows can't be kept above their windows except by raising them on every change. Medium / high.
- **Focus frame corners**: KWin doesn't know a window's corner radius (no `Window.borderRadius`). Small / low: square or Breeze's default.

Supporting 6.4 means turning stacks off there and saying so. Not recommended for the cost.

## Plasma 6.3 (from the source)

**Not practical.** KWin 6.3 has one custom tiling per screen shared by every virtual desktop, and none of `rootTile(output, desktop)`, `Tile.manage` or `Tile.unmanage`, which Tessellate is built on. Supporting it would need a different driver.

## X11 sessions

Not supported on any version: Tessellate's frames, tab bars and dialogs are KWin internal windows, which only a Wayland session has. Proposed: detect it (`Qt.platform.pluginName`) and refuse to start, saying why. Small / low.

## What is left to do

1. Check the applet's context menu on a real 6.7 or 6.6 desk, and hotplug on 6.6 (`make hw-check`).
2. Windows under panels on 6.6, and the Xwayland drag on 6.6.
3. Pointer follows focus on 6.7.0 and 6.7.1.
4. Refuse X11 sessions; log the KWin version at start, and what is reduced on it.
5. README: supported versions, what each lacks; packaging: the minimum KWin.
6. Make the 6.7 and 6.6 CI jobs required once they pass.
7. 6.5, if wanted: root, CI job, the two fixes above.

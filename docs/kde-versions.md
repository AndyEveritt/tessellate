<!--
SPDX-FileCopyrightText: 2026 Tessellate contributors
SPDX-License-Identifier: GPL-2.0-or-later
-->

# Tessellate on each Plasma version

Tessellate runs on Plasma 6.7 and later, in a Wayland session. On an older Plasma, or in an X11 session, it doesn't start: it logs `Tessellate not started:` and the reason (`journalctl --user -b -g Tessellate`), and shows the reason on screen.

This page says what differs on 6.7, and why older versions are refused. It comes from running the whole integration suite against each version's KWin (`make itest PLASMA=<version>`, AGENTS.md: Older Plasma versions) and from reading KWin's source from 6.3.5 to 6.8.3.

| Plasma | KWin tested | Status | CI |
| --- | --- | --- | --- |
| 6.8 | 6.8.3 | Supported | `test` |
| 6.7 | 6.7.5 (Qt 6.12.0) | Supported; differences below | `older-plasma (6.7)` |
| 6.6 | 6.6.5 (Qt 6.11.1) | Refused: it worked, with gaps | `refused-plasma (6.6)`: the refusal |
| 6.5 | 6.5.5 (Qt 6.10.2): the refusal, by hand | Refused | none |
| 6.4 | 6.4.5 (Qt 6.10.0): the refusal, by hand | Refused | none |
| 6.3 | 6.3.5 (Qt 6.9.1): the refusal | Refused | `refused-plasma (6.3)`: the refusal |
| X11 session (6.7 and older) | kwin_x11 6.7.5: the refusal, by hand | Refused | none |

## How the refusal is checked

`test/integration/refusal.itest.ts` runs in a KWin before 6.7 only: the installed package, enabled with plasmashell running, loads, logs `Tessellate not started: Tessellate needs Plasma 6.7 or later`, shows that text on Plasma's OSD, registers no shortcut and logs no QML warning. CI's `refused-plasma` job runs it in the 6.6 and 6.3 roots, the newest and oldest refused, and fails the run if it fails (`make itest PLASMA=6.3 ITEST=test/integration/refusal.itest.ts`). It passed once in 6.5 and 6.4 too (December 2026). The X11 refusal was run once by hand: `kwin_x11` 6.7.5 on Xvfb logged `Tessellate not started: Tessellate needs a Plasma Wayland session` (KWIN-NOTES.md 204); the harness runs only `kwin_wayland`, so no test covers it.

## Plasma 6.7

Every feature works on 6.7. The suite passes there but for one applet test (below); the tests that need OpenGL are skipped. Where 6.7's KWin differs, Tessellate tests for what the running KWin has, so 6.8 behaves exactly as before.

| What | On 6.7 | Status |
| --- | --- | --- |
| Focus frame and tab bars in Overview | KWin 6.7 shows internal windows in Overview's grid (it hides them only from 6.8.0) | Fixed: Tessellate hides its own (`Stacking.adopt`, KWIN-NOTES.md 39) |
| Focus frame position | KWin 6.7 reports some frames a rounding error off whole pixels (784.0000000000001 px high), which put the frame's band a pixel too low | Fixed: the frame snaps such edges (KWIN-NOTES.md 202) |
| Hidden stack members | KWin 6.7 resizes a minimised window with its tile, which 6.8 doesn't. Tessellate's handling for 6.8 does no harm here | Nothing to do (KWIN-NOTES.md 51) |
| Tiles beside a new window's split | KWin before 6.7.5 doesn't turn a tile's parent when it splits beside the parent's only child | Nothing to do: Tessellate sets the direction itself (KWIN-NOTES.md 2) |
| Move the pointer to the focused window (`pointerFollowsFocus`) | Works on 6.7.2 and later. On 6.7.0 and 6.7.1, KWin's "Center Pointer" actions, which Tessellate uses, exist only while the Zoom effect is enabled (it is by default) | Documented (README, Installing). A fix would load Zoom as Tessellate loads Dim Inactive: small to medium difficulty, medium fragility |
| The panel applet: Tiling Options… from its context menu with the keyboard | Fails in the headless test: the popup doesn't open after Down and Return in the menu. The popup itself works: opened by its key, every other applet test passes | Open: to check on a real 6.7 desk (`make hw-check`, `ui-applet`), to tell an applet bug from the test's keys |
| Screenshots, Overview, effects, Geometry Change | Not tested headless: KWin 6.7 composites with QPainter there (no udmabuf render device), so it takes no screenshots and runs no Overview and no effects. 47 tests are skipped, each saying so (`itWithOpenGL`) | For the real-hardware checks on 6.7 (`make hw-check`) |

## Why Plasma 6.6 and older are refused

Plasma 6.6 ran the whole suite once a few fixes were in. It still had gaps, and those fixes were code that only 6.6 needed, so Tessellate refuses it. It can tell a KWin before 6.7 by the missing `workspace.currentDesktopForScreen` (KWIN-NOTES.md 201).

What 6.6 needed, or still lacked, compared with 6.7:

| What | On 6.6 | Fix | Difficulty / fragility |
| --- | --- | --- | --- |
| Desktops | One current desktop for every screen, and no `currentDesktopForScreen`: every tick threw (KWIN-NOTES.md 201) | Read and write the one current desktop | Small / low |
| Clicks on the focused window's edge, under a dragged tab | Taken by the focus frame and the tab ghost: KWin ignores `Qt.WindowTransparentForInput` before 6.7.0 (KWIN-NOTES.md 9) | Also set `outputOnly` on those windows | Small / low |
| Tab bar: the wheel | Eight notches per tab: KWin passed 15 per notch before 6.7.0 (KWIN-NOTES.md 42) | Scale the notch by the KWin | Small / low |
| Tiles beside a panel | Tiled windows run under the panel: KWin 6.6 lays the tiles over the whole output, not the area beside panels (kwin ed85f31856). On a 1600x900 screen with a 40 px panel, windows 884 px high instead of 844 | Keep the tree inside the output's maximise area | Medium / medium |
| Dragging an Xwayland window out of its tile | KWin doesn't untile it at the start of the drag; Wayland windows drag as on 6.7 | Unknown | Unknown; likely medium |
| A monitor unplugged and plugged back in | KWin puts it back at 0,0, over the other monitor, which it moved there (KWIN-NOTES.md 203) | None: where outputs go is KWin's | Not possible in Tessellate |
| Restore Plasma Shortcuts by name in KRunner | KRunner's Shortcuts runner is off by default on 6.5 and 6.6 | Say so | Small / low |

Older versions, from KWin's source only, have all of 6.6's gaps and:

- **6.5**: the title-bar signal has another name (`noBorderChanged`), so `hideTitleBars` would miss changes; and KWin saves one padding for every screen, so the layouts Tessellate puts back after a restart would get its gap as padding.
- **6.4**: **stacks and tab bars can't work.** Every tile has a fixed minimum of 15% of the screen, so a stack's tab-bar tile can't exist; and there is no `workspace.constrain`, which keeps the focus frame, tab bars and floating windows above their windows.
- **6.3**: **not practical.** One custom tiling per screen for every virtual desktop, and none of `rootTile(output, desktop)`, `Tile.manage` and `Tile.unmanage`, which Tessellate is built on.

To support 6.6 again would take the first three fixes back (they are in the history of `feat/older-plasma`), the panel fix, the Xwayland drag, and the 6.6 CI job: medium in all.

## X11 sessions

Plasma 6.8 has no X11 session; 6.7 still has one (`kwin_x11`). Tessellate's focus frame, tab bars and dialogs are KWin internal windows, which only the Wayland session has, so it refuses X11: KWin's X11 session runs on Qt's `xcb` platform plugin, which a script can see (KWIN-NOTES.md 204).

## What is left

1. Check on a real 6.7 desk (`make hw-check`): the applet's context menu, and everything the headless tests skip there (the frames' colours, Overview, animations).
2. Make the 6.7 CI job required once it passes.
3. Optional: load the Zoom effect for pointer follows focus on 6.7.0 and 6.7.1.
4. Optional: a test of the X11 refusal. It would need `kwin-x11` and `xorg-server-xvfb` in a root of 6.7 (a root of its own, or extra packages for one), and a session in the harness that runs `kwin_x11` on Xvfb beside `kwin_wayland`: medium difficulty, low fragility once written. Plasma 6.8 has no X11 session, so it guards only 6.7.

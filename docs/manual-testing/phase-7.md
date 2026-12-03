<!--
SPDX-FileCopyrightText: 2026 Tessellate contributors
SPDX-License-Identifier: GPL-2.0-or-later
-->

# Phase 7 manual testing: hardening

What to try on a real Plasma 6.8 desktop at tag `Phase7`. Phase 7 is hardening, and most of what a person must check is the two matrices `PLAN.md` leaves to humans: real apps (below) and real hardware (`environment-matrix.md`). It also brings:

- the performance pass (one configure per changed window; nothing quadratic per tick);
- the scripted environment matrix and the bugs it found: monitors unplugged and plugged back in, Window to Next Screen under load, the lock screen ignored;
- a stack's hidden tabs no longer pushed onto the next screen when the stack is resized;
- your Meta+T layout kept through a logout or a crash while Tessellate tiles;
- Tessellate's own animation effect removed in favour of Geometry Change;
- the move indicator as a tint without a border;
- the README as the complete user guide, with generated GIFs.

Everything here passes the headless tests; this list is for real apps, real hardware and how it feels. Plan for about an hour and a half. Earlier checklists still apply.

## Set up

1. Disable any other tiling script.
2. In the devcontainer: `git checkout Phase7 && make package`. It builds the script and the applet; there is no `tessellate-anim` any more.
3. If an older build's Tessellate Animations is installed, remove it: `kpackagetool6 --type=KWin/Effect --remove tessellate-anim` (`load` reminds you if it finds it).
4. Install and enable Geometry Change from System Settings → Window Management → Desktop Effects → Get New… (README, Animations).
5. On the host, from the repo: `python3 tools/kwinscript.py load`.

The guided checks for this phase:

```sh
python3 test/hw-check/run.py --only ui-animations,ui-stacks,ui-floating,env-matrix
```

## Checklist

### The README, as a new user

- [ ] Read README.md from the top as someone who has never seen Tessellate: every step to install, turn it on, try the tiling keys, add the applet, update and uninstall is there, in order, without AGENTS.md or CONTRIBUTING.md.
- [ ] The GIFs show what Tessellate does on your desktop, cue before effect; nothing in them looks wrong or misleading.

### Animations with Geometry Change

- [ ] Layout changes glide: a new window splitting another, closing one, Meta+O, keyboard resize, Meta+Shift+arrows, a drop.
- [ ] Meta+O rotates the group a quarter turn clockwise, four presses round to where it started, and Meta+Shift+O turns it back; each window glides to its new place, a window beside a nested group as well as the group's own.
- [ ] The focus border moves with its window (it may thicken or thin briefly during a resize: an accepted cost, known-issues).
- [ ] The move indicator's tint appears around where the window landed, with no border.
- [ ] Nothing animates twice, and nothing animates while you drag.

### Stacks across screens (the bug you reported)

- [ ] With a stack against your portrait screen (or above the laptop's), resize it with Meta+Alt+Shift+arrows and by dragging an edge, far towards the screen's edge: every tab stays in the stack.
- [ ] Show each tab afterwards (click its tab): it fills the stack's tile.

### The app matrix

For each app: open two or three windows, tile them, stack them, float one (Meta+F), move them with the keys and by dragging, resize, go monocle (Meta+M), turn tiling off and on (Meta+Y), and close them. Note anything that misbehaves: a window that won't fill its tile, flickers, opens in the wrong place, a dialog that tiles, or focus that goes astray.

| App | Kind | What to watch | OK |
| --- | --- | --- | --- |
| Firefox | Wayland, own title bar | the frame's square corners; Picture-in-Picture floats; downloads and print dialogs float | [ ] |
| Chromium or an Electron app (VS Code, Discord) | Wayland or XWayland, own title bar | slow redraw while resizing; its own popups; a PWA's window in monocle | [ ] |
| A GTK4/libadwaita app (Files/Nautilus, GNOME Text Editor) | Wayland, own title bar, rounded | corners, minimum sizes, header-bar drags | [ ] |
| LibreOffice | Wayland | start centre then a document; its many dialogs float; toolbars that undock | [ ] |
| Steam, and a game in fullscreen | XWayland | Steam's login and update windows; the game's fullscreen covers the screen and comes back tiled | [ ] |
| A Java app (an IDE, or any Swing app) | XWayland | odd minimum sizes and transient dialogs (X11 group transients) | [ ] |
| Any other XWayland app (an old X11 tool) | XWayland | placement, scaling on your 1.25 laptop screen | [ ] |
| Dolphin and Kate | Qt, Breeze | the "Match the windows" corners; split views; the tab bar over a stack of them | [ ] |
| Konsole | Qt, Breeze | several windows of one process in a stack and in a selection moved to another screen (the unreproduced report in known-issues) | [ ] |

### Performance on your GPU

- [ ] With 20 windows tiled across your screens, focus, move, resize, monocle and Meta+Y feel instant.
- [ ] Switch the highlight between Border and Off (settings page): note whether the focus frame costs a frame when focus moves (Q14).
- [ ] The tab bar's first appearance on a new stack isn't noticeably slow.

### The environment matrix

Work through `environment-matrix.md`: unplugging and replugging monitors (and a dock), scale and rotation, 20 desktops, activities, the real lock screen, suspend and resume, and a KWin crash. The `env-matrix` hw-check step guides the main ones.

### Distro packages (optional)

- [ ] `make dist`, then build and install the package for your distro on a test machine as `docs/publishing.md` describes, without publishing: Tessellate and the applet appear, and there is no animation effect in the package.

## Questions waiting for you

`docs/questions.md` has Q1, Q3–Q18 and Q20–Q24, each with the answer the code follows for now. New since Phase 6: Q14 (the frame and indicator make a new KWin window each time), Q15 (a new window's first tile), Q16 (COPR and OBS names), Q17 (your layout if Tessellate never runs again), Q18 (the media's look), Q20 (a monitor replugged), Q21 (another script's tile direction), Q22 (layouts keyed by connector name), Q23 (focus after unlocking) and Q24 (a stack's hidden tabs over the next screen).

## Not yet known

- CI on GitHub was failing at the time of tagging; the cause wasn't visible from the devcontainer (`gh` wasn't set up). See the next CI run.

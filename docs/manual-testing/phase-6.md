<!--
SPDX-FileCopyrightText: 2026 Tessellate contributors
SPDX-License-Identifier: GPL-2.0-or-later
-->

# Phase 6 manual testing: settings and packaging

What to try on a real Plasma 6.8 desktop at tag `Phase6`. Phase 6 adds:

- the settings page;
- the opt-in tiling keys;
- layouts remembered across logins;
- the panel applet;
- distro packages;
- and the fixes and requests from dogfooding:
  - floating windows kept above tiled ones and reachable with Meta+arrows;
  - the opposite arrow going back;
  - the border's colour and corners;
  - the frame no longer travelling between windows;
  - everything untiled, and snaps restored, when tiling stops.

Everything here passes the headless tests; this list is for real hardware, real apps and how it feels. Plan for about an hour. Earlier checklists still apply.

**Two things here change your own configuration, and need your OK:**

- **The tiling keys** rebind Plasma's Meta+arrow shortcuts. They do so only after you press Apply in their dialog. "Restore Plasma Shortcuts" (KRunner: "Restore Plasma") puts every binding back as it was.
- **`load`** sets `[Plugins] tessellateEnabled=true` in kwinrc while its copy runs, if you also have Tessellate installed, so that KWin doesn't stop it. `unload` puts the old value back. If you log out without `unload`, the installed copy starts at your next login.

## Set up

1. Disable any other tiling script (Krohnkite).
2. In the devcontainer: `git checkout Phase6 && make package`. It builds the script, the `tessellate-anim` effect and the `tessellate-toggle` applet.
3. On the host, from the repo: `python3 tools/kwinscript.py load`.
4. **First start:** the tiling keys dialog opens once. Read it, then Apply or Not Now (see Tiling keys, below).
5. **Meta+F:** if you loaded an earlier build, the float action was saved with no key, so Meta+F does nothing. Set it once in System Settings → Shortcuts → KWin → "Tessellate: Float or Tile Window or Selection".

For the settings page and the applet, install the build as well:

```sh
kpackagetool6 --type=KWin/Script --install build/tessellate.kwinscript          # or --upgrade
kpackagetool6 --type=Plasma/Applet --install build/tessellate-toggle.plasmoid   # or --upgrade
```

The guided checks:

```sh
python3 test/hw-check/run.py --only ui-settings,ui-key-preset,ui-floating,ui-border-style,ui-applet
```

## Checklist

### Settings page

System Settings → Window Management → KWin Scripts → Tessellate → Configure. This needs the installed copy.

- [ ] Every setting is there and reads clearly: gap, highlight, border width, accent colour or your own, corner radius, animations, join the active stack, moving across screens, floating classes, keyboard resize step, minimum window size, largest window size (a checkbox per axis, off by default, its size greyed out while off), each size with a unit, px or % of screen, that shows its own value, debug.
- [ ] With the largest width at 50 % of screen, two windows fill each screen and one takes half of it, centred, on screens of different widths; switching the unit back to px shows the px value as it was.
- [ ] Apply takes effect within about a second, with no restart and no layout lost.
- [ ] A custom border colour (untick "Accent colour", type `#rrggbb`) and a radius (say 12) apply to the focus frame, the selection and the move flash.
- [ ] With "Match the windows" checked (the radius greyed out), the frame's corners match Breeze's rounded windows, and are square round apps that draw their own title bar (Firefox, GNOME apps). Try a larger title font too.

### Focus frame

- [ ] Clicking a window: the frame appears around it in place. No frame zooming across the screen.
- [ ] Meta+arrows: the frame fades in around the new window.
- [ ] A new window: the frame appears in its tile, not first where it opened.
- [ ] A floating window (Meta+F, or a dialog) gets the frame while tiling is on. The frame follows a Meta+Shift+arrow nudge and a Meta+Alt+Shift+arrow resize, and hides while you drag the window.
- [ ] Maximised or fullscreen floating windows have no frame, and nor do notifications, OSDs or menus.

### Floating windows

- [ ] Floating windows stay above tiled ones, even after you click a tiled window.
- [ ] A dialog stays above its own window.
- [ ] Windows you set Keep Above or Keep Below keep that.
- [ ] Meta+arrows move focus from a tiled window to a floating one that way, and back.
- [ ] A notification or an OSD on screen never takes focus from Meta+arrows.
- [ ] Meta+Y (tiling off) and `unload`: floating windows stay where they were, on top.

### The opposite arrow goes back

- [ ] In `row[a, column[b, c*]]`: Meta+Left gives a, then Meta+Right gives c again, not b.
- [ ] Several presses, then the opposite key as many times: back step by step. A click starts afresh.
- [ ] Meta+Shift+Right then Meta+Shift+Left: the window is back exactly where it was, sizes included. Likewise for Meta+Alt+Shift (resize) and the swap keys.
- [ ] Across screens it doesn't go back: Meta+Right onto the next screen, then Meta+Left walks that screen's layout; from its left edge, or from an empty screen, it goes back to the window you left (if the screen to the left is the one you came from).

### Empty screens

- [ ] Meta+arrow onto a screen with no windows, then Meta+arrows onward to another screen and back. Focus never gets stuck.
- [ ] Meta+Ctrl+Alt+arrow on an empty screen does nothing: the wallpaper doesn't move.

### Tiling keys

- [ ] The dialog lists each key, what it does now and what it will do. It says "Tiling Keys" and never mentions COSMIC.
- [ ] After Apply: Meta+arrows focus, Meta+Shift+arrows move, Meta+Ctrl+Shift+arrows move to the next desktop, Meta+Ctrl+arrows switch desktop.
- [ ] With dynamic desktops on and Navigation wraps around off, Meta+Ctrl+arrow past the last desktop adds one and slides to it, stops there while it is empty, and going back removes it.
- [ ] With tiling off (Meta+Y), or on a window Tessellate doesn't tile, the same keys still quick-tile and move windows as Plasma does.
- [ ] Meta+F floats and tiles. Meta+G still shows Overview's grid.
- [ ] KRunner → "Restore Plasma": every shortcut is back as before. Check a binding you had customised.

### Remembered across logins

- [ ] Arrange a desktop (a stack, a resized split, monocle on another, tiling off on a third), log out and in, and open the same apps. The layouts come back.
- [ ] Open a different mix of apps: they tile as usual, with no errors.
- [ ] To reset: stop Tessellate and delete `~/.local/state/tessellate/`.

### When tiling stops

- [ ] With tiling off on a desktop (Meta+Y), snap windows to edges and corners, including two side by side with the split moved. Tiling on, then off: each window is snapped again exactly as before. Dragging one out restores its earlier size.
- [ ] Monocle and stacks on a desktop that isn't shown, then `unload`: every window, on every desktop, is untiled and shown.
- [ ] A maximised window is still maximised after Meta+Y off or `unload`.
- [ ] Make a layout of your own with Meta+T (Tessellate unloaded, or tiling off there with Meta+Y), different on two desktops. `load` (or Meta+Y on), open windows on both desktops, wait a few seconds, then log out and in (and, another time, `kwin_wayland --replace`). `load` again if it isn't installed, then `unload`: each desktop has its own layout back in Meta+T, and again after a further logout and login.

### Panel applet

Right-click the panel → Add or Manage Widgets… → "Tessellate Tiling".

- [ ] The icon shows tiling on or off for the current desktop, and follows Meta+Y.
- [ ] Clicking it toggles tiling. With several screens, note which screen it toggles (Q12).
- [ ] Tiling Options… opens the popup, which works with the keyboard alone: the switch, the gap, highlight and animations, Configure…, Apply Tiling Keys…, Restore Plasma Shortcuts, and the shortcut list.
- [ ] Rebinding a shortcut in System Settings shows in the list.
- [ ] It looks right in light, dark and high contrast, and Orca reads it.
- [ ] `unload`: the icon shows outlined tiles (not running).

### `load` and `unload`

- [ ] With Tessellate also installed (enabled or not), `load` keeps running after you apply a change on System Settings' Window Behaviour or Virtual Desktops page.
- [ ] `unload` puts `tessellateEnabled` back as it was.

### Distro packages (optional)

On a test machine or VM, follow `docs/publishing.md`'s build steps without publishing: `make dist`, then build the package for your distro and install it.

- [ ] Tessellate shows under KWin Scripts and runs when enabled.
- [ ] The effect loads, and the applet is in Add Widgets.
- [ ] Remove the package: nothing is left behind.

## Questions waiting for you

`docs/questions.md` Q10–Q13:

- **Q10:** no separate background service in v1.
- **Q11:** how far the opposite arrow goes back.
- **Q12:** the applet's click and screen, and its ID, which can't change after release.
- **Q13:** the floating frame in monocle and when maximised.

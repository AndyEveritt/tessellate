<!--
SPDX-FileCopyrightText: 2026 Tessellate contributors
SPDX-License-Identifier: GPL-2.0-or-later
-->

# Tessellate

Automatic tiling for KDE Plasma 6.8 and later, on Wayland. Tessellate is a
KWin script: it arranges your windows in KWin's own tiles, so Plasma's
tile editor (Meta+T), edge resizing, gaps, outline and window decorations
all keep working on its layout.

![Three windows opening one after another: each new one splits the active window along its longer side](docs/images/tiling.gif)

## Features

- **Tiling on by default.** Every desktop and screen tiles as soon as
  Tessellate is enabled. A new window splits the active one along its
  longer side. Meta+Y turns tiling off and on for the current desktop on
  the current screen; turned off, the desktop gets back the custom-tile
  layout you had, and windows you had snapped are snapped again.
- **Keyboard and mouse.** Move focus, move windows within a screen, to
  another screen or to another desktop, swap them, resize them and flip a
  group between rows and columns. Drag a window by its title bar onto
  another to rearrange the layout, with no key held: KWin's outline shows
  where it will land. Drag a window's edge to resize it.
- **Stacks.** Meta+S turns a window into a stack of tabs, and dropping a
  window on the middle of another stacks them. Each stack has a tab bar in
  your colour scheme: click a tab to show it, middle-click to close it,
  scroll to switch, drag to reorder or drag it out to put it elsewhere. New
  windows join the active stack (a setting).
- **Monocle.** Meta+M shows one window at a time, filling the screen;
  Meta+/ and Meta+Shift+/ go through the others. The layout is kept.
- **Selection.** Meta+U selects the group around the active window, again
  for the next group up; Meta+Shift+U selects less. Moves, swaps, stacking,
  floating, flipping and resizing then act on the whole selection.
- **Floating windows.** Meta+F floats a tiled window and tiles it again.
  Dialogs, utility windows, splash screens and fixed-size windows always
  float, as do apps you list in the settings. Floating windows stay above
  the tiled ones, and the focus keys reach them too.
- **The opposite arrow goes back.** After Meta+Left, Meta+Right returns to
  the window you came from, not its neighbour. The same goes for moves,
  swaps and resizes: the opposite key undoes them, step by step.
- **Layouts remembered.** Tiling off, monocle, and each desktop's
  arrangement of windows (sizes and stacks included) are kept across
  logins. An arrangement comes back when the same apps' windows are open
  on that desktop and screen again.
- **Looks like Plasma.** A border in your accent colour round the active
  window, with corners matching Breeze's (or Plasma's Dim Inactive effect,
  or both, or neither); messages on Plasma's on-screen display ("Tiling
  off", "Monocle 2 of 5", "3 windows selected").
- **Animations.** With the [Geometry Change](#animations) effect installed, windows slide to their new places when the layout changes, at Plasma's animation speed.
- **Panel applet.** "Tessellate Tiling" shows whether the desktop tiles;
  click it to toggle tiling. Its popup has quick settings, the tiling keys
  and a list of every shortcut with its current key.

## A closer look

The keys below are the [tiling keys](#the-tiling-keys); each clip shows them at the bottom of the screen just before they are pressed.

**Focus** moves with Meta+arrows, and a border in your accent colour follows it. Meta+Right after Meta+Left goes back to the window you came from.

![Meta+Up, Meta+Left, Meta+Right and Meta+Down move the focus border between three windows](docs/images/focus.gif)

**Moving** with Meta+Shift+arrows: the window leaves its column, passes its neighbour, and at the layout's edge the others regroup beside it. A flash shows where it went.

![Meta+Shift+Left three times moves the Notes window to the left edge](docs/images/move.gif)

**Drag and drop** a window by its title bar onto another, no key held: KWin's outline shows where it will land.

![The Terminal dragged onto the Editor's left part, KWin's outline showing its place, then dropped there](docs/images/drag-drop.gif)

**Stacks**: Meta+S makes the window a stack, and new windows join it as tabs. Click a tab, or press Meta+/, to show another.

![Meta+S, then two new windows join the stack; a click on a tab and Meta+/ switch tabs](docs/images/stacks.gif)

**Monocle**: Meta+M shows one window at a time, filling the screen; Meta+/ goes to the next. Meta+M again brings the layout back as it was.

![Meta+M, Meta+/ twice, then Meta+M again](docs/images/monocle.gif)

**Selection**: Meta+U selects the group around the active window, and moves then take the whole group.

![Meta+U selects the right column; Meta+Shift+Left moves both its windows](docs/images/selection.gif)

**Floating**: Meta+F floats a window above the tiled ones; the focus keys still reach it, and Meta+F tiles it again.

![Meta+F floats the Notes window; focus moves away and back; Meta+F tiles it again](docs/images/floating.gif)

**Resizing** with Meta+Alt+Shift+arrows, in steps; the opposite arrow undoes the last step.

![Meta+Alt+Shift+Right twice widens the Editor; Meta+Alt+Shift+Left undoes one step](docs/images/resize.gif)

**Tiling off and on**: Meta+Y gives the desktop back its own arrangement, with the windows you had snapped snapped again; Meta+Y tiles it again.

![Meta+Y untiles three windows, the Editor back in its snapped half; Meta+Y tiles them again](docs/images/toggle.gif)

## Installing

Tessellate needs Plasma 6.8 or later in a Wayland session. Turn off any
other tiling script (such as Krohnkite) first.

**From the KDE Store**, in System Settings:

1. Window Management → KWin Scripts → Get New… → "Tessellate"; install it,
   then tick it in the list and Apply.
2. For animations: Geometry Change, [below](#animations).
3. For the panel applet: right-click the panel → Add or Manage Widgets… →
   Get New Widgets… → "Tessellate Tiling", then drag it onto the panel.

**From your distribution's package**, `kwin-tessellate`, which contains the script and the applet:

| Distribution | Command |
| --- | --- |
| Arch (AUR) | `yay -S kwin-tessellate` (or any AUR helper) |
| Fedora 44 and later (COPR) | `sudo dnf copr enable andyeveritt/tessellate && sudo dnf install kwin-tessellate` |
| openSUSE Tumbleweed (OBS) | `sudo zypper addrepo https://download.opensuse.org/repositories/home:andyeveritt/openSUSE_Tumbleweed/home:andyeveritt.repo && sudo zypper install kwin-tessellate` |

Then tick Tessellate under System Settings → Window Management → KWin
Scripts and Apply, and add the applet to a panel as above.

**From a build:** see [CONTRIBUTING.md](CONTRIBUTING.md).

### Animations

Tessellate doesn't animate layout changes itself. For windows that slide smoothly to their new places, install [Geometry Change](https://github.com/peterfajdiga/kwin4_effect_geometry_change), a KWin effect by Peter Fajdiga (GPL-3.0) on the KDE Store: System Settings → Window Management → Desktop Effects → Get New… → "Geometry Change", then tick it in the list and Apply. It follows Plasma's animation speed. Don't run another effect that animates window geometry with it: both would move the same windows at once.

To check it is running: `journalctl --user -b -g Tessellate` shows
`Tessellate started`.

### The tiling keys

Plasma already uses Meta+arrows (quick tiling), Meta+Shift+arrows (window
to another screen) and Meta+Ctrl+Shift+arrows (window to another
desktop), so Tessellate doesn't take them unasked. The first time it
starts, it opens a "Tiling Keys" dialog listing each key, what it does now
and what it will do. Press **Apply** to give those keys to Tessellate,
**Not Now** to be asked at the next start, or **Don't Ask Again**.

![The Tiling Keys dialog: each key, what it does in Plasma now, and what it will do](docs/images/tiling-keys.png)

With the tiling keys applied, whenever Tessellate has nothing to do (tiling
is off, or the window isn't tiled) the keys still do what Plasma's did:
quick tile, move to the next screen or desktop.

To undo it, run **Restore Plasma Shortcuts**: from the applet's popup, or
from KRunner (type "Restore Plasma"). Every shortcut it changed goes back
as it was, keeping any change you made since. To see the dialog again, use
the applet's **Apply Tiling Keys…**, or type "Apply Tiling Keys" in
KRunner.

### The panel applet

![The applet's popup](docs/images/applet-popup.png)

A click on the applet's icon toggles tiling, as Meta+Y does: on the active
window's desktop and screen. Right-click it → Tiling Options… opens the
popup above, which you can also give a key under the applet's Configure
Tessellate Tiling… → Keyboard Shortcuts. The icon shows outlined tiles
while Tessellate isn't running.

![A click on the applet's icon in the panel turns tiling off, another turns it on again](docs/images/applet.gif)

## Shortcuts

Rebind any of them under System Settings → Shortcuts → KWin,
where they are listed as "Tessellate: …".

| Keys | Action |
| --- | --- |
| Meta+Y | Toggle tiling on this desktop (this screen) |
| Meta+arrows \* | Focus the window in that direction, or on the next screen |
| Meta+Shift+arrows \* | Move the window or selection within its screen; a floating window is nudged |
| Meta+Ctrl+Alt+arrows | Move the window or selection to the screen in that direction |
| Meta+Ctrl+Shift+arrows \* | Move the window or selection to the desktop in that direction, and go there |
| Meta+Alt+Shift+arrows | Resize the window or selection (a floating window too) |
| Meta+Ctrl+Alt+Shift+arrows | Swap the window or selection with the window in that direction |
| Meta+U / Meta+Shift+U | Select more / less of the layout |
| Meta+S | Stack or unstack the window or selection |
| Meta+/ / Meta+Shift+/ | Next / previous tab, or window in monocle |
| Meta+M | Toggle monocle on this screen |
| Meta+F | Float or tile the window or selection |
| Meta+O | Flip the group between a row and a column |

\* Only with the [tiling keys](#the-tiling-keys) applied. Until then these
actions have no key; you can give them your own.

Two more actions have no key: "Apply Tiling Keys…" and "Restore Plasma
Shortcuts" (KRunner runs them by name).

## Settings

System Settings → Window Management → KWin Scripts → Tessellate →
Configure. Changes apply at once, without a restart; gap, highlight and
animations are also in the applet's popup.

![Tessellate's settings page](docs/images/settings.png)

| Setting | Default |
| --- | --- |
| Gap between windows and at the screen's edges | 8 px |
| Keyboard resize step | 48 px |
| Smallest tiled window | 360 × 240 px |
| New windows join the active stack | on |
| Moving a window past the layout's edge moves it to the next screen | off |
| Highlight: border round the active window, dim the other windows (KWin's Dim Inactive effect, which dims every desktop), both, or none | border |
| Border width (the selection's is twice it) | 3 px |
| Border colour: the accent colour, or your own | accent |
| Corner radius: match the windows, or a radius | match |
| Windows that always float: window classes, such as `org.kde.kcalc` (Window Rules → Detect Window Properties shows a window's) | none |
| Log every layout change, for bug reports | off |

The settings are kept in `~/.config/kwinrc`, group `[Script-tessellate]`
(the keys are in [AGENTS.md](AGENTS.md#settings)).

## Known limits

The main ones; [docs/known-issues.md](docs/known-issues.md) has the full
list, with workarounds.

- Hidden tabs and monocle's other windows are minimised: the task manager
  shows them as minimised, and Plasma's minimise animation plays when you
  switch tabs.
- With several screens, a click on the applet toggles tiling on the active
  window's screen, which may not be the panel's.
- Escape doesn't end a selection, and there is no hold-to-swap mode: a
  script can't take Escape or see a key being released.
- The tiling keys' dialog works with the mouse only.
- Windows on a desktop you aren't looking at when Tessellate stops may
  keep their tile's size.
- Stacks of floating windows aren't supported yet.
- No translations yet.

## Uninstalling

1. If you applied the tiling keys, run **Restore Plasma Shortcuts** first
   (applet popup, or KRunner: "Restore Plasma"). The action goes with
   Tessellate.
2. Untick Tessellate under System Settings → Window Management → KWin
   Scripts and Apply. Every window is untiled and stays on screen, and each
   desktop gets back the custom-tile layout it had.
3. Remove the applet from your panel.
4. Remove the packages: the distribution's `kwin-tessellate`, or, if you installed from the KDE Store, the trash icon next to Tessellate under KWin Scripts and Tessellate Tiling in Add Widgets. Earlier versions of Tessellate came with an animation effect of their own, Tessellate Animations; if it is still installed, remove it under Desktop Effects, or with `kpackagetool6 --type=KWin/Effect --remove tessellate-anim`.

What Tessellate remembers stays behind; to remove it too, delete
`~/.local/state/tessellate/`, `~/.config/tessellaterc` and the
`[Script-tessellate]` group in `~/.config/kwinrc`.

## Reporting bugs

Open an issue at <https://github.com/AndyEveritt/tessellate/issues>, first
checking [docs/known-issues.md](docs/known-issues.md). Please include:

1. What you did, what you expected and what happened; a screenshot or a
   short recording for anything visual.
2. Your Plasma version (System Settings → About this System) and how you
   installed Tessellate.
3. A log with debugging on. Tick "Log every layout change" on the settings
   page (or run `kwriteconfig6 --file kwinrc --group Script-tessellate
   --key debug true`), do it again, then attach the output of:

   ```sh
   journalctl --user -b -g Tessellate
   ```

   Turn debugging off again afterwards: it logs every change.

## Licence

GPL-2.0-or-later. See [LICENSES/GPL-2.0-or-later.txt](LICENSES/GPL-2.0-or-later.txt).

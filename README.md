<!--
SPDX-FileCopyrightText: 2026 Tessellate contributors
SPDX-License-Identifier: GPL-2.0-or-later
-->

<p align="center"><img src="docs/logo.svg" alt="" width="128"></p>

# Tessellate

Automatic tiling for KDE Plasma 6.7 and later, on Wayland. Tessellate is a KWin script: it arranges your windows in KWin's own tiles, so Plasma's tile editor (Meta+T), edge resizing, gaps, outline and window decorations all keep working on its layout.

![Tessellate in Plasma: a new window splits the Terminal; Meta+Left and Meta+Right move the focus away and back; Meta+O turns the Terminal and Notes column into a row and Meta+Shift+O turns it back; a new window, the Files, splits the Notes, and Meta+Shift+Right moves it out beside the column; Meta+U selects the column, Meta+S stacks it and Meta+/ shows its other tab; Meta+M shows the stack alone and brings the layout back; Meta+F floats the Files, Meta+Shift+Left nudges it and Meta+F tiles it again, under the stack; the Files dragged by its title bar onto the Editor's upper part, the stack closing up, the Editor moving down to make room and the Files taking the shape of the space, and dropped there](docs/images/overview.gif)

## Features

- **Tiling on by default.** Every desktop and screen tiles as soon as Tessellate is enabled. A new window splits the active one along its longer side. Meta+Y turns Tessellate's tiling off and on for the current desktop on the current screen.
- **Keyboard and mouse.** Move, swap, resize, rotate, stack, float, group windows using keyboard shortcuts or by dragging them with the mouse.
- **Stacks.** Meta+S turns a window, or a selected group, into a stack of tabs, and dropping a window on the middle of another stacks them. Windows can move in and out of stacks. Each stack has a tab bar in your colour scheme: click a tab to show it, middle-click to close it, scroll to switch, drag to reorder or drag it out to put it elsewhere. New windows join the active stack (a setting).
- **Monocle.** Meta+M shows one window at a time, filling the screen; Meta+/ and Meta+Shift+/ go through the others. The layout is restored when monocle is turned off.
- **Selection.** Meta+U selects the group around the active window, again for the next group up; Meta+Shift+U selects less. Moves, swaps, stacking, floating and resizing then act on the whole selection, and rotating turns the group around it.
- **Wide screens.** A largest window size (a setting) keeps a window or two centred at a comfortable width instead of stretched across an ultrawide screen.
- **Floating windows.** Meta+F floats a tiled window and tiles it again. Dialogs, utility windows, splash screens and fixed-size windows always float. Apps you list in the settings open floating by default. Floating windows stay above the tiled ones, and can be focused, moved, and resized with mouse and keyboard.
- **Layouts remembered.** Tiling off, monocle, and each desktop's arrangement of windows (sizes and stacks included) are kept across logins.
- **Looks like Plasma.** A border in your accent colour round the active window, with corners matching Breeze's (or Plasma's Dim Inactive effect, or both, or neither); messages on Plasma's on-screen display ("Tiling off", "Monocle 2 of 5", "3 windows selected"). Tiled windows keep their title bars, or lose them if you'd rather (a setting): Meta+drag still moves them, and floating windows keep theirs.
- **Animations.** With the [Geometry Change](#animations) effect installed, windows slide to their new places when the layout changes, at Plasma's animation speed.
- **Panel applet.** "Tessellate Tiling" shows whether the desktop tiles; click it to toggle tiling. Its popup has quick settings, the tiling keys and a list of every shortcut with its current key.

[How Tessellate compares](docs/comparison.md) with other tiling scripts for Plasma, and with tiling desktops such as COSMIC, Hyprland and Sway.

## A closer look

The keys below are the [tiling keys](#the-tiling-keys); each clip shows them at the bottom of the screen just before they are pressed.

**Tiling**: a new window splits the active one along its longer side, so windows fill the screen as they open.

![Three windows opening one after another: each new one splits the active window along its longer side](docs/images/tiling.gif)

**Focus** moves with Meta+arrows, and a border in your accent colour follows it. Meta+Right after Meta+Left goes back to the window you came from.

![Meta+Up, Meta+Left, Meta+Right and Meta+Down move the focus border between three windows](docs/images/focus.gif)

**Moving** with Meta+Shift+arrows: the window leaves its column, passes its neighbour, and at the layout's edge the others regroup beside it. A flash shows where it went.

![Meta+Shift+Left three times moves the Notes window to the left edge](docs/images/move.gif)

**Layouts** go well beyond halving: moves fork windows into nested groups, rows and columns hold three windows or more, and Meta+Ctrl+Alt+Shift+arrows swap a window with its neighbour, each keeping its tile.

![Four windows: Meta+Shift+Right twice moves the Files to the right edge, three side by side with a column in the middle; Meta+Left focuses the Terminal and Meta+Shift+Up moves it across the top, over the other three; a new window splits the Terminal, two windows over three; Meta+Ctrl+Alt+Shift+Down swaps the new window with the Files below it, the tiles keeping their sizes](docs/images/layouts.gif)

**Rotating**: Meta+O turns the active window's group a quarter turn clockwise, so a column becomes a row and four turns come back round; Meta+Shift+O turns it back. With a selection, the group around it turns.

![Meta+O twice turns the Terminal and Notes column into a row and then a column upside down; Meta+Shift+O twice turns it back; Meta+U selects the column and Meta+O turns the layout around it, the Editor above it, and Meta+Shift+O turns it back](docs/images/rotate.gif)

**Between screens**: past the layout's edge, Meta+arrows go on to the next screen. Meta+Ctrl+Alt+arrows move a window or a selection there, keeping its layout. A stack's tab goes on its own; select the stack with Meta+U first to move it whole.

![Two screens side by side: Meta+Right moves the focus to the window on the right screen and Meta+Left back; Meta+U selects the left screen's right column, Meta+Ctrl+Alt+Right moves it to the right screen, Meta+S stacks it there, and Meta+Ctrl+Alt+Left brings the stack back](docs/images/screens.gif)

**Between desktops**: Meta+Ctrl+Shift+arrows move a window or a selection to the next desktop (a stack's tab on its own, or the whole stack selected with Meta+U), and the desktop switches with them; the panel's pager shows where it went. Meta+Ctrl+arrows switch to the next desktop without a window. With the dynamic desktops [setting](#settings) on, going past the last desktop that way, with either, adds a new column or row of desktops there, and empty columns and rows at the edge of the grid are removed again. Meta+Ctrl+Shift with the keypad's arrow keys moves the current desktop itself to another place in the grid ([Shortcuts](#shortcuts)).

![Meta+Ctrl+Shift+Right moves the Notes window to desktop 2, where it fills the screen, and Meta+Ctrl+Shift+Left brings it back; Meta+U selects the right column and Meta+Ctrl+Shift+Right moves it to desktop 2; the panel's pager shows each desktop's windows](docs/images/desktops.gif)

With the dynamic desktops setting on, the pager grows and shrinks as a window moves past the edge of the grid and back. Here the panel is at the top and taller than usual, so the pager is easy to read.

![Dynamic desktops on, three desktops in a row: the Editor and Terminal on desktop 1, the Notes on 2 and the Files alone on 3. Meta+Ctrl+Shift+Right moves the Files to a new desktop on the right, and the pager shows four desktops in a row; Meta+Ctrl+Shift+Down moves it to a new row below, and the pager shows two rows of four, the Files on the last desktop; Meta+Ctrl+Shift+Left moves it one desktop to the left, and the empty column on the right is removed, two rows of three; Meta+Ctrl+Shift+Up moves it back to desktop 3, and the empty row is removed, three desktops in a row again](docs/images/dynamic-desktops.gif)

**Drag and drop** a window by its title bar onto another, no key held. Once the pointer has left the window's place for half a second, the others close up, and as it rests on a spot for a moment they make room there, and the window you drag takes the shape of the space; a quick pass over a spot doesn't move them. Release to drop it where the pointer is, even before they have made room, or press Escape to put everything back.

![The Terminal dragged by its title bar onto the Editor's left part: the Notes closes up and the Editor moves right to make room on the left, the Terminal taking the shape of the space, then it is dropped there](docs/images/drag-drop.gif)

**Stacks**: Meta+S makes the window a stack, and new windows join it as tabs. Click a tab, or press Meta+/, to show another; drag a tab out of the bar to put its window elsewhere.

![Meta+S makes the Terminal a stack, then two new windows join it; a click on the first tab and Meta+/ switch tabs; the Files tab dragged out of the bar onto the Editor's lower part, the Editor moving up to make room below it, then dropped there](docs/images/stacks.gif)

With a group selected, Meta+S stacks every window in it. A new stack is selected, so moves take all of it until you focus a window. Meta+Shift+arrows move a window into a stack beside it, when the two are alone in their group, and out again: past the first or last tab, or up or down.

![Meta+U selects the right column and Meta+S stacks it; Meta+Left focuses the Editor, Meta+Shift+Right moves it into the stack as its first tab, and Meta+Shift+Down takes it out again, below the stack](docs/images/stacks-move.gif)

**Monocle**: Meta+M shows one window at a time, filling the screen; Meta+/ goes to the next. Meta+M again brings the layout back as it was.

![Meta+M, Meta+/ twice, then Meta+M again](docs/images/monocle.gif)

**Selection**: Meta+U selects the group around the active window, and again the next group up; Meta+Shift+U selects less. Moves then take the whole selection.

![Meta+U selects the right column and Meta+U again the whole layout; Meta+Shift+U goes back to the column; Meta+Shift+Left moves both its windows](docs/images/selection.gif)

**Floating**: Meta+F floats a window above the tiled ones. Meta+Shift+arrows move it, as does dragging its title bar; Meta+Alt+Shift+arrows resize it (Right and Down grow it, Left and Up shrink it); Meta+F tiles it again. The focus keys still reach it.

![Meta+F floats the Notes window above the others; Meta+Shift+Left three times moves it left; it is dragged by its title bar to the bottom left; Meta+Alt+Shift+Right twice makes it wider and Meta+Alt+Shift+Up shorter; Meta+F tiles it again](docs/images/floating.gif)

**Resizing** with Meta+Alt+Shift+arrows, in steps, across or up and down; the opposite arrow undoes the last step.

![Meta+Alt+Shift+Right twice widens the Editor in two steps; Meta+Alt+Shift+Left undoes one; Meta+Right moves the focus to the Terminal, and Meta+Alt+Shift+Down makes it taller](docs/images/resize.gif)

Or drag the edge between two windows with the mouse.

![The edge between the Editor and the windows on its right dragged to the left: the Editor narrows and the Terminal and Notes widen](docs/images/resize-drag.gif)

**Wide screens**: with a largest tiled window set (Settings, below), in px or as a share of the screen, a window opens in the middle of the screen at that width, a second widens the layout to two, and once there are enough windows they fill the screen.

![On a wide screen, the Editor opens alone in the middle at the largest width; a new window, the Terminal, widens the layout to two windows, still centred; a third, the Notes, fills the screen](docs/images/wide.gif)

**Tiling off and on**: Meta+Y gives the desktop back its own arrangement, with the windows you had snapped snapped again; Meta+Y tiles it again.

![Meta+Y untiles three windows, the Editor back in its snapped half; Meta+Y tiles them again](docs/images/toggle.gif)

## Installing

Tessellate needs Plasma 6.7 or later in a Wayland session. On an older Plasma, or in an X11 session, it doesn't start, and says why on screen. On Plasma 6.7.0 and 6.7.1, "Move the pointer to the focused window" works only while KWin's Zoom effect is enabled (it is by default). [What works on each Plasma version](docs/kde-versions.md) has the details. Turn off any other tiling script (such as Krohnkite) first.

Install it one way only. A copy from the KDE Store or from a downloaded file goes in your home folder (`~/.local/share`), and Plasma then uses it instead of the Fedora package's.

**From the KDE Store**, in System Settings → Window Management → KWin Scripts → Get New…: search for "Tessellate" and install it. For the panel applet: right-click the panel → Add or Manage Widgets… → Get New Widgets… → "Tessellate Tiling".

**On Fedora 44 and later**, from the COPR package `kwin-tessellate`, which contains the script and the applet:

```sh
sudo dnf copr enable tessellate/tessellate && sudo dnf install kwin-tessellate
```

**From a downloaded file:** download `tessellate.kwinscript`, and `tessellate-toggle.plasmoid` for the panel applet, from the [latest release](https://github.com/AndyEveritt/tessellate/releases/latest). To install the script, open System Settings → Window Management → KWin Scripts, press Install from File…, and choose `tessellate.kwinscript`. The clip under [Turning it on](#turning-it-on) shows how. To install both files from a terminal instead, run these commands in the folder you saved them to:

```sh
kpackagetool6 --type=KWin/Script --install tessellate.kwinscript
kpackagetool6 --type=Plasma/Applet --install tessellate-toggle.plasmoid
```

**A nightly build**, with the latest changes: see [Nightly builds](#nightly-builds).

**From a build:** `make package` builds the same two files in `build/` ([CONTRIBUTING.md](CONTRIBUTING.md) says how); install them as a downloaded file.

### Turning it on

Open System Settings → Window Management → KWin Scripts. Tick Tessellate and press Apply. Every desktop and screen then tiles. The first time Tessellate starts, it asks whether to take the [tiling keys](#the-tiling-keys).

![System Settings is opened from the application launcher. On its KWin Scripts page, Install from File… installs tessellate.kwinscript from the Downloads folder. Tessellate is ticked and applied, and the open windows tile, System Settings too.](docs/images/installing.gif)

If nothing tiles, log out and back in. Plasma starts every enabled script when you log in. If Tessellate still doesn't start, see [Troubleshooting](#troubleshooting).

To turn it on from a terminal instead, run this command, then log out and back in:

```sh
kwriteconfig6 --file kwinrc --group Plugins --key tessellateEnabled true
```

### Animations

Tessellate doesn't animate layout changes itself. For windows that slide smoothly to their new places, install [Geometry Change](https://github.com/peterfajdiga/kwin4_effect_geometry_change), a KWin effect by Peter Fajdiga (GPL-3.0) on the KDE Store: System Settings → Window Management → Desktop Effects → Get New… → "Geometry Change", then tick it in the list and Apply. It follows Plasma's animation speed. Don't run another effect that animates window geometry with it: both would move the same windows at once.

### The minimise animation

We recommend turning off Plasma's minimise animation. Tessellate hides a stack's other tabs, and monocle's other windows, by minimising them, so with the animation on, every tab switch plays it: the tab you leave squashes down into the task manager as the next one shows. To turn it off, open System Settings → Appearance & Style → Animations, set Window minimize to None, and Apply.

![System Settings' Animations page, with Window minimize set to None](docs/images/minimise-animation.png)

To do this from a terminal instead, run these commands, then log out and back in:

```sh
kwriteconfig6 --file kwinrc --group Plugins --key squashEnabled false
kwriteconfig6 --file kwinrc --group Plugins --key magiclampEnabled false
```

Minimising a window yourself then hides it at once, everywhere, not only with Tessellate.

### The tiling keys

Plasma already uses Meta+arrows (quick tiling), Meta+Shift+arrows (window to another screen), Meta+Ctrl+Shift+arrows (window to another desktop) and Meta+Ctrl+arrows (switch desktop), so Tessellate doesn't take them unasked. The first time it starts, it opens a "Tiling Keys" dialog listing each key, what it does now and what it will do. Press **Apply** to give those keys to Tessellate, **Not Now** to be asked at the next start, or **Don't Ask Again**.

![The Tiling Keys dialog: each key, what it does in Plasma now, and what it will do](docs/images/tiling-keys.png)

With the tiling keys applied, whenever Tessellate has nothing to do (tiling is off, or the window isn't tiled) the keys still do what Plasma's did: quick tile, move to the next screen or desktop. Meta+Ctrl+arrows always switch desktop as Plasma's did; Tessellate needs them only so that dynamic desktops can add a desktop when you go past the last one.

**If you applied the tiling keys in Tessellate 1.1.1 or earlier**, Meta+Ctrl+arrows are still Plasma's. To give them to Tessellate too, run **Apply Tiling Keys…** again: it changes only those keys, and Restore Plasma Shortcuts still puts everything back.

To undo it, run **Restore Plasma Shortcuts**: from the applet's popup, or from KRunner (type "Restore Plasma"). Every shortcut it changed goes back as it was, keeping any change you made since. To see the dialog again, use the applet's **Apply Tiling Keys…**, or type "Apply Tiling Keys" in KRunner.

### The panel applet

To add it: right-click the panel → Add or Manage Widgets…, then drag "Tessellate Tiling" onto the panel.

![The applet's popup](docs/images/applet-popup.png)

A click on the applet's icon toggles tiling, as Meta+Y does: on the active window's desktop and screen. Right-click it → Tiling Options… opens the popup above, which you can also give a key under the applet's Configure Tessellate Tiling… → Keyboard Shortcuts.

![A click on the applet's icon in the panel turns tiling off, another turns it on again](docs/images/applet.gif)

### Troubleshooting

While Tessellate isn't running, the applet's icon shows outlined tiles. To see what happened, run `journalctl --user -b -g Tessellate` in a terminal. It lists `Tessellate started` and `Tessellate stopped` for each time Tessellate started and stopped since the computer started. If Tessellate refused to start, it lists `Tessellate not started:` and the reason.

If Tessellate doesn't start, try these steps:

1. Log out and back in, or restart the computer. Plasma starts every enabled script when you log in. Ticking Tessellate in System Settings starts it straight away only when KWin is working normally.
2. Check that the session is Wayland. `echo $XDG_SESSION_TYPE` should print `wayland`. Check that Plasma is 6.7 or later, in System Settings → About this System.
3. Check that Tessellate is installed only once. `kpackagetool6 --type=KWin/Script --list | grep -i tessellate` shows a copy in your home folder, from the KDE Store or a downloaded file. `ls /usr/share/kwin/scripts/` shows a copy from a distro package as `tessellate`. If you have both, remove one.
4. Check that Tessellate is enabled. `kreadconfig6 --file kwinrc --group Plugins --key tessellateEnabled` should print `true`.

If Tessellate still doesn't start after you log in again, please [report a bug](#reporting-bugs). Attach the output of these commands:

```sh
journalctl --user -b | grep -iE 'kwin|tessellate'
busctl --user status org.kde.KWin
```

### Nightly builds

Nightly builds have Tessellate's latest changes, built automatically each night something changed. Nobody has tried them by hand: expect bugs, and please [report them](#reporting-bugs). Install one way only, as for a release:

- **Downloaded files:** `tessellate.kwinscript` and `tessellate-toggle.plasmoid` from the [nightly pre-release](https://github.com/AndyEveritt/tessellate/releases/tag/nightly), installed as a downloaded file (above).
- **Fedora (COPR):** `sudo dnf copr enable tessellate/tessellate-nightly && sudo dnf install kwin-tessellate`, in place of the `tessellate` project. `sudo dnf upgrade` takes each new nightly.

To go back to releases: remove the downloaded files ([Uninstalling](#uninstalling), step 4) and install a release's; on Fedora, `sudo dnf copr disable tessellate/tessellate-nightly`, enable `tessellate/tessellate`, and `sudo dnf distro-sync kwin-tessellate`.

## Updating

- **KDE Store:** System Settings → Window Management → KWin Scripts → Get New… offers an Update for Tessellate; for the applet, Add or Manage Widgets… → Get New Widgets….
- **Fedora (COPR):** `sudo dnf upgrade`.
- **Downloaded file:** the same commands as installing, with `--upgrade`:

  ```sh
  kpackagetool6 --type=KWin/Script --upgrade tessellate.kwinscript
  kpackagetool6 --type=Plasma/Applet --upgrade tessellate-toggle.plasmoid
  ```

- **From a build:** after `make package`, run `python3 tools/kwinscript.py load --upgrade` in the repository, in a terminal of your Plasma session. It upgrades the installed script and applet to the build, and also loads the build into the running session, so you don't have to log out to use it. It upgrades only copies you installed with kpackagetool6 or Install from File…, and prints the command to install any that isn't installed.

Apart from `load --upgrade`, an update takes effect when you next log in: KWin keeps running the version it started with, even if you turn Tessellate off and on. For the applet, restarting Plasma's shell is enough: `systemctl --user restart plasma-plasmashell`. Settings, layouts and keys are kept. If an update adds [tiling keys](#the-tiling-keys), they stay Plasma's until you run Apply Tiling Keys… again.

## Shortcuts

Rebind any of them under System Settings → Shortcuts → KWin, where they are listed as "Tessellate: …".

| Keys | Action |
| --- | --- |
| Meta+Y | Toggle tiling on this desktop (this screen) |
| Meta+arrows \* | Focus the window in that direction, or on the next screen |
| Meta+Shift+arrows \* | Move the window or selection within its screen; a floating window is nudged |
| Meta+Ctrl+Alt+arrows | Move the window or selection to the screen in that direction |
| Meta+Ctrl+Shift+arrows \* | Move the window or selection to the desktop in that direction, and go there |
| Meta+Ctrl+arrows \* | Switch to the desktop in that direction |
| Meta+Alt+Shift+arrows | Resize the window or selection (a floating window too) |
| Meta+Ctrl+Alt+Shift+arrows | Swap the window or selection with the window in that direction |
| Meta+Ctrl+Shift+keypad arrows | Swap the current desktop with the desktop in that direction |
| Meta+U / Meta+Shift+U | Select more / less of the layout |
| Meta+S | Stack or unstack the window or selection |
| Meta+/ / Meta+Shift+/ | Next / previous tab, or window in monocle |
| Meta+M | Toggle monocle on this screen |
| Meta+F | Float or tile the window or selection |
| Meta+O / Meta+Shift+O | Rotate the group a quarter turn clockwise / counterclockwise, as a picture turns: windows side by side end up one above the other, and the left one on top clockwise, at the bottom counterclockwise |

\* Only with the [tiling keys](#the-tiling-keys) applied. Until then these actions have no key (Meta+Ctrl+arrows switch desktop anyway: they are Plasma's); you can give them your own.

Two more actions have no key: "Apply Tiling Keys…" and "Restore Plasma Shortcuts" (KRunner runs them by name).

## Settings

System Settings → Window Management → KWin Scripts → Tessellate → Configure. The page comes with the installed package: a build loaded for testing with `tools/kwinscript.py load` has none, so set its settings from a terminal (below). Changes apply at once, without a restart; gap and highlight are also in the applet's popup.

![Tessellate's settings page](docs/images/settings.png)

| Setting | Key | Default |
| --- | --- | --- |
| Gap between windows and at the screen's edges, 0 to 64 px | `gap` | 8 |
| Keyboard resize step, 8 to 400 px | `keyboardResizeStep` | 48 |
| Smallest tiled window, each way 100 to 2000 px or 5 to 100% of the screen, with its unit beside it; a percentage is of the screen less its panels, as a window's share with its gap (at least 25% wide, resizing stops at a quarter of the screen) | `minimumWindowWidth`, `minimumWindowHeight`; `minimumWindowWidthUnit`, `minimumWindowHeightUnit` (`Pixels`, `Percent`); `minimumWindowWidthPercent`, `minimumWindowHeightPercent` | 360, 240; `Pixels`; 25, 25 |
| Largest tiled window, a checkbox and a size each way, 100 to 16384 px or 5 to 100% of the screen (never less than the smallest), off by default: for wide screens, the layout takes at most this much room per window, centred: one window is this size, two side by side twice as wide, and enough of them fill the screen; monocle shows its window at this size, and a maximised window still fills the screen. Resizing with the keyboard or by dragging the edge between two windows still works, and can make a window larger than this; the layout's outer edges stay where they are. A percentage is of the screen less its panels, as a window's share with its gap: at most 50% wide, two windows fill the screen, on each screen alike | `limitWindowWidth`, `limitWindowHeight`; `maxWindowWidth`, `maxWindowHeight`; `maxWindowWidthUnit`, `maxWindowHeightUnit` (`Pixels`, `Percent`); `maxWindowWidthPercent`, `maxWindowHeightPercent` | `false`, `false`; 1600, 1200; `Pixels`; 50, 100 |
| New windows join the active stack | `joinActiveStack` | `true` |
| Moving a window past the layout's edge moves it to the next screen | `moveCrossesScreens` | `false` |
| Going past the edge of the desktop grid adds new desktops; empty ones are removed: Meta+Ctrl+Shift+arrows with no desktop that way add a column or row of desktops on that side, and the window goes to the new one. Meta+Ctrl+arrows, once they are [tiling keys](#the-tiling-keys), do the same without a window, if the column or row you leave holds a window and Plasma's Navigation wraps around is off (System Settings → Virtual Desktops). Touchpad swipes, Meta+Alt+scroll and the pager add nothing. The other desktops keep their places. A column or row at the edge of the grid is removed again once each of its desktops is empty and not shown on any screen, if Tessellate added it or it held a window since Tessellate started (so desktops that wait for their windows after a login stay). A window counts wherever it is: minimised, floating or on another activity. Swap Desktop never adds desktops, but an empty desktop it moves to the edge of the grid can be removed there. Added or removed on the left or at the top, every desktop's number changes, so "Switch to Desktop 1" then goes to another desktop. Nothing is added or removed while the grid's last row is short, and nothing is added past KWin's 25 desktops | `dynamicDesktops` | `false` |
| Move the pointer to the focused window: after Tessellate's keys focus another window or move the focused one, after any desktop switch, and when focus goes to a window on another screen (Alt+Tab, Switch to Screen, a new window), the pointer goes to its centre, unless it is over it already; with no window to focus there, to the screen's centre, unless it is on that screen already (a click never moves it) | `pointerFollowsFocus` | `false` |
| Hide the title bars of tiled windows (floating windows, and windows on desktops with tiling off, keep theirs; Meta+drag still moves a window, and the border shows the active one) | `hideTitleBars` | `false` |
| Highlight: border round the active window, dim the other windows (KWin's Dim Inactive effect, which dims every desktop), both, or none | `highlight`: `Border`, `DimInactive`, `Both`, `Off` | `Border` |
| Border width, 1 to 16 px (the selection's is twice it) | `borderWidth` | 3 |
| Border colour: the accent colour, or your own | `useAccentColor`; `borderColor` (`#rrggbb`) | `true`; `#3daee9` |
| Corner radius: match the windows, or 0 to 32 px | `matchWindowCorners`; `borderRadius` | `true`; 8 |
| Windows that default to floating (Meta+F tiles one): window classes, such as `org.kde.kcalc` (Window Rules → Detect Window Properties shows a window's), one per line or comma-separated | `floatingClasses` | none |
| Log every layout change, for bug reports | `debug` | `false` |

The settings are kept in `~/.config/kwinrc`, group `[Script-tessellate]`. You can also change them from a terminal, and Tessellate applies them within a second; `--delete` instead of a value restores the default:

```sh
kwriteconfig6 --file kwinrc --group Script-tessellate --key gap 12
```

## Known limits

The main ones; [docs/known-issues.md](docs/known-issues.md) has the full list, with workarounds.

- Hidden tabs and monocle's other windows are minimised: the task manager shows them as minimised, and Plasma's minimise animation plays when you switch tabs, unless you [turn it off](#the-minimise-animation).
- With several screens, a click on the applet toggles tiling on the active window's screen, which may not be the panel's.
- Escape doesn't end a selection, and there is no hold-to-swap mode: a script can't take Escape or see a key being released.
- The tiling keys' dialog works with the mouse only.
- Windows on a desktop you aren't looking at when Tessellate stops may keep their tile's size.
- With title bars hidden, an app restored at login can come back without its title bar. If Tessellate hid that app's title bars last (not you), it gives the title bar back as the window floats or as tiling, the setting or Tessellate goes off. Otherwise, or if Tessellate gives back one you hid (an app with windows of both kinds), Alt+F3 → More Actions → No Titlebar and Frame toggles it.
- Stacks of floating windows aren't supported yet.
- No translations yet.

## Uninstalling

1. If you applied the tiling keys, run **Restore Plasma Shortcuts** first (applet popup, or KRunner: "Restore Plasma"). The action goes with Tessellate.
2. Untick Tessellate under System Settings → Window Management → KWin Scripts and Apply. Every window is untiled and stays on screen, and each desktop gets back the custom-tile layout it had. Wait a few seconds before you log out, so KWin saves those layouts.
3. Remove the applet from your panel: right-click it → Remove.
4. Remove the packages, the way you installed them:
   - KDE Store: the trash icon next to Tessellate under KWin Scripts, and next to Tessellate Tiling in Add or Manage Widgets….
   - Fedora (COPR): `sudo dnf remove kwin-tessellate`.
   - Downloaded file or build:

     ```sh
     kpackagetool6 --type=KWin/Script --remove tessellate
     kpackagetool6 --type=Plasma/Applet --remove org.tessellate.toggle
     ```
5. Earlier versions of Tessellate came with an animation effect of their own, Tessellate Animations. If it is still installed, remove it under Desktop Effects, or with `kpackagetool6 --type=KWin/Effect --remove tessellate-anim`.

What Tessellate remembers stays behind; to remove it too, delete the files [below](#what-tessellate-remembers).

## What Tessellate remembers

- `~/.local/state/tessellate/state.ini`: each desktop's arrangement of windows, where tiling is off and where monocle is on, the custom-tile layouts Tessellate puts back when it stops, and which apps' title bars it hid last.
- `~/.config/tessellaterc`: whether you answered the tiling keys' dialog, and, while they are applied, the shortcuts they replaced, for Restore Plasma Shortcuts.
- `~/.config/kwinrc`, group `[Script-tessellate]`: the settings.

To make Tessellate forget its layouts, turn it off (untick it and Apply), delete `~/.local/state/tessellate/`, and turn it on again. Delete it only while Tessellate is off: it holds the layouts Tessellate gives back as it stops.

## Reporting bugs

Open an issue at <https://github.com/AndyEveritt/tessellate/issues>, first checking [docs/known-issues.md](docs/known-issues.md). Please include:

1. What you did, what you expected and what happened; a screenshot or a short recording for anything visual.
2. Your Plasma version (System Settings → About this System) and how you installed Tessellate.
3. A log with debugging on. Tick "Log every layout change" on the settings page (or run `kwriteconfig6 --file kwinrc --group Script-tessellate --key debug true`), do it again, then attach the output of:

   ```sh
   journalctl --user -b -g Tessellate
   ```

   Turn debugging off again afterwards: it logs every change.

## Supporting Tessellate

Tessellate is free and always will be. If it saves you time, you can [sponsor its development on GitHub](https://github.com/sponsors/AndyEveritt). Sponsorship pays for the time to fix bugs, keep up with new Plasma releases and answer issues. A star or a good bug report helps too.

## Licence

GPL-2.0-or-later. See [LICENSES/GPL-2.0-or-later.txt](LICENSES/GPL-2.0-or-later.txt).

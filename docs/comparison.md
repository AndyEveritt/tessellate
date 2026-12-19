<!--
SPDX-FileCopyrightText: 2026 Tessellate contributors
SPDX-License-Identifier: GPL-2.0-or-later
-->

# How Tessellate compares

This page sets Tessellate beside the other ways to tile windows on Linux, to help you choose. It is accurate for the versions below as of December 2026, from each project's documentation, settings and shortcuts; they change, so check their pages too. Corrections are welcome as [issues](https://github.com/AndyEveritt/tessellate/issues).

## In short

- **Tessellate**: one layout per desktop and screen that you shape yourself with keys and drag and drop, with tabbed stacks, monocle and group selection, in Plasma's look.
- **[Polonium](https://github.com/zeroxoneafour/polonium)**: pick a ready-made layout (binary tree, master and stack, three columns and more) per desktop and screen, with many options for each.
- **[Krohnkite](https://codeberg.org/anametologin/Krohnkite)**: dwm-style automatic layouts, a dozen of them, with the most settings of any KWin tiler.
- **[Karousel](https://github.com/peterfajdiga/karousel)**: scrollable tiling: windows sit in columns on an endless strip that you scroll through, as in niri or PaperWM.
- **KWin's own tiling**: no automatic tiling, but you can snap windows to halves and quarters, and drop them into tiles you draw with Meta+T.
- **Another desktop or window manager** (COSMIC, Hyprland, Sway, i3, niri): tiling is built in, but you leave Plasma behind.

## Tiling scripts for Plasma

Each of these is a KWin script: you install it in System Settings → Window Management → KWin Scripts, and it runs inside your normal Plasma session. Run only one at a time.

| | Tessellate | Polonium | Krohnkite | Karousel |
| --- | --- | --- | --- | --- |
| Version compared | master | 1.2.2 (October 2026) | 0.9.11.1 (November 2026) | 0.18 (October 2026) |
| Plasma | 6.7 and later, Wayland only | 6.4 and later, Wayland only | 6 | 6 |
| How it tiles | A new window splits the active one along its longer side; you reshape the tree from there | One of six layout engines per desktop and screen decides where windows go | One of twelve dwm-style layouts per screen (by desktop and activity too, if you choose); a key cycles through them | Windows in columns on a strip wider than the screen, scrolled to keep the focused one in view |
| Layouts | One free-form tree: rows and columns, nested to any depth | Binary tree (shallow, dwindle, spiral), half, three columns, pillars, pager, and KWin's manual tiles | Tile (master and stack), monocle, three columns, spiral, quarter, stacked, columns, spread, stair, binary tree, cascade, floating | Scrolling columns |
| Uses KWin's own tiles (Meta+T editor, dragging the edge between windows) | Yes | Yes | No: it places windows itself | No: it places windows itself |
| Tabs | Stacks with a tab bar: click, scroll, middle-click to close, drag a tab out | No | No | A column can be stacked, showing only its active window |
| Monocle (one window fills the screen) | Meta+M, the layout comes back after | The pager layout: the active window is large, the others are slivers | Monocle layout | No; columns can be made as wide as the screen |
| Wide screens | A largest window size (a setting, in px or a percentage of the screen): one window is at most that size, centred, two side by side twice as wide, and enough of them fill the screen | The three columns layout | The three columns layout | Columns of their own widths on a scrolling strip |
| Rearranging with keys | Move into and out of groups, swap, rotate a group, move to another screen or desktop; swap the current desktop with the one next to it in the grid | Move by direction, swap, rotate the whole layout | Move, swap, rotate, set as master | Move windows into and out of columns, move columns, move columns to other desktops |
| Acting on a group of windows | Select a group (Meta+U) to move, stack, float, resize, rotate or send it elsewhere | No | No | Move a column, or a column and every one after it |
| Rearranging with the mouse | Drag a window by its title bar: the others make room as you go, Escape cancels | Drag a window by its title bar; a setting picks whether it then tiles, retiles or floats | Drag a window by its title bar, with an optional preview | Dragging floats the window |
| Resizing | Keys, or drag the edge between windows | Keys, or the Meta+T editor | Keys, or drag a window's edge | Column width and window height with keys, preset widths |
| Floating windows | Meta+F; dialogs and fixed-size windows float by default; float apps by class; move and resize with keys | Toggle per window; float by class or title, with regular expressions | Toggle per window or all; float by class, title or role; float size and placement options | Toggle per window; window rules |
| Adding desktops as you need them | An option: moving a window or switching desktop past the edge of the desktop grid adds a column or row of desktops there, and empty ones at the edge are removed again | Not documented | Not documented | Not documented |
| Several screens | Yes; focus and windows cross screens | Yes | Yes; windows that don't fit can overflow to another screen or desktop | No: one screen at a time |
| Focus highlight | Its own border, in your accent colour with Breeze's corners, or dim the other windows, or both | No | No | Off-screen windows can be dimmed |
| Hiding title bars | Yes, for tiled windows (tabs included); each gets its title bar back as it floats, when tiling goes off and when Tessellate stops | Yes, by tiled, active or floating windows | Yes, for tiled windows | No |
| Mouse follows focus | Yes, after its keys focus or move a window, after a desktop switch, and when focus goes to another screen, unless the pointer is already over the window | Yes | Yes | Yes |
| Layouts kept across logins | Yes, with stacks and sizes, per desktop and screen | With its D-Bus saver, an option | Not documented | Not documented |
| Panel applet | Yes: shows and toggles tiling, quick settings, every shortcut with its key | No | No | No |
| Other on-screen UI | Messages on Plasma's on-screen display | A settings popup per desktop and screen (Meta+\\) | A layout chooser and notifications | Notifications |
| Default keys | Meta+arrows for focus and moving, once you agree to take them from Plasma; Restore puts Plasma's back | Meta+H/J/K/L | Meta+H/J/K/L; Meta+T, Meta+M and others pick a layout, taking some of Plasma's | Meta+W/A/S/D, some clash with Plasma's |
| Animations | With the Geometry Change effect | With the Geometry Change effect | With the Geometry Change effect | With the Geometry Change effect |
| Settings page | Yes; changes apply at once | Yes | Yes; changes need a KWin reconfigure | Yes |

[Bismuth](https://github.com/Bismuth-Forge/bismuth), once the best-known KWin tiler, runs on Plasma 5 only and was archived in 2024; Krohnkite and Polonium are its successors on Plasma 6.

### What Tessellate does that the others don't

- Tabbed stacks with a full tab bar in your colour scheme.
- Selecting a group of windows and moving, stacking, floating, rotating or sending it to another screen or desktop as one.
- Drag and drop that makes room for the window as you drag, and Escape to cancel.
- A panel applet, and messages on Plasma's own on-screen display.
- Its own focus border, matching your accent colour and Breeze's corners.
- Asking before it takes Plasma's keys, and keeping Plasma's quick tiling on those keys wherever Tessellate isn't tiling.
- Putting back your own Meta+T tile layouts when it stops.
- Adding desktops as you move windows or switch past the last one, and removing them once empty, an option.

### What the others do that Tessellate doesn't

- A choice of ready-made layouts, switched with a key: Polonium and Krohnkite.
- Scrollable tiling, for ultrawide screens or many windows: Karousel.
- Floating windows by title, or with regular expressions: Polonium and Krohnkite.
- Plasma before 6.7: Polonium from 6.4, Krohnkite and Karousel on any Plasma 6.

### KWin's own tiling

Plasma tiles without any script. Meta+arrows snap the active window to a half or quarter of the screen (quick tiling). Meta+T opens an editor where you divide each screen into tiles; hold Shift while dragging a window to drop it into one, and drag the edge between two tiled windows to resize both. Nothing is automatic: each window has to be placed by hand. Tessellate and Polonium build on these tiles, so the editor and edge dragging keep working with them.

## Other desktops and window managers

These aren't Plasma add-ons: each is a whole desktop, or a compositor or window manager you run instead of KWin. You can still run KDE's apps in them, but you give up Plasma's panel, System Settings, KWin's effects and the rest of the Plasma desktop, or have to set up replacements yourself.

| | Tessellate on Plasma | COSMIC | Hyprland | Sway | i3 | niri |
| --- | --- | --- | --- | --- | --- | --- |
| What it is | A KWin script for the Plasma desktop | A full desktop from System76 | A Wayland compositor | A Wayland compositor | An X11 window manager | A Wayland compositor |
| Display server | Wayland | Wayland | Wayland | Wayland | X11 | Wayland |
| How it tiles | Automatic: a new window splits the active one | Automatic, turned on per workspace: a new window splits the active one | Automatic, with the dwindle or master layout; plugins add others | By hand: you choose where the next window splits | By hand, as Sway | Scrollable columns |
| Tabs | Stacks | Stacks | Groups, with a tab bar | Tabbed and stacked containers | Tabbed and stacked containers | Tabbed columns |
| Floating windows | Yes | Yes | Yes | Yes, and a scratchpad | Yes, and a scratchpad | Yes |
| Workspaces added as you need them | An option: moving a window or switching past the edge of the desktop grid adds desktops, and empty ones at the edge are removed | Yes, and empty ones are removed | Yes, and empty ones are removed | Yes, and empty ones are removed | Yes, and empty ones are removed | Yes, always one empty at the end |
| Drag and drop to rearrange | Yes, with a preview | Yes, with a preview | Yes | Yes | Yes | Yes |
| Animations | With the Geometry Change effect | Yes | Yes, highly configurable | No | No | Yes |
| Configured with | System Settings and a panel applet | Its settings app | A text file | A text file | A text file | A text file |
| Panel, launcher, settings, notifications | Plasma's | Its own | Bring your own (Waybar, a launcher, a notification daemon) | swaybar; the rest bring your own | i3bar; the rest bring your own | Bring your own |

- **COSMIC** is the closest to Tessellate: its tiling has the same model of a tree that new windows split, with stacks and floating windows, and many of the same keys. Choose it if you want that tiling in a desktop designed around it. Choose Tessellate if you want that way of tiling and to keep Plasma: its apps, settings, effects and panel.
- **Hyprland** suits people who want automatic tiling with eye candy and a desktop built from a configuration file.
- **Sway** and **i3** are the classic tiling window managers, i3 on X11 and Sway its Wayland counterpart, with the same configuration. Their tiling is manual (you choose each split) and they have no animations; they are fast and very scriptable.
- **niri** is a scrollable-tiling compositor; Karousel brings the same idea to Plasma.

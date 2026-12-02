<!--
SPDX-FileCopyrightText: 2026 Tessellate contributors
SPDX-License-Identifier: GPL-2.0-or-later
-->

# Phase 2 manual testing: core tiling

What to try on a real Plasma 6.8 desktop at tag `Phase2`. Phase 2 is the
daily-drivable core: tiling on by default, keyboard actions, floating rules,
parking, gaps and the focus border. Everything here passes the headless
tests; this list covers how it behaves and feels on real hardware, with real
apps and your own monitors. Plan for about 30 minutes. One `unload` undoes
everything.

## Set up

1. Disable any other tiling script (Krohnkite, Polonium, Bismuth): System
   Settings → Window Management → KWin Scripts → untick → Apply.
2. In the devcontainer: `git checkout Phase2 && make package`.
3. On the host, in a terminal inside your Plasma session, from the repo:
   `python3 tools/kwinscript.py load`. It reports that Tessellate started.
4. Bind the actions that have no default key, in System Settings →
   Shortcuts → KWin (search "Tessellate"). Suggested, replacing Plasma's
   own binding when asked (Tessellate falls back to it where it applies):
   - Tessellate Focus Left/Right/Up/Down: Meta+arrows
   - Tessellate Move Left/Right/Up/Down: Meta+Shift+arrows
   - Tessellate Move to Desktop Left/Right/Up/Down: Meta+Ctrl+Shift+arrows
   - Tessellate Toggle Float: any free key (for example Meta+G)

Keys bound by default: Meta+Y, Meta+O, Meta+U, Meta+Shift+U,
Meta+Ctrl+Alt+arrows, Meta+Alt+Shift+arrows, Meta+S, Meta+/, Meta+?, Meta+M.

## Checklist

Tick each, or note what happened.

### Tiling

- [ ] Existing windows tile on load, on every desktop and screen.
- [ ] Each new window splits the focused one along its longer side.
- [ ] Gaps are an even 8 px between windows and at screen edges.
- [ ] The focused tiled window has a thin accent border in the gap; it
      follows focus and disappears for floating and fullscreen windows.
- [ ] Closing a window collapses its group; neighbours take the space.
- [ ] Dialogs (Save As, Preferences), fixed-size windows and windows on all
      desktops float above the tiles.
- [ ] Dragging the edge between two windows resizes them; the size sticks.
- [ ] Dragging a window by its title bar and releasing puts it back in its
      slot (rearranging by drag comes in Phase 3).

### Maximise, fullscreen, minimise

- [ ] Maximise and restore a tiled window: it returns to its slot.
- [ ] Fullscreen and exit (F11, a video): same.
- [ ] Minimise: the others fill its space; restoring brings it back in place.
- [ ] Opening a new window while one is maximised un-maximises it (as COSMIC).

### Keyboard: focus

- [ ] Meta+arrows move focus between windows and across monitors.
- [ ] Focus onto a monitor with no windows works, wherever the pointer is.
- [ ] Focus never steps between a stack's tabs (Meta+/ and Meta+? do that). (D10)
- [ ] With a group selected (Meta+U) and no window beyond it, Meta+arrow
      narrows to the window at that edge: `row[a, b]` selected + Right
      focuses b. (D11)

### Keyboard: move

- [ ] Meta+Shift+arrows move a window within the layout and never to another
      monitor. (D8)
- [ ] At the edge of a row of three or more, Meta+Shift+arrow groups the
      others: `row[a, b, c*]` + Right gives `row[row[a, b], c*]`, and c grows
      to half the screen (changed after your Phase 2 feedback); pressing it
      again does nothing. Same for columns and
      the other directions. (D8)
- [ ] Meta+Ctrl+Alt+arrows send a window to the monitor in that direction,
      including from the offset parts of your laptop and portrait screens.
- [ ] Repeated or held presses, and slow apps (browsers), still land on the
      right monitor; nothing is pushed onto another monitor. (fixed: stale
      screen and late-report bugs)
- [ ] Meta+Ctrl+Shift+arrows move a window to the neighbouring desktop and
      switch to it.

### Keyboard: selection, layout, floating

- [ ] Meta+U grows the selection (thicker border, light tint); Meta+Shift+U
      shrinks it.
- [ ] A selected group moved with Meta+Ctrl+Alt+arrow or to another desktop
      keeps its layout and stays selected. (D9)
- [ ] Meta+O flips the focused window's group.
- [ ] Meta+Alt+Shift+arrows resize the focused window or selection in 48 px
      steps; holding repeats.
- [ ] Toggle Float floats a tiled window (back to its previous size) and
      tiles it again.
- [ ] On a floating window: Meta+Shift+arrows nudge it 48 px, staying on its
      monitor; Meta+Alt+Shift+Right/Down always grow it and Left/Up always
      shrink it from the right/bottom edge, never below 360×240. (D12)
- [ ] Meta+Y turns tiling off on this desktop of this monitor (your own
      custom-tile layout comes back) and on again.

### Monitors and desktops

- [ ] Each monitor and virtual desktop keeps its own layout.
- [ ] Changing a monitor's scale in Display Settings keeps the layout.

### Unload

- [ ] `python3 tools/kwinscript.py unload`: every window stays on screen and
      untiled; your own Meta+T layout and padding come back.

## Known gaps (not bugs at this tag)

- Meta+S, Meta+/ and Meta+M (stacks, monocle) change the layout, but every
  member stays visible: hiding inactive members is Phase 4. Apps that raise
  their own windows (Chromium-based X11 apps such as Vivaldi) can bring the
  wrong window to the front in monocle until then. Check whether your
  Vivaldi runs under Xwayland (KWin's debug console, `qdbus6
  org.kde.KWin /KWin showDebugConsole`); `--ozone-platform=wayland` makes
  it much rarer.
- Esc doesn't clear a selection (a script can only take Esc globally).
- Swap mode (Meta+X) is Phase 5.
- After `unload`, a window tiled on a desktop you weren't viewing may keep
  its tile size.

## Reporting

Note what you did and what happened, with:

```sh
journalctl --user -b -g Tessellate
journalctl --user -b -u plasma-kwin_wayland --since "10 min ago" | tail -100
```

and a screenshot for anything visual. Open questions waiting for you are in
[docs/questions.md](../questions.md).

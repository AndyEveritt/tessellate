<!--
SPDX-FileCopyrightText: 2026 Tessellate contributors
SPDX-License-Identifier: GPL-2.0-or-later
-->

# Phase 5 manual testing: visual polish

What to try on a real Plasma 6.8 desktop at tag `Phase5`. Phase 5 adds
layout animations, Plasma OSD messages, swap with a neighbour, highlight
modes and a theme-compliance pass. Everything here passes the headless tests;
this list is for how it looks and feels with a real GPU. Plan for about 30
minutes. Earlier checklists still apply.

## Set up

1. Disable any other tiling script.
2. In the devcontainer: `git checkout Phase5 && make package` (it now builds
   two packages: the script and the `tessellate-anim` effect).
3. On the host, in your Plasma session, from the repo:
   `python3 tools/kwinscript.py load` (it loads the effect too).

The guided checks:

```sh
python3 test/hw-check/run.py --only ui-animations,ui-osd,ui-highlight-modes,ui-focus-frame,ui-tab-bar
```

## Settings (until Phase 6's settings page)

All in kwinrc, group `Script-tessellate`, read when Tessellate starts. Set
one, then run `load` again:

```sh
kwriteconfig6 --file kwinrc --group Script-tessellate --key highlight DimInactive
python3 tools/kwinscript.py load
```

| Key | Values | Default |
| --- | --- | --- |
| `highlight` | `Border`, `DimInactive`, `Both`, `Off` | `Border` |
| `borderWidth` | 1–16 (px) | 3 |
| `gap` | px, at least the border width + 2 | 8 |
| `animations` | `true`, `false` | `true` |

To reset: `kwriteconfig6 --file kwinrc --group Script-tessellate --key highlight --delete`
(likewise for the others).

## Checklist

### Animations

- [ ] Layout changes glide instead of snapping: a new window splitting
      another, closing one, Meta+O, keyboard resize, moving with
      Meta+Shift+arrows, a drop after dragging.
- [ ] Smooth on your GPU, also with six or more windows on a screen.
- [ ] The animation speed setting (System Settings → General Behaviour) is
      respected, including "Instant".
- [ ] Nothing animates while you drag a window or an edge; maximise,
      minimise and fullscreen look exactly as without Tessellate.
- [ ] `animations=false` turns them off.
- [ ] Known: the focus border jumps to the final position while windows
      glide. Note if it looks bad.

### OSD messages

- [ ] Meta+Y shows "Tiling on" / "Tiling off" in Plasma's usual OSD.
- [ ] Meta+M shows "Monocle 1 of n"; cycling updates it; turning it off
      shows "Monocle off".
- [ ] Meta+U / Meta+Shift+U show "n windows selected".
- [ ] They look like the volume/brightness OSD and don't appear for other
      actions.

### Swap

- [ ] Meta+Ctrl+Alt+Shift+arrows swap the focused window (or a selected
      group, or a whole stack) with its neighbour; both keep their tile
      sizes; focus stays with what you moved. (D14; see Q5 in the questions
      file for the keys.)
- [ ] Pressing it twice walks a window along a row.
- [ ] Nothing happens at the edge, in monocle, or on a floating window.

### Highlight modes

- [ ] `Border` (default): the accent frame as before.
- [ ] `DimInactive`: no frame; inactive windows dim (KWin's Dim Inactive
      effect, whose strength you set in System Settings → Desktop Effects).
      Tessellate's selection highlight and the active stack's tab bar are
      not dimmed.
- [ ] `Both`: frame and dimming.
- [ ] `Off`: no frame (the selection highlight still shows).
- [ ] Unloading Tessellate leaves Dim Inactive as you had it before.
- [ ] `borderWidth` changes the frame thickness, and the gap grows if needed.

### Theme

- [ ] Light, dark and a high-contrast colour scheme: frames, tab bar and
      ghost use the scheme's colours and your accent colour.
- [ ] Right-to-left layout (e.g. run an RTL language, or skip): tabs and the
      ghost mirror.
- [ ] Sharp at each of your monitors' scales.

## Known gaps (not bugs at this tag)

- The focus border doesn't animate with the window.
- With Dim Inactive's own "dim keep-above windows" option on, the active
  stack's tab bar dims too.
- Swap works within one screen and moves whole stacks, not single tabs.
- Strings use the `tessellate` translation domain; no translations yet.

## Reporting

As before: what you did, what happened, `journalctl --user -b -g
Tessellate`, screenshots or a short recording. Open questions are in
[docs/questions.md](../questions.md).

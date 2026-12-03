<!--
SPDX-FileCopyrightText: 2026 Tessellate contributors
SPDX-License-Identifier: GPL-2.0-or-later
-->

# Phase 3 manual testing: the mouse

What to try on a real Plasma 6.8 desktop at tag `Phase3`. Phase 3 adds rearranging tiled windows by dragging them, and resizing that behaves like COSMIC. Everything here passes the headless tests (real pointer drags in KWin); this list covers how it looks and feels with a real GPU, real apps and your monitors. Plan for about 20 minutes. Phase 2's checklist ([phase-2.md](phase-2.md)) still applies.

## Set up

1. Disable any other tiling script (Krohnkite etc.).
2. In the devcontainer: `git checkout Phase3 && make package`.
3. On the host, in your Plasma session, from the repo: `python3 tools/kwinscript.py load`.

The guided check covers the drag part with its own test windows:

```sh
python3 test/hw-check/run.py --only ui-drag,ui-focus-frame
```

(`ui-focus-frame` is the Phase 2 border and selection highlight, not yet checked on real hardware.)

## Checklist

### Dragging to rearrange (no modifier key)

- [ ] Drag a tiled window by its title bar: it keeps its tile's size as it leaves it, the other windows make room where it will land and it takes that place's size, following the pointer smoothly, with no flicker and no outline.
- [ ] Over the middle third of another window the dragged window takes that window's size, less a tab bar: releasing stacks them (all members stay visible until Phase 4).
- [ ] Nearer an edge of another window that window makes room on that side and the dragged window takes the space's size: releasing splits it on that side.
- [ ] Just inside the edge of a group (a row or column of windows), releasing inserts the window into the group (this is how you get three or more side by side), or across the group's direction wraps the whole group.
- [ ] Over another monitor the space opens there; releasing moves the window to that monitor's layout.
- [ ] Releasing over the window's own slot, or pressing Escape mid-drag, cancels: the window goes back where it was.
- [ ] Pressing Meta+F (float) mid-drag gives the window its floating size; releasing leaves the window floating there, at that size. Pressing it again mid-drag undoes it.
- [ ] Dragging to a screen edge or holding Shift: KWin's own snap outline is hidden, and the drop goes where the window showed.
- [ ] Dragging to the top edge doesn't leave the window maximised.
- [ ] A window opening while you drag doesn't break the drag.
- [ ] Dragging a floating window behaves as plain KWin (no zones).
- [ ] Overall: does it feel like COSMIC? COSMIC delays a zone change briefly (150 ms) before switching, as Tessellate does (500 ms leaving the window's own place). Note if the layout feels jumpy near zone boundaries.

### Resizing

- [ ] Drag the gap between two windows: both resize live; the size sticks.
- [ ] In `row[a, row[b, c]]`, dragging the edge between a and the b/c group: during the drag b absorbs the change; on release b and c share the group's new width in their old proportions (COSMIC's behaviour). (D13)
- [ ] Dragging the edge between b and c changes only b and c.
- [ ] Shrinking a window stops at 360×240 (KWin stops the edge). Dragging a window's own left or top edge past it snaps back to the minimum on release. (D13)
- [ ] Keyboard resize (Meta+Alt+Shift+arrows) respects the same minimum.
- [ ] Unloading still restores your own layout, including your own tile minimum sizes.

## Known gaps (not bugs at this tag)

- Stacks and monocle still show every member (hiding is Phase 4).
- No delay before a new drop zone takes effect (see above).
- Dragging a stack's tab out of the tab bar is Phase 4 (there is no tab bar yet).

## Reporting

As for Phase 2: what you did, what happened, `journalctl --user -b -g Tessellate`, and a screenshot or a short screen recording for anything about feel. Open questions are in [docs/questions.md](../questions.md).

<!--
SPDX-FileCopyrightText: 2026 Tessellate contributors
SPDX-License-Identifier: GPL-2.0-or-later
-->

# Phase 4 manual testing: stacks and monocle

What to try on a real Plasma 6.8 desktop at tag `Phase4`. Phase 4 makes
stacks and monocle real: one window shown, the others minimised, a tab bar
per stack, and tabs you can drag out. It also brings fixes for slow apps
(windows left at a stale size, focus during desktop moves). Everything here
passes the headless tests; this list is for how it looks and feels. Plan for
about 30 minutes. The Phase 2 and 3 checklists still apply.

## Set up

1. Disable any other tiling script.
2. In the devcontainer: `git checkout Phase4 && make package`.
3. On the host, in your Plasma session, from the repo:
   `python3 tools/kwinscript.py load`.

The guided checks cover the visual parts with their own test windows:

```sh
python3 test/hw-check/run.py --only ui-stacks,ui-tab-bar,ui-focus-frame
```

## Checklist

### Stacks

- [ ] Meta+S on a window makes it a stack: a tab bar appears above it. New
      windows opened while the stack is focused join it as tabs.
- [ ] Only the active tab's window shows; the others are minimised (still in
      the task manager and Alt+Tab with real thumbnails).
- [ ] The minimise animation on each tab switch: you accepted it after S7;
      note if it bothers you in daily use.
- [ ] Meta+/ and Meta+? cycle tabs (Meta+Shift+/ on a US keyboard).
- [ ] Clicking a task manager entry, picking a member in Alt+Tab, or KRunner's
      window search switches to that tab.
- [ ] Closing the shown member shows the next one, with focus.
- [ ] Minimising the shown member (its task manager entry) shows the next;
      restoring it brings it back as the active tab.
- [ ] Meta+S on a stack unstacks it into a chain of splits (as COSMIC).
- [ ] Meta+U then Meta+S makes one stack of a whole selected group.

### The tab bar

- [ ] Each tab shows the app icon and title; the active tab has an accent
      underline; long titles are elided.
- [ ] Clicking a tab switches to it; middle-click closes that window; the
      close button appears on hover and closes it; scrolling cycles tabs.
- [ ] Dragging a tab along the bar reorders the tabs (and Meta+/ follows the
      new order).
- [ ] The bar looks right in light, dark and high-contrast colour schemes
      and follows the accent colour.
- [ ] Sharp on every monitor (your mixed scales) and after changing a scale.
- [ ] It sits directly on its window, under any floating window you raise
      over the stack, and shows only on its own desktop (check Overview's
      desktop bar).
- [ ] The pointer stays a normal arrow over the bar.

### Dragging a tab out

- [ ] Drag a tab off the bar: a small ghost with its icon and title follows
      the pointer, and KWin's outline previews the drop, as for window drags.
- [ ] Dropping on another window's edge splits it; on its middle stacks with
      it; in a group's edge band inserts into the group; on another monitor
      moves it there. The dropped window gets focus.
- [ ] Dragging back over the bar and releasing cancels (it reorders as
      before); Escape cancels mid-drag (only while dragging: Escape works
      normally in apps otherwise).
- [ ] Your float key mid-drag drops the tab floating under the pointer.

### Monocle

- [ ] Meta+M shows only the focused window, full screen area; the rest are
      minimised. Meta+M again restores the layout exactly.
- [ ] Meta+/, Meta+? and Meta+arrows cycle every tiled window, entering
      stacks tab by tab.
- [ ] Vivaldi / Chromium-based apps no longer bring the wrong window to the
      front (the problem you saw in Phase 2).
- [ ] New windows opened in monocle show at once.

### Focus frame

- [ ] Leaving monocle or changing a scale doesn't leave the focus frame on
      top of other windows.

### Slow apps (fixes in this phase)

- [ ] Resizing quickly (keyboard or edge drags) with a busy app (browser,
      IDE): no window ends up the wrong size in its tile.
- [ ] Moving a selected group to another desktop with a slow app in it keeps
      the selection and focus.

### Unload and Meta+Y

- [ ] `unload`, and Meta+Y off on a desktop with a stack: every window is
      shown again; only windows you minimised yourself stay minimised.

## Known gaps (not bugs at this tag)

- Orca doesn't read the tab bar itself (accepted for v1); tab switches are
  announced through the window that becomes active.
- Escape is taken globally for the few seconds of a tab drag-out.
- Translations: strings use the `tessellate` domain, but no translations
  exist yet.
- A rare case seen once under heavy test load, not reproduced since: after
  moving a selection to another desktop, the selection ended although focus
  was right. Note it if you ever see a selection drop after a move.

## Reporting

As before: what you did, what happened, `journalctl --user -b -g
Tessellate`, and a screenshot or short recording for anything visual. Open
questions are in [docs/questions.md](../questions.md).

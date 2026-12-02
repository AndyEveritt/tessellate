<!--
SPDX-FileCopyrightText: 2026 Tessellate contributors
SPDX-License-Identifier: GPL-2.0-or-later
-->

# Open questions

Decisions waiting for you. Work carries on with the assumption shown; answer
here (or in chat) and it gets changed if needed. Answered questions move to
PLAN.md's decisions log.

## Q1. Which monitor is "left of" your portrait screen?

**Context:** with your layout (DP-6 3440×1440 at the top left, the laptop
eDP-1 below it and offset right, DP-5 portrait to the right of DP-6 and
offset down), Meta+Ctrl+Alt+Left and focus Left from DP-5 go to the laptop,
not DP-6, even from DP-5's top part. That is KWin's own rule for "the screen
in that direction" (its `findOutput`: the nearest screen by centre among
screens that share a horizontal band), which Tessellate copies so it agrees
with Plasma's own actions.

**Options:**
- A. Keep KWin's rule (consistent with Plasma's built-in actions).
- B. Prefer the screen that overlaps most with the window's position (from
  DP-5's top part, Left goes to DP-6).

**Assumed for now:** A.

## Q2. Tag names for phase ends

**Context:** you tagged Gate 2's point as `Gate2`. Phase ends are tagged in
the same style: `Phase2`, `Phase3`, ….

**Assumed for now:** `PhaseN`. Say if you'd prefer another name or format.

## Q3. Activate a tab when it is dropped?

**Context:** a window you drag by its title bar keeps whatever focus it had.
A tab dragged out of a stack's bar never got focus when pressed (clicking a
tab only switches it once released), so after a drop-out nothing would have
focus on it.

**Options:**
- A. The dropped tab gets focus (it's the window you went for).
- B. Leave focus where it was, like window drags.

**Assumed for now:** A.

## Q4. Escape during a tab drag-out

**Context:** to cancel a tab drag-out with Escape, Tessellate binds Escape
globally only while the drag lasts (a few seconds), so apps don't see Escape
during that time. Window drags don't need this (KWin handles Escape itself).

**Options:**
- A. Keep it (Escape cancels, as for window drags).
- B. No Escape: cancel only by dropping back over the bar.

**Assumed for now:** A.

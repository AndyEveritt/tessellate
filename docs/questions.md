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

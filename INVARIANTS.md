<!--
SPDX-FileCopyrightText: 2026 Tessellate contributors
SPDX-License-Identifier: GPL-2.0-or-later
-->

# Engine invariants

The engine (`src/engine`) must keep these true after **every** command, not just at the end of a sequence. The property tests (fast-check, random sequences of 200 operations including selection moves and drops across screens and desktops) check each one after each step, and debug builds assert invariants 1–4 after normalisation. Sources: PLAN.md, "Testing strategy" (engine property row) and "Tiling engine design" (removal and normalisation).

Terms are those of PLAN.md's engine types and "Engine interface": a *workspace* is one `WorkspaceKey` (activity, output, virtual desktop) with a `root` node; nodes are groups, leaves and stacks. The *work area* is the last `setArea` for that workspace, and *rectangles* are what `rects(ws)` returns. Weights are compared with a tolerance of 1e-9.

## Tree shape

1. **No empty groups.** Every group has at least one child.
2. **No single-child groups.** Every group has at least two children.
3. **Weights sum to 1.** Every group has exactly one weight per child, each weight is greater than 0, and the weights add up to 1.
4. **No empty stacks.** Every stack holds at least one window, and its `active` index points at one of them (`0 <= active < windows.length`).

## Windows

5. **Every window appears exactly once.** Within each activity, each managed window on that activity is in exactly one place: one leaf, one stack slot, a workspace's `floating` set, or a workspace's `parked` map. (A window on several activities is in each of their trees, once per activity.) Every node id is unique.

## Geometry

6. **Leaves tile the tree area exactly.** For a workspace with a non-null root and monocle off, `rects(ws)` has a rectangle for every tiled window, and the members of a stack share one. Taking one rectangle per leaf or stack: each lies inside the tree area, no two overlap (their intersection has zero area), and their areas add up to the tree area's area. Together these mean they cover it with no gaps. The tree area is the work area, or with `maxWindowSize` the part of it the tree's natural size takes, centred (`treeArea`, PLAN.md, Maximum window size).

## Selection

7. **A selection is always an ancestor-or-self of focus.** If a selection exists, `focus` is a leaf or stack in the active workspace's tree, `path[0]` is `focus`, and each `path[i + 1]` is the parent of `path[i]`. So the selected node (the last entry) is `focus` or one of its ancestors. A path of one entry is a whole stack (focus is a stack); a lone window is never a selection, since with no selection the focused window is the selected node.

## Monocle

8. **Toggling monocle twice leaves the tree unchanged.** For any state, turning monocle on and then off again gives back a tree deep-equal to the original (same nodes, ids, axes, order and weights) and the original `monocle` flag. Turning it on alone doesn't change the tree either.

## Removal and normalisation

These are postconditions of removing a window (closing, floating, parking or moving it away).

9. **Removed windows leave the tree.** After removal, the window is in no leaf or stack of that workspace.
10. **A group left with one child collapses.** If removal leaves a group with one child, that child takes the group's place in the group's parent, at the same index and with the group's weight; the other siblings' weights are unchanged. If the group was the root, the child becomes the root.
11. **An empty stack disappears.** If removal empties a stack, the stack is removed like a leaf (and invariant 10 then applies to its parent).
12. **Removing the last window empties the workspace.** If the removed window was the only tiled one, the workspace's root becomes `null`.

## Stacks

13. **Stacking a window and unstacking it leaves the tree unchanged.** With no selection, toggling the stack of a focused window that is a plain leaf twice gives back a tree deep-equal to the original (ids included: the node keeps its id) and no selection.

## Retracing

14. **A step and its opposite, next, change nothing.** A move, moveTo, swap or resize that changes anything, followed at once by the same command the opposite way (a moveTo: back from the workspace it went to, to the one it came from), gives back every workspace's tree deep-equal (ids and weights included), its focus history, the windows' memberships and the selection (PLAN.md D16; property test in `retrace.test.ts`).

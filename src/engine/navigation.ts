// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Directional focus (docs/cosmic-tiling-rules.md §4, cases F1-F19): COSMIC's
// tree walk, with PLAN.md's deviations D1 (Down measures to the top centre)
// and D3 (past the edge of the tree, the screen in that direction). It is a
// query, not a command: the controller activates the window it names, and
// KWin's activation comes back as a plain focus command.

import { rects } from "./geometry.js";
import { monocleVisible } from "./layout.js";
import { selectedNode } from "./selection.js";
import { climb, findWindow, treeWindows, type Location } from "./tree.js";
import { axisOf, isForward, wsKey, type Direction, type EngineState, type Node, type Rect, type WinRef, type Workspace } from "./types.js";

/**
 * Where directional focus goes: a window of the workspace to activate, or
 * the edge of the tree, where the controller focuses the last-focused window
 * of the screen in direction dir (rules doc §4 rule 5, PLAN.md D3).
 */
export type FocusTarget = { kind: "window"; win: WinRef } | { kind: "edge"; dir: Direction };

/**
 * From the workspace's most recently focused window. In a stack, Left and
 * Right first step to the tab next to the active one (§4 rule 1, F16), as
 * cycleTarget does: that is the tab shown, which differs from the focused
 * one after a new window joins the stack. Activating it makes it the active
 * tab. COSMIC also resets the tab to the one active when
 * the modifier was pressed before leaving the stack (F17); the engine doesn't
 * see key presses, so the tab stays as it is (F18). With no focused tiled
 * window here (an empty tree, or a floating window has focus) there is
 * nothing to walk from, so it reports the edge. With a selection on this
 * workspace, the walk starts from the selected node instead (F15).
 * In monocle, Right and Down step to the next window as cycleTarget does,
 * Left and Up to the previous one; with fewer than two tiled windows there
 * is nothing to cycle, so it reports the edge.
 */
export function focusTarget(state: EngineState, ws: Workspace, dir: Direction): FocusTarget {
    if (ws.monocle) {
        const win = cycleTarget(ws, dir === "right" || dir === "down" ? "next" : "previous");
        return win === null ? { kind: "edge", dir } : { kind: "window", win };
    }
    if (state.selection?.ws === wsKey(ws.key)) {
        const selected = selectedNode(state, ws);
        if (selected) return focusFrom(ws, selected, dir);
    }
    const head = ws.focusHistory[0];
    const from = head === undefined ? null : findWindow(ws.root, head);
    if (!from) return { kind: "edge", dir };
    if (from.node.kind === "stack" && (dir === "left" || dir === "right")) {
        const tab = from.node.windows[from.node.active + (dir === "right" ? 1 : -1)];
        if (tab !== undefined) return { kind: "window", win: tab };
    }
    return focusFrom(ws, from, dir);
}

/**
 * §4 rules 2-4 from node `from` (a leaf, a stack, or a selected group). A
 * stack is left as one node here, and entering one gives its active
 * member. Reference points use rects() of the work area (else the output's
 * geometry); with neither yet, every candidate ties and the first wins.
 */
export function focusFrom(ws: Workspace, from: Location, dir: Direction): FocusTarget {
    const axis = axisOf(dir);
    const forward = isForward(dir);
    const at = climb(ws.root, from, axis, forward);
    if (!at) return { kind: "edge", dir };
    let node = at.parent.children[at.index + (forward ? 1 : -1)] as Node;

    const frame = ws.area ?? ws.outputGeometry;
    const geo = frame ? rects(ws.root, frame) : null;
    const origin = geo && point(geo.get(from.node.id), dir, true);
    while (node.kind === "group") {
        const kids: Node[] = node.children;
        if (node.axis === axis) node = kids[forward ? 0 : kids.length - 1] as Node;
        else {
            // Nearest reference point; strict < keeps the first on a tie.
            let best = kids[0] as Node;
            let bestDistance = Infinity;
            for (const kid of kids) {
                const p = origin && point(geo?.get(kid.id), dir, false);
                const d = p ? (p[0] - origin[0]) ** 2 + (p[1] - origin[1]) ** 2 : Infinity;
                if (d < bestDistance) [best, bestDistance] = [kid, d];
            }
            node = best;
        }
    }
    return { kind: "window", win: node.kind === "leaf" ? node.window : (node.windows[node.active] as WinRef) };
}

/**
 * §4 rule 4's reference points, in integer pixels as COSMIC computes them:
 * the focused node's side facing dir (half-heights and half-widths less 1,
 * so exact ties go up or left), or a candidate's side facing back. Down
 * candidates use the top centre, not COSMIC's top-right corner (D1).
 */
function point(r: Rect | undefined, dir: Direction, focused: boolean): [number, number] | null {
    if (!r) return null;
    const cx = r.x + Math.floor(r.width / 2) - (focused ? 1 : 0);
    const cy = r.y + Math.floor(r.height / 2) - (focused ? 1 : 0);
    const right = r.x + r.width;
    const bottom = r.y + r.height;
    switch (dir) {
        case "right":
            return [focused ? right : r.x, cy];
        case "left":
            return [focused ? r.x : right, cy];
        case "down":
            return [cx, focused ? bottom : r.y];
        case "up":
            return [cx, focused ? r.y : bottom];
    }
}

/** Meta+/ steps to the next tab, Meta+? to the previous one. */
export type CycleDirection = "next" | "previous";

/** The item after (or before) item in items, wrapping around; undefined if item is not there. */
export function cycle<T>(items: readonly T[], item: T, dir: CycleDirection): T | undefined {
    const i = items.indexOf(item);
    return i < 0 ? undefined : items[(i + (dir === "next" ? 1 : items.length - 1)) % items.length];
}

/**
 * Meta+/ and Meta+?: the tab after (or before) the active one in the stack
 * holding ws's focused window, wrapping around; null when focus is not in a
 * stack of two or more. A query, like focusTarget: the controller activates
 * the window, and the focus command that comes back makes it the active tab,
 * so tabs change in one way only. It steps from the active member rather
 * than the focused one, which differ after a new window joins the stack, as
 * focusTarget's Left and Right do.
 * In monocle it steps the same way through every tiled window in tree
 * order (stack members one by one, in tab order) from the one shown; null
 * with fewer than two.
 */
export function cycleTarget(ws: Workspace, dir: CycleDirection): WinRef | null {
    if (ws.monocle) {
        const order = treeWindows(ws.root);
        const shown = monocleVisible(ws);
        return order.length < 2 || shown === null ? null : (cycle(order, shown, dir) ?? null);
    }
    const head = ws.focusHistory[0];
    const node = head === undefined ? undefined : findWindow(ws.root, head)?.node;
    if (node?.kind !== "stack" || node.windows.length < 2) return null;
    return cycle(node.windows, node.windows[node.active] as WinRef, dir) ?? null;
}

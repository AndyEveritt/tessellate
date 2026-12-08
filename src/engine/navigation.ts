// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Directional focus (docs/cosmic-tiling-rules.md §4, cases F1-F19): COSMIC's
// tree walk, with PLAN.md's deviations D1 (Down measures to the top centre),
// D3 (past the edge of the tree, the screen in that direction), D10 (a
// stack is one node: the arrows never step between its tabs) and D11 (from
// a selection at the edge of the tree, the window at its edge), and D15
// (between floating and tiled windows, floating.ts). It is a query, not a
// command: the controller activates the window it names, and KWin's
// activation comes back as a plain focus command.

import { fromFloating, nearerFloating, type FloatingFrames } from "./floating.js";
import { rects, sizesOn, treeArea, type Cap } from "./geometry.js";
import { monocleVisible } from "./layout.js";
import { selectedNode } from "./selection.js";
import { climb, findNode, findWindow, treeWindows, type Location } from "./tree.js";
import { axisOf, isForward, wsKey, type Direction, type EngineState, type Node, type NodeId, type Rect, type WinRef, type Workspace } from "./types.js";

/**
 * Where directional focus goes: a window of the workspace to activate, or
 * the edge of the tree, where the controller focuses the last-focused window
 * of the screen in direction dir (rules doc §4 rule 5, PLAN.md D3).
 */
export type FocusTarget = { kind: "window"; win: WinRef } | { kind: "edge"; dir: Direction };

/**
 * From the workspace's most recently focused window, or its stack: a stack
 * is one node, left as a whole (PLAN.md D10; COSMIC first steps through
 * its tabs, §4 rule 1, F16-F18), and Meta+/ and Meta+? step through the
 * tabs instead. With no focused window here that it can walk from (an
 * empty tree, a parked window, or a floating one without a frame in
 * `floating`) it reports the edge. With a selection on this
 * workspace, the walk starts from the selected node instead (F15); at the
 * edge of the tree it names the selected window at the selection's edge
 * instead (narrow, PLAN.md D11). Either way the controller ends the
 * selection and focuses the window.
 * In monocle, Right and Down step to the next window as cycleTarget does,
 * Left and Up to the previous one; with fewer than two tiled windows there
 * is nothing to cycle, so it reports the edge.
 * `floating` has the frames of the workspace's floating windows that show
 * (FloatingFrames): from a floating window focus goes to the nearest
 * window that way, and from a tiled one to a floating window that way
 * nearer than where it would go otherwise (D15, floating.ts); a selection
 * ignores them. Without it, floating windows are left out.
 */
export function focusTarget(state: EngineState, ws: Workspace, dir: Direction, floating: FloatingFrames = new Map()): FocusTarget {
    const head = ws.focusHistory[0];
    const cap = sizesOn(state.options, ws).max;
    if (head !== undefined && ws.floating.has(head)) {
        const frame = floating.get(head);
        return frame ? fromFloating(ws, head, frame, dir, floating, cap) : { kind: "edge", dir };
    }
    if (ws.monocle) {
        const win = cycleTarget(ws, dir === "right" || dir === "down" ? "next" : "previous");
        const shown = monocleVisible(ws);
        const target: FocusTarget = win === null ? { kind: "edge", dir } : { kind: "window", win };
        return shown === null ? target : nearerFloating(ws, shown, target, dir, floating, cap);
    }
    const sel = state.selection;
    if (sel?.ws === wsKey(ws.key)) {
        const selected = selectedNode(state, ws);
        const target = selected && focusFrom(ws, selected, dir, cap);
        if (target?.kind === "window") return target;
        if (selected) return { kind: "window", win: narrow(ws, selected.node, sel.focus, dir, cap) };
    }
    const from = head === undefined ? null : findWindow(ws.root, head);
    return from && head !== undefined ? nearerFloating(ws, head, focusFrom(ws, from, dir, cap), dir, floating, cap) : { kind: "edge", dir };
}

/**
 * §4 rules 2-4 from node `from` (a leaf, a stack, or a selected group). A
 * stack is left as one node here, and entering one gives its active
 * member. Reference points use rects() of the tree area in the work area
 * (else the output's geometry); with neither yet, every candidate ties and
 * the first wins.
 */
export function focusFrom(ws: Workspace, from: Location, dir: Direction, cap: Cap): FocusTarget {
    const axis = axisOf(dir);
    const forward = isForward(dir);
    const at = climb(ws.root, from, axis, forward);
    if (!at) return { kind: "edge", dir };
    let node = at.parent.children[at.index + (forward ? 1 : -1)] as Node;

    const frame = treeArea(ws, cap, ws.area ?? ws.outputGeometry);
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
 * D11: the window of node (a selected group or stack) at its edge facing
 * dir. Down through node: a group along dir's axis gives its last child
 * (Right, Down) or first (Left, Up); a group across it gives the child
 * nearest the focused node, focus, across dir's axis (no distance when its
 * span holds the focused node's centre, so the group holding it wins); a
 * tie, or no rectangles yet, gives the first in tree order. A stack gives
 * its active member.
 */
function narrow(ws: Workspace, node: Node, focus: NodeId, dir: Direction, cap: Cap): WinRef {
    const axis = axisOf(dir);
    const frame = treeArea(ws, cap, ws.area ?? ws.outputGeometry);
    const geo = frame ? rects(ws.root, frame) : null;
    const f = geo?.get(findNode(ws.root, focus)?.node.id ?? "");
    // Across a row, positions are ys; across a column, xs.
    const centre = f && (axis === "row" ? f.y + f.height / 2 : f.x + f.width / 2);
    const distance = (r: Rect | undefined): number => {
        if (!r || centre === undefined) return Infinity;
        const [start, size] = axis === "row" ? [r.y, r.height] : [r.x, r.width];
        return Math.max(0, start - centre, centre - (start + size));
    };
    while (node.kind === "group") {
        const kids: Node[] = node.children;
        if (node.axis === axis) node = kids[isForward(dir) ? kids.length - 1 : 0] as Node;
        else {
            // Strict < keeps the first on a tie.
            let best = kids[0] as Node;
            let bestDistance = distance(geo?.get(best.id));
            for (const kid of kids) {
                const d = distance(geo?.get(kid.id));
                if (d < bestDistance) [best, bestDistance] = [kid, d];
            }
            node = best;
        }
    }
    return node.kind === "leaf" ? node.window : (node.windows[node.active] as WinRef);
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
 * than the focused one, which differ after a new window joins the stack:
 * the active member is the tab shown. Directional focus never steps
 * between tabs (PLAN.md D10).
 * In monocle it steps the same way through every tiled window in tree
 * order (stack members one by one, in tab order) from the one shown; null
 * with fewer than two. With `from`, the stack holding that window instead
 * of the focused one: scrolling over a stack's tab bar.
 */
export function cycleTarget(ws: Workspace, dir: CycleDirection, from?: WinRef): WinRef | null {
    if (ws.monocle) {
        const order = treeWindows(ws.root);
        const shown = monocleVisible(ws);
        return order.length < 2 || shown === null ? null : (cycle(order, shown, dir) ?? null);
    }
    const head = from ?? ws.focusHistory[0];
    const node = head === undefined ? undefined : findWindow(ws.root, head)?.node;
    if (node?.kind !== "stack" || node.windows.length < 2) return null;
    return cycle(node.windows, node.windows[node.active] as WinRef, dir) ?? null;
}

// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Directional move (docs/cosmic-tiling-rules.md §3): within a tree (cases
// M0-M7 and S1-S3, with PLAN.md's deviations D2 and D8), purely tree-based,
// and to another workspace (moveTo, cases A-1 to A-5). Past the edge of the
// tree the move command does nothing, and the moveTarget query reports the
// edge (D8: Meta+Shift+arrow then stays on its screen).

import type { MoveCommand, MoveToCommand } from "./commands.js";
import { place, wrap } from "./placement.js";
import { detach, takeWindow } from "./removal.js";
import { undoes } from "./retrace.js";
import { selectedNode } from "./selection.js";
import { findNode, insertChild, normalise, removeChild, renormalise, treeWindows, type Location } from "./tree.js";
import { axisOf, group, isForward, leaf, workspace, wsKey, type Direction, type EngineState, type Group, type Node, type Stack, type WinRef, type Workspace } from "./types.js";

/**
 * Where Meta+Shift+arrow goes: within the tree (the move command does it),
 * or past its edge (COSMIC's MoveFurther), where nothing moves (PLAN.md D8;
 * COSMIC goes on to another output or workspace). With nothing tiled
 * selected there is nothing to walk from, so it reports the edge, as
 * focusTarget does.
 */
export type MoveTarget = { kind: "tree" } | { kind: "edge"; dir: Direction };

/** Where §3's loop from N ends. */
type Step =
    /** M0, M8: N is the root, or at the edge of its parent, the root, which runs along the direction and has two children. */
    | { kind: "edge" }
    /** D8: as M8, but the root has three or more: N's siblings regroup, N staying at the edge. */
    | { kind: "regroup"; root: Group }
    /** M1: N's parent, or the grandparent climbed to, runs across the direction. */
    | { kind: "across"; at: Location }
    /** M2: climbed to the grandparent along the direction; N goes in beside C there, at index. */
    | { kind: "beside"; parent: Group; index: number }
    /** M3-M6: N's own neighbour D in its parent. */
    | { kind: "neighbour"; next: Node };

/**
 * §3's loop, as cosmic-comp's move_current_node runs it: once climbed (M7),
 * the next ancestor always ends the move, by M1 or M2, whether or not C has
 * a neighbour there. So the climb is at most one level, and only a node at
 * the edge of a root along the direction (or the root) reaches MoveFurther,
 * which D8 turns into a regroup while there is anything to regroup.
 */
function climb(ws: Workspace, from: Location, dir: Direction): Step {
    const step = isForward(dir) ? 1 : -1;
    for (let c = from; c.parent; c = findNode(ws.root, c.parent.id) as Location) {
        const p = c.parent;
        if (p.axis !== axisOf(dir)) return { kind: "across", at: findNode(ws.root, p.id) as Location };
        if (c !== from) return { kind: "beside", parent: p, index: c.index + (step > 0 ? 1 : 0) };
        const next = p.children[c.index + step];
        if (next) return { kind: "neighbour", next };
    }
    // Here from's parent, if it has one, is the root.
    return from.parent && from.parent.children.length >= 3 ? { kind: "regroup", root: from.parent } : { kind: "edge" };
}

/** §3 S: from a focused stack with several members (not one whole-selected), move and moveTo take the active window alone. */
export function tabbed(state: EngineState, ws: Workspace, loc: Location): loc is Location & { node: Stack } {
    return loc.node.kind === "stack" && loc.node.windows.length > 1 && state.selection?.ws !== wsKey(ws.key);
}

/** Also "tree" where the move undoes the last one (PLAN.md D16), which always changes the tree. */
export function moveTarget(state: EngineState, ws: Workspace, dir: Direction): MoveTarget {
    if (undoes(state, { kind: "move", dir, keys: [wsKey(ws.key)] })) return { kind: "tree" };
    const loc = selectedNode(state, ws);
    return loc && (tabbed(state, ws, loc) || climb(ws, loc, dir).kind !== "edge") ? { kind: "tree" } : { kind: "edge", dir };
}

/** Meta+Shift+arrow on ws's selected node; past the edge of the tree, nothing. */
export function move(state: EngineState, cmd: MoveCommand): string[] {
    const ws = state.workspaces.get(wsKey(cmd.ws));
    const loc = ws && selectedNode(state, ws);
    if (!ws || !loc) return [];
    if (tabbed(state, ws, loc)) moveTab(state, ws, loc, cmd.dir);
    else if (!moveNode(state, ws, loc, cmd.dir)) return [];
    return [wsKey(cmd.ws)];
}

/**
 * S1: Left or Right swaps the active window with the tab beside it, and it
 * stays active. S2: past the first or last tab, or Up or Down, it leaves the
 * stack and shares the stack's slot, on the side it moved towards. COSMIC
 * then makes the tab active when the modifier was pressed active again; the
 * engine sees no key presses (as F17), so the active index is kept, or
 * steps back if it was the last tab. A one-member stack (S3) moves as a node.
 */
function moveTab(state: EngineState, ws: Workspace, loc: Location & { node: Stack }, dir: Direction): void {
    const { windows, active } = loc.node;
    const win = windows[active] as WinRef;
    const to = dir === "right" ? active + 1 : dir === "left" ? active - 1 : -1;
    if (to >= 0 && to < windows.length) {
        [windows[active], windows[to]] = [windows[to] as WinRef, win];
        loc.node.active = to;
        return;
    }
    windows.splice(active, 1);
    loc.node.active = Math.min(active, windows.length - 1);
    wrap(state, ws, loc, leaf(state, win), axisOf(dir), !isForward(dir));
}

/** M1-M7 for node N at loc; false at the edge of the tree (M0, M8). */
function moveNode(state: EngineState, ws: Workspace, loc: Location, dir: Direction): boolean {
    const step = climb(ws, loc, dir);
    // climb reports a root as the edge, so N has a parent.
    const parent = loc.parent;
    if (step.kind === "edge" || !parent) return false;
    if (step.kind === "regroup") {
        regroup(state, step.root, loc.index);
        return true;
    }
    const n = loc.node;
    const forward = isForward(dir);
    const d = step.kind === "neighbour" ? step.next : null;
    // M3 and M4: with only D beside it, a window joins a stack D and anything enters a group D.
    const pair = d !== null && parent.children.length === 2;
    if (pair && d.kind !== "group" && !(d.kind === "stack" && n.kind === "leaf")) {
        // M5: swap, each keeping its own weight.
        parent.children.reverse();
        parent.weights.reverse();
        return true;
    }
    // N leaves its parent, whose other children share its weight; a parent
    // left with one child collapses in the final normalise.
    removeChild(parent, loc.index);
    if (step.kind === "across") wrap(state, ws, step.at, n, axisOf(dir), !forward);
    // M2, with D2: N gets the fresh share whichever side of C it goes.
    else if (step.kind === "beside") insertChild(step.parent, step.index, n, 1 / (step.parent.children.length + 1));
    else if (pair) enter(state, ws, d, n, dir);
    // M6: N and D share D's slot in a new group along the parent's axis, N on the side it came from.
    else if (d) wrap(state, ws, { node: d, parent, index: parent.children.indexOf(d) }, n, parent.axis, forward);
    ws.root = ws.root && normalise(ws.root);
    return true;
}

/**
 * D8: at the edge of the layout, the root's other children regroup into a
 * new same-direction group, with the node at its edge: `row[a, b, c*]` +
 * Right becomes `row[row[a, b], c*]`. Like any new group COSMIC makes, the
 * pair shares the space 0.5/0.5, so the node visibly takes half the screen
 * and the regroup shows (the regrouped children keep their proportions
 * inside their half). The root keeps its id.
 */
function regroup(state: EngineState, root: Group, index: number): void {
    const n = root.children[index] as Node;
    const others = root.children.filter((_, i) => i !== index);
    const weights = root.weights.filter((_, i) => i !== index);
    const g = group(state, root.axis, others, renormalise(weights));
    [root.children, root.weights] = index === 0 ? [[n, g], [0.5, 0.5]] : [[g, n], [0.5, 0.5]];
}

/** M3 (a window joins stack d) and M4a-M4d (n enters group d), as the second of two children. */
function enter(state: EngineState, ws: Workspace, d: Node, n: Node, dir: Direction): void {
    if (d.kind === "stack" && n.kind === "leaf") {
        // M3: first tab moving right, else last; it becomes the active tab.
        d.active = dir === "right" ? 0 : d.windows.length;
        d.windows.splice(d.active, 0, n.window);
    } else if (d.kind === "group") {
        const k = d.children.length;
        const forward = isForward(dir);
        // M4a, M4b: along d's axis, at the end it came in from.
        if (d.axis === axisOf(dir)) insertChild(d, forward ? 0 : k, n, 1 / (k + 1));
        // M4c: across it, k even: the middle slot.
        else if (k % 2 === 0) insertChild(d, k / 2, n, 1 / (k + 1));
        // M4d: across it, k odd: n shares the middle child's slot, on the side it came from.
        else wrap(state, ws, { node: d.children[(k - 1) / 2] as Node, parent: d, index: (k - 1) / 2 }, n, axisOf(dir), forward);
    }
}

/**
 * Moves from's selected node to workspace to, where it wraps the root on
 * cmd.side (§3 "Arriving on the other side"); from's tree closes up as
 * after a removal. The node goes whole, except that a focused tab leaves
 * its stack and goes alone, as with move (tabbed): the whole stack goes
 * when it is selected. The windows' memberships and focus history go
 * with it, so the window focused before stays focused, and a selection
 * moves too, to another screen or desktop alike (PLAN.md D9), so the next
 * command takes the same node. A window is in one tree per activity, so
 * another activity is no target.
 */
export function moveTo(state: EngineState, cmd: MoveToCommand): string[] {
    const fromKey = wsKey(cmd.from);
    const toKey = wsKey(cmd.to);
    const from = state.workspaces.get(fromKey);
    const loc = from && selectedNode(state, from);
    if (!from || !loc || fromKey === toKey || cmd.from.activity !== cmd.to.activity) return [];
    let node = loc.node;
    if (tabbed(state, from, loc)) {
        const win = loc.node.windows[loc.node.active] as WinRef;
        takeWindow(from, loc, win);
        node = leaf(state, win);
    } else detach(from, loc);
    place(state, workspace(state, cmd.to), node, cmd.side);
    transfer(state, fromKey, toKey, treeWindows(node));
    const sel = state.selection;
    if (sel?.ws === fromKey) state.selection = { ...sel, ws: toKey };
    return [fromKey, toKey];
}

/**
 * The bookkeeping of tiled windows that went from workspace fromKey's tree to
 * toKey's (one activity): their memberships, and their places in the focus
 * history, which go in front of toKey's, so the window focused before stays
 * focused.
 */
export function transfer(state: EngineState, fromKey: string, toKey: string, windows: WinRef[]): void {
    const from = state.workspaces.get(fromKey) as Workspace;
    const to = state.workspaces.get(toKey) as Workspace;
    const moved = (win: WinRef): boolean => windows.indexOf(win) >= 0;
    for (const win of windows) state.windows.set(win, (state.windows.get(win) ?? []).map((m) => (m.ws === fromKey ? { ws: toKey, floating: false } : m)));
    to.focusHistory = from.focusHistory.filter(moved).concat(to.focusHistory);
    from.focusHistory = from.focusHistory.filter((win) => !moved(win));
}

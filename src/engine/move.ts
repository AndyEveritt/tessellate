// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Directional move within a tree (docs/cosmic-tiling-rules.md §3, cases
// M0-M7), with PLAN.md's deviation D2. Purely tree-based: no geometry. Past
// the edge of the tree the move command does nothing; the moveTarget query
// reports the edge, and the controller sends moveTo.

import type { MoveCommand } from "./commands.js";
import { wrap } from "./placement.js";
import { selectedNode } from "./selection.js";
import { findNode, insertChild, normalise, removeChild, type Location } from "./tree.js";
import { axisOf, isForward, wsKey, type Direction, type EngineState, type Group, type Node, type Workspace } from "./types.js";

/**
 * Where Meta+Shift+arrow goes: within the tree (the move command does it),
 * or past its edge (COSMIC's MoveFurther), where the controller moves the
 * selected node to the screen in direction dir with moveTo (PLAN.md D3).
 * With nothing tiled selected there is nothing to walk from, so it reports
 * the edge, as focusTarget does.
 */
export type MoveTarget = { kind: "tree" } | { kind: "edge"; dir: Direction };

/** Where §3's loop from N ends. */
type Step =
    /** M0, M8: N is the root, or at the edge of its parent, the root, which runs along the direction. */
    | { kind: "edge" }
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
 * the edge of a root along the direction (or the root) reaches MoveFurther.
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
    return { kind: "edge" };
}

export function moveTarget(state: EngineState, ws: Workspace, dir: Direction): MoveTarget {
    const loc = selectedNode(state, ws);
    return loc && climb(ws, loc, dir).kind !== "edge" ? { kind: "tree" } : { kind: "edge", dir };
}

/** Meta+Shift+arrow on ws's selected node; past the edge of the tree, nothing. */
export function move(state: EngineState, cmd: MoveCommand): string[] {
    const ws = state.workspaces.get(wsKey(cmd.ws));
    const loc = ws && selectedNode(state, ws);
    return ws && loc && moveNode(state, ws, loc, cmd.dir) ? [wsKey(cmd.ws)] : [];
}

/** M1-M7 for node N at loc; false at the edge of the tree (M0, M8). */
function moveNode(state: EngineState, ws: Workspace, loc: Location, dir: Direction): boolean {
    const step = climb(ws, loc, dir);
    // climb reports a root as the edge, so N has a parent.
    const parent = loc.parent;
    if (step.kind === "edge" || !parent) return false;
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

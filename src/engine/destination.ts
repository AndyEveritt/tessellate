// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Where a keyboard move put a node, for the move indicator (PLAN.md, Visual
// integration): the windows a move, swap or moveTo carries, asked before it
// runs, and afterwards the node they went into.

import type { Cap } from "./geometry.js";
import { tabbed } from "./move.js";
import { selectedNode, viewNode, type SelectionView } from "./selection.js";
import { treeWindows, type Location } from "./tree.js";
import type { EngineState, Node, WinRef, Workspace } from "./types.js";

/** The commands that move a node by keyboard. */
export type MovingCommand = "move" | "swap" | "moveTo";

/**
 * The windows `command` would carry on ws: the selected node's (the
 * selection, else the focused leaf or stack), in tree order; for a move, a
 * focused stack's active member alone, which moves as a tab (§3 S). Empty
 * with nothing tiled selected.
 */
export function movingWindows(state: EngineState, ws: Workspace, command: MovingCommand): WinRef[] {
    const loc = selectedNode(state, ws);
    if (!loc) return [];
    if (command === "move" && tabbed(state, ws, loc)) return [loc.node.windows[loc.node.active] as WinRef];
    return treeWindows(loc.node);
}

/**
 * Where windows that just moved on (or to) ws went: the smallest node
 * holding them all, if it holds other windows too (a stack they joined, a
 * stack whose tabs they moved in, a group they were merged into); else,
 * that being the moved node itself, its parent group, or the node itself
 * at the root. Null if ws's tree doesn't hold them all.
 */
export function viewDestination(ws: Workspace, windows: readonly WinRef[], cap: Cap): SelectionView | null {
    const at = smallest(ws.root, windows);
    if (!at) return null;
    const whole = treeWindows(at.node).length === windows.length;
    return viewNode(ws, whole && at.parent ? at.parent : at.node, cap);
}

/** The smallest node below root holding every one of windows; null if there are none, or root doesn't hold them all. */
function smallest(root: Node | null, windows: readonly WinRef[]): Location | null {
    const holds = (node: Node): boolean => {
        const there = treeWindows(node);
        return windows.every((win) => there.indexOf(win) >= 0);
    };
    if (!root || windows.length === 0 || !holds(root)) return null;
    let at: Location = { node: root, parent: null, index: -1 };
    for (;;) {
        const node = at.node;
        if (node.kind !== "group") return at;
        const index = node.children.findIndex(holds);
        const child = node.children[index];
        if (!child) return at;
        at = { node: child, parent: node, index };
    }
}

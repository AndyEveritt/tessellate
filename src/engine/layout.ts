// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// What the driver reconciles into KWin tiles. It knows nothing of stacks or
// monocle: a stack, or a monocle workspace, is a slot holding several
// windows with one visible.

import { findWindow, treeWindows } from "./tree.js";
import type { Axis, Node, NodeId, WinRef, Workspace } from "./types.js";

export type LayoutNode =
    | { kind: "split"; id: NodeId; axis: Axis; weights: number[]; children: LayoutNode[] }
    /** header: draw a tab bar (stacks). */
    | { kind: "slot"; id: NodeId; windows: WinRef[]; visible: WinRef; header: boolean };

/**
 * The id of monocle's one slot. Tree ids are n<k>, so it is never one, and
 * it stays the same while windows come and go, so the driver keeps the tile.
 */
export const MONOCLE_SLOT: NodeId = "monocle";

/**
 * A copy of ws's tiled layout; null when nothing is tiled, or tiling is off
 * there (the tree is kept for when it is on again). In monocle it is
 * one full-area slot holding every tiled window in tree order, showing
 * monocleVisible; the tree is untouched, so leaving monocle gives back the
 * layout as it was (INVARIANTS.md item 8).
 */
export function layoutOf(ws: Workspace): LayoutNode | null {
    if (!ws.root || !ws.tiling) return null;
    if (ws.monocle)
        return { kind: "slot", id: MONOCLE_SLOT, windows: treeWindows(ws.root), visible: monocleVisible(ws) as WinRef, header: false };
    return toLayout(ws.root);
}

/**
 * The window monocle shows: the most recently focused tiled window of ws
 * (so focusing a floating one changes nothing), else the first in tree
 * order; null for an empty tree. Removing or parking it shows the one
 * focused before it.
 */
export function monocleVisible(ws: Workspace): WinRef | null {
    for (const win of ws.focusHistory) if (findWindow(ws.root, win)) return win;
    return treeWindows(ws.root)[0] ?? null;
}

function toLayout(node: Node): LayoutNode {
    const { id } = node;
    if (node.kind === "group")
        return { kind: "split", id, axis: node.axis, weights: node.weights.slice(), children: node.children.map(toLayout) };
    if (node.kind === "leaf") return { kind: "slot", id, windows: [node.window], visible: node.window, header: false };
    // Invariant 4: active points at a member.
    return { kind: "slot", id, windows: node.windows.slice(), visible: node.windows[node.active] as WinRef, header: true };
}

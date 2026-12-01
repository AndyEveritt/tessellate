// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// What the driver reconciles into KWin tiles. It knows nothing of stacks or
// monocle: a stack is a slot holding several windows with one visible.

import type { Axis, Node, NodeId, WinRef, Workspace } from "./types.js";

export type LayoutNode =
    | { kind: "split"; id: NodeId; axis: Axis; weights: number[]; children: LayoutNode[] }
    /** header: draw a tab bar (stacks). */
    | { kind: "slot"; id: NodeId; windows: WinRef[]; visible: WinRef; header: boolean };

/** A copy of ws's tiled layout; null when nothing is tiled. */
export function layoutOf(ws: Workspace): LayoutNode | null {
    // Monocle (a later ticket) resolves here, before the tree is converted.
    return ws.root && toLayout(ws.root);
}

function toLayout(node: Node): LayoutNode {
    const { id } = node;
    if (node.kind === "group")
        return { kind: "split", id, axis: node.axis, weights: node.weights.slice(), children: node.children.map(toLayout) };
    if (node.kind === "leaf") return { kind: "slot", id, windows: [node.window], visible: node.window, header: false };
    // Invariant 4: active points at a member.
    return { kind: "slot", id, windows: node.windows.slice(), visible: node.windows[node.active] as WinRef, header: true };
}

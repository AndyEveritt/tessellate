// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Rebuilding a workspace's tree from a saved shape: the layout the user had
// before a logout, which the controller restores once the same apps' windows
// are back (PLAN.md, Saved state; src/controller/memory.ts).

import type { RestoreLayoutCommand } from "./commands.js";
import { normalise, renormalise, treeWindows } from "./tree.js";
import { group, leaf, stack, wsKey, type Axis, type EngineState, type Node, type WinRef } from "./types.js";

/** A tree without node ids: groups with their axis and weights, leaves and stacks with their windows. */
export type Shape =
    | { kind: "group"; axis: Axis; weights: number[]; children: Shape[] }
    | { kind: "leaf"; window: WinRef }
    | { kind: "stack"; windows: WinRef[]; active: number };

/** The windows of a shape in tree order, stack members in tab order. */
export function shapeWindows(shape: Shape): WinRef[] {
    if (shape.kind === "leaf") return [shape.window];
    if (shape.kind === "stack") return shape.windows.slice();
    const out: WinRef[] = [];
    for (const c of shape.children) out.push(...shapeWindows(c));
    return out;
}

/**
 * Replaces ws's tree with cmd.layout, built with new node ids, if it holds
 * exactly the windows the tree holds now (each once): it only rearranges
 * them, so no window is added, lost or taken from another place
 * (INVARIANTS.md item 5). Weights that aren't positive or don't sum to 1
 * are renormalised, and single-child groups and empty stacks go
 * (normalise), so any shape gives a valid tree. Otherwise nothing changes.
 */
export function restoreLayout(state: EngineState, cmd: RestoreLayoutCommand): string[] {
    const key = wsKey(cmd.ws);
    const ws = state.workspaces.get(key);
    if (!ws?.root) return [];
    const have = treeWindows(ws.root);
    const want = shapeWindows(cmd.layout);
    const wanted = new Set(want);
    if (want.length !== have.length || wanted.size !== want.length || !have.every((w) => wanted.has(w))) return [];
    const root = normalise(build(state, cmd.layout));
    if (!root) return [];
    ws.root = root;
    return [key];
}

function build(state: EngineState, shape: Shape): Node {
    if (shape.kind === "leaf") return leaf(state, shape.window);
    if (shape.kind === "stack") return stack(state, shape.windows.slice(), Number.isInteger(shape.active) ? shape.active : 0);
    const weights = shape.weights.length === shape.children.length ? renormalise(shape.weights) : shape.children.map(() => 1 / shape.children.length);
    return group(state, shape.axis === "column" ? "column" : "row", shape.children.map((c) => build(state, c)), weights);
}

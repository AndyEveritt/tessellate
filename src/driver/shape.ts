// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The KWin tile tree the driver builds for a layout, and how it lines up a
// group's existing tiles with the children it needs. Pure: no KWin.
//
// Every engine node gets one tile, same-direction nesting included
// (KWIN-NOTES.md 66). A stack is a column tile holding a header tile (the
// tab bar's height) and a body tile that manages every member (PLAN.md,
// "Window stacks"). The root tile always stands for the top node; a layout
// that is one plain slot gets one child under the root, because the root
// can't be a leaf.

import type { Axis, LayoutNode, NodeId } from "../engine/index.js";

export type Slot = Extract<LayoutNode, { kind: "slot" }>;

/** One tile the layout needs. */
export type Shape = GroupShape | LeafShape;

export interface GroupShape {
    kind: "group";
    /** What the driver matches existing tiles by: the engine id, or a derived one. */
    key: string;
    /** The engine node the tile stands for (reported by read-back), if any. */
    id: NodeId | null;
    axis: Axis;
    /** weights: one per child; header: a stack's fixed-height header, then the body. */
    sizes: { kind: "weights"; weights: number[] } | { kind: "header" };
    children: Shape[];
}

export interface LeafShape {
    kind: "leaf";
    key: string;
    id: NodeId | null;
    /** The slot whose windows it manages; null for a stack's header. */
    slot: Slot | null;
}

/** The root tile's shape for a layout; a group with no children for null. */
export function rootShape(layout: LayoutNode | null): GroupShape {
    if (!layout) return { kind: "group", key: "", id: null, axis: "row", sizes: { kind: "weights", weights: [] }, children: [] };
    const top = shapeOf(layout);
    if (top.kind === "group") return top;
    return { kind: "group", key: "", id: null, axis: "row", sizes: { kind: "weights", weights: [1] }, children: [top] };
}

function shapeOf(node: LayoutNode): Shape {
    const { id } = node;
    if (node.kind === "split") {
        return { kind: "group", key: id, id, axis: node.axis, sizes: { kind: "weights", weights: node.weights }, children: node.children.map(shapeOf) };
    }
    if (!node.header) return { kind: "leaf", key: id, id, slot: node };
    return {
        kind: "group", key: id, id, axis: "column", sizes: { kind: "header" },
        children: [{ kind: "leaf", key: `${id}/header`, id: null, slot: null }, { kind: "leaf", key: `${id}/body`, id: null, slot: node }],
    };
}

/** An existing child tile as alignment sees it. */
export interface Existing {
    /** The key it was built for; null for a tile made in this pass. */
    key: string | null;
    group: boolean;
    /** Tiles in its subtree, itself included. */
    size: number;
}

/** How one existing child and one wanted child line up; in tile order. */
export type Step =
    /** The existing tile becomes the wanted child: relabelled, converted between leaf and group if need be. */
    | { op: "keep"; from: number; to: number }
    | { op: "insert"; to: number }
    | { op: "delete"; from: number };

// Rough costs in tile writes. Leaves are interchangeable (windows are
// reassigned), so reusing a tile for another node is cheap; a leaf becomes
// a group by one split, a group becomes a leaf by removing its children.
const RELABEL = 1;
const TO_GROUP = 2;
const TO_LEAF = 3;
const DELETE = 2;
const INSERT = 2;

function keepCost(old: Existing, want: Shape): number {
    const convert = old.group === (want.kind === "group") ? 0 : old.group ? TO_LEAF : TO_GROUP;
    return (old.key !== null && old.key === want.key ? 0 : RELABEL) + convert;
}

/**
 * New tiles come from splitting a leaf beside them, existing[i - 1] or
 * existing[i] (deleted ones too: tiles are added before any is removed);
 * with no leaf there, the smaller neighbour is flattened and rebuilt.
 */
function insertCost(existing: Existing[], i: number, want: Shape): number {
    const around = [existing[i - 1], existing[i]].filter((e): e is Existing => !!e);
    const anchor = around.length === 0 || around.some((e) => !e.group) ? 0 : 2 * Math.min(...around.map((e) => e.size));
    return INSERT + (want.kind === "group" ? TO_GROUP : 0) + anchor;
}

/**
 * The cheapest way to turn the existing children into the wanted ones
 * (edit distance, in rough tile writes): same keys stay, reordered leaves
 * are relabelled rather than moved (PLAN.md, Architecture: reordering
 * reassigns windows), and mostly only a change in count inserts or
 * deletes. Ties keep tiles.
 */
export function align(existing: Existing[], wanted: Shape[]): Step[] {
    const n = existing.length;
    const m = wanted.length;
    // cost[i][j]: existing[i..] to wanted[j..].
    const cost: number[][] = [];
    for (let i = n; i >= 0; i--) {
        const row: number[] = [];
        cost[i] = row;
        for (let j = m; j >= 0; j--) {
            const old = existing[i];
            const want = wanted[j];
            let best = Infinity;
            if (old && want) best = keepCost(old, want) + at(cost, i + 1, j + 1);
            if (old) best = Math.min(best, DELETE + at(cost, i + 1, j));
            if (want) best = Math.min(best, insertCost(existing, i, want) + at(cost, i, j + 1));
            row[j] = old || want ? best : 0;
        }
    }
    const steps: Step[] = [];
    let i = 0;
    let j = 0;
    while (i < n || j < m) {
        const old = existing[i];
        const want = wanted[j];
        const here = at(cost, i, j);
        if (old && want && here === keepCost(old, want) + at(cost, i + 1, j + 1)) steps.push({ op: "keep", from: i++, to: j++ });
        else if (old && here === DELETE + at(cost, i + 1, j)) steps.push({ op: "delete", from: i++ });
        else steps.push({ op: "insert", to: j++ });
    }
    return steps;
}

function at(cost: number[][], i: number, j: number): number {
    return (cost[i] as number[])[j] as number;
}

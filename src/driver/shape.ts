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
// can't be a leaf. A layout smaller than the work area (the engine's
// layoutArea, with a maximum window size) is wrapped in spacer tiles,
// empty leaves round it: row[spacer, content, spacer], inside
// column[spacer, ..., spacer] for its height (PLAN.md, Maximum window size).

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
    /**
     * Part of the spacer wrapper: its children's extents along its axis are
     * the layout area's, which KWin's tile minimums hold (minimums.ts) and
     * read-back checks (Driver.readBack). Absent otherwise.
     */
    fixed?: true;
}

export interface LeafShape {
    kind: "leaf";
    key: string;
    id: NodeId | null;
    /** The slot whose windows it manages; null for a stack's header. */
    slot: Slot | null;
}

/**
 * The empty space round a layout that fills less than the work area, each
 * side's relative to the root's extent that way; 0 on a side: no spacer
 * there (none is ever 0 px wide).
 */
export interface Margins {
    left: number;
    right: number;
    top: number;
    bottom: number;
}

/**
 * Keys of the spacer wrapper's tiles start with it: no engine node id (nN,
 * monocle) nor a key derived from one does, so reconcile matches spacers
 * with spacers across applies, and a layout growing rewrites their extents
 * rather than rebuilding them.
 */
const WRAPPER = "~";

/** Whether shape is one of the spacer wrapper's tiles: a spacer, or a group of the wrapper. */
export function isWrapper(shape: Shape | null): boolean {
    return !!shape && shape.key.startsWith(WRAPPER);
}

/**
 * The root tile's shape for a layout; a group with no children for null.
 * With margins, the layout is wrapped in spacers on each side that has one.
 */
export function rootShape(layout: LayoutNode | null, margins: Margins | null = null): GroupShape {
    if (!layout) return { kind: "group", key: "", id: null, axis: "row", sizes: { kind: "weights", weights: [] }, children: [] };
    const top = shapeOf(layout);
    const m = margins ?? { left: 0, right: 0, top: 0, bottom: 0 };
    const wrapped = wrap(wrap(top, "row", m.left, m.right), "column", m.top, m.bottom);
    if (wrapped.kind === "group") return wrapped;
    return { kind: "group", key: "", id: null, axis: "row", sizes: { kind: "weights", weights: [1] }, children: [wrapped] };
}

/** content between a spacer before it and one after it along axis (each left out at 0); content itself with neither. */
function wrap(content: Shape, axis: Axis, before: number, after: number): Shape {
    if (!(before > 0) && !(after > 0)) return content;
    const [first, last] = axis === "row" ? ["left", "right"] : ["top", "bottom"];
    const spacer = (side: string): Shape => ({ kind: "leaf", key: `${WRAPPER}${side}`, id: null, slot: null });
    const parts: [number, Shape][] = [];
    if (before > 0) parts.push([before, spacer(first as string)]);
    parts.push([1 - Math.max(0, before) - Math.max(0, after), content]);
    if (after > 0) parts.push([after, spacer(last as string)]);
    return { kind: "group", key: `${WRAPPER}${axis}`, id: null, axis, sizes: { kind: "weights", weights: parts.map((p) => p[0]) }, children: parts.map((p) => p[1]), fixed: true };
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

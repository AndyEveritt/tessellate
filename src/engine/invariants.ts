// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The one invariant checker (INVARIANTS.md). It reports rather than throws, so
// debug assertions and property tests share it.
//
// Covered: 1-4 (tree shape), 5 (each window at most once per activity, node
// ids unique, and the window registry matches where windows are: each
// membership in its workspace's floating set if floating, else in its tree
// or parked map, and nothing else placed), 6 (geometry, for workspaces with
// an area; checked on the tree's rectangles even with monocle on, since
// monocle leaves the tree as it is), 7 (selection; "the active workspace" is
// the controller's to know, so only "a workspace" is checked). Not here:
// - 8 monocle compares states before and after toggling: the property test
//   (invariants.test.ts) toggles every workspace twice after each batch;
// - 9-12 are postconditions of removal, comparing states before and after:
//   see checkRemoval in postconditions.testing.ts.

import { rects, sizesOn, treeArea } from "./geometry.js";
import { findNode, forEachNode } from "./tree.js";
import type { EngineState, Rect, Selection, WinRef } from "./types.js";

export interface Violation {
    /** Item number in INVARIANTS.md. */
    invariant: number;
    message: string;
}

const EPSILON = 1e-9;

export function checkInvariants(state: EngineState): Violation[] {
    const out: Violation[] = [];
    const fail = (invariant: number, message: string): void => {
        out.push({ invariant, message });
    };
    const ids = new Set<string>();
    const placedByActivity = new Map<string, Map<WinRef, string>>();
    // [window, wsKey, floating] of every window placed (first place only) and every membership.
    const placements = new Set<string>();
    const registered = new Set<string>();

    for (const [key, ws] of state.workspaces) {
        const placed = placedByActivity.get(ws.key.activity) ?? new Map<WinRef, string>();
        placedByActivity.set(ws.key.activity, placed);
        const place = (win: WinRef, where: string, floating = false): void => {
            const before = placed.get(win);
            if (before !== undefined) fail(5, `window ${win} is in ${before} and ${where}`);
            else {
                placed.set(win, where);
                placements.add(JSON.stringify([win, key, floating]));
            }
        };

        forEachNode(ws.root, ({ node }) => {
            if (ids.has(node.id)) fail(5, `node id ${node.id} is used twice`);
            ids.add(node.id);
            const at = `${node.kind} ${node.id} of ${key}`;
            if (node.kind === "leaf") place(node.window, at);
            else if (node.kind === "stack") {
                if (node.windows.length === 0) fail(4, `${at} is empty`);
                else if (!(node.active >= 0 && node.active < node.windows.length && Number.isInteger(node.active)))
                    fail(4, `${at} has active ${node.active} of ${node.windows.length}`);
                node.windows.forEach((win) => place(win, at));
            } else {
                if (node.children.length === 0) fail(1, `${at} is empty`);
                else if (node.children.length === 1) fail(2, `${at} has one child`);
                const sum = node.weights.reduce((a, b) => a + b, 0);
                if (node.weights.length !== node.children.length || !node.weights.every((w) => w > 0))
                    fail(3, `${at} has weights [${node.weights}] for ${node.children.length} children`);
                else if (Math.abs(sum - 1) > EPSILON) fail(3, `${at} weights sum to ${sum}`);
            }
        });
        ws.floating.forEach((win) => place(win, `floating of ${key}`, true));
        ws.parked.forEach((_hint, win) => place(win, `parked of ${key}`));

        const area = treeArea(ws, sizesOn(state.options, ws).max);
        if (area && ws.root) {
            const byNode = rects(ws.root, area);
            const slots: Rect[] = [];
            forEachNode(ws.root, ({ node }) => {
                if (node.kind !== "group") slots.push(byNode.get(node.id) as Rect);
            });
            checkTiling(area, slots, (m) => fail(6, `${key}: ${m}`));
        }
    }
    if (state.selection) checkSelection(state, (m) => fail(7, m));
    state.windows.forEach((memberships, win) =>
        memberships.forEach((m) => registered.add(JSON.stringify([win, m.ws, m.floating]))),
    );
    registered.forEach((r) => placements.has(r) || fail(5, `[window, workspace, floating] ${r} is registered but not there`));
    placements.forEach((p) => registered.has(p) || fail(5, `[window, workspace, floating] ${p} is there but not registered`));
    return out;
}

/** Invariant 7: the path climbs from a focused leaf or stack, one parent at a time. */
function checkSelection(state: EngineState, fail: (message: string) => void): void {
    const { ws, focus, path } = state.selection as Selection;
    const root = state.workspaces.get(ws)?.root ?? null;
    const node = findNode(root, focus)?.node;
    if (!node || node.kind === "group") fail(`focus ${focus} is not a leaf or stack in ${ws}`);
    else if (path.length < (node.kind === "stack" ? 1 : 2)) fail(`path [${path}] selects no more than the focused window`);
    if (path[0] !== focus) fail(`path [${path}] does not start at focus ${focus}`);
    path.slice(1).forEach((id, i) => {
        if (findNode(root, path[i] as string)?.parent?.id !== id) fail(`${id} is not the parent of ${path[i]}`);
    });
}

/** Invariant 6: rs lie inside area, don't overlap, and their areas add up to it. */
export function checkTiling(area: Rect, rs: Rect[], fail: (message: string) => void): void {
    const size = (r: Rect): number => r.width * r.height;
    let total = 0;
    rs.forEach((r, i) => {
        total += size(r);
        const inside =
            r.width >= 0 && r.height >= 0 &&
            r.x >= area.x && r.y >= area.y &&
            r.x + r.width <= area.x + area.width && r.y + r.height <= area.y + area.height;
        if (!inside) fail(`${JSON.stringify(r)} is outside ${JSON.stringify(area)}`);
        for (const other of rs.slice(i + 1)) {
            const w = Math.min(r.x + r.width, other.x + other.width) - Math.max(r.x, other.x);
            const h = Math.min(r.y + r.height, other.y + other.height) - Math.max(r.y, other.y);
            if (w > 0 && h > 0) fail(`${JSON.stringify(r)} overlaps ${JSON.stringify(other)}`);
        }
    });
    if (total !== size(area)) fail(`rectangles cover ${total} of ${size(area)} px`);
}

// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Tree operations. They mutate the nodes they are given (the engine owns its
// tree outright) and return what changed. Commands combine them and then call
// normalise, which restores INVARIANTS.md items 1-4.

import type { Axis, Group, Node, NodeId, WinRef } from "./types.js";

/** A node and where it sits: parent null (and index -1) for a root. */
export interface Location {
    node: Node;
    parent: Group | null;
    index: number;
}

/** Visits every node depth-first, parents before children, in tree order. */
export function forEachNode(root: Node | null, visit: (loc: Location) => void): void {
    const walk = (node: Node, parent: Group | null, index: number): void => {
        visit({ node, parent, index });
        if (node.kind === "group") node.children.forEach((child, i) => walk(child, node, i));
    };
    if (root) walk(root, null, -1);
}

function find(root: Node | null, match: (node: Node) => boolean): Location | null {
    let found: Location | null = null;
    forEachNode(root, (loc) => {
        if (!found && match(loc.node)) found = loc;
    });
    return found;
}

export function findNode(root: Node | null, id: NodeId): Location | null {
    return find(root, (node) => node.id === id);
}

/**
 * COSMIC's climb for directional focus and resize (rules doc §4 rule 2, §6
 * rule 1): from loc up to the nearest ancestor along axis in which the child
 * on the path has a sibling on the forward (higher index) or back side.
 * Returns that child's location, whose parent is the ancestor; null at the
 * edge of the tree.
 */
export function climb(root: Node | null, loc: Location, axis: Axis, forward: boolean): (Location & { parent: Group }) | null {
    let at: Location | null = loc;
    while (at?.parent) {
        const { parent, index } = at;
        if (parent.axis === axis && parent.children[index + (forward ? 1 : -1)]) return { ...at, parent };
        at = findNode(root, parent.id);
    }
    return null;
}

/** A copy of node and everything below it, ids included, sharing nothing with it. */
export function cloneNode(node: Node): Node {
    if (node.kind === "leaf") return { ...node };
    if (node.kind === "stack") return { ...node, windows: node.windows.slice() };
    return { ...node, children: node.children.map(cloneNode), weights: node.weights.slice() };
}

/** The windows a leaf or stack holds (none for a group). */
export function nodeWindows(node: Node): WinRef[] {
    return node.kind === "leaf" ? [node.window] : node.kind === "stack" ? node.windows : [];
}

/**
 * Every window below root in tree order, stack members in tab order: what a
 * selection stacks (§8), and the order monocle cycles through.
 */
export function treeWindows(root: Node | null): WinRef[] {
    const out: WinRef[] = [];
    forEachNode(root, ({ node }) => out.push(...nodeWindows(node)));
    return out;
}

/** The leaf or stack holding window win, or null. */
export function findWindow(root: Node | null, win: WinRef): Location | null {
    return find(root, (node) => nodeWindows(node).indexOf(win) >= 0);
}

/** Puts node in child slot index of parent, keeping the slot's weight. Returns the old child. */
export function replaceChild(parent: Group, index: number, node: Node): Node {
    const old = parent.children[index];
    if (old === undefined) throw new RangeError(`no child ${index} in ${parent.id}`);
    parent.children[index] = node;
    return old;
}

/**
 * Inserts node before child index (index = children.length appends). It gets
 * the fraction weight (0 < weight < 1) of the group; the existing children
 * share the rest in their current proportions, so weights still sum to 1.
 */
export function insertChild(parent: Group, index: number, node: Node, weight: number): void {
    if (index < 0 || index > parent.children.length) throw new RangeError(`bad index ${index} in ${parent.id}`);
    if (!(weight > 0 && weight < 1)) throw new RangeError(`bad weight ${weight}`);
    parent.weights = parent.weights.map((w) => w * (1 - weight));
    parent.children.splice(index, 0, node);
    parent.weights.splice(index, 0, weight);
}

/**
 * Removes child index of parent and returns it. The remaining children
 * share the freed space via renormalise. The group may be left with 0 or 1
 * children; normalise fixes that.
 */
export function removeChild(parent: Group, index: number): Node {
    const old = parent.children[index];
    if (old === undefined) throw new RangeError(`no child ${index} in ${parent.id}`);
    parent.children.splice(index, 1);
    parent.weights.splice(index, 1);
    parent.weights = renormalise(parent.weights);
    return old;
}

/**
 * The one weight-redistribution rule: scale weights to sum to 1, keeping
 * their proportions, so space freed by a removed child goes to its siblings
 * in proportion to their sizes. Weights that can't be scaled (any non-finite
 * or <= 0) are replaced by equal shares.
 */
export function renormalise(weights: number[]): number[] {
    if (!weights.every((w) => Number.isFinite(w) && w > 0)) return weights.map(() => 1 / weights.length);
    let sum = 0;
    for (const w of weights) sum += w;
    return weights.map((w) => w / sum);
}

/**
 * Restores the tree-shape invariants below node and returns the node that
 * should take its place (null if nothing is left):
 * - empty stacks and empty groups are removed, and their parents' weights
 *   renormalised;
 * - a single-child group is replaced by its child, which takes the group's
 *   slot and weight in the grandparent (the group's siblings are untouched);
 * - a stack's active index is clamped into range;
 * - weights are renormalised if a child was dropped or they don't sum to 1;
 *   otherwise they are kept bit for bit, so floating-point drift from
 *   resizing never changes a group no command touched (parking relies on
 *   it to restore weights exactly).
 * Nested groups on the same axis are kept: COSMIC keeps them too.
 */
export function normalise(node: Node): Node | null {
    if (node.kind === "leaf") return node;
    if (node.kind === "stack") {
        if (node.windows.length === 0) return null;
        node.active = Math.min(Math.max(node.active, 0), node.windows.length - 1);
        return node;
    }
    const children: Node[] = [];
    const weights: number[] = [];
    node.children.forEach((child, i) => {
        const kept = normalise(child);
        if (kept) {
            children.push(kept);
            weights.push(node.weights[i] ?? 0);
        }
    });
    if (children.length === 0) return null;
    if (children.length === 1) return children[0] ?? null;
    const sum = weights.reduce((a, w) => a + w, 0);
    const valid = children.length === node.children.length && Math.abs(sum - 1) < 1e-9 && weights.every((w) => w > 0);
    node.children = children;
    node.weights = valid ? weights : renormalise(weights);
    return node;
}

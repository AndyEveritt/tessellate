// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The roots Tessellate has taken over, kept across KWin restarts. KWin saves
// every custom-tile root to kwinrc two seconds after it changes, Tessellate's
// tiles too, and builds each root from there when it starts (KWIN-NOTES.md
// 28, 160): after a logout, a KWin restart or a crash while Tessellate
// tiled, a root holds Tessellate's tiles, and the user's layout is gone from
// KWin. So the driver keeps, for each root it has taken over, the user's
// layout (its snapshot, without windows) and the last trees it built there,
// in Tessellate's state file (the controller reads and writes it). A root
// holding one of those trees when Tessellate starts again holds
// Tessellate's tiles, not a layout of the user's, and the user's is the
// one kept. Pure: reads tiles, writes nothing.

import { LayoutDirection, type Tile } from "kwin-api";
import type { LayoutNode } from "../engine/index.js";
import type { Minimums, Snapshot } from "./snapshot.js";

/** The format's version; a document of another is read as nothing kept. */
export const HELD_VERSION = 1;

/**
 * How many of the trees built in a root are kept: KWin saved one of the
 * last few (its timer, KWIN-NOTES.md 160), the one before a drag among
 * them, whose preview builds one for each zone that takes effect (175).
 */
export const BUILT_KEPT = 16;

/**
 * The minimum size KWin gives every tile it builds from kwinrc (Tile's
 * default; KWIN-NOTES.md 160): a smaller tile comes back this big, which
 * moves its siblings.
 */
const KWIN_MINIMUM = 0.15;

/** A tree as KWin saves it (KWIN-NOTES.md 160): 0 for a leaf; a group's direction, and each child's extent along it and tree. */
export type Shape = 0 | { d: LayoutDirection; c: [number, Shape][] };

/** A tree the driver built in a root, as KWin saves it: the root's padding and its tiles. */
export interface Built {
    padding: number;
    tree: Shape;
}

/** A root the driver has taken over: the user's layout before, without windows, and the trees it built there since, oldest first. */
export interface Held {
    output: string;
    desktop: string;
    snapshot: Snapshot;
    built: Built[];
}

/** The root's tree as KWin would save it now. */
export function builtOf(root: Tile): Built {
    const shape = (t: Tile): Shape => {
        const children = t.tiles;
        if (children.length === 0) return 0;
        const d = t.layoutDirection;
        return { d, c: children.map((c): [number, Shape] => [d === LayoutDirection.Vertical ? c.relativeGeometry.height : c.relativeGeometry.width, shape(c)]) };
    };
    return { padding: root.padding, tree: shape(root) };
}

/** Equal trees, give or take rounding far below a pixel. */
export function sameBuilt(a: Built, b: Built): boolean {
    const same = (x: Shape, y: Shape): boolean => {
        if (x === 0 || y === 0) return x === y;
        return x.d === y.d && x.c.length === y.c.length && x.c.every(([e, s], i) => Math.abs(e - y.c[i]![0]) < 1e-6 && same(s, y.c[i]![1]));
    };
    return Math.abs(a.padding - b.padding) < 1e-6 && same(a.tree, b.tree);
}

/**
 * Whether the root is what KWin builds from the tree it saved: the same
 * padding, groups, directions and tiles, and each tile's extent, except
 * where KWin's minimum size changes them (a group with a tile below it:
 * a stack's tab bar), and the last of a group, which KWin stretches to
 * the group's end (KWIN-NOTES.md 160).
 */
export function builtFrom(built: Built, root: Tile): boolean {
    const same = (s: Shape, t: Tile): boolean => {
        const children = t.tiles;
        if (s === 0) return children.length === 0;
        const { d, c: kids } = s;
        if (children.length !== kids.length || t.layoutDirection !== d) return false;
        const exact = kids.every(([e]) => e >= KWIN_MINIMUM + 1e-6);
        return kids.every(([e, k], i) => {
            const r = children[i]!.relativeGeometry;
            const extent = d === LayoutDirection.Vertical ? r.height : r.width;
            return (!exact || i === kids.length - 1 || Math.abs(extent - e) < 1e-4) && same(k, children[i]!);
        });
    };
    return Math.abs(root.padding - built.padding) < 1e-6 && same(built.tree, root);
}

/** The document the controller saves: roots in a stable order, so the same roots give the same text. */
export function serialiseHeld(held: Held[]): string {
    const node = (n: LayoutNode): unknown => n.kind === "split" ? { axis: n.axis, weights: n.weights, children: n.children.map(node) } : {};
    const minimums = (m: Minimums): unknown => ({ size: [m.size.width, m.size.height], direction: m.direction, children: m.children.map(minimums) });
    const roots = held.map((h) => ({
        output: h.output,
        desktop: h.desktop,
        layout: h.snapshot.layout ? node(h.snapshot.layout) : null,
        minimums: minimums(h.snapshot.minimums),
        padding: h.snapshot.padding,
        built: h.built,
    })).sort((a, b) => (a.output + "\n" + a.desktop < b.output + "\n" + b.desktop ? -1 : 1));
    return JSON.stringify({ version: HELD_VERSION, roots });
}

/** Deepest tree read back: anything deeper is damage. */
const MAX_DEPTH = 32;

/**
 * What serialiseHeld wrote. Reading never throws: anything but a document
 * of this version is nothing kept, with the reason in problem; within one,
 * a root that isn't well formed is dropped on its own.
 */
export function parseHeld(raw: string): { held: Held[]; problem: string | null } {
    if (raw === "") return { held: [], problem: null };
    let doc: unknown;
    try {
        doc = JSON.parse(raw);
    } catch {
        return { held: [], problem: "not JSON" };
    }
    if (!isObject(doc) || doc.version !== HELD_VERSION || !Array.isArray(doc.roots)) return { held: [], problem: `not a version ${HELD_VERSION} document` };
    const held: Held[] = [];
    for (const r of doc.roots as unknown[]) {
        if (!isObject(r) || typeof r.output !== "string" || typeof r.desktop !== "string" || !isNumber(r.padding)) continue;
        const layout = r.layout === null ? null : layoutOf(r.layout, "user", 0);
        const minimums = minimumsOf(r.minimums, 0);
        const built = Array.isArray(r.built) ? (r.built as unknown[]).map(builtOfJson) : [];
        if (layout === undefined || !minimums || built.some((b) => b === null)) continue;
        held.push({ output: r.output, desktop: r.desktop, snapshot: { layout, minimums, padding: r.padding }, built: (built as Built[]).slice(-BUILT_KEPT) });
    }
    return { held, problem: held.length === doc.roots.length ? null : "some roots dropped" };
}

/** A node of a kept layout, its id its path (as takeSnapshot's), with no windows; undefined if not well formed. */
function layoutOf(raw: unknown, id: string, depth: number): LayoutNode | undefined {
    if (!isObject(raw) || depth > MAX_DEPTH) return undefined;
    if (raw.axis === undefined) return { kind: "slot", id, windows: [], visible: "", header: false };
    if ((raw.axis !== "row" && raw.axis !== "column") || !Array.isArray(raw.weights) || !Array.isArray(raw.children)) return undefined;
    const weights = raw.weights as unknown[];
    const children = (raw.children as unknown[]).map((c, i) => layoutOf(c, `${id}/${i}`, depth + 1));
    if (children.length === 0 || weights.length !== children.length || !weights.every((w) => isNumber(w) && w > 0)) return undefined;
    if (!children.every((c): c is LayoutNode => c !== undefined)) return undefined;
    return { kind: "split", id, axis: raw.axis, weights: weights as number[], children };
}

function minimumsOf(raw: unknown, depth: number): Minimums | null {
    if (!isObject(raw) || depth > MAX_DEPTH || !Array.isArray(raw.size) || !Array.isArray(raw.children) || !isDirection(raw.direction)) return null;
    const [width, height] = raw.size as unknown[];
    const children = (raw.children as unknown[]).map((c) => minimumsOf(c, depth + 1));
    if (!isNumber(width) || !isNumber(height) || !children.every((c): c is Minimums => c !== null)) return null;
    return { size: { width, height }, direction: raw.direction, children };
}

function builtOfJson(raw: unknown): Built | null {
    const shape = (s: unknown, depth: number): Shape | null => {
        if (s === 0) return 0;
        if (!isObject(s) || depth > MAX_DEPTH || !isDirection(s.d) || !Array.isArray(s.c) || s.c.length === 0) return null;
        const kids = (s.c as unknown[]).map((k): [number, Shape] | null => {
            if (!Array.isArray(k) || k.length !== 2 || !isNumber(k[0])) return null;
            const inner = shape(k[1], depth + 1);
            return inner === null ? null : [k[0], inner];
        });
        return kids.every((k): k is [number, Shape] => k !== null) ? { d: s.d, c: kids } : null;
    };
    if (!isObject(raw) || !isNumber(raw.padding)) return null;
    const tree = shape(raw.tree, 0);
    return tree === null ? null : { padding: raw.padding, tree };
}

function isDirection(x: unknown): x is LayoutDirection {
    return x === LayoutDirection.Floating || x === LayoutDirection.Horizontal || x === LayoutDirection.Vertical;
}

function isNumber(x: unknown): x is number {
    return typeof x === "number" && Number.isFinite(x);
}

function isObject(x: unknown): x is Record<string, unknown> {
    return typeof x === "object" && x !== null && !Array.isArray(x);
}

// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Turns one root tile's tree into the shape a layout needs (shape.ts) with
// as few writes as KWin's tile API allows (spike S1; KWIN-NOTES.md 2, 4,
// 21-24, 66, 70):
//
// - split() only nests or inserts right after the split tile, so new
//   children come from splitting a neighbouring leaf, and a tile becomes a
//   group by splitting it across its parent's direction (then turning it,
//   for same-direction nesting);
// - inside a group, tiles are added before others are removed, so KWin
//   never collapses a group that stays; a group becomes a leaf by removing
//   its children, which makes KWin collapse it;
// - a group is turned by setting its direction, then rewriting its
//   children first to last;
// - sizes are written once the tiles are all there (so splits and removals
//   happen in the old, consistent tiling and stay inside their groups),
//   parent first, children first to last, each group's outer edges
//   unchanged.
//
// Windows are left wherever KWin puts them, except that a tile's windows
// are taken out before it is removed (KWIN-NOTES.md 70); the driver assigns
// every window once the shape is done.

import { LayoutDirection, type Tile, type Window } from "kwin-api";
import type { QRect } from "kwin-api/qt";
import type { Axis } from "../engine/index.js";
import type {} from "./kwin.js";
import { align, type GroupShape, type Shape } from "./shape.js";

/**
 * Tile minimum size, relative to the output, set on the root before any
 * split (new tiles copy it). KWin's default (0.15) breaks splits and
 * ignores writes below it (KWIN-NOTES.md 22), and the driver must be able
 * to write any weights the engine has. The other tiles get COSMIC's
 * minimum window size between writes (minimums.ts), and 0 again before.
 */
export const MINIMUM_SIZE = { width: 0, height: 0 };

/** A tile the driver made, and what it was made for. */
export interface Mirror {
    tile: Tile;
    /** The shape it was last made for; null for a tile made during this pass. */
    shape: Shape | null;
    /** Its child tiles, in order; empty for a leaf. */
    children: Mirror[];
}

export const fresh = (tile: Tile): Mirror => ({ tile, shape: null, children: [] });

/** Whether KWin's tiles under m are still the ones the driver made, in the same places. */
export function matches(m: Mirror): boolean {
    const tiles = m.tile.tiles;
    return tiles.length === m.children.length && m.children.every((c, i) => tiles[i] === c.tile && matches(c));
}

export function forEachMirror(m: Mirror, f: (m: Mirror) => void): void {
    f(m);
    m.children.forEach((c) => forEachMirror(c, f));
}

const count = (m: Mirror): number => m.children.reduce((n, c) => n + count(c), 1);

export function forEachTile(tile: Tile, f: (t: Tile) => void): void {
    f(tile);
    tile.tiles.forEach((t) => forEachTile(t, f));
}

/**
 * Unmanages each of the tile's windows that `keep` (default: none) doesn't
 * keep, going over a copy of Tile.windows: the list is live, so a loop
 * over it that unmanages skips the window after each one it takes out
 * (KWIN-NOTES.md 153).
 */
export function unmanageWindows(tile: Tile, keep: (w: Window) => boolean = () => false): void {
    tile.windows.slice().forEach((w) => {
        if (!keep(w)) tile.unmanage(w);
    });
}

/** Removes a tile, taking its windows out first: a removed group keeps them until KWin deletes it, then re-tiles them (KWIN-NOTES.md 70). */
export function removeTile(tile: Tile): void {
    forEachTile(tile, (t) => unmanageWindows(t));
    tile.remove();
}

const DIRECTION: { [A in Axis]: LayoutDirection } = { row: LayoutDirection.Horizontal, column: LayoutDirection.Vertical };
const ACROSS: { [A in Axis]: Axis } = { row: "column", column: "row" };

/** Relative geometry this close counts as equal: far below a pixel. */
const EPSILON = 1e-9;

export class Reconciler {
    /**
     * headerHeight: a stack header's height, relative to the work area's.
     * unlock: called before the first change to KWin's tiles (a split, a
     * removal, a direction or a geometry), not at all if there is none.
     */
    constructor(private readonly headerHeight: number, unlock: () => void = () => {}) {
        let done = false;
        this.unlock = () => {
            if (!done) unlock();
            done = true;
        };
    }

    private readonly unlock: () => void;

    /**
     * Makes the root's tree match shape: first the tiles (while KWin's
     * tiling is still the old one, so splits and removals stay inside their
     * groups), then their sizes, top-down.
     */
    root(m: Mirror, shape: GroupShape): void {
        if (m.children.length === 0 && shape.children.length > 0) {
            this.unlock();
            // An empty root splits into two equal children (KWIN-NOTES.md 2); a one-child layout deletes one.
            m.tile.split(DIRECTION[shape.axis]);
            m.children = m.tile.tiles.map(fresh);
        }
        this.group(m, shape);
        m.shape = shape;
        this.sizes(m);
    }

    private node(m: Mirror, shape: Shape): void {
        if (shape.kind === "leaf") {
            if (m.children.length > 0) this.flatten(m);
        } else {
            if (m.children.length === 0) this.nest(m, shape.axis);
            this.group(m, shape);
        }
        m.shape = shape;
    }

    /** A group's (or the root's) direction and children, then each child's. */
    private group(m: Mirror, shape: GroupShape): void {
        const tile = m.tile;
        const direction = DIRECTION[shape.axis];
        if (shape.children.length > 1 && tile.layoutDirection !== direction) {
            // The children keep their old rectangles until rewritten (KWIN-NOTES.md 4), here
            // with the weights wanted if there are as many (a rotation keeps them, reversed or
            // not, D18: the leaves are then relabelled in place), else with the shares they had
            // the other way.
            const wanted = shape.sizes.kind === "weights" && shape.sizes.weights.length === m.children.length ? shape.sizes.weights : null;
            const shares = wanted ?? m.children.map((c) => extent(c.tile, ACROSS[shape.axis]));
            const total = shares.reduce((a, b) => a + b, 0);
            const usable = total > 0 && shares.every((s) => s > 0 && Number.isFinite(s));
            this.unlock();
            tile.layoutDirection = direction;
            this.write(m.children.map((c) => c.tile), divide(tile.relativeGeometry, shape.axis, shares.map((s) => (usable ? s / total : 1 / shares.length))));
        }
        const entries = align(m.children.map((c) => ({ key: c.shape?.key ?? null, group: c.children.length > 0, size: count(c) })), shape.children).map((step) =>
            step.op === "keep" ? { m: m.children[step.from] as Mirror | null, shape: shape.children[step.to] as Shape | null }
            : step.op === "delete" ? { m: m.children[step.from] as Mirror | null, shape: null }
            : { m: null, shape: shape.children[step.to] as Shape | null },
        );
        this.insert(tile, shape.axis, entries);
        const kept: { m: Mirror; shape: Shape }[] = [];
        for (const e of entries) {
            if (!e.m) throw new Error("Driver: a new tile wasn't made");
            if (e.shape) kept.push({ m: e.m, shape: e.shape });
            else {
                this.unlock();
                removeTile(e.m.tile);
            }
        }
        m.children = kept.map((e) => e.m);
        const tiles = tile.tiles;
        if (tiles.length !== m.children.length || m.children.some((c, i) => tiles[i] !== c.tile)) {
            throw new Error("Driver: KWin's child tiles aren't the ones expected");
        }
        kept.forEach((e) => this.node(e.m, e.shape));
    }

    /** Writes the children's sizes in m's (final) rectangle, then theirs. */
    private sizes(m: Mirror): void {
        if (m.shape?.kind !== "group" || m.children.length === 0) return;
        this.write(m.children.map((c) => c.tile), this.rects(m.tile.relativeGeometry, m.shape));
        m.children.forEach((c) => this.sizes(c));
    }

    /**
     * Makes a tile for each entry that has none, by splitting a leaf next to
     * it (split() inserts right after the split tile, KWIN-NOTES.md 2). Leaves
     * are interchangeable, since windows are assigned afterwards, so a leaf
     * after the gap serves too: it takes the gap's first place and the new
     * tile takes its role. With no leaf on either side, the neighbour is
     * flattened into one (its subtree is rebuilt).
     */
    private insert(tile: Tile, axis: Axis, entries: { m: Mirror | null }[]): void {
        const isLeaf = (m: Mirror | null | undefined): boolean => !!m && m.children.length === 0;
        for (let start = 0; start < entries.length; start++) {
            if (entries[start]?.m) continue;
            this.unlock();
            let end = start;
            while (end < entries.length && !entries[end]?.m) end++;
            const before = entries[start - 1]?.m;
            const after = entries[end]?.m;
            const anchor = isLeaf(before) ? before : isLeaf(after) ? after : (before ?? after);
            if (!anchor) throw new Error("Driver: nothing to split for a new tile");
            if (anchor.children.length > 0) this.flatten(anchor);
            const run = [anchor.tile];
            for (let k = start; k < end; k++) {
                // Split the biggest, so a long run doesn't halve one tile over and over.
                const biggest = run.reduce((a, b) => (extent(b, axis) > extent(a, axis) ? b : a));
                biggest.split(DIRECTION[axis]);
                const tiles = tile.tiles;
                run.splice(run.indexOf(biggest) + 1, 0, tiles[tiles.indexOf(biggest) + 1] as Tile);
            }
            const made = anchor === before ? run.slice(1) : run.slice(0, -1);
            if (anchor !== before) anchor.tile = run[run.length - 1] as Tile;
            made.forEach((t, k) => {
                (entries[start + k] as { m: Mirror | null }).m = fresh(t);
            });
            start = end;
        }
    }

    /** Makes a leaf a group of two: split across its parent's direction, so it nests (KWIN-NOTES.md 2, 21), then turn it if need be (66). */
    private nest(m: Mirror, axis: Axis): void {
        this.unlock();
        const tile = m.tile;
        const parent = tile.parent;
        if (!parent || parent.tiles.length < 2) throw new Error("Driver: only a tile with siblings can nest");
        if (parent.layoutDirection !== DIRECTION[axis]) tile.split(DIRECTION[axis]);
        else {
            tile.split(DIRECTION[ACROSS[axis]]);
            tile.layoutDirection = DIRECTION[axis];
            this.write(tile.tiles, divide(tile.relativeGeometry, axis, [0.5, 0.5]));
        }
        m.children = tile.tiles.map(fresh);
    }

    /**
     * Makes a (non-root) group a leaf: one child stays, the others go, and KWin
     * collapses the group (KWIN-NOTES.md 23). The leaf with the most windows
     * stays (a stack's body), else the first child, flattened. Its windows
     * come out first, as from any removed tile: KWin would re-tile them
     * under their centre, which can outlast the driver's assignment (105).
     */
    private flatten(m: Mirror): void {
        this.unlock();
        const leaves = m.children.filter((c) => c.children.length === 0);
        const keep = leaves.reduce<Mirror | undefined>((a, b) => (!a || b.tile.windows.length > a.tile.windows.length ? b : a), undefined) ?? (m.children[0] as Mirror);
        if (keep.children.length > 0) this.flatten(keep);
        unmanageWindows(keep.tile);
        for (let i = m.children.length - 1; i >= 0; i--) if (m.children[i] !== keep) removeTile((m.children[i] as Mirror).tile);
        if (m.tile.tiles.length > 0) throw new Error("Driver: KWin didn't collapse a group left with one leaf");
        m.children = [];
    }

    /** The rectangles of a group's children. */
    private rects(r: QRect, shape: GroupShape): QRect[] {
        if (shape.sizes.kind === "weights") return divide(r, shape.axis, shape.sizes.weights);
        // A stack: a header of fixed height (at most half), then the body,
        // whose bottom edge is r's exactly, as divide's last child's is.
        const h = Math.min(this.headerHeight, r.height / 2);
        const top = r.y + h;
        return [{ x: r.x, y: r.y, width: r.width, height: h }, { x: r.x, y: top, width: r.width, height: r.y + r.height - top }];
    }

    /**
     * Sets each tile's relative geometry, first to last, skipping those
     * already there. A write that would turn a neighbour inside out is
     * ignored by KWin (KWIN-NOTES.md 24), but a later one in the pass moves
     * that edge first, so another pass finishes the job.
     */
    private write(tiles: Tile[], rects: QRect[]): void {
        for (let pass = 0; pass <= tiles.length; pass++) {
            let wrote = false;
            tiles.forEach((t, i) => {
                const r = rects[i] as QRect;
                if (near(t.relativeGeometry, r)) return;
                this.unlock();
                t.relativeGeometry = r;
                wrote = true;
            });
            if (!wrote) return;
        }
    }
}

function extent(t: Tile, axis: Axis): number {
    return axis === "row" ? t.relativeGeometry.width : t.relativeGeometry.height;
}

/**
 * Whether a tile at a is where b wants it: a far-below-a-pixel difference
 * counts as none, unless it moves an edge onto or off the output's edge,
 * where KWin pads the window fully, by exact comparison (KWIN-NOTES.md 6).
 * KWin's moves of a neighbour's edge can leave one a rounding error short
 * of it (0.44 + 0.5599999999999998).
 */
function near(a: QRect, b: QRect): boolean {
    const close = Math.abs(a.x - b.x) <= EPSILON && Math.abs(a.y - b.y) <= EPSILON && Math.abs(a.width - b.width) <= EPSILON && Math.abs(a.height - b.height) <= EPSILON;
    return close && a.x > 0 === b.x > 0 && a.y > 0 === b.y > 0 && a.x + a.width < 1 === b.x + b.width < 1 && a.y + a.height < 1 === b.y + b.height < 1;
}

/**
 * r divided along axis by weights; the outer edges are r's exactly: KWin
 * keeps a tile's edges, taking a written rect's right as x + width
 * (KWIN-NOTES.md 6), so each width is the difference of two edges, and the
 * last child's right edge reads back as r's. One a rounding error short of
 * the output's edge would never hold: KWin puts it back on that edge (24),
 * and the driver would write it again on every apply.
 */
export function divide(r: QRect, axis: Axis, weights: number[]): QRect[] {
    const row = axis === "row";
    const start = row ? r.x : r.y;
    const length = row ? r.width : r.height;
    const edges = [start];
    let sum = 0;
    weights.forEach((w, i) => {
        sum += w;
        edges.push(i === weights.length - 1 ? start + length : start + length * sum);
    });
    return weights.map((_w, i) => {
        const from = edges[i] as number;
        const to = edges[i + 1] as number;
        return row ? { x: from, y: r.y, width: to - from, height: r.height } : { x: r.x, y: from, width: r.width, height: to - from };
    });
}

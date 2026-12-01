// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The user's own custom-tile layout and padding of a root, as the driver found it
// before its first write there, so it can be put back when Tessellate stops
// (PLAN.md, UX principle 5). KWin saves every layout change to kwinrc
// (KWIN-NOTES.md 28), so without this the user's layout would be gone for
// good. Pure: reads tiles, writes nothing.

import { LayoutDirection, type Tile, type Window } from "kwin-api";
import type { QSize } from "kwin-api/qt";
import type { LayoutNode, WinRef } from "../engine/index.js";

/** A root's layout as a LayoutNode the reconciler can build, each tile's minimum size, tile by tile in the same shape, and the root's padding. */
export interface Snapshot {
    /** null for a root with no tiles; undefined if it can't be rebuilt (a floating layout). */
    layout: LayoutNode | null | undefined;
    minimums: Minimums;
    /** The root's, which KWin gives every tile (KWIN-NOTES.md 6) and saves per root (28). */
    padding: number;
}

export interface Minimums {
    size: QSize;
    /** A leaf's own direction, which KWin keeps (and saves) though it lays out nothing; a tile the driver reuses keeps the one it had. */
    direction: LayoutDirection;
    children: Minimums[];
}

/**
 * Takes the snapshot. Slots are the user's leaves, holding the windows
 * they managed that `ref` names (the ones Tessellate manages; others are
 * left out). Node ids are the tiles' paths, so they never clash with the
 * engine's (n1, n2, ...).
 */
export function takeSnapshot(root: Tile, ref: (w: Window) => WinRef | null): Snapshot {
    const minimums = (t: Tile): Minimums => ({
        size: { width: t.minimumSize.width, height: t.minimumSize.height },
        direction: t.layoutDirection,
        children: t.tiles.map(minimums),
    });
    let floating = false;
    const node = (t: Tile, id: string): LayoutNode => {
        const children = t.tiles;
        if (children.length === 0) {
            const windows = t.windows.map(ref).filter((r): r is WinRef => r !== null);
            return { kind: "slot", id, windows, visible: windows[0] ?? "", header: false };
        }
        if (t.layoutDirection === LayoutDirection.Floating) floating = true;
        const axis = t.layoutDirection === LayoutDirection.Vertical ? "column" : "row";
        const extents = children.map((c) => (axis === "row" ? c.relativeGeometry.width : c.relativeGeometry.height));
        const total = extents.reduce((a, b) => a + b, 0);
        const weights = extents.map((e) => (total > 0 && e > 0 ? e / total : 1 / children.length));
        return { kind: "split", id, axis, weights, children: children.map((c, i) => node(c, `${id}/${i}`)) };
    };
    const tiles = root.tiles;
    // The root stands for the top split, and a lone leaf is a slot under it
    // (shape.ts). A lone group can't be built under the root, so it is
    // built as the root (its minimum sizes are then not put back).
    const layout = tiles.length === 0 ? null : tiles.length === 1 ? node(tiles[0]!, "user/0") : node(root, "user");
    return { layout: floating ? undefined : layout, minimums: minimums(root), padding: root.padding };
}

/** Each tile's minimum size and direction to put back, walking KWin's tiles and the snapshot's together. */
export function minimumsOf(tile: Tile, m: Minimums): { tile: Tile; size: QSize; direction: LayoutDirection }[] {
    const out = [{ tile, size: m.size, direction: m.direction }];
    const tiles = tile.tiles;
    if (tiles.length === m.children.length) tiles.forEach((t, i) => out.push(...minimumsOf(t, m.children[i]!)));
    return out;
}

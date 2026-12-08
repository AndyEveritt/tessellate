// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Tile minimum sizes (PLAN.md, "Sizes"). KWin ignores a geometry write that
// would take a tile to its minimum or below, and copies a parent's minimum
// into each new tile (KWIN-NOTES.md 22, 24), so while the driver writes,
// every tile's minimum is 0 (lower). Between writes each tile the driver
// built has the minimum its windows need (tighten), so KWin itself stops a
// user's edge drag at COSMIC's minimum window size (102, 103).

import type { Tile } from "kwin-api";
import type { QSize } from "kwin-api/qt";
import type { Axis } from "../engine/index.js";
import type {} from "./kwin.js";
import { forEachTile, type Mirror } from "./reconcile.js";
import { isWrapper } from "./shape.js";

const NONE: QSize = { width: 0, height: 0 };

function set(tile: Tile, size: QSize): void {
    const min = tile.minimumSize;
    if (min.width !== size.width || min.height !== size.height) tile.minimumSize = size;
}

/** Sets the minimum size of tile and every tile below it to 0. */
export function lower(tile: Tile): void {
    forEachTile(tile, (t) => set(t, NONE));
}

/**
 * Gives each tile below the root the least size its windows need, relative
 * to the root (min, KWin's units), writing only those that differ. A
 * slot's tile, or a stack's column, gets min; a group the sum of its
 * children's along its axis and the largest across. Each axis is capped at
 * the tile's own size: a window already smaller keeps its size, and a
 * minimum above a tile's size would refuse it any change (102). A stack's
 * header and body get 0, so a drag of the body's edge meets its column's
 * minimum (102). The root keeps its own (MINIMUM_SIZE). The spacer
 * wrapper's tiles (shape.ts) get their own size along the wrapper's axis,
 * spacers 0 across: a move of an edge between a spacer and the layout
 * takes one of the two to its minimum or below, and KWin refuses it, as
 * it does at the screen's edge (102), while the splits inside the layout
 * move as before.
 */
export function tighten(root: Mirror, min: QSize): void {
    const visit = (m: Mirror, held: Axis | null): QSize => {
        const shape = m.shape;
        let size: QSize;
        if (shape?.kind === "group" && shape.sizes.kind === "weights") {
            const kids = m.children.map((c) => visit(c, shape.fixed ? shape.axis : null));
            const sum = (k: "width" | "height") => kids.reduce((a, s) => a + s[k], 0);
            const most = (k: "width" | "height") => Math.max(0, ...kids.map((s) => s[k]));
            size = shape.axis === "row" ? { width: sum("width"), height: most("height") } : { width: most("width"), height: sum("height") };
        } else {
            m.children.forEach((c) => set(c.tile, NONE));
            size = shape?.kind === "leaf" && isWrapper(shape) ? NONE : min;
        }
        // Capped at the tile's size: also stops a sum of children's sizes
        // from exceeding the group's by a rounding error.
        const r = m.tile.relativeGeometry;
        const capped = { width: Math.min(size.width, r.width), height: Math.min(size.height, r.height) };
        if (held === "row") capped.width = r.width;
        if (held === "column") capped.height = r.height;
        set(m.tile, capped);
        return capped;
    };
    const shape = root.shape;
    root.children.forEach((c) => visit(c, shape?.kind === "group" && shape.fixed ? shape.axis : null));
}

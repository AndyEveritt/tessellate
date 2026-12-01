// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Test helper (not shipped): what KWin's tiles should look like for a
// layout, written from PLAN.md rather than from the driver's code, so a
// driver test compares KWin's state with the plan and not with itself.

import { LayoutDirection, type Tile, type Window } from "kwin-api";
import type { QRect } from "kwin-api/qt";
import type { LayoutNode, WinRef } from "../engine/index.js";

export interface CheckOptions {
    /** Resolves WinRefs; without it, windows aren't checked. */
    window?(ref: WinRef): Window | null;
    /** A stack header's height in px (default 32). */
    headerHeight?: number;
    /** Also check each window's Window.tile (only meaningful on the current desktop, after flush). */
    windowTiles?: boolean;
}

/**
 * How root's tree differs from layout, as messages (empty if it doesn't):
 * every engine node is one tile, same-direction nesting included, with the
 * layout's directions and relative geometry (1e-6); a stack is a column of
 * a header tile (headerHeight px, at most half) and a body tile with every
 * member; a plain slot is a leaf with its windows; a layout of one plain
 * slot is the root's only child. No tile holds any other window.
 */
export function layoutMismatches(root: Tile, layout: LayoutNode | null, opts: CheckOptions = {}): string[] {
    const out: string[] = [];
    const header = (opts.headerHeight ?? 32) / root.absoluteGeometry.height;
    const full = { x: 0, y: 0, width: 1, height: 1 };
    const fail = (path: string, what: string) => out.push(`${path || "root"}: ${what}`);

    const windows = (tile: Tile, path: string, refs: WinRef[]): void => {
        const resolve = opts.window;
        if (!resolve) return;
        const want = refs.map((r) => resolve(r)).filter((w): w is Window => !!w);
        const names = (ws: Window[]) => ws.map((w) => w.caption).sort().join(", ");
        if (names(tile.windows) !== names(want)) fail(path, `windows [${names(tile.windows)}], want [${names(want)}]`);
        if (opts.windowTiles) want.filter((w) => w.tile !== tile).forEach((w) => fail(path, `${w.caption}.tile is another tile`));
    };
    const group = (tile: Tile, path: string, axis: "row" | "column", kids: number): boolean => {
        if (tile.tiles.length !== kids) return fail(path, `${tile.tiles.length} children, want ${kids}`), false;
        const dir = axis === "row" ? LayoutDirection.Horizontal : LayoutDirection.Vertical;
        if (kids > 1 && tile.layoutDirection !== dir) fail(path, `direction ${tile.layoutDirection}, want ${dir}`);
        windows(tile, path, []);
        return true;
    };
    const leaf = (tile: Tile, path: string, refs: WinRef[]): void => {
        if (tile.tiles.length > 0) fail(path, `${tile.tiles.length} children, want a leaf`);
        windows(tile, path, refs);
    };
    const geometry = (tile: Tile, path: string, r: QRect): void => {
        const g = tile.relativeGeometry;
        const off = (["x", "y", "width", "height"] as const).some((k) => Math.abs(g[k] - r[k]) > 1e-6);
        if (off) fail(path, `geometry ${show(g)}, want ${show(r)}`);
    };
    const stack = (tile: Tile, path: string, refs: WinRef[], r: QRect): void => {
        if (!group(tile, path, "column", 2)) return;
        const h = Math.min(header, r.height / 2);
        const [head, body] = tile.tiles as [Tile, Tile];
        geometry(head, `${path}/header`, { ...r, height: h });
        geometry(body, `${path}/body`, { ...r, y: r.y + h, height: r.height - h });
        leaf(head, `${path}/header`, []);
        leaf(body, `${path}/body`, refs);
    };
    const node = (tile: Tile, path: string, n: LayoutNode, r: QRect): void => {
        geometry(tile, path, r);
        if (n.kind === "slot") return n.header ? stack(tile, path, n.windows, r) : leaf(tile, path, n.windows);
        if (!group(tile, path, n.axis, n.children.length)) return;
        const row = n.axis === "row";
        let at = 0;
        n.children.forEach((c, i) => {
            const w = n.weights[i] as number;
            const from = at;
            at += w;
            const to = i === n.children.length - 1 ? 1 : at;
            const child = row
                ? { x: r.x + from * r.width, y: r.y, width: (to - from) * r.width, height: r.height }
                : { x: r.x, y: r.y + from * r.height, width: r.width, height: (to - from) * r.height };
            node(tile.tiles[i] as Tile, `${path}/${i}`, c, child);
        });
    };

    if (!layout) group(root, "", "row", 0);
    else if (layout.kind === "slot" && !layout.header) {
        if (group(root, "", "row", 1)) node(root.tiles[0] as Tile, "/0", layout, full);
    } else node(root, "", layout, full);
    return out;
}

function show(r: QRect): string {
    return [r.x, r.y, r.width, r.height].map((v) => Math.round(v * 1e4) / 1e4).join(",");
}

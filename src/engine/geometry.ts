// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Rectangles from the tree. Directional queries and the UI use them.

import { forEachNode, nodeWindows } from "./tree.js";
import type { Node, NodeId, Rect, WinRef, Workspace } from "./types.js";

/**
 * The rectangle of every node below root, groups included; the leaves and
 * stacks tile area (integer pixels) exactly. Rounding rule: a group of extent L starting at s puts the
 * edge after child i at s + round(L * (w0 + ... + wi)), and the last edge at
 * s + L. Each child spans from the previous edge to its own, so neighbours
 * share edges: no gaps, no overlaps, and rounding error never accumulates
 * past half a pixel. A tiny weight can round to a zero-size child.
 */
export function rects(root: Node | null, area: Rect): Map<NodeId, Rect> {
    const out = new Map<NodeId, Rect>();
    const place = (node: Node, r: Rect): void => {
        out.set(node.id, r);
        if (node.kind !== "group") return;
        const row = node.axis === "row";
        const start = row ? r.x : r.y;
        const end = start + (row ? r.width : r.height);
        let cumulative = 0;
        let edge = start;
        node.children.forEach((child, i) => {
            cumulative += node.weights[i] ?? 0;
            const last = i === node.children.length - 1;
            const rounded = start + Math.round((end - start) * cumulative);
            const next = last ? end : Math.min(Math.max(rounded, edge), end);
            const size = next - edge;
            place(child, row ? { ...r, x: edge, width: size } : { ...r, y: edge, height: size });
            edge += size;
        });
    };
    if (root) place(root, area);
    return out;
}

/**
 * Each tiled window's rectangle in ws's work area (stack members share one);
 * empty before setArea. In monocle every tiled window has the whole work
 * area, where the driver puts it, not its tree rectangle.
 */
export function windowRects(ws: Workspace): Map<WinRef, Rect> {
    const out = new Map<WinRef, Rect>();
    const { area } = ws;
    if (!area) return out;
    const byNode = rects(ws.root, area);
    forEachNode(ws.root, ({ node }) => {
        const r = ws.monocle ? { ...area } : byNode.get(node.id);
        if (r) nodeWindows(node).forEach((win) => out.set(win, r));
    });
    return out;
}

// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Rectangles from the tree. Directional queries and the UI use them.

import type { Node, NodeId, Rect } from "./types.js";

/**
 * The rectangle of every leaf and stack below root, tiling area (integer
 * pixels) exactly. Rounding rule: a group of extent L starting at s puts the
 * edge after child i at s + round(L * (w0 + ... + wi)), and the last edge at
 * s + L. Each child spans from the previous edge to its own, so neighbours
 * share edges: no gaps, no overlaps, and rounding error never accumulates
 * past half a pixel. A tiny weight can round to a zero-size child.
 */
export function rects(root: Node | null, area: Rect): Map<NodeId, Rect> {
    const out = new Map<NodeId, Rect>();
    const place = (node: Node, r: Rect): void => {
        if (node.kind !== "group") {
            out.set(node.id, r);
            return;
        }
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

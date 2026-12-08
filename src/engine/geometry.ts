// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Rectangles from the tree. Directional queries and the UI use them.

import { forEachNode, nodeWindows } from "./tree.js";
import type { EngineOptions, Extent, Node, NodeId, Rect, WinRef, Workspace } from "./types.js";

/** A size in logical px. */
export interface Size {
    width: number;
    height: number;
}

/** EngineOptions.maxWindowSize resolved: per axis, tile px, 0 for no cap. */
export type Cap = Size;

/**
 * The window sizes on one workspace: min, the least extent of a window's
 * tile in logical px (EngineOptions.minWindowSize), and max, the cap on
 * each window's share of the layout in tile px (maxWindowSize; 0: none).
 */
export interface WindowSizes {
    min: Size;
    max: Cap;
}

/**
 * The options' window sizes resolved against a work area (frame): px as
 * given, a fraction as Math.round(fraction * the area's extent) along its
 * axis (0 with no area). A cap is never below the minimum on its axis, so a
 * screen where a fraction resolves smaller still fits one window.
 */
export function windowSizes(options: EngineOptions, frame: Rect | null): WindowSizes {
    const px = (e: Extent, extent: number | undefined): number => (typeof e === "number" ? e : extent === undefined ? 0 : Math.round(e.fraction * extent));
    const { minWindowSize: least, maxWindowSize: most } = options;
    const min = { width: px(least.width, frame?.width), height: px(least.height, frame?.height) };
    const cap = (e: Extent, extent: number | undefined, floor: number): number => {
        const v = px(e, extent);
        return v > 0 ? Math.max(v, floor) : 0;
    };
    return { min, max: { width: cap(most.width, frame?.width, min.width), height: cap(most.height, frame?.height, min.height) } };
}

/** windowSizes over ws's work area, else its output. */
export function sizesOn(options: EngineOptions, ws: Workspace): WindowSizes {
    return windowSizes(options, ws.area ?? ws.outputGeometry);
}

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
 * The extent node's windows would take at the cap, each at most cap: a
 * window or stack the cap, a group along its axis the sum of its
 * children's, across it the largest. Infinity on an axis with no cap.
 */
export function naturalSize(node: Node, cap: Cap): { width: number; height: number } {
    if (node.kind !== "group") return oneWindow(cap);
    const sizes = node.children.map((c) => naturalSize(c, cap));
    const sum = (k: "width" | "height") => sizes.reduce((a, s) => a + s[k], 0);
    const most = (k: "width" | "height") => Math.max(...sizes.map((s) => s[k]));
    return node.axis === "row" ? { width: sum("width"), height: most("height") } : { width: most("width"), height: sum("height") };
}

/** One window's natural size: the cap, Infinity on an axis with none. */
function oneWindow(cap: Cap): { width: number; height: number } {
    return { width: cap.width > 0 ? cap.width : Infinity, height: cap.height > 0 ? cap.height : Infinity };
}

/** frame shrunk on each axis to at most size (whole px), centred in it, the odd pixel on the right or bottom. */
function centred(frame: Rect, size: { width: number; height: number }): Rect {
    const width = Math.min(frame.width, Math.round(size.width));
    const height = Math.min(frame.height, Math.round(size.height));
    return { x: frame.x + Math.floor((frame.width - width) / 2), y: frame.y + Math.floor((frame.height - height) / 2), width, height };
}

/**
 * The rectangle ws's tree is laid out in (rects): frame (by default the
 * work area) shrunk on each axis to the tree's natural size at the cap,
 * centred. Its extent depends only on the tree's shape, never its weights,
 * so a resize moves splits inside it and its outer edges stay. frame
 * itself with no cap or no tree; null with no frame. Not stored: every
 * command can change the tree.
 */
export function treeArea(ws: Workspace, cap: Cap, frame: Rect | null = ws.area): Rect | null {
    if (!frame || !ws.root || !(cap.width > 0 || cap.height > 0)) return frame;
    return centred(frame, naturalSize(ws.root, cap));
}

/**
 * The rectangle ws's layout() fills: in monocle one window's at the cap,
 * centred in frame (the whole of it with no cap), else treeArea.
 */
export function layoutArea(ws: Workspace, cap: Cap, frame: Rect | null = ws.area): Rect | null {
    if (!ws.monocle || !frame || !(cap.width > 0 || cap.height > 0)) return treeArea(ws, cap, frame);
    return centred(frame, oneWindow(cap));
}

/**
 * Each tiled window's rectangle in ws's tree area (stack members share
 * one); empty before setArea. In monocle every tiled window has the one
 * slot's rectangle (layoutArea), where the driver puts it, not its tree
 * rectangle.
 */
export function windowRects(ws: Workspace, cap: Cap): Map<WinRef, Rect> {
    const out = new Map<WinRef, Rect>();
    const area = layoutArea(ws, cap);
    if (!area) return out;
    const byNode = rects(ws.root, area);
    forEachNode(ws.root, ({ node }) => {
        const r = ws.monocle ? { ...area } : byNode.get(node.id);
        if (r) nodeWindows(node).forEach((win) => out.set(win, r));
    });
    return out;
}

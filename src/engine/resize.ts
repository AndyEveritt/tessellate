// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Resize (docs/cosmic-tiling-rules.md §6, cases R1-R8, Rd1-Rd3): keyboard
// resize with no mode (PLAN.md D6), and reading back sizes the user set
// through KWin.

import type { ResizeCommand, ResizedCommand } from "./commands.js";
import { rects, treeArea } from "./geometry.js";
import { selectedNode } from "./selection.js";
import { climb, renormalise } from "./tree.js";
import { axisOf, isForward, wsKey, type Axis, type EngineOptions, type Node, type NodeId, type EngineState, type Rect } from "./types.js";

/**
 * Moves one split of the selected node's ancestors step px in cmd.dir. The
 * split is COSMIC's (§6 rule 1): the nearest ancestor along dir's axis where
 * the node has a neighbour towards dir (it grows), else one with a neighbour
 * on the other side (it shrinks). Only the two children either side of the
 * split change (rule 2), and the shrinking one stops at the minimum its
 * windows need (rule 4; see minExtent). Pixels are those of rects() over the
 * tree area in the work area (else the output); with neither, nothing
 * changes. The tree area's outer edges stay (it depends on the tree's shape
 * alone), so they act as the screen's edges do.
 */
export function resize(state: EngineState, cmd: ResizeCommand): string[] {
    const ws = state.workspaces.get(wsKey(cmd.ws));
    const from = ws && selectedNode(state, ws);
    const frame = ws && treeArea(ws, state.options.maxWindowSize, ws.area ?? ws.outputGeometry);
    const step = cmd.step ?? 48;
    // In monocle one window fills the screen: there is no visible split to move.
    if (!ws || ws.monocle || !from || !frame || !(step > 0 && Number.isFinite(step))) return [];
    const axis = axisOf(cmd.dir);
    const forward = isForward(cmd.dir);
    const grow = climb(ws.root, from, axis, forward);
    const at = grow ?? climb(ws.root, from, axis, !forward);
    if (!at) return [];
    // The split lies between children before and before + 1; it moves forward or back.
    const before = at.index - (grow ? (forward ? 0 : 1) : forward ? 1 : 0);
    const [gainer, loser] = forward ? [before, before + 1] : [before + 1, before];
    const g = at.parent;
    const r = rects(ws.root, frame).get(g.id) as Rect;
    const length = axis === "row" ? r.width : r.height;
    const room = (g.weights[loser] as number) * length - minExtent(g.children[loser] as Node, axis, state.options);
    const px = Math.min(step, room);
    if (!(px > 0)) return [];
    g.weights[gainer] = (g.weights[gainer] as number) + px / length;
    g.weights[loser] = (g.weights[loser] as number) - px / length;
    return [wsKey(cmd.ws)];
}

/**
 * The least extent along axis that keeps every window below node at the
 * minimum window size (at least 1 px, so a weight never reaches 0). COSMIC
 * checks only the two children at the split; checking their windows too
 * means a group never squeezes a nested window below the minimum.
 */
function minExtent(node: Node, axis: Axis, options: EngineOptions): number {
    if (node.kind !== "group") return Math.max(1, axis === "row" ? options.minWindowSize.width : options.minWindowSize.height);
    const mins = node.children.map((c) => minExtent(c, axis, options));
    return node.axis === axis ? mins.reduce((a, b) => a + b, 0) : Math.max(...mins);
}

/**
 * Reads back the sizes the user gave KWin's tiles (an edge drag, the Meta+T
 * editor). The report holds each tile's geometry in one unit (KWin's
 * relative geometry), keyed by node id; a group it omits is its children's
 * bounding box, so a driver that flattens same-axis groups can report its
 * tiles alone.
 *
 * A drag moves one boundary (KWIN-NOTES.md 67). A group whose extent along
 * its own axis changed had an outer edge moved: KWin gave the change to its
 * first or last child (and, once that child reached its minimum size,
 * pushed the next split, 103), where COSMIC rescales the group's children
 * (`update_geometry`). So that group keeps its weights and the driver's
 * next apply moves its children into place, as in COSMIC. Every other group
 * takes its children's extents along its axis, renormalised: the split the
 * user moved, as KWin shows it. Then a child the drag shrank below the
 * minimum its windows need (a window already smaller keeps its size, see
 * floor) gets back up to it: in a group that read its extents, from the
 * siblings that grew (undoing that much of the drag); in a rescaled one,
 * from any sibling with room, nearest first. KWin's tile minimums stop most
 * drags at the minimum already (driver); this catches the rest (102).
 *
 * The old geometry is the engine's own weights over the report's top box.
 * A group changes only when every child has a usable extent and the result
 * differs from its weights by more than 1e-6, so echoes of the driver's own
 * writes change nothing; a group whose old rectangle is unknown (an
 * ancestor's report was unusable) reads its extents and keeps no minimum.
 */
export function resized(state: EngineState, cmd: ResizedCommand): string[] {
    const ws = state.workspaces.get(wsKey(cmd.ws));
    // In monocle KWin's tiles are the one monocle slot, not the tree: nothing to read back.
    if (!ws?.root || ws.monocle) return [];
    const now = new Map<NodeId, Rect>();
    const measure = (node: Node): Rect | null => {
        const kids = node.kind === "group" ? node.children.map(measure) : [];
        const own = usable(cmd.geometry.get(node.id));
        const r = own ?? (kids.length > 0 && kids.every((k) => k !== null) ? usable(boundingBox(kids as Rect[])) : null);
        if (r) now.set(node.id, r);
        return r;
    };
    const top = measure(ws.root);
    // The report's top box is the tree area's, not the whole work area's when the layout is capped.
    const frame = treeArea(ws, state.options.maxWindowSize, ws.area ?? ws.outputGeometry);
    // Report units to logical px along each axis, for the minimum sizes.
    const scale = top && frame ? { row: frame.width / top.width, column: frame.height / top.height } : null;
    let changed = false;
    // before: node's rectangle by the engine's weights; after: by the weights it ends with.
    const visit = (node: Node, before: Rect | null, after: Rect | null): void => {
        if (node.kind !== "group") return;
        const old = node.weights.slice();
        const box = now.get(node.id);
        const kids = node.children.map((c) => now.get(c.id));
        if (box && kids.every((k) => k !== undefined)) {
            const rescaled = before !== null && Math.abs(along(before, node.axis) - along(box, node.axis)) > 1e-6;
            let weights = rescaled ? old : renormalise((kids as Rect[]).map((k) => along(k, node.axis)));
            const px = scale?.[node.axis];
            if (before && after && px && Number.isFinite(px)) {
                const befores = divide(before, node.axis, old);
                const sizes = fit(
                    weights.map((w) => w * along(after, node.axis) * px),
                    befores.map((r) => along(r, node.axis) * px),
                    node.children.map((c, i) => floor(c, befores[i] as Rect, node.axis, px, state.options)),
                    !rescaled,
                );
                weights = renormalise(sizes);
            }
            if (weights.every((w) => w > 0) && weights.some((w, i) => Math.abs(w - (node.weights[i] as number)) > 1e-6)) {
                node.weights = weights;
                changed = true;
            }
        }
        const befores = before ? divide(before, node.axis, old) : [];
        const afters = after ? divide(after, node.axis, node.weights) : [];
        node.children.forEach((c, i) => visit(c, befores[i] ?? null, afters[i] ?? null));
    };
    visit(ws.root, top, top);
    return changed ? [wsKey(cmd.ws)] : [];
}

/**
 * The least extent along axis, in px, that node may be dragged to: each
 * window's minimum, or its size before (r, scaled by px) if that is less,
 * so a window already below the minimum keeps its size. The driver gives
 * KWin's tiles the same minimums.
 */
function floor(node: Node, r: Rect, axis: Axis, px: number, options: EngineOptions): number {
    if (node.kind !== "group") return Math.min(minExtent(node, axis, options), along(r, axis) * px);
    const parts = divide(r, node.axis, node.weights).map((c, i) => floor(node.children[i] as Node, c, axis, px, options));
    return node.axis === axis ? parts.reduce((a, b) => a + b, 0) : Math.max(...parts);
}

/**
 * sizes with each one below its floor raised to it, taking from siblings
 * nearest first: only what a sibling grew by since before (grewOnly), else
 * whatever keeps it at its own floor. All in px.
 */
function fit(sizes: number[], before: number[], floors: number[], grewOnly: boolean): number[] {
    const out = sizes.slice();
    const at = (a: number[], i: number) => a[i] as number;
    out.forEach((_s, i) => {
        let need = at(floors, i) - at(out, i);
        for (let d = 1; need > 1e-6 && d < out.length; d++) {
            for (const j of [i + d, i - d]) {
                if (j < 0 || j >= out.length || need <= 1e-6) continue;
                const spare = at(out, j) - at(floors, j);
                const take = Math.max(0, Math.min(need, grewOnly ? Math.min(spare, at(out, j) - at(before, j)) : spare));
                out[j] = at(out, j) - take;
                out[i] = at(out, i) + take;
                need -= take;
            }
        }
    });
    return out;
}

function along(r: Rect, axis: Axis): number {
    return axis === "row" ? r.width : r.height;
}

/** r divided along axis by weights. */
function divide(r: Rect, axis: Axis, weights: number[]): Rect[] {
    let start = axis === "row" ? r.x : r.y;
    return weights.map((w) => {
        const size = w * along(r, axis);
        const out = axis === "row" ? { ...r, x: start, width: size } : { ...r, y: start, height: size };
        start += size;
        return out;
    });
}

/** r if it is a rectangle with finite coordinates and a positive size, else null. */
function usable(r: Rect | undefined): Rect | null {
    if (!r || ![r.x, r.y, r.width, r.height].every((v) => typeof v === "number" && Number.isFinite(v))) return null;
    return r.width > 0 && r.height > 0 ? r : null;
}

function boundingBox(rs: Rect[]): Rect {
    const x = Math.min(...rs.map((r) => r.x));
    const y = Math.min(...rs.map((r) => r.y));
    const right = Math.max(...rs.map((r) => r.x + r.width));
    const bottom = Math.max(...rs.map((r) => r.y + r.height));
    return { x, y, width: right - x, height: bottom - y };
}

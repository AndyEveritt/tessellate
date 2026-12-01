// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Resize (docs/cosmic-tiling-rules.md §6, cases R1-R8, Rd1-Rd3): keyboard
// resize with no mode (PLAN.md D6), and reading back sizes the user set
// through KWin.

import type { ResizeCommand, ResizedCommand } from "./commands.js";
import { rects } from "./geometry.js";
import { selectedNode } from "./selection.js";
import { climb, renormalise } from "./tree.js";
import { wsKey, type Axis, type EngineOptions, type Node, type EngineState, type Rect } from "./types.js";

/**
 * Moves one split of the selected node's ancestors step px in cmd.dir. The
 * split is COSMIC's (§6 rule 1): the nearest ancestor along dir's axis where
 * the node has a neighbour towards dir (it grows), else one with a neighbour
 * on the other side (it shrinks). Only the two children either side of the
 * split change (rule 2), and the shrinking one stops at the minimum its
 * windows need (rule 4; see minExtent). Pixels are those of rects() over the
 * work area (else the output); with neither, nothing changes.
 */
export function resize(state: EngineState, cmd: ResizeCommand): string[] {
    const ws = state.workspaces.get(wsKey(cmd.ws));
    const from = ws && selectedNode(state, ws);
    const frame = ws && (ws.area ?? ws.outputGeometry);
    const step = cmd.step ?? 48;
    // In monocle one window fills the screen: there is no visible split to move.
    if (!ws || ws.monocle || !from || !frame || !(step > 0 && Number.isFinite(step))) return [];
    const axis: Axis = cmd.dir === "left" || cmd.dir === "right" ? "row" : "column";
    const forward = cmd.dir === "right" || cmd.dir === "down";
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
 * Sets each group's weights to its children's extents along its axis, as
 * reported. A group takes new weights only when every child has a usable
 * extent and they differ from its weights by more than 1e-6 (echoes of the
 * driver's own writes then change nothing); other groups keep theirs. Groups
 * the report omits get their children's bounding box, so a driver that
 * flattens same-axis groups can report its tiles alone.
 */
export function resized(state: EngineState, cmd: ResizedCommand): string[] {
    const ws = state.workspaces.get(wsKey(cmd.ws));
    let changed = false;
    const visit = (node: Node): Rect | null => {
        const own = usable(cmd.geometry.get(node.id));
        if (node.kind !== "group") return own;
        const kids = node.children.map(visit);
        const boxes = kids.filter((r): r is Rect => r !== null);
        if (boxes.length < kids.length) return own;
        const extents = boxes.map((r) => (node.axis === "row" ? r.width : r.height));
        const weights = renormalise(extents);
        if (weights.every((w) => w > 0) && weights.some((w, i) => Math.abs(w - (node.weights[i] as number)) > 1e-6)) {
            node.weights = weights;
            changed = true;
        }
        return own ?? usable(boundingBox(boxes));
    };
    // In monocle KWin's tiles are the one monocle slot, not the tree: nothing to read back.
    if (ws?.root && !ws.monocle) visit(ws.root);
    return changed ? [wsKey(cmd.ws)] : [];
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

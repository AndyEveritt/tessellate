// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Directional focus between the floating and the tiled windows of a
// workspace (PLAN.md D15; docs/cosmic-tiling-rules.md §12, docs/questions.md
// Q8). COSMIC never crosses between its two layers with Super+arrows:
// from a tiled window it walks the tree, from a floating one it looks
// only at the other floating windows. Tessellate crosses, by geometry:
// a window's centre must lie strictly that way from the focused window's,
// and the nearest by KWin's own score for Switch to Window to the Right
// (useractions.cpp switchWindow: distance along the direction, plus the
// offset across it, plus offset²/distance) wins.
//   - From a floating window: the nearest window that way, floating or
//     tiled (a stack by its active member, monocle by the window it shows).
//   - From a tiled window: COSMIC's tree walk, unless a floating window
//     that way scores no worse than the window the walk names, or the walk
//     is at the edge of the tree.
// Ties go to the first candidate: floating windows in the order given
// (the controller's stacking order, topmost first), then tiled ones in tree
// order; a floating window before a tiled one, since it is drawn above.

import { layoutArea, rects, type Cap } from "./geometry.js";
import { monocleVisible } from "./layout.js";
import { findWindow, forEachNode } from "./tree.js";
import type { Direction, Rect, WinRef, Workspace } from "./types.js";

/**
 * The frames (global logical px, as the work area) of a workspace's
 * floating windows that show, in stacking order, topmost first: what the
 * controller sees in KWin and the engine can't. Windows not in the
 * workspace's floating set are ignored.
 */
export type FloatingFrames = ReadonlyMap<WinRef, Rect>;

type Target = { kind: "window"; win: WinRef } | { kind: "edge"; dir: Direction };

interface Candidate {
    win: WinRef;
    rect: Rect;
}

/** frames, less the windows that don't float on ws. */
export function floatingOn(ws: Workspace, frames: FloatingFrames): Candidate[] {
    const out: Candidate[] = [];
    frames.forEach((rect, win) => {
        if (ws.floating.has(win)) out.push({ win, rect });
    });
    return out;
}

/**
 * The tiled windows of ws that show, with their rectangles, in tree order:
 * each leaf, each stack by its active member (PLAN.md D10), and in monocle
 * only the window it shows, over the layout's area (layoutArea). Empty
 * with no area yet.
 */
export function tiledOn(ws: Workspace, cap: Cap): Candidate[] {
    const frame = layoutArea(ws, cap, ws.area ?? ws.outputGeometry);
    if (!frame) return [];
    if (ws.monocle) {
        const shown = monocleVisible(ws);
        return shown === null ? [] : [{ win: shown, rect: { ...frame } }];
    }
    const byNode = rects(ws.root, frame);
    const out: Candidate[] = [];
    forEachNode(ws.root, ({ node }) => {
        const rect = byNode.get(node.id);
        if (!rect) return;
        if (node.kind === "leaf") out.push({ win: node.window, rect });
        else if (node.kind === "stack") out.push({ win: node.windows[node.active] as WinRef, rect });
    });
    return out;
}

/**
 * KWin's score for a window at `to` from one at `from` in direction dir
 * (lower is nearer), from their centres; null unless to's centre lies
 * strictly that way.
 */
export function score(from: Rect, to: Rect, dir: Direction): number | null {
    const [fx, fy] = [from.x + from.width / 2, from.y + from.height / 2];
    const [tx, ty] = [to.x + to.width / 2, to.y + to.height / 2];
    const along = dir === "left" || dir === "right";
    const distance = dir === "right" ? tx - fx : dir === "left" ? fx - tx : dir === "down" ? ty - fy : fy - ty;
    const offset = Math.abs(along ? ty - fy : tx - fx);
    return distance > 0 ? distance + offset + (offset * offset) / distance : null;
}

/** The candidate nearest from `from` in dir, the first on a tie; null if none lies that way. */
function nearest(from: Rect, candidates: readonly Candidate[], dir: Direction): { win: WinRef; score: number } | null {
    let best: { win: WinRef; score: number } | null = null;
    for (const c of candidates) {
        const s = score(from, c.rect, dir);
        // Strict < keeps the first on a tie.
        if (s !== null && (best === null || s < best.score)) best = { win: c.win, score: s };
    }
    return best;
}

/**
 * From the floating window win (its frame `from`): the nearest window that
 * way among ws's other floating windows and its tiled ones; none, the edge
 * (the controller then goes on to the screen that way, as from the tree).
 */
export function fromFloating(ws: Workspace, win: WinRef, from: Rect, dir: Direction, frames: FloatingFrames, cap: Cap): Target {
    const candidates = floatingOn(ws, frames).filter((c) => c.win !== win).concat(tiledOn(ws, cap));
    const best = nearest(from, candidates, dir);
    return best ? { kind: "window", win: best.win } : { kind: "edge", dir };
}

/**
 * From the tiled window win, where the tree walk (or monocle's cycle) gave
 * `target`: the nearest floating window that way instead, if it scores no
 * worse than target, or any if target is the edge or not shown with a
 * rectangle (monocle's next window, under the one it shows). With no
 * rectangle for win (no area yet), target stands.
 */
export function nearerFloating(ws: Workspace, win: WinRef, target: Target, dir: Direction, frames: FloatingFrames, cap: Cap): Target {
    const floating = floatingOn(ws, frames);
    if (floating.length === 0) return target;
    const tiled = tiledOn(ws, cap);
    const rectOf = (w: WinRef): Rect | undefined => {
        const node = findWindow(ws.root, w)?.node;
        const shown = node?.kind === "stack" ? node.windows[node.active] : w;
        return tiled.find((c) => c.win === shown)?.rect;
    };
    const from = rectOf(win);
    const best = from && nearest(from, floating, dir);
    if (!from || !best) return target;
    if (target.kind === "edge") return { kind: "window", win: best.win };
    const to = rectOf(target.win);
    const tree = to ? score(from, to, dir) : null;
    return tree === null || best.score <= tree ? { kind: "window", win: best.win } : target;
}

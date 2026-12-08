// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Swap with the neighbour (docs/cosmic-tiling-rules.md §11, W1, with
// PLAN.md's deviation D14): the selected node and the window directional
// focus would go to trade places, each slot keeping its size, as COSMIC's
// swap mode does on release. A script sees no key releases (KWIN-NOTES.md
// 130), so there is no hold-and-pick mode: each press swaps with the
// neighbour that way, within the tree.

import type { SwapCommand } from "./commands.js";
import { focusFrom } from "./navigation.js";
import { sizesOn } from "./geometry.js";
import { selectedNode } from "./selection.js";
import { findWindow, type Location } from "./tree.js";
import { wsKey, type Direction, type EngineState, type Group, type Workspace } from "./types.js";

/**
 * The node ws's selected node (the selection, else the focused leaf or
 * stack) swaps with going dir: the leaf or stack holding the window the
 * focus walk names from it (§4 rules 2-4), which is never inside it. Null
 * at the edge of the tree (no screen crossing, unlike COSMIC's W2), with
 * nothing selected, and in monocle, where the arrows cycle and the tree
 * isn't on screen.
 */
export function swapTarget(state: EngineState, ws: Workspace, dir: Direction): (Location & { parent: Group }) | null {
    const from = ws.monocle ? null : selectedNode(state, ws);
    const target = from ? focusFrom(ws, from, dir, sizesOn(state.options, ws).max) : null;
    const to = target?.kind === "window" ? findWindow(ws.root, target.win) : null;
    return to?.parent ? { ...to, parent: to.parent } : null;
}

/**
 * Meta+Ctrl+Alt+Shift+arrow: ws's selected node and swapTarget trade
 * places, each whole (W1): every group keeps its weights, so each slot
 * keeps its size, and the tree keeps its shape. Focus, the selection and
 * every node id stay as they were, so the next swap moves the same node
 * on. Past the edge of the tree, nothing.
 */
export function swap(state: EngineState, cmd: SwapCommand): string[] {
    const ws = state.workspaces.get(wsKey(cmd.ws));
    const from = ws && selectedNode(state, ws);
    const to = ws && swapTarget(state, ws, cmd.dir);
    if (!from?.parent || !to) return [];
    from.parent.children[from.index] = to.node;
    to.parent.children[to.index] = from.node;
    return [wsKey(cmd.ws)];
}

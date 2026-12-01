// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Removal (docs/cosmic-tiling-rules.md §2, cases X1-X10).

import type { RemoveCommand } from "./commands.js";
import { findWindow, normalise, removeChild } from "./tree.js";
import { workspacesOf, type EngineState, type WinRef, type Workspace } from "./types.js";

/**
 * Takes win out of ws: its tree, floating set, parked map and focus history.
 * In the tree: a stack member leaves its stack, which keeps its active index
 * (clamped, X7); otherwise the node goes, its siblings share its weight in
 * proportion (X3), and normalise collapses a parent left with one child into
 * the parent's slot and weight (X4-X6) and drops an emptied root (X1).
 * Returns whether the tree changed.
 */
export function removeFromWorkspace(ws: Workspace, win: WinRef): boolean {
    ws.floating.delete(win);
    ws.parked.delete(win);
    const seen = ws.focusHistory.indexOf(win);
    if (seen >= 0) ws.focusHistory.splice(seen, 1);
    const loc = findWindow(ws.root, win);
    if (!loc) return false;
    const { node, parent, index } = loc;
    if (node.kind === "stack" && node.windows.length > 1) node.windows.splice(node.windows.indexOf(win), 1);
    else if (parent) removeChild(parent, index);
    else ws.root = null;
    ws.root = ws.root && normalise(ws.root);
    return true;
}

export function removeWindow(state: EngineState, cmd: RemoveCommand): string[] {
    const changed: string[] = [];
    for (const [key, ws] of workspacesOf(state, cmd.win)) if (removeFromWorkspace(ws, cmd.win)) changed.push(key);
    state.windows.delete(cmd.win);
    return changed;
}

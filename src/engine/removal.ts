// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Removal (docs/cosmic-tiling-rules.md §2, cases X1-X10).

import type { RemoveCommand } from "./commands.js";
import { findWindow, normalise, removeChild, type Location } from "./tree.js";
import { workspacesOf, type EngineState, type Node, type WinRef, type Workspace } from "./types.js";

/**
 * Takes win out of ws: its tree, floating set, parked map and focus history.
 * In the tree: a stack member leaves its stack, which keeps its active index
 * (clamped, X7); otherwise the node goes, its siblings share its weight in
 * proportion (X3), and normalise collapses a parent left with one child into
 * the parent's slot and weight (X4-X6) and drops an emptied root (X1).
 * Returns whether the tree changed.
 */
export function removeFromWorkspace(ws: Workspace, win: WinRef): boolean {
    const seen = ws.focusHistory.indexOf(win);
    if (seen >= 0) ws.focusHistory.splice(seen, 1);
    return removeKeepingFocus(ws, win);
}

/**
 * removeFromWorkspace for a window that stays on ws somewhere else (parked,
 * or floating instead of tiled or the reverse): it keeps its place in the
 * focus history. KWin sends no new activation for a window that is already
 * active, so if it lost its place while focused, placement and keyboard
 * commands would act on the window focused before it.
 */
export function removeKeepingFocus(ws: Workspace, win: WinRef): boolean {
    ws.floating.delete(win);
    ws.parked.delete(win);
    const loc = findWindow(ws.root, win);
    if (!loc) return false;
    takeWindow(ws, loc, win);
    return true;
}

/**
 * Takes win out of ws's tree, where loc holds it: a member of a stack of
 * several leaves the stack, which keeps its active index (clamped, X7), and
 * null is returned; otherwise its leaf or one-window stack goes, as detach
 * does, and is returned.
 */
export function takeWindow(ws: Workspace, loc: Location, win: WinRef): Node | null {
    const { node } = loc;
    if (node.kind === "stack" && node.windows.length > 1) {
        node.windows.splice(node.windows.indexOf(win), 1);
        node.active = Math.min(node.active, node.windows.length - 1);
        return null;
    }
    detach(ws, loc);
    return node;
}

/** Takes the node at loc, with everything below it, out of ws's tree, as removing a window does (X1-X6). */
export function detach(ws: Workspace, loc: Location): void {
    if (loc.parent) removeChild(loc.parent, loc.index);
    else ws.root = null;
    ws.root = ws.root && normalise(ws.root);
}

export function removeWindow(state: EngineState, cmd: RemoveCommand): string[] {
    const changed: string[] = [];
    for (const [key, ws] of workspacesOf(state, cmd.win)) if (removeFromWorkspace(ws, cmd.win)) changed.push(key);
    state.windows.delete(cmd.win);
    return changed;
}

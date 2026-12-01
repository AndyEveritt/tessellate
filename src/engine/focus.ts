// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Focus: keeps each workspace's focus history, which placement and monocle
// read, and replaces any selection with the focused window (rules doc §4
// rule 6).

import type { FocusCommand } from "./commands.js";
import { monocleVisible } from "./layout.js";
import { findWindow } from "./tree.js";
import { workspacesOf, type EngineState, type WinRef, type Workspace } from "./types.js";

export function focusWindow(state: EngineState, cmd: FocusCommand): string[] {
    const changed: string[] = [];
    state.selection = null;
    for (const [key, ws] of workspacesOf(state, cmd.win)) {
        const shown = ws.monocle && monocleVisible(ws);
        toFront(ws, cmd.win);
        // Activating a stack member makes it the active tab (PLAN.md, "Window stacks").
        const node = findWindow(ws.root, cmd.win)?.node;
        const tab = node?.kind === "stack" && node.windows[node.active] !== cmd.win;
        if (tab) node.active = node.windows.indexOf(cmd.win);
        if (tab || (ws.monocle && monocleVisible(ws) !== shown)) changed.push(key);
    }
    return changed;
}

/**
 * A window that enters the tree of a monocle workspace (placed, or restored
 * from parking) is shown at once, as a new stack member is: KWin activates
 * it next, but if it waited for that focus the driver would minimise it
 * first, and KWin never activates a minimised window. It goes to the front
 * of the focus history, where KWin's activation would put it.
 */
export function showInMonocle(ws: Workspace, win: WinRef): void {
    if (ws.monocle) toFront(ws, win);
}

function toFront(ws: Workspace, win: WinRef): void {
    const history = ws.focusHistory;
    const seen = history.indexOf(win);
    if (seen >= 0) history.splice(seen, 1);
    history.unshift(win);
}

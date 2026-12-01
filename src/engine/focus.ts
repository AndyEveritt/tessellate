// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Focus: keeps each workspace's focus history, which placement reads, and
// replaces any selection with the focused window (rules doc §4 rule 6).

import type { FocusCommand } from "./commands.js";
import { findWindow } from "./tree.js";
import { workspacesOf, type EngineState } from "./types.js";

export function focusWindow(state: EngineState, cmd: FocusCommand): string[] {
    const changed: string[] = [];
    state.selection = null;
    for (const [key, ws] of workspacesOf(state, cmd.win)) {
        const history = ws.focusHistory;
        const seen = history.indexOf(cmd.win);
        if (seen >= 0) history.splice(seen, 1);
        history.unshift(cmd.win);
        // Activating a stack member makes it the active tab (PLAN.md, "Window stacks").
        const node = findWindow(ws.root, cmd.win)?.node;
        if (node?.kind === "stack" && node.windows[node.active] !== cmd.win) {
            node.active = node.windows.indexOf(cmd.win);
            changed.push(key);
        }
    }
    return changed;
}

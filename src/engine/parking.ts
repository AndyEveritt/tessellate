// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Parking (docs/cosmic-tiling-rules.md §9, PLAN.md D5): a maximised,
// fullscreen or minimised window leaves its tree as removal takes it out,
// and comes back as COSMIC's RestoreTilingState puts it back.
//
// A stack member is parked out of its stack (the stack keeps its other
// members, as when one closes: X7-X9) and goes back into it, as the active
// member: the driver shows exactly the active member, so any other choice
// would hide the window the user just restored.

import type { ParkCommand, UnparkCommand } from "./commands.js";
import { showInMonocle } from "./focus.js";
import { place, wrap } from "./placement.js";
import { removeFromWorkspace } from "./removal.js";
import { findNode, findWindow, insertChild } from "./tree.js";
import { leaf, stack, workspacesOf, type EngineState, type ParkReason, type RestoreHint, type WinRef, type Workspace } from "./types.js";

/** Parks a tiled window on each of its workspaces, or adds the reason if it is parked already. Floating windows stay. */
export function park(state: EngineState, cmd: ParkCommand): string[] {
    const changed: string[] = [];
    for (const [key, ws] of workspacesOf(state, cmd.win)) {
        const parked = ws.parked.get(cmd.win);
        if (parked) {
            if (parked.reasons.indexOf(cmd.reason) < 0) parked.reasons.push(cmd.reason);
            continue;
        }
        const hint = restoreHint(ws, cmd.win, cmd.reason);
        if (!hint) continue;
        // It keeps its focus history: while it is the focused window, commands act on nothing behind it.
        const history = ws.focusHistory.slice();
        removeFromWorkspace(ws, cmd.win);
        ws.focusHistory = history;
        ws.parked.set(cmd.win, hint);
        changed.push(key);
    }
    return changed;
}

/** Ends one reason; a window with none left goes back into its tree. */
export function unpark(state: EngineState, cmd: UnparkCommand): string[] {
    const changed: string[] = [];
    for (const [key, ws] of workspacesOf(state, cmd.win)) {
        const hint = ws.parked.get(cmd.win);
        if (!hint) continue;
        hint.reasons = hint.reasons.filter((r) => r !== cmd.reason);
        if (hint.reasons.length > 0) continue;
        ws.parked.delete(cmd.win);
        restore(state, ws, cmd.win, hint);
        showInMonocle(ws, cmd.win);
        changed.push(key);
    }
    return changed;
}

/** COSMIC's unmap: the parent, unless it is about to collapse (two children); then the sibling. Null if win isn't tiled in ws. */
function restoreHint(ws: Workspace, win: WinRef, reason: ParkReason): RestoreHint | null {
    const loc = findWindow(ws.root, win);
    if (!loc) return null;
    const { node, parent, index } = loc;
    const hint: RestoreHint = { parent: null, index: 0, axis: "row", weights: [], reasons: [reason] };
    if (node.kind === "stack") {
        if (node.windows.length > 1) return { ...hint, parent: node.id, index: node.windows.indexOf(win) };
        hint.stack = true;
    }
    if (!parent) return hint;
    hint.index = index;
    hint.axis = parent.axis;
    hint.weights = parent.weights.slice();
    if (parent.children.length > 2) hint.parent = parent.id;
    else hint.sibling = parent.children[1 - index]?.id;
    return hint;
}

/**
 * COSMIC's remap order: back into the parent if it still exists, with the
 * recorded weights if its axis is unchanged and it is one child short of
 * them, else with an equal share at min(index, children); else around the
 * sibling, with the recorded axis and weights; else placed like a new window
 * (without joining a stack, which is the shell's rule, not the tiling layer's).
 */
function restore(state: EngineState, ws: Workspace, win: WinRef, hint: RestoreHint): void {
    const parent = hint.parent === null ? undefined : findNode(ws.root, hint.parent)?.node;
    if (parent?.kind === "stack") {
        parent.active = Math.min(hint.index, parent.windows.length);
        parent.windows.splice(parent.active, 0, win);
        return;
    }
    const n = hint.stack ? stack(state, [win]) : leaf(state, win);
    if (parent?.kind === "group") {
        const fits = parent.axis === hint.axis && parent.children.length === hint.weights.length - 1;
        insertChild(parent, Math.min(hint.index, parent.children.length), n, 1 / (parent.children.length + 1));
        if (fits) parent.weights = hint.weights.slice();
        return;
    }
    const sibling = hint.sibling === undefined ? null : findNode(ws.root, hint.sibling);
    if (sibling) wrap(state, ws, sibling, n, hint.axis, hint.index === 0).weights = hint.weights.slice();
    else place(state, ws, n);
}

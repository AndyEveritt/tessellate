// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Retracing (PLAN.md D16): the opposite arrow, pressed next, undoes a
// keyboard move (within the tree, or to another screen or desktop), swap
// or resize exactly, giving back the tree (ids, weights), the focus history,
// the memberships and the selection as they were before it, where COSMIC
// (and the command alone) would go on from where the node is now. Steps
// chain: the opposite arrows undo them one by one, newest first, back to
// where the first started. Any other change to the workspaces the last step
// changed (a window opened, closed, focused, floated or parked, the
// selection, any other command) ends the chain: the arrows then do what
// they always do. Undoing a step is not a step: the arrow it undid, pressed
// again, does the step again from the start.

import type { Command } from "./commands.js";
import { cloneNode, treeWindows } from "./tree.js";
import { wsKey, type Direction, type EngineState, type Membership, type Snapshot, type Step, type WinRef } from "./types.js";

const OPPOSITE: Record<Direction, Direction> = { left: "right", right: "left", up: "down", down: "up" };
/** Steps kept, oldest dropped first: more than a held key's repeats need. */
const LIMIT = 64;

/** A command as a step, before it runs. */
export type Pending = Pick<Step, "kind" | "dir" | "keys">;

/** The step cmd is, if it is one: a move, moveTo, swap or resize. */
export function stepOf(cmd: Command): Pending | null {
    switch (cmd.kind) {
        case "move":
        case "swap":
        case "resize":
            return { kind: cmd.kind, dir: cmd.dir, keys: [wsKey(cmd.ws)] };
        case "moveTo":
            return { kind: "moveTo", dir: OPPOSITE[cmd.side], keys: [wsKey(cmd.from), wsKey(cmd.to)] };
        default:
            return null;
    }
}

/**
 * The trail's last step, if pending undoes it: the same kind the opposite
 * way, on the same workspace (a moveTo: back from where it went to where it
 * came from), with nothing changed there since; else null.
 */
export function undoes(state: EngineState, pending: Pending): Step | null {
    const last = state.trail[state.trail.length - 1];
    if (!last || last.kind !== pending.kind || last.dir !== OPPOSITE[pending.dir]) return null;
    const back = pending.keys.slice().reverse();
    if (back.length !== last.keys.length || back.some((k, i) => k !== last.keys[i])) return null;
    return intact(state, last) ? last : null;
}

/** Undoes the last step (undoes' answer), which leaves the trail; returns the wsKeys of the workspaces it changed. */
export function undo(state: EngineState, last: Step): string[] {
    state.trail.pop();
    for (const saved of last.before.workspaces) {
        const ws = state.workspaces.get(saved.key);
        if (!ws) continue;
        ws.root = saved.root;
        ws.focusHistory = saved.focusHistory;
    }
    for (const [win, ms] of last.before.memberships) state.windows.set(win, ms);
    state.selection = last.before.selection;
    return last.keys.filter((k, i) => last.keys.indexOf(k) === i);
}

/**
 * Runs run, a command (pending: as a step, if it is one), keeping the
 * trail: a step that changes something joins it, continuing the chain if
 * the last step is intact and on one of its workspaces, else starting a
 * new one; anything else that changes the last step's workspaces ends the
 * chain. Returns run's answer.
 */
export function retracing(state: EngineState, pending: Pending | null, run: () => string[]): string[] {
    const last = state.trail[state.trail.length - 1];
    if (!pending) {
        const changed = run();
        if (last && !intact(state, last)) state.trail = [];
        return changed;
    }
    const before = snapshot(state, pending.keys);
    const chained = !!last && last.keys.some((k) => pending.keys.indexOf(k) >= 0) && intact(state, last);
    const changed = run();
    if (changed.length === 0) {
        if (last && !intact(state, last)) state.trail = [];
        return changed;
    }
    if (!chained) state.trail = [];
    state.trail.push({ ...pending, before, after: fingerprint(state, pending.keys) });
    if (state.trail.length > LIMIT) state.trail.shift();
    return changed;
}

function intact(state: EngineState, step: Step): boolean {
    return fingerprint(state, step.keys) === step.after;
}

/**
 * Everything about workspaces keys that a step's undo depends on or puts
 * back, and the selection, as one string: equal strings, nothing changed.
 */
function fingerprint(state: EngineState, keys: string[]): string {
    const spaces = keys.map((key) => {
        const ws = state.workspaces.get(key);
        return ws ? [ws.root, ws.focusHistory, ws.tiling, ws.monocle, [...ws.floating], [...ws.parked]] : null;
    });
    return JSON.stringify([state.selection, spaces]);
}

/** Copies of workspaces keys' trees and focus history, their tiled windows' memberships, and the selection. */
function snapshot(state: EngineState, keys: string[]): Snapshot {
    const workspaces = keys.map((key) => {
        const ws = state.workspaces.get(key);
        return { key, root: ws?.root ? cloneNode(ws.root) : null, focusHistory: ws ? ws.focusHistory.slice() : [] };
    });
    const memberships: [WinRef, Membership[]][] = [];
    for (const saved of workspaces) {
        for (const win of treeWindows(saved.root)) memberships.push([win, (state.windows.get(win) ?? []).map((m) => ({ ...m }))]);
    }
    const sel = state.selection;
    return { workspaces, memberships, selection: sel ? { ...sel, path: sel.path.slice() } : null };
}

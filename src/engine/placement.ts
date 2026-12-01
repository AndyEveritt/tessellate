// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Placement of a new window (docs/cosmic-tiling-rules.md §1, cases P1-P14).
// Unmaximising every maximised window when a tiled window arrives (§1 rule
// 2) is the controller's job: the engine doesn't model maximise.

import type { AddCommand } from "./commands.js";
import { rects } from "./geometry.js";
import { removeFromWorkspace } from "./removal.js";
import { findWindow, replaceChild, type Location } from "./tree.js";
import { group, leaf, workspace, wsKey, type Axis, type EngineState, type Group, type Leaf, type Node, type Rect, type Workspace } from "./types.js";

export function addWindow(state: EngineState, cmd: AddCommand): string[] {
    const key = wsKey(cmd.ws);
    const floating = cmd.floating === true;
    const memberships = state.windows.get(cmd.win) ?? [];
    // A window is on one workspace per activity: adding it on another moves it.
    const old = memberships.filter((m) => state.workspaces.get(m.ws)?.key.activity === cmd.ws.activity)[0];
    if (old && old.ws === key && old.floating === floating) return [];
    const changed: string[] = [];
    const oldWs = old && state.workspaces.get(old.ws);
    if (old && oldWs && removeFromWorkspace(oldWs, cmd.win)) changed.push(old.ws);
    state.windows.set(cmd.win, memberships.filter((m) => m !== old).concat([{ ws: key, floating }]));

    const ws = workspace(state, cmd.ws);
    if (floating) ws.floating.add(cmd.win);
    else {
        place(state, ws, cmd);
        changed.push(key);
    }
    return changed;
}

/** §1 rules 1 and 3-6, in the order COSMIC checks them (a side first: PLAN.md, Placement). */
function place(state: EngineState, ws: Workspace, cmd: AddCommand): void {
    if (!ws.root) {
        ws.root = leaf(state, cmd.win);
        return;
    }
    const root: Location = { node: ws.root, parent: null, index: -1 };
    if (cmd.side) {
        const axis = cmd.side === "left" || cmd.side === "right" ? "row" : "column";
        wrap(state, ws, root, leaf(state, cmd.win), axis, cmd.side === "left" || cmd.side === "up");
        return;
    }
    if (joinStack(state, ws, cmd)) return;
    for (const win of ws.focusHistory) {
        const target = findWindow(ws.root, win);
        if (!target) continue; // floating: skipped (P7)
        wrap(state, ws, target, leaf(state, cmd.win), splitAxis(ws, target.node), false);
        return;
    }
    wrap(state, ws, root, leaf(state, cmd.win), axisFor(ws.outputGeometry ?? ws.area), false);
}

/**
 * §1 rule 1: if the most recent focus is a tiled stack, the window becomes
 * its last, active member. Floating stacks are out of scope for v1.
 */
function joinStack(state: EngineState, ws: Workspace, cmd: AddCommand): boolean {
    if (!state.options.joinActiveStack || cmd.dialog || cmd.minimised || cmd.maximised || cmd.floatingException) return false;
    const head = ws.focusHistory[0];
    const node = head === undefined ? undefined : findWindow(ws.root, head)?.node;
    if (node?.kind !== "stack") return false;
    node.active = node.windows.push(cmd.win) - 1;
    return true;
}

/** COSMIC's new_group: n and loc's node share loc's slot and weight, 0.5/0.5. Returns the new group. */
export function wrap(state: EngineState, ws: Workspace, loc: Location, n: Leaf, axis: Axis, first: boolean): Group {
    const pair = group(state, axis, first ? [n, loc.node] : [loc.node, n], [0.5, 0.5]);
    put(ws, loc, pair);
    return pair;
}

/** Puts node in loc's slot (keeping its weight), or makes it the root. */
export function put(ws: Workspace, loc: Location, node: Node): void {
    if (loc.parent) replaceChild(loc.parent, loc.index, node);
    else ws.root = node;
}

/** How a split of node in ws's tree runs: by the shape of its rectangle in the work area (else the output). */
export function splitAxis(ws: Workspace, node: Node): Axis {
    const frame = ws.area ?? ws.outputGeometry;
    return axisFor(frame && rects(ws.root, frame).get(node.id));
}

/** row if strictly wider than tall (P5); row when no size is known yet. */
function axisFor(r: Rect | null | undefined): Axis {
    return !r || r.width > r.height ? "row" : "column";
}

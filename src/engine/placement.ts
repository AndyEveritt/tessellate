// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Placement of a new window (docs/cosmic-tiling-rules.md §1, cases P1-P14).
// Unmaximising every maximised window when a tiled window arrives (§1 rule
// 2) is the controller's job: the engine doesn't model maximise.

import type { AddCommand } from "./commands.js";
import { showInMonocle } from "./focus.js";
import { rects } from "./geometry.js";
import { removeFromWorkspace, removeKeepingFocus } from "./removal.js";
import { findWindow, replaceChild, type Location } from "./tree.js";
import { axisOf, freshHint, group, isForward, leaf, workspace, wsKey, type Axis, type Direction, type EngineState, type Group, type Node, type Rect, type Workspace } from "./types.js";

export function addWindow(state: EngineState, cmd: AddCommand): string[] {
    const key = wsKey(cmd.ws);
    const floating = cmd.floating === true;
    const memberships = state.windows.get(cmd.win) ?? [];
    // A window is on one workspace per activity: adding it on another moves it.
    const old = memberships.filter((m) => state.workspaces.get(m.ws)?.key.activity === cmd.ws.activity)[0];
    if (old && old.ws === key && old.floating === floating) return [];
    const changed: string[] = [];
    const oldWs = old && state.workspaces.get(old.ws);
    // Moved to another workspace tiled, a parked window stays parked (floating windows never are).
    const parked = old?.ws !== key && !floating ? oldWs?.parked.get(cmd.win) : undefined;
    // Floated or tiled again, it stays on its workspace and keeps its focus.
    const take = old?.ws === key ? removeKeepingFocus : removeFromWorkspace;
    if (old && oldWs && take(oldWs, cmd.win)) changed.push(old.ws);
    state.windows.set(cmd.win, memberships.filter((m) => m !== old).concat([{ ws: key, floating }]));

    const ws = workspace(state, cmd.ws);
    if (floating) ws.floating.add(cmd.win);
    // Its hint names nodes of the old tree: when restored, it is placed as a new window is.
    else if (parked) ws.parked.set(cmd.win, freshHint(parked.reasons));
    else {
        if (cmd.side || !joinStack(state, ws, cmd)) place(state, ws, leaf(state, cmd.win), cmd.side);
        showInMonocle(ws, cmd.win);
        changed.push(key);
    }
    return changed;
}

/**
 * The tiling layer's placement of n, §1 rules 3-6 in the order COSMIC checks
 * them (a side first: PLAN.md, Placement). Joining a stack (rule 1) is the
 * shell's, checked before this by addWindow only.
 */
export function place(state: EngineState, ws: Workspace, n: Node, side?: Direction): void {
    if (!ws.root) {
        ws.root = n;
        return;
    }
    const root: Location = { node: ws.root, parent: null, index: -1 };
    if (side) {
        wrap(state, ws, root, n, axisOf(side), !isForward(side));
        return;
    }
    for (const win of ws.focusHistory) {
        const target = findWindow(ws.root, win);
        if (!target) continue; // floating: skipped (P7)
        wrap(state, ws, target, n, splitAxis(ws, target.node), false);
        return;
    }
    wrap(state, ws, root, n, axisFor(ws.outputGeometry ?? ws.area), false);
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
export function wrap(state: EngineState, ws: Workspace, loc: Location, n: Node, axis: Axis, first: boolean): Group {
    const pair = group(state, axis, first ? [n, loc.node] : [loc.node, n], [0.5, 0.5]);
    put(ws, loc, pair);
    return pair;
}

/** Puts node in loc's slot (keeping its weight), or makes it the root. */
export function put(ws: Workspace, loc: Location, node: Node): void {
    if (loc.parent) replaceChild(loc.parent, loc.index, node);
    else ws.root = node;
}

/**
 * How a split of node in ws's tree runs: by the shape of its rectangle in
 * the work area (else the output). Not in the tree area of maxWindowSize:
 * a capped window can be taller than wide even on an ultrawide screen,
 * where a new window should widen the layout, beside it.
 */
export function splitAxis(ws: Workspace, node: Node): Axis {
    const frame = ws.area ?? ws.outputGeometry;
    return axisFor(frame && rects(ws.root, frame).get(node.id));
}

/** row if strictly wider than tall (P5); row when no size is known yet. */
function axisFor(r: Rect | null | undefined): Axis {
    return !r || r.width > r.height ? "row" : "column";
}

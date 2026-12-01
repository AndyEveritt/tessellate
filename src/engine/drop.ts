// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Dragging a tiled window (docs/cosmic-tiling-rules.md §10, cases Z1-Z21,
// with the adaptations in its differences 19-23): the drop command, which
// lands the window in a zone.

import type { DropCommand } from "./commands.js";
import { showInMonocle } from "./focus.js";
import { transfer } from "./move.js";
import { place, put, wrap } from "./placement.js";
import { takeWindow } from "./removal.js";
import { findNode, findWindow, insertChild, nodeWindows, type Location } from "./tree.js";
import { axisOf, isForward, leaf, workspace, workspacesOf, wsKey, type Direction, type EngineState, type Node, type NodeId, type WinRef, type Workspace } from "./types.js";

/** COSMIC's TargetZone: where a dragged window lands. */
export type DropZone =
    /** WindowStack: join the stack target, or make the window target a stack (the middle third). */
    | { kind: "stack"; target: NodeId }
    /** WindowSplit: share the slot of window or stack target, on side dir. */
    | { kind: "split"; target: NodeId; dir: Direction }
    /** GroupEdge: the band inside group target's edge dir: its first or last child along its axis, else wrap it. */
    | { kind: "groupEdge"; target: NodeId; dir: Direction }
    /** GroupInterior: the gap between two neighbouring children of group target, which the window goes between. */
    | { kind: "groupInterior"; target: NodeId; between: [NodeId, NodeId] }
    /** Initial: placed as a new window (an empty workspace, or one in monocle). */
    | { kind: "initial" };

/** Where a drop goes once checked against the tree: nodes that the dragged window leaving keeps. */
type Landing =
    | { kind: "initial" }
    | { kind: "stack"; target: NodeId }
    /** groupEdge and split: along a group's axis, its first or last child; otherwise wrap target. */
    | { kind: "side"; target: NodeId; dir: Direction }
    /** groupInterior: child index of group, counted once the window has left. */
    | { kind: "insert"; group: NodeId; index: number };

/** Where win is tiled on the activity: its workspace and location; null if it is floating, parked or not managed there. */
export function tiledOn(state: EngineState, activity: string, win: WinRef): { key: string; ws: Workspace; loc: Location } | null {
    for (const [key, ws] of workspacesOf(state, win)) {
        const loc = ws.key.activity === activity && findWindow(ws.root, win);
        if (loc) return { key, ws, loc };
    }
    return null;
}

/**
 * The dragged window's own slot: its leaf, or its stack if it is the only
 * member. A tab of a bigger stack leaves the stack and has none (Z19).
 */
export function ownSlot(loc: Location): Node | null {
    return loc.node.kind === "stack" && loc.node.windows.length > 1 ? null : loc.node;
}

/**
 * Checks zone against ws's tree as it is now, with the dragged window's own
 * slot own (null if it is not in this tree) still in it, and says where it
 * lands once own has left (Z18). null if the zone is stale: its node is gone
 * or changed kind, its children are no longer neighbours, or it is own or
 * next to own. A group of two that holds own collapses into its other child
 * when own leaves, so its edge lands on that child.
 */
function resolve(ws: Workspace, zone: DropZone, own: Node | null): Landing | null {
    if (zone.kind === "initial") return zone;
    const node = findNode(ws.root, zone.target)?.node;
    if (!node || node === own) return null;
    if (zone.kind === "stack" || zone.kind === "split") {
        if (node.kind === "group") return null;
        return zone.kind === "stack" ? zone : { kind: "side", target: node.id, dir: zone.dir };
    }
    if (node.kind !== "group") return null;
    const k = own ? node.children.indexOf(own) : -1;
    if (zone.kind === "groupEdge") {
        const survivor = k >= 0 && node.children.length === 2 ? (node.children[1 - k] as Node) : node;
        return { kind: "side", target: survivor.id, dir: zone.dir };
    }
    const i = node.children.findIndex((child) => child.id === zone.between[1]);
    if (i < 1 || node.children[i - 1]?.id !== zone.between[0] || k === i || k === i - 1) return null;
    return { kind: "insert", group: node.id, index: k >= 0 && k < i ? i - 1 : i };
}

/** Puts n (holding the dragged window) where landing says, in ws's tree (Z-7). */
function land(state: EngineState, ws: Workspace, landing: Landing, n: Node): void {
    const at = landing.kind === "initial" ? null : findNode(ws.root, landing.kind === "insert" ? landing.group : landing.target);
    const target = at?.node;
    const dir = landing.kind === "side" ? landing.dir : null;
    if (at && target && landing.kind === "stack" && target.kind !== "group") {
        // A window becomes a stack in place (keeping its id, as Meta+S does); the dragged windows join last and active.
        const windows = nodeWindows(target).concat(nodeWindows(n));
        put(ws, at, { kind: "stack", id: target.id, windows, active: windows.length - 1 });
    } else if (target?.kind === "group" && (landing.kind === "insert" || (dir && target.axis === axisOf(dir)))) {
        const k = target.children.length;
        insertChild(target, landing.kind === "insert" ? landing.index : dir && isForward(dir) ? k : 0, n, 1 / (k + 1));
    } else if (at && dir) wrap(state, ws, at, n, axisOf(dir), !isForward(dir));
    // initial, or (never: resolve checked it) a node gone or of the wrong kind.
    else place(state, ws, n);
}

/**
 * Drops cmd.win, tiled on cmd.ws's activity, in cmd.zone on workspace
 * cmd.ws (Z-7). The zone came from dropTarget, maybe some steps ago, so it
 * is checked against the tree as it is now; a stale one places the window
 * as a new one, as COSMIC does (Z21). The window leaves its tree first,
 * which closes up as after a removal; a tab leaves its stack. On another
 * workspace its membership and focus history go with it, as moveTo's do.
 * A window not tiled there (floating, parked, unmanaged): nothing.
 */
export function drop(state: EngineState, cmd: DropCommand): string[] {
    const key = wsKey(cmd.ws);
    const from = tiledOn(state, cmd.ws.activity, cmd.win);
    if (!from) return [];
    const ws = workspace(state, cmd.ws);
    const landing = resolve(ws, cmd.zone, from.ws === ws ? ownSlot(from.loc) : null) ?? { kind: "initial" };
    land(state, ws, landing, takeWindow(from.ws, from.loc, cmd.win) ?? leaf(state, cmd.win));
    if (from.key === key) return [key];
    transfer(state, from.key, key, [cmd.win]);
    showInMonocle(ws, cmd.win);
    return [from.key, key];
}

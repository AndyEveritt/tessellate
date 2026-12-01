// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Dragging a tiled window (docs/cosmic-tiling-rules.md §10, cases Z1-Z21,
// with the adaptations in its differences 19-23): the dropTarget query,
// which the controller asks on every step of the drag, and the drop command,
// which lands the window in the zone it returned.

import type { DropCommand } from "./commands.js";
import { showInMonocle } from "./focus.js";
import { rects, windowRects } from "./geometry.js";
import { transfer } from "./move.js";
import { place, put, wrap } from "./placement.js";
import { takeWindow } from "./removal.js";
import { findNode, findWindow, insertChild, nodeWindows, type Location } from "./tree.js";
import { axisOf, isForward, leaf, workspace, workspacesOf, wsKey, type Direction, type EngineState, type Node, type NodeId, type Rect, type WinRef, type Workspace } from "./types.js";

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

/** The pointer, in global logical px (the work area's coordinates). */
export interface Point {
    x: number;
    y: number;
}

/** A zone, and the rectangle the dragged window will have there: what the preview outlines. */
export interface DropTarget {
    zone: DropZone;
    rect: Rect;
}

/** Where a drop goes once checked against the tree: nodes that the dragged window leaving keeps. */
type Landing =
    | { kind: "initial" }
    | { kind: "stack"; target: NodeId }
    /** groupEdge and split: along a group's axis, its first or last child; otherwise wrap target. */
    | { kind: "side"; target: NodeId; dir: Direction }
    /** groupInterior: child index of group, counted once the window has left. */
    | { kind: "insert"; group: NodeId; index: number };

/** Where win is tiled on the activity: its workspace and location; null if it is floating, parked or not managed there. */
function tiledOn(state: EngineState, activity: string, win: WinRef): { key: string; ws: Workspace; loc: Location } | null {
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
function ownSlot(loc: Location): Node | null {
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

/** COSMIC's GAP_MOUSE: the band inside each group's edges; siblings lose half of it either side of the edge between them. */
const BAND = 32;
/** The order COSMIC tests a group's bands in, each taking its strip off before the next (Z-2). */
const BANDS: Direction[] = ["left", "up", "right", "down"];

/**
 * Where win, a window tiled on ws's activity, lands if dropped with the
 * pointer at point over ws, and the rectangle it will have there; null
 * cancels (its own slot, no work area, or win not tiled there).
 * - An empty workspace: initial placement (Z17). In monocle the work area is
 *   one slot: initial placement, and the workspace's own windows cancel.
 * - Otherwise COSMIC's zones (Z-1 to Z-4) on ws's rectangles, with the
 *   dragged window's slot still in place, as PLAN.md keeps it during the drag:
 *   a point outside the work area counts as the nearest point inside it. Its
 *   own slot and the gaps beside it cancel (COSMIC closes the slot instead).
 * The rectangle is where drop puts the window: the drop itself, run on a
 * copy of the workspaces it changes. previous, the answer for the same window at an
 * earlier point over the same workspace and tree, is returned as it is when the
 * zone is the same, without running the drop again: the pointer moving
 * within a zone costs only the zone lookup.
 */
export function dropTarget(state: EngineState, ws: Workspace, point: Point, win: WinRef, previous?: DropTarget | null): DropTarget | null {
    const { area } = ws;
    const from = area && tiledOn(state, ws.key.activity, win);
    if (!area || !from) return null;
    const initial: DropZone = { kind: "initial" };
    const inside = { x: Math.min(Math.max(point.x, area.x), area.x + area.width - 1), y: Math.min(Math.max(point.y, area.y), area.y + area.height - 1) };
    const zone = !ws.root ? initial : ws.monocle ? (from.ws === ws ? null : initial) : hit(ws.root, area, rects(ws.root, area), inside, from.ws === ws ? ownSlot(from.loc) : null);
    if (!zone) return null;
    if (previous && JSON.stringify(previous.zone) === JSON.stringify(zone)) return previous;
    const key = wsKey(ws.key);
    const copy = (w: Workspace): Workspace => ({ ...w, root: w.root && (JSON.parse(JSON.stringify(w.root)) as Node), focusHistory: w.focusHistory.slice() });
    const workspaces = new Map(state.workspaces);
    workspaces.set(from.key, copy(from.ws));
    workspaces.set(key, from.key === key ? (workspaces.get(key) as Workspace) : copy(ws));
    const scratch: EngineState = { ...state, workspaces, windows: new Map(state.windows) };
    drop(scratch, { kind: "drop", ws: ws.key, win, zone });
    const rect = windowRects(workspaces.get(key) as Workspace).get(win);
    return rect ? { zone, rect } : null;
}

/**
 * The zone at p in node, whose rectangle for the zones is r (COSMIC's group
 * view, carved out of the tiles): a group's bands, else the child whose
 * share of what is left holds p, else the gap between two children nearest
 * p; a window or stack splits or stacks.
 */
function hit(node: Node, r: Rect, byNode: Map<NodeId, Rect>, p: Point, own: Node | null): DropZone | null {
    if (node === own) return null;
    if (node.kind !== "group") return windowZone(node.id, r, p);
    let inner = r;
    for (const dir of BANDS) {
        const [band, rest] = cut(inner, dir, BAND);
        if (contains(band, p)) return { kind: "groupEdge", target: node.id, dir };
        inner = rest;
    }
    const row = node.axis === "row";
    const kids = node.children;
    let gap = 1;
    let distance = Infinity;
    for (let i = 0; i < kids.length; i++) {
        const kid = kids[i] as Node;
        const slot = byNode.get(kid.id) as Rect;
        let share = intersect(slot, inner);
        if (i > 0) share = cut(share, row ? "left" : "up", BAND / 2)[1];
        if (i < kids.length - 1) share = cut(share, row ? "right" : "down", BAND / 2)[1];
        if (contains(share, p)) return hit(kid, share, byNode, p, own);
        const d = Math.abs(row ? p.x - slot.x : p.y - slot.y);
        if (i > 0 && d < distance) [gap, distance] = [i, d];
    }
    const before = kids[gap - 1] as Node;
    const after = kids[gap] as Node;
    return own === before || own === after ? null : { kind: "groupInterior", target: node.id, between: [before.id, after.id] };
}

/** Z-3: the middle third (both axes) stacks; elsewhere the nearest edge, as a fraction of the size, splits, a tie going up or down. */
function windowZone(target: NodeId, r: Rect, p: Point): DropZone {
    const w3 = Math.round(r.width / 3);
    const h3 = Math.round(r.height / 3);
    if (contains({ x: r.x + w3, y: r.y + h3, width: w3, height: h3 }, p)) return { kind: "stack", target };
    const fx = (p.x - r.x) / r.width;
    const fy = (p.y - r.y) / r.height;
    const across: [Direction, number] = fx < 0.5 ? ["left", fx] : ["right", 1 - fx];
    const along: [Direction, number] = fy < 0.5 ? ["up", fy] : ["down", 1 - fy];
    return { kind: "split", target, dir: across[1] < along[1] ? across[0] : along[0] };
}

/** r split into the band of thickness t (at most r's size) on its side dir, and the rest. */
function cut(r: Rect, dir: Direction, t: number): [Rect, Rect] {
    const row = axisOf(dir) === "row";
    const start = row ? r.x : r.y;
    const size = row ? r.width : r.height;
    const k = Math.max(0, Math.min(t, size));
    const at = (from: number, length: number): Rect => (row ? { ...r, x: from, width: length } : { ...r, y: from, height: length });
    return isForward(dir) ? [at(start + size - k, k), at(start, size - k)] : [at(start, k), at(start + k, size - k)];
}

function intersect(a: Rect, b: Rect): Rect {
    const x = Math.max(a.x, b.x);
    const y = Math.max(a.y, b.y);
    return { x, y, width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - x), height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - y) };
}

/** Half-open, as COSMIC's Rectangle::contains: the left and top edges are in, the right and bottom ones out. */
function contains(r: Rect, p: Point): boolean {
    return p.x >= r.x && p.x < r.x + r.width && p.y >= r.y && p.y < r.y + r.height;
}

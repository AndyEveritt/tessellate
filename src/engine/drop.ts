// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Dragging a tiled window (docs/cosmic-tiling-rules.md §10, cases Z1-Z21,
// with the adaptations in its differences 19-23): the preview of the drag
// (dragPreview: the layouts on screen while a zone is in effect, COSMIC's
// Z-4 to Z-6), the dropTarget query, which the controller asks on every
// step of the drag, and the drop command, which lands the window in the zone
// in effect.

import type { DropCommand } from "./commands.js";
import { showInMonocle } from "./focus.js";
import { layoutArea, rects, sizesOn, treeArea, windowRects } from "./geometry.js";
import { layoutOf, type LayoutNode } from "./layout.js";
import { transfer } from "./move.js";
import { place, put, wrap } from "./placement.js";
import { takeWindow } from "./removal.js";
import { findNode, findWindow, insertChild, nodeWindows, type Location } from "./tree.js";
import { axisOf, isForward, leaf, workspace, workspacesOf, wsKey, type Direction, type EngineState, type Node, type NodeId, type Rect, type WinRef, type Workspace, type WorkspaceKey } from "./types.js";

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

/** A zone, and the rectangle the dragged window will have there: what the preview shows. */
export interface DropTarget {
    zone: DropZone;
    rect: Rect;
    /**
     * A stack zone's area: the middle third of its target that gave it,
     * on the layout shown when it was found. Over a layout that has made
     * room the target grows and the same point can be over another of its
     * zones; the controller holds the zone in effect there (Drag).
     */
    area?: Rect;
}

/**
 * A drag in progress as the controller drives it, for dragPreview: plain
 * data, a new one for each change.
 */
export interface DragView {
    /** The dragged window, tiled on activity: the drag changes that activity's trees only. */
    win: WinRef;
    activity: string;
    /**
     * Its own slot has closed up (Z-5): once a zone other than its own slot
     * has taken effect, or the pointer has gone to another workspace. A
     * zone in effect closes it anyway.
     */
    closed: boolean;
    /** The zone in effect, on workspace ws; null while none is (over its own slot, or none has taken effect yet). */
    effect: { ws: WorkspaceKey; zone: DropZone } | null;
}

/** What a drag shows for a view (Z-6), worked out again when the view or a tree changes. */
export interface DragPreview {
    readonly view: DragView;
    /** The zone in effect, and where the window goes there (the placeholder's rectangle; a stack's for a stack zone); null if none. */
    readonly target: DropTarget | null;
    /**
     * The layout on screen of each workspace (by wsKey) where it differs
     * from Engine.layout, which the driver applies instead; null if it
     * tiles nothing. The window's slot in it is the placeholder.
     */
    readonly layouts: ReadonlyMap<string, LayoutNode | null>;
    /** The rectangle each of those layouts fills (Engine.layoutArea, of the layout shown). */
    readonly areas: ReadonlyMap<string, Rect | null>;
    /** Those workspaces as shown (copies), for dropTarget. */
    readonly shown: ReadonlyMap<string, Workspace>;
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
 * Checks zone against ws's tree, which the dragged window has left, and
 * says where it lands (Z18). The zone was found on the tree as shown, with
 * the window's slot in place or closed up (dropTarget): pair is the group of
 * two that collapsed into its other child, survivor, as the window left, so
 * an edge of pair lands on survivor, and a gap beside pair is beside
 * survivor. null if the zone is stale: its node is gone (the window's own
 * included) or changed kind, or its children are no longer neighbours.
 */
function resolve(ws: Workspace, zone: DropZone, pair: { id: NodeId; survivor: NodeId } | null): Landing | null {
    if (zone.kind === "initial") return zone;
    const id = (ref: NodeId): NodeId => (ref === pair?.id ? pair.survivor : ref);
    const node = findNode(ws.root, zone.kind === "groupEdge" ? id(zone.target) : zone.target)?.node;
    if (!node) return null;
    if (zone.kind === "stack" || zone.kind === "split") {
        if (node.kind === "group") return null;
        return zone.kind === "stack" ? zone : { kind: "side", target: node.id, dir: zone.dir };
    }
    if (zone.kind === "groupEdge") return node.kind === "group" || zone.target === pair?.id ? { kind: "side", target: node.id, dir: zone.dir } : null;
    if (node.kind !== "group") return null;
    const i = node.children.findIndex((child) => child.id === id(zone.between[1]));
    return i >= 1 && node.children[i - 1]?.id === id(zone.between[0]) ? { kind: "insert", group: node.id, index: i } : null;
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
 * which closes up as after a removal; a tab leaves its stack. The tree is
 * then the one dragPreview showed for this zone, ids included: the same
 * commands on the same state. On another workspace its membership and
 * focus history go with it, as moveTo's do. A window not tiled there
 * (floating, parked, unmanaged): nothing.
 */
export function drop(state: EngineState, cmd: DropCommand): string[] {
    const key = wsKey(cmd.ws);
    const from = tiledOn(state, cmd.ws.activity, cmd.win);
    if (!from) return [];
    const ws = workspace(state, cmd.ws);
    const { parent, index } = from.loc;
    const pair = parent && ownSlot(from.loc) && parent.children.length === 2 ? { id: parent.id, survivor: (parent.children[1 - index] as Node).id } : null;
    const n = takeWindow(from.ws, from.loc, cmd.win) ?? leaf(state, cmd.win);
    land(state, ws, resolve(ws, cmd.zone, pair) ?? { kind: "initial" }, n);
    if (from.key === key) return [key];
    transfer(state, from.key, key, [cmd.win]);
    showInMonocle(ws, cmd.win);
    return [from.key, key];
}

/** COSMIC's GAP_MOUSE: the band inside each group's edges; siblings lose half of it either side of the edge between them. */
const BAND = 32;
/** A band that is the zone in effect is this thick instead, over the gaps between children (Z-2's hysteresis). */
const HELD_BAND = 80;
/** The order COSMIC tests a group's bands in, each taking its strip off before the next (Z-2). */
const BANDS: Direction[] = ["left", "up", "right", "down"];

/**
 * What the drag of view.win shows (Z-4 to Z-6). Its slot, once closed,
 * closes up as after a removal; a tab of a bigger stack has no slot of its
 * own, and once closed has left its stack (Z19, Z20). A zone in effect shows
 * the tree after the drop there, with the window's slot an empty tile (the
 * placeholder) where it will go; a stack zone shows the tree without it
 * (the dragged window takes a member's size). A workspace in monocle shows no
 * change. All on copies: the state is untouched, and its id counter too, so
 * the drop gives the same ids as the preview of its zone.
 */
export function dragPreview(state: EngineState, view: DragView): DragPreview {
    const from = tiledOn(state, view.activity, view.win);
    const { effect } = view;
    let shown = state;
    let target: DropTarget | null = null;
    if (from && effect && effect.ws.activity === view.activity) {
        const dropped = dropOnCopy(state, from.key, effect.ws, view.win, effect.zone);
        const on = dropped.workspaces.get(wsKey(effect.ws)) as Workspace;
        const rect = windowRects(on, sizesOn(state.options, on).max).get(view.win);
        target = rect ? { zone: effect.zone, rect } : null;
        shown = effect.zone.kind === "stack" ? closed(state, from.key, view.win) : dropped;
    } else if (from && view.closed) shown = closed(state, from.key, view.win);
    const layouts = new Map<string, LayoutNode | null>();
    const copies = new Map<string, Workspace>();
    const areas = new Map<string, Rect | null>();
    shown.workspaces.forEach((ws, key) => {
        const real = state.workspaces.get(key);
        if (ws === real || ws.monocle) return;
        const layout = layoutOf(ws);
        if (JSON.stringify(layout) === JSON.stringify(real ? layoutOf(real) : null)) return;
        copies.set(key, ws);
        layouts.set(key, layout);
        areas.set(key, layoutArea(ws, sizesOn(state.options, ws).max));
    });
    return { view, target, layouts, areas, shown: copies };
}

/**
 * Where preview.view.win, a window tiled on ws's activity, lands if the zone
 * under point (over ws) takes effect, and the rectangle it will have there;
 * null cancels (its own slot, no work area, or the window not tiled there).
 * - An empty workspace: initial placement (Z17). In monocle the work area is
 *   one slot: initial placement, and the workspace's own windows cancel.
 * - Otherwise COSMIC's zones (Z-1 to Z-4) on the rectangles of ws as the
 *   preview shows it: a point outside its tree area counts as the nearest
 *   point inside it. Its own slot, before it has closed, and the gaps beside
 *   it cancel (Z16; COSMIC's InitialPlaceholder). The placeholder, the gaps
 *   beside it and the nodes only the preview has (a group a split or wrap
 *   made) hold: the answer is the zone in effect, preview.target. Any other
 *   zone names nodes of ws's tree, so it can be dropped there; a group band
 *   that is the zone in effect is wider (Z-2).
 * The rectangle is where drop puts the window: the drop itself, run on a
 * copy of the workspaces it changes. The zone in effect, and previous (the
 * answer at an earlier point over ws while its tree hasn't changed), are
 * returned as they are when the zone is the same, without running the drop
 * again: the pointer moving within a zone costs only the zone lookup.
 */
export function dropTarget(state: EngineState, preview: DragPreview, ws: Workspace, point: Point, previous?: DropTarget | null): DropTarget | null {
    const { win, activity, effect } = preview.view;
    const { area } = ws;
    const from = area && ws.key.activity === activity && tiledOn(state, activity, win);
    if (!area || !from) return null;
    const key = wsKey(ws.key);
    const held = effect && wsKey(effect.ws) === key ? preview.target : null;
    const shown = preview.shown.get(key) ?? ws;
    const initial: DropZone = { kind: "initial" };
    const tree = treeArea(shown, sizesOn(state.options, shown).max) as Rect;
    const inside = { x: Math.min(Math.max(point.x, tree.x), tree.x + tree.width - 1), y: Math.min(Math.max(point.y, tree.y), tree.y + tree.height - 1) };
    let zone: DropZone | null = initial;
    const found: { area?: Rect } = {};
    if (ws.monocle) zone = from.ws === ws ? null : initial;
    else if (shown.root) {
        const loc = findWindow(shown.root, win);
        zone = hit(shown.root, tree, rects(shown.root, tree), inside, loc && ownSlot(loc), held?.zone ?? null, found);
        if (held && (!zone || !named(ws.root, zone))) return held;
    }
    if (!zone) return null;
    const same = (t: DropTarget | null | undefined): t is DropTarget => !!t && JSON.stringify(t.zone) === JSON.stringify(zone);
    if (same(held)) return held;
    if (same(previous)) return previous;
    const on = dropOnCopy(state, from.key, ws.key, win, zone).workspaces.get(key) as Workspace;
    const rect = windowRects(on, sizesOn(state.options, on).max).get(win);
    if (!rect) return null;
    return found.area ? { zone, rect, area: found.area } : { zone, rect };
}

/** Whether every node zone names is in root. */
function named(root: Node | null, zone: DropZone): boolean {
    const ids = zone.kind === "initial" ? [] : zone.kind === "groupInterior" ? [zone.target, ...zone.between] : [zone.target];
    return ids.every((id) => findNode(root, id));
}

/** A copy of state whose workspaces under keys (copied trees and focus history) and window registry commands can change. */
function scratch(state: EngineState, keys: string[]): EngineState {
    const workspaces = new Map(state.workspaces);
    for (const key of keys) {
        const ws = state.workspaces.get(key);
        if (ws) workspaces.set(key, { ...ws, root: ws.root && (JSON.parse(JSON.stringify(ws.root)) as Node), focusHistory: ws.focusHistory.slice() });
    }
    return { ...state, workspaces, windows: new Map(state.windows) };
}

/** A copy of state with win, tiled on workspace from, dropped in zone on workspace to. */
function dropOnCopy(state: EngineState, from: string, to: WorkspaceKey, win: WinRef, zone: DropZone): EngineState {
    const copy = scratch(state, [from, wsKey(to)]);
    drop(copy, { kind: "drop", ws: to, win, zone });
    return copy;
}

/** A copy of state with win taken out of the tree of workspace from, as drop takes it out. */
function closed(state: EngineState, from: string, win: WinRef): EngineState {
    const copy = scratch(state, [from]);
    const ws = copy.workspaces.get(from) as Workspace;
    takeWindow(ws, findWindow(ws.root, win) as Location, win);
    return copy;
}

/**
 * The zone at p in node, whose rectangle for the zones is r (COSMIC's group
 * view, carved out of the tiles): a group's bands, else the child whose
 * share of what is left holds p, else the gap between two children nearest
 * p (or the zone in effect, held, if it is this group's band and p is in
 * it at its wider thickness); a window or stack splits or stacks, the
 * middle third that gave a stack zone in found.area. Over own, or a gap
 * beside it: null.
 */
function hit(node: Node, r: Rect, byNode: Map<NodeId, Rect>, p: Point, own: Node | null, held: DropZone | null, found: { area?: Rect }): DropZone | null {
    if (node === own) return null;
    if (node.kind !== "group") return windowZone(node.id, r, p, found);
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
        if (contains(share, p)) return hit(kid, share, byNode, p, own, held, found);
        const d = Math.abs(row ? p.x - slot.x : p.y - slot.y);
        if (i > 0 && d < distance) [gap, distance] = [i, d];
    }
    if (held?.kind === "groupEdge" && held.target === node.id && contains(cut(r, held.dir, HELD_BAND)[0], p)) return held;
    const before = kids[gap - 1] as Node;
    const after = kids[gap] as Node;
    return own === before || own === after ? null : { kind: "groupInterior", target: node.id, between: [before.id, after.id] };
}

/**
 * Z-3: the middle third (both axes) stacks, that third in found.area;
 * elsewhere the nearest edge, as a fraction of the size, splits, a tie
 * going up or down.
 */
function windowZone(target: NodeId, r: Rect, p: Point, found: { area?: Rect }): DropZone {
    const w3 = Math.round(r.width / 3);
    const h3 = Math.round(r.height / 3);
    const middle = { x: r.x + w3, y: r.y + h3, width: w3, height: h3 };
    if (contains(middle, p)) {
        found.area = middle;
        return { kind: "stack", target };
    }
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

// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Engine data model (PLAN.md, "Tiling engine design"). Plain data, no KWin.

/** Opaque id of a tree node, unique within one EngineState. */
export type NodeId = string;
/** Opaque reference to a managed window (the controller decides the format). */
export type WinRef = string;

/** row = children side by side (KWin Horizontal); column = stacked vertically. */
export type Axis = "row" | "column";

export type Direction = "left" | "right" | "up" | "down";

/** The axis dir runs along: row for left and right, column for up and down. */
export function axisOf(dir: Direction): Axis {
    return dir === "left" || dir === "right" ? "row" : "column";
}

/** Whether dir points towards higher child indices (right, down). */
export function isForward(dir: Direction): boolean {
    return dir === "right" || dir === "down";
}

export interface Group {
    kind: "group";
    id: NodeId;
    axis: Axis;
    children: Node[];
    /** One per child, each > 0, summing to 1. */
    weights: number[];
}
export interface Leaf {
    kind: "leaf";
    id: NodeId;
    window: WinRef;
}
export interface Stack {
    kind: "stack";
    id: NodeId;
    windows: WinRef[];
    active: number;
}
export type Node = Group | Leaf | Stack;

export interface Rect {
    x: number;
    y: number;
    width: number;
    height: number;
}

/** Why a tiled window left its tree for a while (PLAN.md D5). */
export type ParkReason = "maximised" | "fullscreen" | "minimised";

/**
 * Where a parked window goes back (COSMIC's RestoreTilingState, rules doc
 * §9), recorded before it left the tree.
 */
export interface RestoreHint {
    /**
     * The group it was a child of, or for a stack member its stack; null if
     * it was the root or its group was about to collapse (then `sibling`).
     */
    parent: NodeId | null;
    /** Its index in that group, stack or collapsing pair. */
    index: number;
    /** The group's axis and weights then (row and [] for a stack member or a root). */
    axis: Axis;
    weights: number[];
    /** The other child of a group that collapsed when the window left. */
    sibling?: NodeId;
    /** It was a one-window stack, and comes back as one. */
    stack?: boolean;
    /** Why it is parked; it is restored when the last reason ends. */
    reasons: ParkReason[];
}

/** A hint with nothing to go back to: the window is restored as a new window is placed. */
export function freshHint(reasons: ParkReason[]): RestoreHint {
    return { parent: null, index: 0, axis: "row", weights: [], reasons };
}

export interface WorkspaceKey {
    activity: string;
    output: string;
    desktop: string;
}

/** One per (activity, output, virtual desktop). */
export interface Workspace {
    key: WorkspaceKey;
    tiling: boolean;
    monocle: boolean;
    root: Node | null;
    floating: Set<WinRef>;
    parked: Map<WinRef, RestoreHint>;
    /** Work area from the last setArea command; null until the first one. */
    area: Rect | null;
    /** The output's full geometry from the last setArea; null until then. */
    outputGeometry: Rect | null;
    /**
     * Windows of this workspace (tiled and floating) by last focus, most
     * recent first, as COSMIC's focus stack: placement looks at it. A
     * window floated, tiled or parked on the workspace keeps its place.
     */
    focusHistory: WinRef[];
}

/** Where a managed window is on one activity (a window has one per activity it is on). */
export interface Membership {
    /** wsKey of the workspace. */
    ws: string;
    /** In the workspace's floating set; else in its tree (or parked). */
    floating: boolean;
}

/**
 * The selected node (rules doc §7): `path` runs from `focus` (a leaf or
 * stack) up through each parent to the selected node, its last entry. A
 * stack whole-selected is `path = [stack]`. No selection means the focused
 * window is selected. INVARIANTS.md item 7.
 */
export interface Selection {
    /** wsKey of the (active) workspace it is on. */
    ws: string;
    focus: NodeId;
    path: NodeId[];
}

/**
 * One axis of a window size: logical px, or a fraction of the work area's
 * extent along that axis (the share of a tile, gap included: 0.5 is two
 * windows filling the work area). Resolved per workspace (windowSizes).
 */
export type Extent = number | { fraction: number };

/** A window size given per axis, resolved per workspace (geometry.ts windowSizes). */
export interface SizeSpec {
    width: Extent;
    height: Extent;
}

export interface EngineOptions {
    /** New windows join the most recently focused stack (PLAN.md D4). */
    joinActiveStack: boolean;
    /**
     * Keyboard resize never shrinks a window below this, in logical px
     * (rules doc §6 rule 4: COSMIC's 360×240), measured against the
     * windows' tile rectangles.
     */
    minWindowSize: SizeSpec;
    /**
     * The most each window's share of the layout spans, in logical px; 0 on
     * an axis: no cap there (the default). It sizes the layout, centred in
     * the work area (geometry.ts treeArea), never a window directly. In tile
     * px: KWin's padding (the gap) is inside the tiles, so the controller,
     * which knows the gap, adds it to the setting for frames of that size.
     * Resolved, it is never below minWindowSize on an axis it caps.
     */
    maxWindowSize: SizeSpec;
}

/** All engine state. Commands change it; nothing else does. */
export interface EngineState {
    /** Keyed by wsKey(key). */
    workspaces: Map<string, Workspace>;
    /** Every managed window, with at most one membership per activity. */
    windows: Map<WinRef, Membership[]>;
    options: EngineOptions;
    /** Next node id number; see newId. */
    nextId: number;
    /** At most one, on the active workspace. */
    selection: Selection | null;
    /**
     * The keyboard moves, swaps and resizes just made, oldest first, each
     * undone by the opposite arrow next (PLAN.md D16; retrace.ts).
     */
    trail: Step[];
}

/** A move, swap or resize by keyboard, as the opposite arrow undoes it (retrace.ts). */
export interface Step {
    kind: "move" | "moveTo" | "swap" | "resize";
    /** Which way it went: for a moveTo, the way it travelled (opposite its side). */
    dir: Direction;
    /** The wsKeys of the workspaces it changes: its own, or a moveTo's from and to. */
    keys: string[];
    /** What it changed, as it was before: put back to undo it. */
    before: Snapshot;
    /** Those workspaces and the selection right after it (retrace.ts fingerprint): unchanged since, it can be undone. */
    after: string;
}

/** Copies of what a step changes: its workspaces' trees and focus history, their tiled windows' memberships, and the selection. */
export interface Snapshot {
    workspaces: { key: string; root: Node | null; focusHistory: WinRef[] }[];
    memberships: [WinRef, Membership[]][];
    selection: Selection | null;
}

export function createState(options: Partial<EngineOptions> = {}): EngineState {
    return { workspaces: new Map(), windows: new Map(), options: { joinActiveStack: true, minWindowSize: { width: 360, height: 240 }, maxWindowSize: { width: 0, height: 0 }, ...options }, nextId: 1, selection: null, trail: [] };
}

/** The one stable string encoding of a WorkspaceKey, for map keys. */
export function wsKey(key: WorkspaceKey): string {
    return JSON.stringify([key.activity, key.output, key.desktop]);
}

/** Workspace for key, created empty (tiling on) on first use. */
export function workspace(state: EngineState, key: WorkspaceKey): Workspace {
    const k = wsKey(key);
    let ws = state.workspaces.get(k);
    if (!ws) {
        ws = {
            key,
            tiling: true,
            monocle: false,
            root: null,
            floating: new Set(),
            parked: new Map(),
            area: null,
            outputGeometry: null,
            focusHistory: [],
        };
        state.workspaces.set(k, ws);
    }
    return ws;
}

/** The workspaces win is managed on (one per activity), with their wsKeys. */
export function workspacesOf(state: EngineState, win: WinRef): [string, Workspace][] {
    const out: [string, Workspace][] = [];
    for (const m of state.windows.get(win) ?? []) {
        const ws = state.workspaces.get(m.ws);
        if (ws) out.push([m.ws, ws]);
    }
    return out;
}

/** Allocates a node id. Ids are never reused, so a stale id can't alias a new node. */
export function newId(state: EngineState): NodeId {
    return `n${state.nextId++}`;
}

export function leaf(state: EngineState, window: WinRef): Leaf {
    return { kind: "leaf", id: newId(state), window };
}

export function stack(state: EngineState, windows: WinRef[], active = 0): Stack {
    return { kind: "stack", id: newId(state), windows, active };
}

export function group(state: EngineState, axis: Axis, children: Node[], weights: number[]): Group {
    return { kind: "group", id: newId(state), axis, children, weights };
}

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

/** Where a parked (maximised, fullscreen, minimised) window goes back. */
export interface RestoreHint {
    parent: NodeId;
    index: number;
    axis: Axis;
    weights: number[];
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
}

/** All engine state. Commands (next ticket) change it; nothing else does. */
export interface EngineState {
    /** Keyed by wsKey(key). */
    workspaces: Map<string, Workspace>;
    /** Next node id number; see newId. */
    nextId: number;
}

export function createState(): EngineState {
    return { workspaces: new Map(), nextId: 1 };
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
        ws = { key, tiling: true, monocle: false, root: null, floating: new Set(), parked: new Map(), area: null };
        state.workspaces.set(k, ws);
    }
    return ws;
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

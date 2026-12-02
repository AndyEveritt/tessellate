// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The saved-state format (PLAN.md, Saved state): what Tessellate keeps
// across logouts in $XDG_STATE_HOME/tessellate/state.ini (StateFile.qml),
// as one JSON document. Per workspace (activity, output name, desktop id,
// all stable across logins: KWIN-NOTES.md 151): tiling off, monocle on, and
// the tree's shape with each window as its app id. Reading never throws: a
// missing, damaged or unknown file reads as nothing saved.

import { treeWindows, type Node, type Shape, type WinRef, type WorkspaceKey } from "../engine/index.js";

/** The format's version; a file of another version is read as empty and replaced on the next write. */
export const STATE_VERSION = 1;

/** parseState's problem when a document of this version has entries it drops: the rest is still read. */
export const SOME_DROPPED = "some entries dropped";

/** A tree with each window as its app id: a group, a window, or a stack (its tabs in order, and the one shown). */
export type SavedNode =
    | { axis: "row" | "column"; weights: number[]; children: SavedNode[] }
    | { app: string }
    | { stack: string[]; active: number };

export interface SavedWorkspace extends WorkspaceKey {
    /** Present (false) only when tiling is off: the default is on. */
    tiling?: false;
    /** Present (true) only when monocle is on. */
    monocle?: true;
    /** The tree's shape, when it has a group or a stack (a lone window has nothing to restore). */
    layout?: SavedNode;
}

export interface SavedState {
    version: typeof STATE_VERSION;
    workspaces: SavedWorkspace[];
}

/** The app id of a window, or null if it has none (then its tree is never saved or matched). */
export type AppOf = (win: WinRef) => string | null;

/**
 * Reads what the state file holds (StateFile.read). Anything that isn't a version-1
 * document is nothing saved, with the reason in problem; within one, an
 * entry or a layout that isn't well formed is dropped on its own.
 */
export function parseState(raw: unknown): { state: SavedState; problem: string | null } {
    const empty = (problem: string | null) => ({ state: { version: STATE_VERSION, workspaces: [] } as SavedState, problem });
    if (raw === null || raw === undefined || raw === "") return empty(null);
    if (typeof raw !== "string") return empty("not a string");
    let doc: unknown;
    try {
        doc = JSON.parse(raw);
    } catch {
        return empty("not JSON");
    }
    if (!isObject(doc) || doc.version !== STATE_VERSION) return empty(`version ${isObject(doc) ? String(doc.version) : "missing"}, not ${STATE_VERSION}`);
    const list = Array.isArray(doc.workspaces) ? doc.workspaces : [];
    const workspaces: SavedWorkspace[] = [];
    for (const item of list) {
        if (!isObject(item) || typeof item.activity !== "string" || typeof item.output !== "string" || typeof item.desktop !== "string") continue;
        const ws: SavedWorkspace = { activity: item.activity, output: item.output, desktop: item.desktop };
        if (item.tiling === false) ws.tiling = false;
        if (item.monocle === true) ws.monocle = true;
        const layout = parseNode(item.layout, 0);
        if (layout) ws.layout = layout;
        if (ws.tiling === false || ws.monocle || ws.layout) workspaces.push(ws);
    }
    return { state: { version: STATE_VERSION, workspaces }, problem: list.length === workspaces.length ? null : SOME_DROPPED };
}

/** The document Memory saves: entries in a stable order, so an unchanged state gives the same text. */
export function serialise(state: SavedState): string {
    const key = (w: SavedWorkspace) => JSON.stringify([w.activity, w.output, w.desktop]);
    const workspaces = state.workspaces.slice().sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
    return JSON.stringify({ version: STATE_VERSION, workspaces });
}

/**
 * The shape of a tree to save, with each window as its app id; null when
 * there is nothing worth restoring (no tree, or a lone window) or a window
 * has no app id (it could never be matched).
 */
export function snapshot(root: Node | null, appOf: AppOf): SavedNode | null {
    if (!root || root.kind === "leaf") return null;
    // Each window's app id once: appOf reads it from KWin.
    const apps = new Map(treeWindows(root).map((w) => [w, appOf(w)]));
    if ([...apps.values()].some((a) => a === null)) return null;
    const app = (w: WinRef) => apps.get(w) as string;
    const save = (node: Node): SavedNode => {
        if (node.kind === "leaf") return { app: app(node.window) };
        if (node.kind === "stack") return { stack: node.windows.map(app), active: node.active };
        return { axis: node.axis, weights: node.weights.slice(), children: node.children.map(save) };
    };
    return save(root);
}

export type Match = { kind: "match"; layout: Shape } | { kind: "partial" } | { kind: "mismatch" };

/**
 * Whether the tree's windows are the saved tree's apps again (PLAN.md,
 * Saved state, matching): "match" when they are exactly those apps, as
 * many windows of each, and then the saved shape with the windows in it:
 * the k-th window of an app in the tree's order takes the k-th place of
 * that app in the saved tree's order. "partial" while some are still to
 * come (every window is one the saved tree has room for), "mismatch" once
 * a window isn't (another app, one more of an app, or no app id).
 */
export function match(saved: SavedNode, root: Node | null, appOf: AppOf): Match {
    const want = new Map<string, number>();
    for (const app of savedApps(saved)) want.set(app, (want.get(app) ?? 0) + 1);
    const byApp = new Map<string, WinRef[]>();
    for (const win of treeWindows(root)) {
        const app = appOf(win);
        if (app === null) return { kind: "mismatch" };
        const list = byApp.get(app) ?? [];
        list.push(win);
        byApp.set(app, list);
        if (list.length > (want.get(app) ?? 0)) return { kind: "mismatch" };
    }
    let complete = true;
    want.forEach((n, app) => {
        if ((byApp.get(app)?.length ?? 0) < n) complete = false;
    });
    if (!complete) return { kind: "partial" };
    const take = (app: string): WinRef => byApp.get(app)?.shift() as WinRef;
    const build = (node: SavedNode): Shape => {
        if ("app" in node) return { kind: "leaf", window: take(node.app) };
        if ("stack" in node) return { kind: "stack", windows: node.stack.map(take), active: node.active };
        return { kind: "group", axis: node.axis, weights: node.weights.slice(), children: node.children.map(build) };
    };
    return { kind: "match", layout: build(saved) };
}

/** The saved tree's apps in tree order, stack members in tab order. */
function savedApps(node: SavedNode): string[] {
    if ("app" in node) return [node.app];
    if ("stack" in node) return node.stack.slice();
    const out: string[] = [];
    for (const c of node.children) out.push(...savedApps(c));
    return out;
}

/** Deepest tree read back: anything deeper is damage, not a layout. */
const MAX_DEPTH = 32;

/** A well-formed saved node, or null: groups of two or more with a finite positive weight each, non-empty stacks, non-empty app ids. */
function parseNode(raw: unknown, depth: number): SavedNode | null {
    if (!isObject(raw) || depth > MAX_DEPTH) return null;
    if (typeof raw.app === "string") return raw.app ? { app: raw.app } : null;
    if (Array.isArray(raw.stack)) {
        const apps = raw.stack as unknown[];
        if (apps.length === 0 || !apps.every((a): a is string => typeof a === "string" && a !== "")) return null;
        const active = typeof raw.active === "number" && Number.isInteger(raw.active) && raw.active >= 0 && raw.active < apps.length ? raw.active : 0;
        return { stack: apps, active };
    }
    if ((raw.axis !== "row" && raw.axis !== "column") || !Array.isArray(raw.children) || !Array.isArray(raw.weights)) return null;
    const children = (raw.children as unknown[]).map((c) => parseNode(c, depth + 1));
    const weights = raw.weights as unknown[];
    if (children.length < 2 || weights.length !== children.length) return null;
    if (!children.every((c): c is SavedNode => c !== null) || !weights.every((w): w is number => typeof w === "number" && Number.isFinite(w) && w > 0)) return null;
    return { axis: raw.axis, weights, children };
}

function isObject(x: unknown): x is Record<string, unknown> {
    return typeof x === "object" && x !== null && !Array.isArray(x);
}

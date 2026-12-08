// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Selection (docs/cosmic-tiling-rules.md §7, cases U1-U11) and the one rule
// for what a command acts on: selectedNode. Rotate (§5, PLAN.md D18) is here
// because it is the first such command.

import type { RotateCommand, SelectInCommand, SelectOutCommand } from "./commands.js";
import { focusWindow } from "./focus.js";
import { rects, sizesOn, treeArea, type Cap } from "./geometry.js";
import { findNode, findWindow, forEachNode, nodeWindows, type Location } from "./tree.js";
import { wsKey, type EngineState, type Node, type NodeId, type Rect, type WinRef, type Workspace } from "./types.js";

/**
 * What a command on ws acts on: the selected node if the selection is on ws,
 * else the focused window's leaf or stack; null if neither is tiled there.
 */
export function selectedNode(state: EngineState, ws: Workspace): Location | null {
    const sel = state.selection;
    if (sel?.ws === wsKey(ws.key)) return findNode(ws.root, sel.path[sel.path.length - 1] as NodeId);
    const head = ws.focusHistory[0];
    return head === undefined ? null : findWindow(ws.root, head);
}

/** Meta+U: a focused stack member selects its whole stack first (U7), then each step adds the parent (U1, U2); at the root, nothing (U3). */
export function selectOut(state: EngineState, cmd: SelectOutCommand): string[] {
    const key = wsKey(cmd.ws);
    const ws = state.workspaces.get(key);
    const loc = ws && selectedNode(state, ws);
    if (!loc) return [];
    const sel = state.selection?.ws === key ? state.selection : null;
    if (!sel && loc.node.kind === "stack") state.selection = { ws: key, focus: loc.node.id, path: [loc.node.id] };
    else if (loc.parent) {
        const path = sel ? sel.path : [loc.node.id];
        state.selection = { ws: key, focus: path[0] as NodeId, path: path.concat([loc.parent.id]) };
    }
    return [];
}

/**
 * Meta+Shift+U: one step back down the path (U4, U9). Reaching a window, or
 * the active member of a whole-selected stack, focuses it and ends the
 * selection (U5, U10). With no selection, nothing (U11).
 */
export function selectIn(state: EngineState, cmd: SelectInCommand): string[] {
    const sel = state.selection;
    const ws = state.workspaces.get(wsKey(cmd.ws));
    if (!ws || sel?.ws !== wsKey(cmd.ws)) return [];
    const path = sel.path.slice(0, -1);
    // Invariant 7: the path is intact, so this is a child of the selected node (or the whole-selected stack).
    const node = findNode(ws.root, path[path.length - 1] ?? sel.focus)?.node;
    if (!node) return [];
    if (node.kind === "group" || (node.kind === "stack" && path.length > 0)) {
        state.selection = { ...sel, path };
        return [];
    }
    return focusWindow(state, { kind: "focus", win: node.kind === "leaf" ? node.window : (node.windows[node.active] as WinRef) });
}

/**
 * Meta+O, Meta+Shift+O: turns the selected node's parent a quarter (D18).
 * It changes axis as COSMIC's flip does (O1-O5), and turning clockwise a
 * column becomes a row in reverse (`row[a, b]` → `column[a, b]` →
 * `row[b, a]`); counterclockwise the reverse of that, so each undoes the
 * other. Each child keeps its weight; nested groups are as they were. A
 * root (window or selection) has no parent: nothing.
 */
export function rotate(state: EngineState, cmd: RotateCommand): string[] {
    const ws = state.workspaces.get(wsKey(cmd.ws));
    const parent = ws && selectedNode(state, ws)?.parent;
    if (!parent) return [];
    if ((parent.axis === "column") === (cmd.dir === "clockwise")) {
        parent.children.reverse();
        parent.weights.reverse();
    }
    parent.axis = parent.axis === "row" ? "column" : "row";
    return [wsKey(cmd.ws)];
}

/**
 * Restores invariant 7 after any command. A selected node that left the
 * tree ends the selection. Otherwise the path is rebuilt from the selected
 * node down, as Meta+Shift+U would walk it in COSMIC: each level takes the
 * recorded child if it is still a child there, else the first child (U6).
 * An intact path comes back unchanged.
 */
export function repairSelection(state: EngineState): void {
    const sel = state.selection;
    if (!sel) return;
    let node: Node | undefined = findNode(state.workspaces.get(sel.ws)?.root ?? null, sel.path[sel.path.length - 1] as NodeId)?.node;
    const path: NodeId[] = [];
    for (let i = sel.path.length - 2; node?.kind === "group"; i--) {
        path.unshift(node.id);
        const want = sel.path[i];
        node = node.children.find((c) => c.id === want) ?? node.children[0];
    }
    if (node) path.unshift(node.id);
    // A lone window is no selection (invariant 7); a lone stack is the whole stack.
    state.selection = node && (path.length > 1 || node.kind === "stack") ? { ws: sel.ws, focus: node.id, path } : null;
}

/** What the UI highlights: a node's (the selected one's) windows, in tree order, and its rectangle (null before setArea). */
export interface SelectionView {
    node: NodeId;
    windows: WinRef[];
    rect: Rect | null;
}

/** The selection on ws, or null if there is none there (the focused window is then selected). */
export function viewSelection(state: EngineState, ws: Workspace): SelectionView | null {
    const loc = state.selection?.ws === wsKey(ws.key) ? selectedNode(state, ws) : null;
    return loc ? viewNode(ws, loc.node, sizesOn(state.options, ws).max) : null;
}

/** A node of ws as the UI highlights it: its windows, in tree order, and its rectangle (null before setArea). */
export function viewNode(ws: Workspace, node: Node, cap: Cap): SelectionView {
    const area = treeArea(ws, cap);
    const byNode = area ? rects(ws.root, area) : new Map<NodeId, Rect>();
    const windows: WinRef[] = [];
    const parts: Rect[] = [];
    forEachNode(node, ({ node: n }) => {
        windows.push(...nodeWindows(n));
        const r = byNode.get(n.id);
        if (r) parts.push(r);
    });
    // The leaves tile the node's rectangle (invariant 6), so it is their bounding box.
    const rect = parts.reduce<Rect | null>((a, r) => {
        if (!a) return r;
        const x = Math.min(a.x, r.x);
        const y = Math.min(a.y, r.y);
        return { x, y, width: Math.max(a.x + a.width, r.x + r.width) - x, height: Math.max(a.y + a.height, r.y + r.height) - y };
    }, null);
    return { node: node.id, windows, rect };
}

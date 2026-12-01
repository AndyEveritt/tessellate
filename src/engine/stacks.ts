// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Meta+S (docs/cosmic-tiling-rules.md §8, cases T1-T7). Tab cycling is a
// query beside directional focus (navigation.ts, cycleTarget).

import type { ToggleStackCommand } from "./commands.js";
import { focusWindow } from "./focus.js";
import { put, splitAxis, wrap } from "./placement.js";
import { selectedNode } from "./selection.js";
import { treeWindows, type Location } from "./tree.js";
import { leaf, stack, wsKey, type EngineState, type Group, type Leaf, type Stack, type WinRef, type Workspace } from "./types.js";

/**
 * Stacks or unstacks the selected node of ws (selectedNode):
 * - a window becomes a one-member stack in its slot (T1);
 * - a stack, focused or whole-selected, unstacks (T2-T5);
 * - a selected group becomes one stack in its slot holding every window
 *   below it in tree order, nested stacks' members in tab order. The first
 *   window is active and gets focus, as in COSMIC and PLAN.md (T6, T7).
 * A leaf and a stack converted into each other keep the node's id, as COSMIC
 * converts its tree node in place: the layout slot stays the same slot, and
 * toggling a window twice gives back the same tree.
 */
export function toggleStack(state: EngineState, cmd: ToggleStackCommand): string[] {
    const key = wsKey(cmd.ws);
    const ws = state.workspaces.get(key);
    const loc = ws && selectedNode(state, ws);
    if (!ws || !loc) return [];
    const { node } = loc;
    if (node.kind === "leaf") put(ws, loc, { kind: "stack", id: node.id, windows: [node.window], active: 0 });
    else if (node.kind === "stack") unstack(state, ws, loc, node);
    else {
        const windows = treeWindows(node);
        put(ws, loc, stack(state, windows));
        focusWindow(state, { kind: "focus", win: windows[0] as WinRef });
    }
    return [key];
}

/**
 * COSMIC re-places each member after the first with placement rule 4,
 * targeting the member placed before it, without a layout in between: the
 * first split follows the stack's shape, every later one sees a 100×100
 * placeholder and is a column. With two or more members the new group is
 * selected, remembering the previously active member, so Meta+Shift+U goes
 * there if it is a direct child and else to the first child (repairSelection
 * makes the path that walk). With one, focus stays on the window.
 */
function unstack(state: EngineState, ws: Workspace, loc: Location, node: Stack): void {
    const axis = splitAxis(ws, node);
    const leaves: Leaf[] = node.windows.map((win, i) => (i === 0 ? { kind: "leaf", id: node.id, window: win } : leaf(state, win)));
    let target: Location = { ...loc, node: leaves[0] as Leaf };
    put(ws, target, target.node);
    let top: Group | null = null;
    for (const next of leaves.slice(1)) {
        const pair = wrap(state, ws, target, next, top ? "column" : axis, false);
        if (!top) top = pair;
        target = { node: next, parent: pair, index: 1 };
    }
    // A whole-selected stack of one is now a lone window, which repairSelection deselects.
    const active = leaves[node.active] as Leaf;
    if (top) state.selection = { ws: wsKey(ws.key), focus: active.id, path: [active.id, top.id] };
}

// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Test helper (not shipped): INVARIANTS.md items 9-12, the postconditions of
// removing a window, checked on a copy of the state before the removal
// (structuredClone) and the state after it.

import type { Violation } from "./invariants.js";
import { findNode, findWindow, forEachNode, nodeWindows } from "./tree.js";
import type { EngineState, Group, Node, WinRef } from "./types.js";

const close = (a: number | undefined, b: number | undefined): boolean => a !== undefined && b !== undefined && Math.abs(a - b) < 1e-9;

export function checkRemoval(before: EngineState, after: EngineState, win: WinRef): Violation[] {
    const out: Violation[] = [];
    before.workspaces.forEach((wsBefore, key) => {
        const was = findWindow(wsBefore.root, win);
        if (!was) return;
        const root = after.workspaces.get(key)?.root ?? null;
        const fail = (invariant: number, message: string) => out.push({ invariant, message: `${key}: ${message}` });
        const { node, parent, index } = was;
        if (findWindow(root, win)) fail(9, `${win} is still tiled`);
        if (tiledWindows(wsBefore.root).length === 1) {
            if (root) fail(12, "the root is not null");
            return;
        }
        if (node.kind === "stack" && node.windows.length > 1) {
            const now = findNode(root, node.id)?.node;
            const rest = node.windows.filter((w) => w !== win);
            if (now?.kind !== "stack" || now.windows.join() !== rest.join()) fail(11, `stack ${node.id} lost more than ${win}`);
            return;
        }
        if (findNode(root, node.id)) fail(node.kind === "stack" ? 11 : 9, `node ${node.id} is still there`);
        if (!parent) return;
        if (parent.children.length > 2) {
            // Not numbered: the siblings share the freed weight in proportion.
            const now = findNode(root, parent.id)?.node as Group | undefined;
            const removed = parent.weights[index] ?? 0;
            const expected = parent.weights.filter((_, k) => k !== index).map((w) => w / (1 - removed));
            if (!now || !expected.every((w, k) => close(w, now.weights[k]))) fail(10, `group ${parent.id} weights ${now?.weights} != ${expected}`);
            return;
        }
        // The parent collapses: the survivor takes its slot and weight (10).
        const survivor = parent.children[1 - index] as Node;
        if (findNode(root, parent.id)) fail(10, `group ${parent.id} did not collapse`);
        const slot = findNode(wsBefore.root, parent.id);
        const grand = slot?.parent;
        if (!grand) {
            if (root?.id !== survivor.id) fail(10, `survivor ${survivor.id} is not the root`);
            return;
        }
        const now = findNode(root, grand.id)?.node as Group | undefined;
        const kept = now && now.children[slot.index]?.id === survivor.id && grand.weights.every((w, k) => close(w, now.weights[k]));
        if (!kept) fail(10, `survivor ${survivor.id} is not in ${grand.id}[${slot.index}] with the weights [${grand.weights}]`);
    });
    return out;
}

function tiledWindows(root: Node | null): WinRef[] {
    const out: WinRef[] = [];
    forEachNode(root, ({ node }) => out.push(...nodeWindows(node)));
    return out;
}

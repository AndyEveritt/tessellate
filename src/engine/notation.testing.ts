// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Test helper (not shipped): the tree notation of docs/cosmic-tiling-rules.md,
// so engine tests read like the doc's cases. Supported:
//   row[a, b]  column[a, b]  stack[a, +b]   groups and stacks
//   a:0.3  x:1/3                            weight (unweighted children share the rest equally)
//   a*  stack[b*, c]                        focus (a stack member with * is also active)
//   column[a, b]*                           selection: accepted and ignored
//   (empty)                                 no tree

import { Engine } from "./index.js";
import { forEachNode, nodeWindows } from "./tree.js";
import { group, leaf, stack, workspace, wsKey, type EngineOptions, type EngineState, type Node, type WinRef } from "./types.js";

/** Builds the tree in state (fresh ids); focused lists the windows marked *, in order. */
export function parseTree(state: EngineState, text: string): { root: Node | null; focused: WinRef[] } {
    const focused: WinRef[] = [];
    if (text.trim() === "(empty)") return { root: null, focused };
    const tokens = text.match(/\d+(?:\.\d+)?(?:\/\d+)?|\w+|[[\],+*:]/g) ?? [];
    let i = 0;
    const next = (): string => {
        const t = tokens[i++];
        if (t === undefined) throw new SyntaxError(`unexpected end of ${text}`);
        return t;
    };
    const eat = (t: string): boolean => (tokens[i] === t ? (i++, true) : false);
    const list = <T>(item: () => T): T[] => {
        if (!eat("[")) throw new SyntaxError(`expected [ at token ${i} of ${text}`);
        const out = [item()];
        while (eat(",")) out.push(item());
        if (!eat("]")) throw new SyntaxError(`expected ] at token ${i} of ${text}`);
        return out;
    };
    const parseNode = (): [Node, number | undefined] => {
        const name = next();
        let node: Node;
        if (name === "stack") {
            let active = 0; // the member marked + or *, else the first
            let k = 0;
            const windows = list(() => {
                const plus = eat("+");
                const win = next();
                const star = eat("*");
                if (star) focused.push(win);
                if (plus || star) active = k;
                k++;
                return win;
            });
            node = stack(state, windows, active);
        } else if (name === "row" || name === "column") {
            const kids = list(parseNode);
            // Children without a weight share what the others leave equally.
            let rest = 1;
            let missing = 0;
            for (const [, w] of kids) {
                if (w === undefined) missing++;
                else rest -= w;
            }
            node = group(state, name, kids.map(([n]) => n), kids.map(([, w]) => w ?? rest / missing));
        } else node = leaf(state, name);
        if (eat("*") && node.kind === "leaf") focused.push(node.window);
        return [node, eat(":") ? fraction(next()) : undefined];
    };
    const [root] = parseNode();
    if (i !== tokens.length) throw new SyntaxError(`trailing input in ${text}`);
    return { root, focused };
}

const fraction = (t: string): number => t.split("/").map(Number).reduce((a, b) => a / b);

/**
 * The canonical text of a tree: stacks mark their active member with +,
 * focus and selection marks are dropped, and a group's weights are shown
 * (to 3 decimals) unless they are all equal.
 */
export function showTree(root: Node | null): string {
    if (!root) return "(empty)";
    if (root.kind === "leaf") return root.window;
    if (root.kind === "stack") return `stack[${root.windows.map((w, k) => (k === root.active ? "+" : "") + w).join(", ")}]`;
    const equal = root.weights.every((w) => Math.abs(w - 1 / root.weights.length) < 1e-9);
    const kids = root.children.map((c, k) => showTree(c) + (equal ? "" : `:${Number((root.weights[k] ?? 0).toFixed(3))}`));
    return `${root.axis}[${kids.join(", ")}]`;
}

/** The canonical text of a tree written in the notation. */
export const canon = (text: string): string => showTree(parseTree(new Engine().state, text).root);

export interface ScenarioOptions {
    /** Focus history, most recent first; default: the windows marked *. */
    history?: WinRef[];
    /** Floating windows on the workspace. */
    floating?: WinRef[];
    /** Output size, also the work area; default 1920×1080 (the doc's default). */
    output?: [number, number];
    options?: Partial<EngineOptions>;
}

/**
 * An engine with one workspace holding the tree in text, its windows
 * registered, and the focus history set by focus commands.
 */
export function scenario(text: string, opts: ScenarioOptions = {}) {
    const engine = new Engine(opts.options);
    const key = { activity: "a", output: "o", desktop: "1" };
    const [width, height] = opts.output ?? [1920, 1080];
    const rect = { x: 0, y: 0, width, height };
    engine.apply([{ kind: "setArea", ws: key, area: rect, output: rect }]);
    const ws = workspace(engine.state, key);
    const { root, focused } = parseTree(engine.state, text);
    ws.root = root;
    const register = (win: WinRef, floating: boolean) => engine.state.windows.set(win, [{ ws: wsKey(key), floating }]);
    forEachNode(root, ({ node }) => nodeWindows(node).forEach((win) => register(win, false)));
    for (const win of opts.floating ?? []) {
        ws.floating.add(win);
        register(win, true);
    }
    const history = (opts.history ?? focused).slice().reverse();
    engine.apply(history.map((win) => ({ kind: "focus" as const, win })));
    return { engine, key, ws, tree: () => showTree(ws.root) };
}

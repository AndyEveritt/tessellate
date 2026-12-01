// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Test helper (not shipped): the tree notation of docs/cosmic-tiling-rules.md,
// so engine tests read like the doc's cases. Supported:
//   row[a, b]  column[a, b]  stack[a, +b]   groups and stacks
//   a:0.3  x:1/3                            weight (unweighted children share the rest equally)
//   a*  stack[b*, c]                        focus (a stack member with * is also active)
//   column[a, b]*  stack[a, b]*             selection, anchored at its first window (U6)
//   (empty)                                 no tree

import { Engine } from "./index.js";
import { repairSelection } from "./selection.js";
import { forEachNode, nodeWindows, treeWindows } from "./tree.js";
import { group, leaf, stack, workspace, wsKey, type EngineOptions, type EngineState, type Node, type NodeId, type WinRef, type WorkspaceKey } from "./types.js";

/**
 * Builds the tree in state (fresh ids); focused lists the windows marked *,
 * in order, and selected is the group or stack marked * (the last one).
 */
export function parseTree(state: EngineState, text: string): { root: Node | null; focused: WinRef[]; selected?: NodeId } {
    const focused: WinRef[] = [];
    let selected: NodeId | undefined;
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
        if (eat("*")) {
            if (node.kind === "leaf") focused.push(node.window);
            else selected = node.id;
        }
        return [node, eat(":") ? fraction(next()) : undefined];
    };
    const [root] = parseNode();
    if (i !== tokens.length) throw new SyntaxError(`trailing input in ${text}`);
    return { root, focused, selected };
}

function fraction(t: string): number {
    return t.split("/").map(Number).reduce((a, b) => a / b);
}

/** Which window to mark as focused, or which node as selected. */
export interface Marks {
    focus?: WinRef;
    selected?: NodeId;
}

/**
 * The canonical text of a tree: stacks mark their active member with + (or
 * * if it has focus), only the given marks are shown, and a group's weights
 * are shown (to 3 decimals) unless they are all equal.
 */
export function showTree(root: Node | null, marks: Marks = {}): string {
    if (!root) return "(empty)";
    const sel = root.id === marks.selected ? "*" : "";
    if (root.kind === "leaf") return root.window + (root.window === marks.focus ? "*" : "");
    if (root.kind === "stack")
        return `stack[${root.windows.map((w, k) => (w === marks.focus ? `${w}*` : (k === root.active ? "+" : "") + w)).join(", ")}]${sel}`;
    const equal = root.weights.every((w) => Math.abs(w - 1 / root.weights.length) < 1e-9);
    const kids = root.children.map((c, k) => showTree(c, marks) + (equal ? "" : `:${Number((root.weights[k] ?? 0).toFixed(3))}`));
    return `${root.axis}[${kids.join(", ")}]${sel}`;
}

/** The canonical text of a tree written in the notation, without marks. */
export const canon = (text: string): string => showTree(parseTree(new Engine().state, text).root);

/** Same, keeping the marks: the selection if there is one, else the first focus. */
export function canonMarked(text: string): string {
    const { root, focused, selected } = parseTree(new Engine().state, text);
    return showTree(root, selected ? { selected } : { focus: focused[0] });
}

export interface ScenarioOptions {
    /** Focus history, most recent first; default: the windows marked *. */
    history?: WinRef[];
    /** Floating windows on the workspace. */
    floating?: WinRef[];
    /** Output size, also the work area; default 1920×1080 (the doc's default). */
    output?: [number, number];
    options?: Partial<EngineOptions>;
    /** The workspace; default activity a, output o, desktop 1. */
    key?: WorkspaceKey;
}

/**
 * An engine with one workspace holding the tree in text, its windows
 * registered, the focus history set by focus commands, and the selection
 * marked in text. tree() shows it without marks, marked() with the
 * selection or else the focused window marked, as the doc writes them.
 */
export function scenario(text: string, opts: ScenarioOptions = {}) {
    const engine = new Engine(opts.options);
    const key = opts.key ?? { activity: "a", output: "o", desktop: "1" };
    const [width, height] = opts.output ?? [1920, 1080];
    const rect = { x: 0, y: 0, width, height };
    engine.apply([{ kind: "setArea", ws: key, area: rect, output: rect }]);
    const ws = workspace(engine.state, key);
    const { root, focused, selected } = parseTree(engine.state, text);
    ws.root = root;
    const register = (win: WinRef, floating: boolean) => engine.state.windows.set(win, [{ ws: wsKey(key), floating }]);
    forEachNode(root, ({ node }) => nodeWindows(node).forEach((win) => register(win, false)));
    for (const win of opts.floating ?? []) {
        ws.floating.add(win);
        register(win, true);
    }
    const history = (opts.history ?? focused).slice().reverse();
    engine.apply(history.map((win) => ({ kind: "focus" as const, win })));
    if (selected) {
        engine.state.selection = { ws: wsKey(key), focus: selected, path: [selected] };
        repairSelection(engine.state);
    }
    const marked = () => {
        const sel = engine.state.selection;
        return showTree(ws.root, sel?.ws === wsKey(key) ? { selected: sel.path[sel.path.length - 1] } : { focus: ws.focusHistory[0] });
    };
    return { engine, key, ws, tree: () => showTree(ws.root), marked };
}

/**
 * scenario(source), plus a second workspace (by default the same desktop on
 * output o2) holding the tree in target, its windows registered. marked()
 * shows the second tree as scenario's marked() shows the first.
 */
export function twoTrees(source: string, target: string, to: (key: WorkspaceKey) => WorkspaceKey = (key) => ({ ...key, output: "o2" })) {
    const s = scenario(source);
    const toKey = to(s.key);
    const toWs = workspace(s.engine.state, toKey);
    toWs.root = parseTree(s.engine.state, target).root;
    treeWindows(toWs.root).forEach((win) => s.engine.state.windows.set(win, [{ ws: wsKey(toKey), floating: false }]));
    const marked = () => {
        const sel = s.engine.state.selection;
        return showTree(toWs.root, sel?.ws === wsKey(toKey) ? { selected: sel.path[sel.path.length - 1] } : { focus: toWs.focusHistory[0] });
    };
    return { ...s, toKey, toWs, marked };
}

// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { checkInvariants, checkTiling } from "./invariants.js";
import { forEachNode, insertChild, nodeWindows, normalise, removeChild, replaceChild, type Location } from "./tree.js";
import { createState, group, leaf, stack, workspace, wsKey, type EngineState, type Node, type Rect } from "./types.js";

const key = (desktop: string, activity = "a") => ({ activity, output: "o", desktop });
const area = { x: 0, y: 0, width: 100, height: 100 };

/** Registers each window where it is first found on its activity (as checkInvariants scans). */
function registerAll(s: EngineState): void {
    s.windows.clear();
    s.workspaces.forEach((ws, k) => {
        const register = (win: string, floating: boolean) => {
            const ms = s.windows.get(win) ?? [];
            const onActivity = ms.some((m) => s.workspaces.get(m.ws)?.key.activity === ws.key.activity);
            if (!onActivity) s.windows.set(win, ms.concat([{ ws: k, floating }]));
        };
        forEachNode(ws.root, ({ node }) => nodeWindows(node).forEach((win) => register(win, false)));
        ws.floating.forEach((win) => register(win, true));
        ws.parked.forEach((_hint, win) => register(win, false));
    });
}

function withRoot(build: (s: EngineState) => Node): EngineState {
    const s = createState();
    const ws = workspace(s, key("1"));
    ws.root = build(s);
    ws.area = area;
    return s;
}
const violated = (s: EngineState) => {
    registerAll(s);
    return checkInvariants(s).map((v) => v.invariant);
};

describe("checkInvariants", () => {
    it("accepts a valid state", () => {
        const s = withRoot((s) => group(s, "row", [leaf(s, "a"), stack(s, ["b", "c"], 1)], [0.4, 0.6]));
        workspace(s, key("1")).floating.add("d");
        workspace(s, key("1", "other")).root = leaf(s, "a"); // same window, other activity
        registerAll(s);
        expect(checkInvariants(s)).toEqual([]);
    });
    it.each<[number, (s: EngineState) => Node]>([
        [1, (s) => group(s, "row", [], [])],
        [2, (s) => group(s, "row", [leaf(s, "a")], [1])],
        [3, (s) => group(s, "row", [leaf(s, "a"), leaf(s, "b")], [0.5, 0.6])],
        [3, (s) => group(s, "row", [leaf(s, "a"), leaf(s, "b")], [1, 0])],
        [3, (s) => group(s, "row", [leaf(s, "a"), leaf(s, "b")], [1])],
        [4, (s) => stack(s, [])],
        [4, (s) => stack(s, ["a"], 1)],
        [5, (s) => group(s, "row", [leaf(s, "a"), stack(s, ["a"])], [0.5, 0.5])],
    ])("reports invariant %i", (invariant, build) => {
        expect(violated(withRoot(build))).toContain(invariant);
    });
    it("reports a window tiled and floating, or on two desktops of one activity", () => {
        const s = withRoot((s) => leaf(s, "a"));
        workspace(s, key("1")).floating.add("a");
        workspace(s, key("2")).parked.set("a", { parent: "n0", index: 0, axis: "row", weights: [] });
        registerAll(s);
        expect(checkInvariants(s).filter((v) => v.invariant === 5)).toHaveLength(2);
    });
    it("reports windows the registry has elsewhere or not at all", () => {
        const s = withRoot((s) => leaf(s, "a"));
        workspace(s, key("1")).floating.add("f");
        registerAll(s);
        s.windows.set("f", [{ ws: wsKey(key("1")), floating: false }]); // floating, registered tiled
        s.windows.delete("a"); // unregistered
        s.windows.set("gone", [{ ws: wsKey(key("1")), floating: false }]); // registered, nowhere
        expect(checkInvariants(s).map((v) => v.message)).toEqual([
            expect.stringMatching(/"f".*registered but not there/),
            expect.stringMatching(/"gone".*registered but not there/),
            expect.stringMatching(/"a".*there but not registered/),
            expect.stringMatching(/"f".*there but not registered/),
        ]);
    });
    it("reports a reused node id", () => {
        const s = withRoot((s) => leaf(s, "a"));
        workspace(s, key("2")).root = { kind: "leaf", id: "n1", window: "b" };
        expect(violated(s)).toEqual([5]);
    });
    it("checks tiling: inside, no overlap, full coverage", () => {
        const tiling = (rs: Rect[]) => {
            const out: string[] = [];
            checkTiling(area, rs, (m) => out.push(m));
            return out;
        };
        const half = (x: number) => ({ x, y: 0, width: 50, height: 100 });
        expect(tiling([half(0), half(50)])).toEqual([]);
        expect(tiling([half(0), half(60)])).toEqual([expect.stringMatching(/outside/)]);
        expect(tiling([half(0), half(40)])).toEqual([expect.stringMatching(/overlaps/)]);
        expect(tiling([half(0)])).toEqual([expect.stringMatching(/cover 5000 of 10000/)]);
        // rects() clamps edges, so even bad weights tile; only invariant 3 fires.
        expect(violated(withRoot((s) => group(s, "row", [leaf(s, "a"), leaf(s, "b")], [1.5, -0.5])))).toEqual([3]);
    });
});

// One random edit: [operation, node picker, index, weight].
type Op = [number, number, number, number];
const op = fc.tuple(fc.nat(4), fc.nat(), fc.nat(), fc.double({ min: 0.01, max: 0.99, noNaN: true }));
const areaArb = fc.record({
    x: fc.integer({ min: -2000, max: 2000 }),
    y: fc.integer({ min: 0, max: 100 }),
    width: fc.integer({ min: 1, max: 4000 }),
    height: fc.integer({ min: 1, max: 3000 }),
});

function edit(s: EngineState, [kind, pick, index, weight]: Op, win: () => string): void {
    const ws = workspace(s, key("1"));
    const nodes: Location[] = [];
    forEachNode(ws.root, (loc) => nodes.push(loc));
    const loc = nodes[pick % Math.max(nodes.length, 1)];
    if (!loc) {
        ws.root = leaf(s, win());
        return;
    }
    const { node, parent } = loc;
    const put = (n: Node) => (parent ? replaceChild(parent, loc.index, n) : (ws.root = n));
    if (kind === 0) put(group(s, index % 2 ? "row" : "column", [node, leaf(s, win())], [1 - weight, weight]));
    else if (kind === 1 && node.kind === "group")
        insertChild(node, index % (node.children.length + 1), index % 3 ? leaf(s, win()) : stack(s, [win(), win()]), weight);
    else if (kind === 2 && parent) removeChild(parent, loc.index);
    else if (kind === 2) ws.root = null;
    else if (kind === 3 && node.kind === "leaf") put(stack(s, [node.window, win()], index % 2));
    else if (node.kind === "stack") node.windows.splice(index % node.windows.length, 1);
}

describe("property: tree operations + normalise keep the invariants", () => {
    it("holds after every step of random edits", () => {
        fc.assert(
            fc.property(fc.array(op, { maxLength: 200, size: "max" }), areaArb, (ops, a: Rect) => {
                const s = createState();
                const ws = workspace(s, key("1"));
                ws.area = a;
                let n = 0;
                for (const o of ops) {
                    edit(s, o, () => `w${n++}`);
                    ws.root = ws.root && normalise(ws.root);
                    registerAll(s);
                    expect(checkInvariants(s)).toEqual([]);
                }
            }),
            { numRuns: 200 },
        );
    });
});

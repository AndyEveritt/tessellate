// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { commandArb, dirArb, rotationArb, winArb } from "./arbitraries.testing.js";
import { checkInvariants, Engine, wsKey, type Command, type Direction } from "./index.js";
import { canonMarked, scenario } from "./notation.testing.js";
import { selectedNode } from "./selection.js";
import { swapTarget } from "./swap.js";
import { findNode, treeWindows } from "./tree.js";
import type { Node, Rect } from "./types.js";

const D: Record<string, Direction> = { R: "right", L: "left", U: "up", D: "down" };
const EDGE = "⇒ edge";

/** Swaps in each direction of dirs (e.g. "RR"), checking the invariants and that each step reports what it changed. */
function run(before: string, dirs: string) {
    const s = scenario(before);
    for (const d of dirs) {
        const tree = s.marked();
        const changed = s.engine.apply([{ kind: "swap", ws: s.key, dir: D[d] as Direction }]);
        expect(checkInvariants(s.engine.state)).toEqual([]);
        expect(changed).toEqual(s.marked() === tree ? new Set() : new Set([wsKey(s.key)]));
    }
    return s;
}

// docs/cosmic-tiling-rules.md §11 and PLAN.md D14: [id, before, Swap directions, after or EDGE].
const cases: [string, string, string, string][] = [
    ["W1-1: slots keep their sizes", "row[a*:0.3, b:0.7]", "R", "row[b:0.3, a*:0.7]"],
    ["W1-2: any two windows; the shape stays", "column[row[a*, b], c]", "D", "column[row[c, b], a*]"],
    ["W1-3: Focus R's window", "row[a*, column[b, c]]", "R", "row[b, column[a*, c]]"],
    ["W1-3, back", "row[b, column[a*, c]]", "L", "row[a*, column[b, c]]"],
    ["W1-5: a selected group swaps whole", "row[column[a, b]*:0.6, c:0.4]", "R", "row[c:0.6, column[a, b]*:0.4]"],
    ["D14: a stack swaps whole (D10)", "row[stack[a*, b], c]", "R", "row[c, stack[a*, b]]"],
    ["D14: each press swaps with the next neighbour (COSMIC's W1-4 gives row[c, b, a*])", "row[a*, b, c]", "RR", "row[b, c, a*]"],
    ["across a group: the nearest window", "column[row[x, a*], row[b, c]]", "D", "column[row[x, c], row[b, a*]]"],
    ["into a nested group along the axis: its first window", "row[a*, row[b, c]]", "R", "row[b, row[a*, c]]"],
    ["a selected group and a window in the group beside it", "column[row[a, b]*, row[c, d]]", "D", "column[c, row[row[a, b]*, d]]"],
    ["D14: at the edge of the tree, nothing (COSMIC's W2 goes to another output)", "row[a*, b]", "L", EDGE],
    ["a lone window", "a*", "R", EDGE],
    ["a selected root", "row[a, b]*", "R", EDGE],
];

describe("swap with the neighbour (rules doc §11, PLAN.md D14)", () => {
    it.each(cases)("%s: %s Swap %s", (_id, before, dirs, after) => {
        const s = run(before, dirs);
        expect(s.marked()).toBe(canonMarked(after === EDGE ? before : after));
    });

    it.each(cases.filter(([, , , after]) => after !== EDGE))("D16: %s: %s, then the opposite swaps, gives back the tree exactly", (_id, before, dirs) => {
        const back = [...dirs].reverse().map((d) => ({ R: "L", L: "R", U: "D", D: "U" })[d] as string).join("");
        expect(JSON.stringify(run(before, dirs + back).ws.root)).toBe(JSON.stringify(scenario(before).ws.root));
    });

    it("keeps focus, the selection and every node id; nothing in monocle", () => {
        const s = run("row[column[a*, b]*, c]", "R");
        expect(s.marked()).toBe(canonMarked("row[c, column[a, b]*]"));
        expect(s.engine.state.selection?.path.length).toBe(2);
        expect(s.ws.focusHistory[0]).toBe("a");
        const m = scenario("row[a*, b]");
        m.engine.apply([{ kind: "toggleMonocle", ws: m.key }]);
        expect([m.engine.apply([{ kind: "swap", ws: m.key, dir: "right" }]), m.tree()]).toEqual([new Set(), "row[a, b]"]);
    });
});

const close = (a: Rect | undefined, b: Rect | undefined): boolean =>
    !!a && !!b && (["x", "y", "width", "height"] as const).every((k) => Math.abs(a[k] - b[k]) < 1e-6);
const union = (rs: Rect[]): Rect | undefined =>
    rs.reduce<Rect | undefined>((u, r) => {
        if (!u) return r;
        const x = Math.min(u.x, r.x);
        const y = Math.min(u.y, r.y);
        return { x, y, width: Math.max(u.x + u.width, r.x + r.width) - x, height: Math.max(u.y + u.height, r.y + r.height) - y };
    }, undefined);

/** One workspace, filled as the controller fills it (a window focused as it opens), then reshaped: most states have a neighbour to swap with. */
const ws1 = { activity: "a", output: "o1", desktop: "1" };
const area = { x: 0, y: 0, width: 1920, height: 1080 };
const shaped: fc.Arbitrary<Command[]> = fc.array(
    fc.oneof(
        { weight: 4, arbitrary: fc.tuple(winArb, fc.option(dirArb, { nil: undefined })).map(([win, side]): Command[] => [{ kind: "add", ws: ws1, win, side }, { kind: "focus", win }]) },
        { weight: 3, arbitrary: winArb.map((win): Command[] => [{ kind: "focus", win }]) },
        { weight: 2, arbitrary: fc.constantFrom("selectOut" as const, "selectIn" as const, "toggleStack" as const).map((kind): Command[] => [{ kind, ws: ws1 }]) },
        { weight: 1, arbitrary: rotationArb.map((dir): Command[] => [{ kind: "rotate", ws: ws1, dir }]) },
        { weight: 2, arbitrary: fc.tuple(fc.constantFrom("move" as const, "resize" as const, "swap" as const), dirArb).map(([kind, dir]): Command[] => [{ kind, ws: ws1, dir }]) },
        { weight: 1, arbitrary: winArb.map((win): Command[] => [{ kind: "remove", win }]) },
    ),
    { maxLength: 40, size: "max" },
).map((steps) => [{ kind: "setArea" as const, ws: ws1, area, output: area }, ...steps.flat()]);

/**
 * Swaps ws's selected node in dir on the engine built by cmds, checking it
 * against swapTarget: nothing exactly without a target; else exactly the two
 * nodes trade places (swapping them back by hand gives the tree as it was),
 * each filling the other's old rectangle; focus and the selection kept.
 */
function checkSwap(cmds: Command[], dir: Direction): void {
    const engine = new Engine();
    engine.apply(cmds);
    // A swap the opposite way of a last random one would undo it (D16, retrace.test.ts): here, the swap itself.
    engine.state.trail = [];
    engine.state.workspaces.forEach((ws, k) => {
        const from = selectedNode(engine.state, ws);
        const to = swapTarget(engine.state, ws, dir);
        const tree = JSON.stringify(ws.root);
        const kept = JSON.stringify([ws.focusHistory, engine.state.selection]);
        const before = engine.rects(k);
        const changed = engine.apply([{ kind: "swap", ws: ws.key, dir }]);
        expect(checkInvariants(engine.state)).toEqual([]);
        expect(JSON.stringify([ws.focusHistory, engine.state.selection])).toBe(kept);
        if (!from || !to) {
            expect([changed.size, JSON.stringify(ws.root)]).toEqual([0, tree]);
            return;
        }
        expect(changed).toEqual(new Set([k]));
        const box = (node: Node, rs: Map<string, Rect>) => union(treeWindows(node).map((w) => rs.get(w)).filter((r): r is Rect => !!r));
        const after = engine.rects(k);
        if (box(from.node, before) && box(to.node, before)) {
            expect(close(box(from.node, after), box(to.node, before))).toBe(true);
            expect(close(box(to.node, after), box(from.node, before))).toBe(true);
        }
        const x = findNode(ws.root, from.node.id);
        const y = findNode(ws.root, to.node.id);
        if (!x?.parent || !y?.parent) throw new Error("a swapped node went missing");
        x.parent.children[x.index] = y.node;
        y.parent.children[y.index] = x.node;
        expect(JSON.stringify(ws.root)).toBe(tree);
    });
}

describe("property: swap", () => {
    it("exchanges exactly the selected node and swapTarget, each taking the other's rectangle; does nothing exactly when there is no target; keeps focus and the selection", () => {
        const states = fc.oneof({ weight: 3, arbitrary: shaped }, { weight: 1, arbitrary: fc.array(commandArb(), { maxLength: 60 }) });
        fc.assert(
            fc.property(states, (cmds) => (["left", "right", "up", "down"] as const).forEach((dir) => checkSwap(cmds, dir))),
            { numRuns: 300 },
        );
    });
});

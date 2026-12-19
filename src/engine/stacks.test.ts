// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from "vitest";
import { Engine, checkInvariants, wsKey, type CycleDirection } from "./index.js";
import { cycle } from "./navigation.js";
import { canon, canonMarked, scenario } from "./notation.testing.js";
import { findWindow, treeWindows } from "./tree.js";

type Step = "Out" | "In" | "Stack";
const kinds = { Out: "selectOut", In: "selectIn", Stack: "toggleStack" } as const;

/** Runs the doc's actions on before, checking the invariants after each; returns the scenario and the wsKeys each step changed. */
function run(before: string, steps: Step[], output?: [number, number]) {
    const s = scenario(before, { output });
    const changed = steps.map((step) => {
        const out = [...s.engine.apply([{ kind: kinds[step], ws: s.key }])];
        expect(checkInvariants(s.engine.state)).toEqual([]);
        return out;
    });
    return { ...s, changed };
}

// docs/cosmic-tiling-rules.md §8, with a new stack left selected (PLAN.md D19): [id, before, actions, after].
const cases: [string, string, Step[], string][] = [
    ["T1", "row[a*, b]", ["Stack"], "row[stack[+a]*, b]"],
    ["T2", "row[stack[a*], b]", ["Stack"], "row[a*, b]"],
    ["T3", "row[stack[a*, b, c], x]", ["Stack"], "row[column[a, column[b, c]]*, x]"],
    ["T4", "stack[a*, b, c]", ["Stack"], "row[a, column[b, c]]*"],
    ["T5", "stack[a*, b, c, d]", ["Stack"], "row[a, column[b, column[c, d]]]*"],
    ["T6", "row[column[a, stack[b, c]]*:0.4, x:0.6]", ["Stack"], "row[stack[+a, b, c]*:0.4, x:0.6]"],
    ["T7", "row[column[a, b*], x]", ["Out", "Stack"], "row[stack[+a, b]*, x]"],
];

describe("toggle stack (rules doc §8)", () => {
    it.each(cases)("%s: %s", (_id, before, steps, after) => {
        const { marked, changed, key } = run(before, steps);
        expect(marked()).toBe(canonMarked(after));
        expect(changed[changed.length - 1]).toEqual([wsKey(key)]);
    });
    it("unstacks into a column first when the stack's slot is square or taller (P5)", () => {
        expect(run("stack[a*, b, c]", ["Stack"], [1000, 1000]).tree()).toBe(canon("column[a, column[b, c]]"));
    });
    it("unstacking selects the group; In goes to the previously active member if it is a direct child, else the first child", () => {
        expect(run("row[stack[a, b*], x]", ["Stack", "In"]).marked()).toBe(canonMarked("row[column[a, b*], x]"));
        expect(run("stack[a, b, c*]", ["Stack", "In"]).marked()).toBe(canonMarked("row[a*, column[b, c]]"));
    });
    it("unstacks a whole-selected stack (U7) like a focused one", () => {
        expect(run("row[a, stack[b, c*]]", ["Out", "Stack"]).marked()).toBe(canonMarked("row[a, column[b, c]*]"));
    });
    it("stacks a selection's nested stacks member by member in tab order, not active first", () => {
        expect(run("row[column[stack[b, +c], a]*, x]", ["Stack"]).marked()).toBe(canonMarked("row[stack[+b, c, a]*, x]"));
    });
    it("D19: In from a new stack goes to its first window; a new window joins it and ends the selection", () => {
        expect(run("row[column[a, b*], x]", ["Out", "Stack", "In"]).marked()).toBe(canonMarked("row[stack[a*, b], x]"));
        const { engine, key, marked } = run("row[a*, x]", ["Stack"]);
        engine.apply([{ kind: "add", ws: key, win: "n" }, { kind: "focus", win: "n" }]);
        expect(marked()).toBe(canonMarked("row[stack[a, n*], x]"));
    });
    it("keeps the node's id between a window and its stack, so toggling twice gives back the same tree", () => {
        const { engine, key, ws } = run("row[a*, b]", []);
        const before = JSON.stringify(engine.layout(key));
        const id = findWindow(ws.root, "a")?.node.id;
        engine.apply([{ kind: "toggleStack", ws: key }]);
        expect(findWindow(ws.root, "a")?.node).toEqual({ kind: "stack", id, windows: ["a"], active: 0 });
        engine.apply([{ kind: "toggleStack", ws: key }]);
        expect(JSON.stringify(engine.layout(key))).toBe(before);
    });
    it("does nothing with no focused tiled window", () => {
        expect(run("row[a, b]", ["Stack"]).changed).toEqual([[]]);
        const s = scenario("row[a*, b]", { floating: ["f"], history: ["f", "a"] });
        expect(s.engine.apply([{ kind: "toggleStack", ws: s.key }]).size).toBe(0);
        expect(s.engine.apply([{ kind: "toggleStack", ws: { ...s.key, desktop: "2" } }]).size).toBe(0);
    });
});

describe("tab cycling (Meta+/, Meta+?)", () => {
    const target = (tree: string, dir: CycleDirection) => {
        const { engine, key } = scenario(tree);
        return engine.cycleTarget(key, dir);
    };
    it.each<[string, CycleDirection, string | null]>([
        ["row[stack[a*, b, c], x]", "next", "b"],
        ["row[stack[a, b, c*], x]", "next", "a"],
        ["row[stack[a*, b, c], x]", "previous", "c"],
        ["row[stack[a, b*, c], x]", "previous", "a"],
        ["row[stack[a*], x]", "next", null],
        ["row[stack[a, b], x*]", "next", null],
        ["(empty)", "previous", null],
    ])("%s %s: %s", (tree, dir, expected) => {
        expect(target(tree, dir)).toBe(expected);
    });
    it("is a query: focusing the target makes it the active tab", () => {
        const { engine, key, tree } = scenario("row[stack[a*, b], x]");
        const before = tree();
        const win = engine.cycleTarget(key, "next");
        expect(tree()).toBe(before);
        expect(engine.apply([{ kind: "focus", win: win as string }])).toEqual(new Set([wsKey(key)]));
        expect(tree()).toBe(canon("row[stack[a, +b], x]"));
        expect(engine.cycleTarget(key, "next")).toBe("a");
    });
    it("steps from the active tab when a new window joined the stack", () => {
        const { engine, key } = scenario("row[stack[a*], x]");
        engine.apply([{ kind: "add", ws: key, win: "n" }]);
        expect([engine.cycleTarget(key, "next"), engine.cycleTarget(key, "previous")]).toEqual(["a", "a"]);
        expect(new Engine().cycleTarget(key, "next")).toBeNull();
    });
    it("from a given member: the stack holding it, whichever window has focus (a scrolled tab bar)", () => {
        const { engine, key } = scenario("row[stack[a, +b, c], x*]");
        expect([engine.cycleTarget(key, "next"), engine.cycleTarget(key, "next", "a"), engine.cycleTarget(key, "previous", "c")]).toEqual([null, "c", "a"]);
        expect([engine.cycleTarget(key, "next", "x"), engine.cycleTarget(key, "next", "gone")]).toEqual([null, null]);
    });
    it("cycle walks any list with wrap-around, as monocle walks treeWindows", () => {
        const { ws } = scenario("row[a, column[stack[b, +c], d]]");
        const order = treeWindows(ws.root);
        expect(order).toEqual(["a", "b", "c", "d"]);
        expect([cycle(order, "c", "next"), cycle(order, "d", "next"), cycle(order, "a", "previous"), cycle(order, "z", "next")]).toEqual([
            "d",
            "a",
            "d",
            undefined,
        ]);
    });
});

describe("reordering tabs (a tab dragged in the tab bar)", () => {
    const reorder = (tree: string, win: string, index: number) => {
        const s = scenario(tree);
        const changed = [...s.engine.apply([{ kind: "reorderTab", win, index }])];
        expect(checkInvariants(s.engine.state)).toEqual([]);
        return { changed, tree: s.tree(), key: wsKey(s.key) };
    };
    it.each<[string, string, number, string]>([
        ["row[stack[a, +b, c], x]", "a", 2, "row[stack[+b, c, a], x]"],
        ["row[stack[a, +b, c], x]", "c", 0, "row[stack[c, a, +b], x]"],
        ["row[stack[a, +b, c], x]", "b", 2, "row[stack[a, c, +b], x]"],
        ["row[stack[a, +b, c], x]", "a", 99, "row[stack[+b, c, a], x]"],
        ["row[stack[a, +b, c], x]", "c", -3, "row[stack[c, a, +b], x]"],
    ])("%s: %s to %d gives %s, the tab shown kept", (tree, win, index, after) => {
        const r = reorder(tree, win, index);
        expect(r.tree).toBe(canon(after));
        expect(r.changed).toEqual([r.key]);
    });
    it("changes nothing for a tab already there, a window not in a stack, or an index that isn't a number", () => {
        for (const [win, index] of [["b", 1], ["x", 0], ["gone", 0], ["a", Number.NaN]] as const) {
            const r = reorder("row[stack[a, +b, c], x]", win, index);
            expect([r.changed, r.tree]).toEqual([[], canon("row[stack[a, +b, c], x]")]);
        }
    });
});

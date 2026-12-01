// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from "vitest";
import type { AddCommand } from "./commands.js";
import { checkInvariants, wsKey } from "./index.js";
import { canon, scenario, type ScenarioOptions } from "./notation.testing.js";

type Extra = Partial<AddCommand>;
// docs/cosmic-tiling-rules.md §1: [id, before, scenario options, add fields, after]. n is the new window.
const cases: [string, string, ScenarioOptions, Extra, string][] = [
    ["P1", "(empty)", {}, {}, "n"],
    ["P2", "a*", {}, {}, "row[a, n]"],
    ["P3", "row[a, b*]", {}, {}, "row[a, column[b, n]]"],
    ["P4", "row[a, column[b, c*]]", {}, {}, "row[a, column[b, row[c, n]]]"],
    ["P5", "a*", { output: [1000, 1000] }, {}, "column[a, n]"],
    ["P6", "row[a:0.7, b*:0.3]", {}, {}, "row[a:0.7, column[b:0.5, n:0.5]:0.3]"],
    ["P7", "row[a, b]", { history: ["f", "b", "a"], floating: ["f"] }, {}, "row[a, column[b, n]]"],
    ["P8", "row[a, b]", {}, {}, "row[row[a, b], n]"],
    ["P9", "row[a, b]", { output: [1080, 1920] }, {}, "column[row[a, b], n]"],
    ["P10", "row[a, stack[b*, c]]", {}, {}, "row[a, stack[b, c, n*]]"],
    ["P11", "row[a, stack[+b, c]]", { history: ["a", "b"] }, {}, "row[column[a, n], stack[+b, c]]"],
    ["P12", "row[a, column[b, c*]]*", {}, {}, "row[a, column[b, row[c, n]]]"],
    ["P13", "row[x, y]", {}, { side: "left" }, "row[n, row[x, y]]"],
    ["P14 (Move L)", "x", {}, { side: "right" }, "row[x, n]"],
    ["P14 (Move U)", "x", {}, { side: "down" }, "column[x, n]"],
    ["P14 (Move D)", "x", {}, { side: "up" }, "column[n, x]"],
];

function add(before: string, opts: ScenarioOptions = {}, extra: Extra = {}) {
    const s = scenario(before, opts);
    const changed = s.engine.apply([{ kind: "add", ws: s.key, win: "n", ...extra }]);
    expect(checkInvariants(s.engine.state)).toEqual([]);
    return { ...s, changed };
}

describe("placement (rules doc §1)", () => {
    it.each(cases)("%s: %s", (_id, before, opts, extra, after) => {
        const { tree, changed, key } = add(before, opts, extra);
        expect(tree()).toBe(canon(after));
        expect(changed).toEqual(new Set([wsKey(key)]));
    });
});

describe("joining the active stack (D4)", () => {
    const wrapped = canon("row[a, column[stack[+b, c], n]]");
    it("is an option (on by default: P10)", () => {
        expect(add("row[a, stack[b*, c]]", { options: { joinActiveStack: false } }).tree()).toBe(wrapped);
    });
    it.each<Extra>([{ dialog: true }, { minimised: true }, { maximised: true }, { floatingException: true }])(
        "skips windows with %o",
        (extra) => expect(add("row[a, stack[b*, c]]", {}, extra).tree()).toBe(wrapped),
    );
    it("needs the stack to be the most recent focus, floating windows included", () => {
        expect(add("row[a, stack[b, c]]", { history: ["f", "b"], floating: ["f"] }).tree()).toBe(wrapped);
    });
});

describe("add", () => {
    it("puts floating windows in the floating set, with no layout change", () => {
        const { ws, changed, tree } = add("a*", {}, { floating: true });
        expect([...ws.floating]).toEqual(["n"]);
        expect(changed.size).toBe(0);
        expect(tree()).toBe("a");
    });
    it("moves a window within an activity, adds it alongside on another, and ignores a repeat", () => {
        const { engine, key, tree } = add("a*");
        const desk2 = { ...key, desktop: "2" };
        const other = { ...key, activity: "b" };
        expect(engine.apply([{ kind: "add", ws: key, win: "n" }]).size).toBe(0);
        expect(engine.apply([{ kind: "add", ws: desk2, win: "n" }])).toEqual(new Set([wsKey(key), wsKey(desk2)]));
        expect(tree()).toBe("a");
        engine.apply([{ kind: "add", ws: other, win: "n" }]);
        expect(engine.state.windows.get("n")).toEqual([
            { ws: wsKey(desk2), floating: false },
            { ws: wsKey(other), floating: false },
        ]);
        expect(checkInvariants(engine.state)).toEqual([]);
    });
    it("keeps a focused window's place in the focus history when floating it", () => {
        const { engine, key, ws, tree } = add("row[a, stack[b, c]]", { history: ["c", "b"] });
        expect(tree()).toBe(canon("row[a, stack[b, c, +n]]"));
        engine.apply([{ kind: "focus", win: "n" }]);
        expect(engine.apply([{ kind: "add", ws: key, win: "n", floating: true }])).toEqual(new Set([wsKey(key)]));
        expect(ws.focusHistory).toEqual(["n", "c", "b"]);
        // A floating window has focus: nothing to walk from, and no stack to join.
        expect(engine.focusTarget(key, "left")).toEqual({ kind: "edge", dir: "left" });
        engine.apply([{ kind: "add", ws: key, win: "d" }]);
        expect(tree()).toBe(canon("row[a, column[stack[b, +c], d]]"));
        expect(checkInvariants(engine.state)).toEqual([]);
    });
    it("keeps a focused window's place in the focus history when tiling it", () => {
        const { engine, key, ws, tree } = add("row[a, stack[b, c]]", { history: ["f", "b"], floating: ["f"] }, { floating: true });
        engine.apply([{ kind: "focus", win: "f" }]);
        expect(engine.apply([{ kind: "add", ws: key, win: "f" }])).toEqual(new Set([wsKey(key)]));
        expect(ws.focusHistory).toEqual(["f", "b"]);
        // Placed next to the last tiled focus, without joining its stack (that is for new windows).
        expect(tree()).toBe(canon("row[a, column[stack[+b, c], f]]"));
        expect(engine.focusTarget(key, "up")).toEqual({ kind: "window", win: "b" });
        expect(checkInvariants(engine.state)).toEqual([]);
    });
    it("splits by row before any setArea", () => {
        const { engine, key } = add("(empty)");
        engine.state.workspaces.forEach((ws) => (ws.area = ws.outputGeometry = null));
        engine.apply([{ kind: "add", ws: key, win: "m" }]);
        expect(engine.layout(key)).toMatchObject({ kind: "split", axis: "row" });
    });
});

// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from "vitest";
import type { Command } from "./commands.js";
import { checkInvariants, wsKey, type WorkspaceKey } from "./index.js";
import { canonMarked, scenario } from "./notation.testing.js";
import { findWindow } from "./tree.js";

const key = { activity: "a", output: "o", desktop: "1" }; // scenario()'s workspace

/** The doc's actions; Flip is COSMIC's, which Meta+O's clockwise turn matches from a row (D18), CCW is Meta+Shift+O. */
type Step = "Out" | "In" | "Flip" | "CCW";
const commands: { [S in Step]: (ws: WorkspaceKey) => Command } = {
    Out: (ws) => ({ kind: "selectOut", ws }),
    In: (ws) => ({ kind: "selectIn", ws }),
    Flip: (ws) => ({ kind: "rotate", ws, dir: "clockwise" }),
    CCW: (ws) => ({ kind: "rotate", ws, dir: "counterclockwise" }),
};

/** Runs the doc's actions on before; returns the marked tree and the wsKeys each step changed. */
function run(before: string, steps: Step[]) {
    const s = scenario(before);
    const changed = steps.map((step) => {
        const out = [...s.engine.apply([commands[step](s.key)])];
        expect(checkInvariants(s.engine.state)).toEqual([]);
        return out;
    });
    return { ...s, changed };
}

// docs/cosmic-tiling-rules.md §7 and §5: [id, before, actions, after]. Later
// cases that start from an earlier one repeat its actions. O2 and O5 turn a
// column, where Tessellate differs (D18, below).
const cases: [string, string, Step[], string][] = [
    ["U1", "row[a, column[b*, c]]", ["Out"], "row[a, column[b, c]*]"],
    ["U2", "row[a, column[b*, c]]", ["Out", "Out"], "row[a, column[b, c]]*"],
    ["U3", "row[a, column[b*, c]]", ["Out", "Out", "Out"], "row[a, column[b, c]]*"],
    ["U4", "row[a, column[b*, c]]", ["Out", "Out", "In"], "row[a, column[b, c]*]"],
    ["U5", "row[a, column[b*, c]]", ["Out", "Out", "In", "In"], "row[a, column[b*, c]]"],
    ["U6", "row[a, column[b, c]]*", ["In"], "row[a*, column[b, c]]"],
    ["U7", "row[a, stack[b*, c]]", ["Out"], "row[a, stack[b, c]*]"],
    ["U8", "row[a, stack[b*, c]]", ["Out", "Out"], "row[a, stack[b, c]]*"],
    ["U9", "row[a, stack[b*, c]]", ["Out", "Out", "In"], "row[a, stack[b, c]*]"],
    ["U10", "row[a, stack[b*, c]]", ["Out", "Out", "In", "In"], "row[a, stack[b*, c]]"],
    ["U11", "a*", ["In"], "a*"],
    ["O1", "row[a*:0.3, b:0.7]", ["Flip"], "column[a*:0.3, b:0.7]"],
    ["O3", "a*", ["Flip"], "a*"],
    ["O4", "row[column[a, b]*, c]", ["Flip"], "column[column[a, b]*, c]"],
];

// D18: [id, before, actions, after].
const rotations: [string, string, Step[], string][] = [
    // Clockwise, a column turns into a row in reverse, each child with its weight; a nested group stays as it was.
    ["O2", "row[x, column[a*:0.3, b:0.7]]", ["Flip"], "row[x, row[b:0.7, a*:0.3]]"],
    ["O5", "row[x, column[a*:0.3, b:0.7]]", ["Flip", "Flip"], "row[x, column[b:0.7, a*:0.3]]"],
    ["R1", "row[a*:0.3, b:0.7]", ["Flip", "Flip"], "row[b:0.7, a*:0.3]"],
    ["R2", "row[a*:0.3, b:0.7]", ["Flip", "Flip", "Flip", "Flip"], "row[a*:0.3, b:0.7]"],
    ["R3", "row[a*:0.2, b:0.3, c:0.5]", ["Flip", "Flip"], "row[c:0.5, b:0.3, a*:0.2]"],
    ["R4", "row[x*:0.4, column[a:0.3, b:0.7]:0.6]", ["Flip", "Flip"], "row[column[a:0.3, b:0.7]:0.6, x*:0.4]"],
    // Counterclockwise is the other way round: a row turns into a column in reverse.
    ["R5", "row[a*:0.3, b:0.7]", ["CCW"], "column[b:0.7, a*:0.3]"],
    ["R6", "row[a*:0.3, b:0.7]", ["CCW", "CCW"], "row[b:0.7, a*:0.3]"],
    ["R7", "row[x, column[a*:0.3, b:0.7]]", ["CCW"], "row[x, row[a*:0.3, b:0.7]]"],
    ["R8", "row[a*:0.2, column[b, c]:0.3, d:0.5]", ["Flip", "CCW"], "row[a*:0.2, column[b, c]:0.3, d:0.5]"],
    ["R9", "row[a*:0.2, column[b, c]:0.3, d:0.5]", ["CCW", "Flip"], "row[a*:0.2, column[b, c]:0.3, d:0.5]"],
    // A selected group stays selected; its parent turns (O4).
    ["R10", "row[column[a, b]*, c]", ["Flip", "Flip"], "row[c, column[a, b]*]"],
    ["R11", "row[a, stack[b, c]*]", ["CCW"], "column[stack[b, c]*, a]"],
];

describe("selection and rotation (rules doc §7, §5)", () => {
    it.each(cases)("%s: %s", (_id, before, steps, after) => {
        expect(run(before, steps).marked()).toBe(canonMarked(after));
    });
    it("records the path from focus (U1, U2, U4) and changes no layout", () => {
        const { engine, ws, changed } = run("row[a, column[b*, c]]", ["Out", "Out", "Out", "In"]);
        const b = findWindow(ws.root, "b");
        expect(engine.state.selection).toEqual({ ws: wsKey(ws.key), focus: b?.node.id, path: [b?.node.id, b?.parent?.id] });
        expect(changed.flat()).toEqual([]);
    });
    it("rotation reports the layout change, and rotating a selected root does nothing", () => {
        const { key, changed } = run("row[a*, b]", ["Flip", "Out", "Flip", "CCW"]);
        expect(changed).toEqual([[wsKey(key)], [], [], []]);
    });
    it("steps out of a stack at the root, and does nothing with no focus", () => {
        expect(run("stack[a*, b]", ["Out", "Flip"]).marked()).toBe(canonMarked("stack[a, b]*"));
        expect(run("row[a, b]", ["Out", "In", "Flip"]).marked()).toBe(canonMarked("row[a, b]"));
    });
});

describe("D18: Meta+O turns the group clockwise, Meta+Shift+O counterclockwise", () => {
    it.each(rotations)("%s: %s", (_id, before, steps, after) => {
        expect(run(before, steps).marked()).toBe(canonMarked(after));
    });
});

describe("ending and keeping the selection", () => {
    const after = (text: string, ...cmds: Command[]) => {
        const s = scenario(text);
        for (const cmd of cmds) {
            s.engine.apply([cmd]);
            expect(checkInvariants(s.engine.state)).toEqual([]);
        }
        return s;
    };
    it("ends on focus or Esc", () => {
        expect(after("row[a, column[b, c]*]", { kind: "focus", win: "c" }).marked()).toBe(canonMarked("row[a, column[b, c*]]"));
        expect(after("row[a, column[b, c]*]", { kind: "clearSelection" }).marked()).toBe(canonMarked("row[a, column[b, c]]"));
    });
    it("survives removing the focused window, re-anchoring as In would walk (U6)", () => {
        const s = after("row[x, column[a*, b, c]]", { kind: "selectOut", ws: key }, { kind: "selectOut", ws: key }, { kind: "remove", win: "a" });
        expect(s.marked()).toBe(canonMarked("row[x, column[b, c]]*"));
        s.engine.apply([{ kind: "selectIn", ws: key }, { kind: "selectIn", ws: key }]);
        expect(s.marked()).toBe(canonMarked("row[x, column[b*, c]]"));
    });
    it("survives a window placed inside it, keeping focus", () => {
        const s = after("row[a, column[b*, c]]", { kind: "selectOut", ws: key }, { kind: "add", ws: key, win: "n" });
        expect(s.marked()).toBe(canonMarked("row[a, column[row[b, n], c]*]"));
        s.engine.apply([{ kind: "selectIn", ws: key }, { kind: "selectIn", ws: key }]);
        expect(s.marked()).toBe(canonMarked("row[a, column[row[b*, n], c]]"));
    });
    it("ends when the selected node leaves the tree", () => {
        expect(after("row[a, column[b, c]*]", { kind: "remove", win: "c" }).engine.state.selection).toBeNull();
        expect(after("row[a, stack[b, c]*]", { kind: "remove", win: "b" }, { kind: "remove", win: "c" }).engine.state.selection).toBeNull();
        expect(after("row[a, column[b, c]*]", { kind: "add", ws: { ...key, desktop: "2" }, win: "c" }).engine.state.selection).toBeNull();
    });
});

describe("Engine.selection", () => {
    it("gives the selected windows in tree order and the selected node's rectangle", () => {
        const { engine, ws } = scenario("row[a:0.25, column[b*, stack[c, d]]:0.75]", { output: [1000, 500] });
        expect(engine.selection(key)).toBeNull();
        engine.apply([{ kind: "selectOut", ws: key }]);
        expect(engine.selection(key)).toEqual({ node: findWindow(ws.root, "b")?.parent?.id, windows: ["b", "c", "d"], rect: { x: 250, y: 0, width: 750, height: 500 } });
        expect(engine.selection({ ...key, desktop: "2" })).toBeNull();
        engine.apply([{ kind: "selectOut", ws: key }]);
        ws.area = null;
        expect(engine.selection(key)).toEqual({ node: ws.root?.id, windows: ["a", "b", "c", "d"], rect: null });
    });
});

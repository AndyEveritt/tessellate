// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from "vitest";
import { Engine, checkInvariants, wsKey } from "./index.js";
import { canon, scenario } from "./notation.testing.js";
import { checkRemoval } from "./postconditions.testing.js";

// docs/cosmic-tiling-rules.md §2: [id, before, closed window, after].
const cases: [string, string, string, string][] = [
    ["X1", "a", "a", "(empty)"],
    ["X2", "row[a, b]", "a", "b"],
    ["X3", "row[a:0.2, b:0.3, c:0.5]", "a", "row[b:0.375, c:0.625]"],
    ["X4", "row[x:0.4, column[a, b]:0.6]", "a", "row[x:0.4, b:0.6]"],
    ["X5", "row[x, column[a, row[b:0.3, c:0.7]]]", "a", "row[x, row[b:0.3, c:0.7]]"],
    ["X6", "column[row[a, b], c]", "c", "row[a, b]"],
    ["X7", "row[stack[a, +b, c], x]", "a", "row[stack[b, +c], x]"],
    ["X8", "row[stack[a, b, +c], x]", "c", "row[stack[a, +b], x]"],
    ["X9", "row[stack[+a, b], x]", "b", "row[stack[+a], x]"],
    ["X10", "row[stack[+a], x:0.7]", "a", "x"],
];

describe("removal (rules doc §2)", () => {
    it.each(cases)("%s: %s, close %s", (_id, before, win, after) => {
        const { engine, key, tree } = scenario(before);
        const snapshot = structuredClone(engine.state);
        expect(engine.apply([{ kind: "remove", win }])).toEqual(new Set([wsKey(key)]));
        expect(tree()).toBe(canon(after));
        expect(checkRemoval(snapshot, engine.state, win)).toEqual([]);
        expect(checkInvariants(engine.state)).toEqual([]);
        expect(engine.state.windows.has(win)).toBe(false);
    });
    it("checkRemoval reports a broken collapse", () => {
        const { engine } = scenario("row[x:0.4, column[a, b]:0.6]");
        const snapshot = structuredClone(engine.state);
        engine.apply([{ kind: "remove", win: "a" }]);
        const root = [...engine.state.workspaces.values()][0]?.root;
        if (root?.kind === "group") root.weights = [0.5, 0.5];
        expect(checkRemoval(snapshot, engine.state, "a").map((v) => v.invariant)).toEqual([10]);
    });
    it("takes a window out of every activity, its floating set and focus history", () => {
        const { engine, ws } = scenario("row[a, b*]", { floating: ["f"], history: ["f", "b"] });
        const other = { activity: "other", output: "o", desktop: "1" };
        engine.apply([{ kind: "add", ws: other, win: "b" }]);
        expect(engine.apply([{ kind: "remove", win: "f" }])).toEqual(new Set());
        expect(engine.apply([{ kind: "remove", win: "b" }])).toEqual(new Set([wsKey(ws.key), wsKey(other)]));
        expect(engine.layout(other)).toBeNull();
        expect(ws.focusHistory).toEqual([]);
        expect(ws.floating.size).toBe(0);
        expect(checkInvariants(engine.state)).toEqual([]);
        expect(new Engine().apply([{ kind: "remove", win: "unknown" }])).toEqual(new Set());
    });
});

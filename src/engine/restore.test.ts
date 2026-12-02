// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from "vitest";
import { checkInvariants, wsKey, type Shape } from "./index.js";
import { scenario, showTree } from "./notation.testing.js";

const row = (weights: number[], ...children: Shape[]): Shape => ({ kind: "group", axis: "row", weights, children });
const column = (weights: number[], ...children: Shape[]): Shape => ({ kind: "group", axis: "column", weights, children });
const l = (window: string): Shape => ({ kind: "leaf", window });

describe("restoreLayout (a saved tree, rebuilt)", () => {
    it("rebuilds the tree as the shape says when it holds exactly the tree's windows: axes, weights and stacks", () => {
        const { engine, key, ws } = scenario("row[a, b, c, d*]");
        const layout = row([0.7, 0.3], column([0.25, 0.75], l("c"), l("a")), { kind: "stack", windows: ["d", "b"], active: 1 });
        expect(engine.apply([{ kind: "restoreLayout", ws: key, layout }])).toEqual(new Set([wsKey(key)]));
        expect(showTree(ws.root)).toBe("row[column[c:0.25, a:0.75]:0.7, stack[d, +b]:0.3]");
        expect(checkInvariants(engine.state)).toEqual([]);
    });

    it("changes nothing unless the windows are the same, each once", () => {
        for (const layout of [row([0.5, 0.5], l("a"), l("x")), row([0.5, 0.5], l("a"), l("b")), row([1, 1, 1], l("a"), l("b"), l("c"), l("c"))]) {
            const { engine, key, ws } = scenario("row[a, b, c*]");
            const before = showTree(ws.root);
            expect(engine.apply([{ kind: "restoreLayout", ws: key, layout }]).size).toBe(0);
            expect(showTree(ws.root)).toBe(before);
        }
        const { engine } = scenario("(empty)");
        expect(engine.apply([{ kind: "restoreLayout", ws: { activity: "a", output: "o", desktop: "9" }, layout: l("a") }]).size).toBe(0);
    });

    it("makes any shape valid: bad weights renormalised, single-child groups and empty stacks gone, the active tab clamped", () => {
        const { engine, key, ws } = scenario("row[a, b, c*]");
        const layout = row([-1, Number.NaN], column([0.2], l("a")), row([2, 6, 1], l("b"), { kind: "stack", windows: [], active: 0 }, { kind: "stack", windows: ["c"], active: 7 }));
        engine.apply([{ kind: "restoreLayout", ws: key, layout }]);
        expect(showTree(ws.root)).toBe("row[a, row[b:0.667, stack[+c]:0.333]]");
        expect(checkInvariants(engine.state)).toEqual([]);
    });

    it("keeps the focus history; a selection whose nodes are gone is dropped", () => {
        const { engine, key, ws } = scenario("row[a, column[b, c]*]", { history: ["c", "a", "b"] });
        engine.apply([{ kind: "restoreLayout", ws: key, layout: column([0.5, 0.5], l("c"), row([0.5, 0.5], l("a"), l("b"))) }]);
        expect(engine.state.selection).toBeNull();
        expect(ws.focusHistory).toEqual(["c", "a", "b"]);
        expect(checkInvariants(engine.state)).toEqual([]);
    });
});

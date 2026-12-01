// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from "vitest";
import { Engine, MONOCLE_SLOT, checkInvariants, wsKey, type Direction, type WinRef } from "./index.js";
import { scenario, type ScenarioOptions } from "./notation.testing.js";

/** The scenario with monocle turned on, and the window it shows. */
function monocle(tree: string, opts?: ScenarioOptions) {
    const s = scenario(tree, opts);
    s.engine.apply([{ kind: "toggleMonocle", ws: s.key }]);
    const visible = () => {
        const layout = s.engine.layout(s.key);
        return layout?.kind === "slot" ? layout.visible : null;
    };
    const focus = (win: WinRef) => s.engine.apply([{ kind: "focus", win }]);
    return { ...s, visible, focus };
}

describe("monocle (Meta+M)", () => {
    it("is one full-area slot of every tiled window in tree order, showing the focused one", () => {
        const { engine, key } = monocle("row[a, column[stack[b, +c], d*]]", { floating: ["f"] });
        expect(engine.layout(key)).toEqual({ kind: "slot", id: MONOCLE_SLOT, windows: ["a", "b", "c", "d"], visible: "d", header: false });
    });
    it("shows the most recently focused tiled window, else the first in tree order", () => {
        expect(monocle("row[a, b]", { floating: ["f"], history: ["f", "b"] }).visible()).toBe("b");
        expect(monocle("row[a, b]", { floating: ["f"], history: ["f"] }).visible()).toBe("a");
    });
    it("toggling leaves the tree untouched, and twice gives back the same layout (item 8)", () => {
        const { engine, key, ws } = scenario("row[a:0.3, column[stack[b, +c], d*]:0.7]");
        const [before, layout] = [JSON.stringify(ws.root), engine.layout(key)];
        expect(engine.apply([{ kind: "toggleMonocle", ws: key }])).toEqual(new Set([wsKey(key)]));
        expect([ws.monocle, JSON.stringify(ws.root)]).toEqual([true, before]);
        expect(engine.apply([{ kind: "toggleMonocle", ws: key }])).toEqual(new Set([wsKey(key)]));
        expect([ws.monocle, JSON.stringify(ws.root), engine.layout(key)]).toEqual([false, before, layout]);
    });
    it("is per workspace: an empty one keeps the flag for the windows that come, and other desktops are unaffected", () => {
        const engine = new Engine();
        const key = { activity: "a", output: "o", desktop: "1" };
        const other = { ...key, desktop: "2" };
        expect(engine.apply([{ kind: "toggleMonocle", ws: key }]).size).toBe(0);
        engine.apply(["a", "b"].map((win) => ({ kind: "add" as const, ws: key, win })));
        engine.apply(["x", "y"].map((win) => ({ kind: "add" as const, ws: other, win })));
        expect(engine.layout(key)).toMatchObject({ kind: "slot", windows: ["a", "b"] });
        expect(engine.layout(other)?.kind).toBe("split");
    });
    it("gives every tiled window the whole work area in rects(), and the tree's rectangles when off", () => {
        const { engine, key } = monocle("row[a, stack[b, +c]]", { output: [1000, 500] });
        const full = { x: 0, y: 0, width: 1000, height: 500 };
        expect(engine.rects(key)).toEqual(new Map(["a", "b", "c"].map((win) => [win, full])));
        engine.apply([{ kind: "toggleMonocle", ws: key }]);
        expect(engine.rects(key).get("a")).toEqual({ x: 0, y: 0, width: 500, height: 500 });
    });
});

describe("monocle cycling (Meta+/, Meta+?, Meta+arrows)", () => {
    it("walks every tiled window in tree order, entering stacks member by member, and wraps around", () => {
        const s = monocle("row[a*, column[stack[b, +c], d]]");
        const order: (WinRef | null)[] = [];
        for (let i = 0; i < 5; i++) {
            const win = s.engine.cycleTarget(s.key, "next") as WinRef;
            expect(s.focus(win)).toEqual(new Set([wsKey(s.key)]));
            expect(checkInvariants(s.engine.state)).toEqual([]);
            order.push(s.visible());
        }
        expect(order).toEqual(["b", "c", "d", "a", "b"]);
        expect(s.engine.cycleTarget(s.key, "previous")).toBe("a");
        // Focus selects the tab as usual, so the stack shows b after monocle.
        s.engine.apply([{ kind: "toggleMonocle", ws: s.key }]);
        expect(s.tree()).toBe(scenario("row[a, column[stack[+b, c], d]]").tree());
    });
    it("is a query that starts from the window shown, not a focused floating one", () => {
        const s = monocle("row[a, b]", { floating: ["f"], history: ["f", "b"] });
        expect([s.engine.cycleTarget(s.key, "next"), s.engine.cycleTarget(s.key, "previous")]).toEqual(["a", "a"]);
        expect(s.visible()).toBe("b");
        expect(s.focus("f").size).toBe(0);
    });
    it.each<[Direction, WinRef]>([
        ["right", "c"],
        ["down", "c"],
        ["left", "a"],
        ["up", "a"],
    ])("Meta+%s cycles to %s: Right and Down are next, Left and Up previous", (dir, expected) => {
        // Outside monocle, Left and Right from b would be the edge.
        const { engine, key } = monocle("column[a, b*, c]");
        expect(engine.focusTarget(key, dir)).toEqual({ kind: "window", win: expected });
    });
    it("reports the edge, and has no next, with fewer than two tiled windows", () => {
        const one = monocle("a*");
        expect([one.engine.focusTarget(one.key, "right"), one.engine.cycleTarget(one.key, "next")]).toEqual([{ kind: "edge", dir: "right" }, null]);
        const none = monocle("(empty)");
        expect([none.engine.focusTarget(none.key, "left"), none.engine.cycleTarget(none.key, "previous")]).toEqual([{ kind: "edge", dir: "left" }, null]);
    });
});

describe("monocle and windows coming and going", () => {
    it("places a new window in the tree as normal and shows it at once, before KWin focuses it", () => {
        const s = monocle("row[a*, b]");
        expect(s.engine.apply([{ kind: "add", ws: s.key, win: "n" }])).toEqual(new Set([wsKey(s.key)]));
        expect([s.visible(), s.engine.layout(s.key)]).toEqual(["n", expect.objectContaining({ windows: ["a", "n", "b"] })]);
        expect(s.focus("n").size).toBe(0);
        s.engine.apply([{ kind: "toggleMonocle", ws: s.key }]);
        expect(s.tree()).toBe(scenario("row[column[a, n], b]").tree());
    });
    it("shows a window joining a stack, or restored from parking", () => {
        const s = monocle("row[stack[a*], b]");
        s.engine.apply([{ kind: "add", ws: s.key, win: "n" }]);
        expect(s.visible()).toBe("n");
        s.focus("b");
        s.engine.apply([{ kind: "park", win: "a", reason: "minimised" }]);
        expect(s.visible()).toBe("b");
        expect(s.engine.apply([{ kind: "unpark", win: "a", reason: "minimised" }])).toEqual(new Set([wsKey(s.key)]));
        expect(s.visible()).toBe("a");
    });
    it("shows the window focused before the visible one when it closes", () => {
        const s = monocle("row[a, column[b, c]]", { history: ["c", "a", "b"] });
        expect(s.engine.apply([{ kind: "remove", win: "c" }])).toEqual(new Set([wsKey(s.key)]));
        expect(s.visible()).toBe("a");
        s.engine.apply([{ kind: "remove", win: "a" }, { kind: "remove", win: "b" }]);
        expect(s.engine.layout(s.key)).toBeNull();
    });
});

describe("sizes in monocle", () => {
    it("ignores keyboard resizes and read-backs, which have no tree split to act on", () => {
        const s = scenario("row[a:0.3, b*:0.7]");
        s.engine.apply([{ kind: "toggleMonocle", ws: s.key }]);
        const before = s.tree();
        expect([...s.engine.apply([{ kind: "resize", ws: s.key, dir: "left" }])]).toEqual([]);
        const full = { x: 0, y: 0, width: 960, height: 1080 };
        const ids = [...s.engine.state.workspaces.values()][0]!.root!;
        const geometry = new Map(ids.kind === "group" ? ids.children.map((c) => [c.id, full] as const) : []);
        expect([...s.engine.apply([{ kind: "resized", ws: s.key, geometry }])]).toEqual([]);
        expect(s.tree()).toBe(before);
    });
});

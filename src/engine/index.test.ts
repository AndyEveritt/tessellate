// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from "vitest";
import { Engine, wsKey } from "./index.js";
import { scenario } from "./notation.testing.js";

describe("Engine", () => {
    it("lays out groups as splits and leaves and stacks as slots, as a copy", () => {
        const { engine, key, ws } = scenario("row[a:0.3, stack[b, +c]:0.7]");
        const layout = engine.layout(key);
        expect(layout).toEqual({
            kind: "split",
            id: ws.root?.id,
            axis: "row",
            weights: [0.3, 0.7],
            children: [
                { kind: "slot", id: expect.any(String), windows: ["a"], visible: "a", header: false },
                { kind: "slot", id: expect.any(String), windows: ["b", "c"], visible: "c", header: true },
            ],
        });
        expect(engine.layout(wsKey(key))).toEqual(layout);
        if (layout?.kind === "split") layout.weights[0] = 1;
        expect(engine.layout(key)).toEqual(engine.layout(wsKey(key)));
        expect(engine.layout({ ...key, desktop: "none" })).toBeNull();
        expect(new Engine().layout(key)).toBeNull();
    });
    it("gives each tiled window its rectangle; stack members share one", () => {
        const { engine, key } = scenario("row[a:0.25, stack[b, +c]:0.75]", { output: [1000, 500], floating: ["f"] });
        const right = { x: 250, y: 0, width: 750, height: 500 };
        expect(engine.rects(key)).toEqual(new Map([["a", { x: 0, y: 0, width: 250, height: 500 }], ["b", right], ["c", right]]));
        expect(engine.rects({ ...key, desktop: "none" }).size).toBe(0);
    });
    it("forgets a workspace whose desktop is gone only once it holds no window", () => {
        const { engine, key } = scenario("row[a, b]", { floating: ["f"] });
        const empty = { ...key, desktop: "gone" };
        engine.apply([{ kind: "setArea", ws: empty, area: { x: 0, y: 0, width: 100, height: 100 }, output: { x: 0, y: 0, width: 100, height: 100 } }]);
        expect(engine.apply([{ kind: "forget", ws: key }, { kind: "forget", ws: empty }]).size).toBe(0);
        expect([engine.state.workspaces.has(wsKey(key)), engine.state.workspaces.has(wsKey(empty))]).toEqual([true, false]);
    });
    it("records focus, most recent first, and activating a stack member selects its tab", () => {
        const { engine, key, ws } = scenario("row[a, stack[+b, c]]", { floating: ["f"] });
        expect(engine.apply([{ kind: "focus", win: "a" }, { kind: "focus", win: "f" }, { kind: "focus", win: "b" }]).size).toBe(0);
        expect(ws.focusHistory).toEqual(["b", "f", "a"]);
        expect(engine.apply([{ kind: "focus", win: "c" }, { kind: "focus", win: "a" }])).toEqual(new Set([wsKey(key)]));
        expect(ws.focusHistory).toEqual(["a", "c", "b", "f"]);
        expect(engine.apply([{ kind: "focus", win: "unknown" }]).size).toBe(0);
    });
    it("stores the work area and output geometry, which change no layout", () => {
        const engine = new Engine();
        const key = { activity: "a", output: "o", desktop: "1" };
        const area = { x: 0, y: 30, width: 1920, height: 1050 };
        const output = { x: 0, y: 0, width: 1920, height: 1080 };
        expect(engine.apply([{ kind: "setArea", ws: key, area, output }]).size).toBe(0);
        expect(engine.state.workspaces.get(wsKey(key))).toMatchObject({ area, outputGeometry: output });
    });
    it("takes new options for the commands that follow, keeping the others", () => {
        const engine = new Engine({ minWindowSize: { width: 100, height: 100 } });
        engine.setOptions({ joinActiveStack: false });
        expect(engine.state.options).toEqual({ joinActiveStack: false, minWindowSize: { width: 100, height: 100 }, maxWindowSize: { width: 0, height: 0 } });
        engine.setOptions({ minWindowSize: { width: 400, height: 300 } });
        expect(engine.state.options).toEqual({ joinActiveStack: false, minWindowSize: { width: 400, height: 300 }, maxWindowSize: { width: 0, height: 0 } });
    });
});

// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { commandArb } from "./arbitraries.testing.js";
import { naturalSize, rects, windowSizes } from "./geometry.js";
import { Engine } from "./index.js";
import { checkInvariants } from "./invariants.js";
import { canon, scenario } from "./notation.testing.js";
import { findWindow, treeWindows } from "./tree.js";
import { createState, group, leaf, stack, type EngineOptions, type Node } from "./types.js";

const s = createState();
const area = { x: 10, y: 20, width: 1001, height: 600 };

describe("rects", () => {
    it("gives a lone leaf or stack the whole area", () => {
        const a = leaf(s, "a");
        expect(rects(a, area)).toEqual(new Map([[a.id, area]]));
        expect(rects(null, area).size).toBe(0);
        const st = stack(s, ["a", "b"]);
        expect(rects(st, area).get(st.id)).toEqual(area);
    });
    it("splits 1001 px three ways on shared, rounded edges", () => {
        const kids = [leaf(s, "a"), leaf(s, "b"), leaf(s, "c")];
        const r = rects(group(s, "row", kids, [1 / 3, 1 / 3, 1 / 3]), area);
        // Edges at 10 + round(333.67) = 344, 10 + round(667.33) = 677, 1011.
        expect(kids.map((k) => r.get(k.id))).toEqual([
            { x: 10, y: 20, width: 334, height: 600 },
            { x: 344, y: 20, width: 333, height: 600 },
            { x: 677, y: 20, width: 334, height: 600 },
        ]);
    });
    it("nests groups along their own axes", () => {
        const [a, b, c] = [leaf(s, "a"), leaf(s, "b"), leaf(s, "c")];
        const col = group(s, "column", [b, c], [0.5, 0.5]);
        const r = rects(group(s, "row", [a, col], [0.3, 0.7]), { x: 0, y: 0, width: 999, height: 333 });
        expect(r.get(a.id)).toEqual({ x: 0, y: 0, width: 300, height: 333 });
        expect(r.get(b.id)).toEqual({ x: 300, y: 0, width: 699, height: 167 });
        expect(r.get(c.id)).toEqual({ x: 300, y: 167, width: 699, height: 166 });
        expect(r.get(col.id)).toEqual({ x: 300, y: 0, width: 699, height: 333 });
    });
});

describe("windowSizes: the window sizes resolved on a work area", () => {
    const frame = { x: 0, y: 0, width: 5120, height: 1440 };
    const options = (min: EngineOptions["minWindowSize"], max: EngineOptions["maxWindowSize"]) => createState({ minWindowSize: min, maxWindowSize: max }).options;

    it("takes px as given, 0 for no cap, whatever the area", () => {
        const o = options({ width: 360, height: 240 }, { width: 1608, height: 0 });
        expect(windowSizes(o, frame)).toEqual({ min: { width: 360, height: 240 }, max: { width: 1608, height: 0 } });
        expect(windowSizes(o, null)).toEqual({ min: { width: 360, height: 240 }, max: { width: 1608, height: 0 } });
    });
    it("resolves a fraction as its share of the area's extent along its axis, in whole px", () => {
        const o = options({ width: { fraction: 0.1 }, height: 240 }, { width: { fraction: 1 / 3 }, height: { fraction: 0.5 } });
        expect(windowSizes(o, frame)).toEqual({ min: { width: 512, height: 240 }, max: { width: 1707, height: 720 } });
        expect(windowSizes(o, { ...frame, width: 1920 })).toEqual({ min: { width: 192, height: 240 }, max: { width: 640, height: 720 } });
    });
    it("resolves a fraction with no area to 0: no minimum, no cap", () => {
        const o = options({ width: { fraction: 0.1 }, height: 240 }, { width: { fraction: 0.5 }, height: 0 });
        expect(windowSizes(o, null)).toEqual({ min: { width: 0, height: 240 }, max: { width: 0, height: 0 } });
    });
    it("raises a cap below the minimum to it, per axis and per area, and leaves no cap alone", () => {
        const o = options({ width: 800, height: { fraction: 0.5 } }, { width: { fraction: 0.25 }, height: 600 });
        expect(windowSizes(o, frame).max).toEqual({ width: 1280, height: 720 });
        expect(windowSizes(o, { ...frame, width: 1920, height: 1080 }).max).toEqual({ width: 800, height: 600 });
        expect(windowSizes(options({ width: 800, height: 600 }, { width: 0, height: { fraction: 0 } }), frame).max).toEqual({ width: 0, height: 0 });
    });
    it("is resolved per workspace by the engine, over each one's work area", () => {
        const engine = new Engine({ maxWindowSize: { width: { fraction: 0.5 }, height: 0 } });
        const wide = { activity: "a", output: "wide", desktop: "1" };
        const small = { ...wide, output: "small" };
        engine.apply([
            { kind: "setArea", ws: wide, area: frame, output: frame },
            { kind: "setArea", ws: small, area: { x: 5120, y: 0, width: 1920, height: 1080 }, output: { x: 5120, y: 0, width: 1920, height: 1080 } },
        ]);
        expect(engine.windowSizes(wide).max).toEqual({ width: 2560, height: 0 });
        expect(engine.windowSizes(small).max).toEqual({ width: 960, height: 0 });
        expect(engine.windowSizes({ ...wide, output: "none" }).max).toEqual({ width: 0, height: 0 });
    });
});

describe("maxWindowSize (PLAN.md, Maximum window size)", () => {
    const ultrawide = (tree: string, cap: { width: number; height: number }, output: [number, number] = [5120, 1440]) =>
        scenario(tree, { output, options: { maxWindowSize: cap } });
    const W = { width: 1600, height: 0 };

    it("takes a tree's natural size: rows add widths, columns heights, and each takes the largest across", () => {
        const cap = { width: 1000, height: 800 };
        const { ws } = scenario("row[a, column[b, c], stack[d, e]]");
        expect(naturalSize(ws.root as Node, cap)).toEqual({ width: 3000, height: 1600 });
        expect(naturalSize(scenario("column[row[a, b], c]").ws.root as Node, cap)).toEqual({ width: 2000, height: 1600 });
        expect(naturalSize(ws.root as Node, { width: 0, height: 0 })).toEqual({ width: Infinity, height: Infinity });
    });
    it("centres one window at the cap, and two at twice it", () => {
        const one = ultrawide("a*", W);
        expect(one.engine.layoutArea(one.key)).toEqual({ x: 1760, y: 0, width: 1600, height: 1440 });
        expect(one.engine.rects(one.key).get("a")).toEqual({ x: 1760, y: 0, width: 1600, height: 1440 });
        const two = ultrawide("row[a*, b]", W);
        expect(two.engine.layoutArea(two.key)).toEqual({ x: 960, y: 0, width: 3200, height: 1440 });
        expect([...two.engine.rects(two.key)]).toEqual([
            ["a", { x: 960, y: 0, width: 1600, height: 1440 }],
            ["b", { x: 2560, y: 0, width: 1600, height: 1440 }],
        ]);
    });
    it("fills the work area once the windows reach it, and on a screen narrower than the cap allows", () => {
        const three = ultrawide("row[a*, b, c]", { width: 1800, height: 0 });
        expect(three.engine.layoutArea(three.key)).toEqual({ x: 0, y: 0, width: 5120, height: 1440 });
        const narrow = ultrawide("row[a*, b]", W, [1920, 1080]);
        expect(narrow.engine.layoutArea(narrow.key)).toEqual({ x: 0, y: 0, width: 1920, height: 1080 });
    });
    it("caps heights the same way", () => {
        const column = ultrawide("column[a*, b]", { width: 0, height: 400 }, [1920, 1080]);
        expect(column.engine.layoutArea(column.key)).toEqual({ x: 0, y: 140, width: 1920, height: 800 });
        const row = ultrawide("row[a*, b]", { width: 0, height: 501 }, [1920, 1080]);
        expect(row.engine.rects(row.key).get("b")).toEqual({ x: 960, y: 289, width: 960, height: 501 });
    });
    it("gives monocle's window one window's size at the cap, centred", () => {
        const { engine, key } = ultrawide("row[a*, b]", W);
        engine.apply([{ kind: "toggleMonocle", ws: key }]);
        const one = { x: 1760, y: 0, width: 1600, height: 1440 };
        expect([engine.layoutArea(key), engine.rects(key).get("a"), engine.rects(key).get("b")]).toEqual([one, one, one]);
        expect(checkInvariants(engine.state)).toEqual([]);
    });
    it("keeps the layout's extent through a resize, so a window can outgrow the cap; its outer edges act as the screen's", () => {
        const { engine, key, tree } = ultrawide("row[a*, b]", W);
        engine.apply([{ kind: "resize", ws: key, dir: "right", step: 48 }]);
        expect(tree()).toBe(canon("row[a:1648/3200, b]"));
        expect(engine.layoutArea(key)).toEqual({ x: 960, y: 0, width: 3200, height: 1440 });
        expect(engine.rects(key).get("a")?.width).toBe(1648);
        // b has no neighbour on its right: Right shrinks it from its left edge, as at the screen's edge.
        const edge = ultrawide("row[a, b*]", W);
        edge.engine.apply([{ kind: "resize", ws: edge.key, dir: "right", step: 48 }]);
        expect(edge.tree()).toBe(canon("row[a:1648/3200, b]"));
        const lone = ultrawide("a*", W);
        expect(lone.engine.apply([{ kind: "resize", ws: lone.key, dir: "right", step: 48 }]).size).toBe(0);
    });
    it("centres the rest again when a window closes", () => {
        const { engine, key } = ultrawide("row[a*, b, c]", W);
        expect(engine.layoutArea(key)).toEqual({ x: 160, y: 0, width: 4800, height: 1440 });
        engine.apply([{ kind: "remove", win: "c" }]);
        expect(engine.layoutArea(key)).toEqual({ x: 960, y: 0, width: 3200, height: 1440 });
        expect(engine.rects(key).get("b")).toEqual({ x: 2560, y: 0, width: 1600, height: 1440 });
    });
    it("property: no cap, or one no smaller than the work area, lays out exactly as the work area did", () => {
        fc.assert(
            fc.property(fc.array(commandArb(), { maxLength: 60, size: "max" }), (commands) => {
                const [none, wide] = [new Engine(), new Engine({ maxWindowSize: { width: 4000, height: 3000 } })];
                for (const cmd of commands) {
                    none.apply([structuredClone(cmd)]);
                    wide.apply([structuredClone(cmd)]);
                }
                none.state.workspaces.forEach((ws, k) => {
                    const byNode = ws.area ? rects(ws.root, ws.area) : new Map();
                    const old = new Map(treeWindows(ws.root).map((w) => [w, ws.monocle ? ws.area : byNode.get(findWindow(ws.root, w)?.node.id ?? "")]));
                    expect([none.layoutArea(k), none.rects(k)]).toEqual([ws.area, ws.area ? old : new Map()]);
                    expect([wide.layoutArea(k), wide.rects(k), wide.layout(k)]).toEqual([ws.area, none.rects(k), none.layout(k)]);
                });
            }),
            { numRuns: 200 },
        );
    });
});

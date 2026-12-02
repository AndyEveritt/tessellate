// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from "vitest";
import { rects } from "./geometry.js";
import { checkInvariants, wsKey, type Direction, type Node, type Rect } from "./index.js";
import { canon, scenario } from "./notation.testing.js";
import { findWindow } from "./tree.js";

const D: Record<string, Direction> = { R: "right", L: "left", U: "up", D: "down" };

// docs/cosmic-tiling-rules.md §6 on 1920×1080: [id, before, presses, step, after].
// COSMIC's first press moves 12 px, so most cases use that step. COSMIC picks
// the edge with a mode (Outwards / Inwards); here the arrow alone decides (D6):
// it grows the node if it has a neighbour that way, else shrinks it from the
// other side. Weights are written as px / length.
const cases: [string, string, string, number | undefined, string][] = [
    ["R1", "row[a*:960/1920, b]", "R", 12, "row[a:972/1920, b:948/1920]"],
    // COSMIC's Inwards R asks for a's missing left edge and does nothing; with no
    // mode the one request for a's left edge is Left with no right neighbour (R3).
    ["R2 (D6: Left with no left neighbour pushes the right edge)", "row[a*, b]", "L", 12, "row[a:948/1920, b:972/1920]"],
    ["R3", "row[b:960/1920, a*]", "R", 12, "row[b:972/1920, a:948/1920]"],
    ["R4", "row[x:960/1920, column[a*, b]]", "L", 12, "row[x:948/1920, column[a, b]:972/1920]"],
    ["R5", "row[x, column[a*:540/1080, b]]", "D", 12, "row[x, column[a:552/1080, b:528/1080]]"],
    ["R6", "row[a*:1555/1920, b:365/1920]", "R", 12, "row[a:1560/1920, b:360/1920]"],
    ["R7", "row[a*, column[b, c]]", "U", 12, "row[a, column[b, c]]"],
    // COSMIC accelerates 12, 14, …, 20 px while the key is held; the step here is fixed.
    ["R8 (D6: five 48 px steps)", "row[a*:960/1920, b]", "RRRRR", undefined, "row[a:1200/1920, b:720/1920]"],
    ["R6 in a column: 240 px", "column[a*:830/1080, b:250/1080]", "D", 48, "column[a:840/1080, b:240/1080]"],
    ["a nested window keeps its minimum", "row[a*:1150/1920, row[b, c]]", "R", 100, "row[a:1200/1920, row[b, c]:720/1920]"],
    ["a perpendicular group needs its widest child", "row[a*:1500/1920, column[b, c]]", "R", 100, "row[a:1560/1920, column[b, c]:360/1920]"],
    ["only the two children at the split change", "row[a:0.2, b*:0.3, c:0.5]", "R", 96, "row[a:0.2, b:0.35, c:0.45]"],
    ["a stack member resizes its stack", "row[stack[a, b*], c]", "L", 96, "row[stack[a, +b]:0.45, c:0.55]"],
    ["a selected group resizes as one", "row[x, column[a, b]*]", "L", 96, "row[x:0.45, column[a, b]:0.55]"],
    ["a lone window", "a*", "R", 12, "a"],
];

describe("keyboard resize (rules doc §6)", () => {
    it.each(cases)("%s: %s", (_id, before, presses, step, after) => {
        const { engine, key, tree } = scenario(before);
        const changed = [...presses].map((p) => [...engine.apply([{ kind: "resize", ws: key, dir: D[p] as Direction, step }])]);
        expect(tree()).toBe(canon(after));
        expect(checkInvariants(engine.state)).toEqual([]);
        expect(changed.flat().length > 0).toBe(tree() !== canon(before));
    });
    // D16: the opposite presses, next, undo them exactly, clamped (R6) or not.
    it.each(cases.filter(([, before, , , after]) => canon(after) !== canon(before)))("D16: %s: %s, then the opposite presses, gives back the weights exactly", (_id, before, presses, step) => {
        const s = scenario(before);
        const was = JSON.stringify(s.ws.root);
        const back = [...presses].reverse().map((p) => ({ R: "L", L: "R", U: "D", D: "U" })[p] as string);
        for (const p of presses + back.join("")) s.engine.apply([{ kind: "resize", ws: s.key, dir: D[p] as Direction, step }]);
        expect(JSON.stringify(s.ws.root)).toBe(was);
    });

    it("moves edges by exact pixels (R1, R6)", () => {
        const { engine, key } = scenario("row[a*:1555/1920, b]");
        engine.apply([{ kind: "resize", ws: key, dir: "left", step: 12 }]);
        expect(engine.rects(key).get("a")?.width).toBe(1543);
        // Right next would undo Left (D16): R6 starts afresh.
        const r6 = scenario("row[a*:1555/1920, b]");
        r6.engine.apply([{ kind: "resize", ws: r6.key, dir: "right", step: 1000 }]);
        expect(r6.engine.rects(r6.key).get("b")?.width).toBe(360);
    });

    it("takes the minimum window size as an option", () => {
        const { engine, key, tree } = scenario("row[a*:1555/1920, b]", { options: { minWindowSize: { width: 100, height: 100 } } });
        engine.apply([{ kind: "resize", ws: key, dir: "right", step: 1000 }]);
        expect(tree()).toBe(canon("row[a:1820/1920, b:100/1920]"));
    });

    it("ignores bad steps, other workspaces and workspaces with no area", () => {
        const { engine, key, ws, tree } = scenario("row[a*, b]");
        const before = tree();
        for (const step of [0, -12, NaN, Infinity]) expect(engine.apply([{ kind: "resize", ws: key, dir: "right", step }]).size).toBe(0);
        expect(engine.apply([{ kind: "resize", ws: { ...key, desktop: "2" }, dir: "right" }]).size).toBe(0);
        ws.area = ws.outputGeometry = null;
        expect(engine.apply([{ kind: "resize", ws: key, dir: "right" }]).size).toBe(0);
        expect(tree()).toBe(before);
    });
});

/** KWin's relative geometry for the tiles of a scenario, keyed by the node id of each window named. */
function report(ws: ReturnType<typeof scenario>["ws"], tiles: Record<string, Rect>): Map<string, Rect> {
    return new Map(Object.entries(tiles).map(([win, r]) => [findWindow(ws.root, win)?.node.id ?? win, r]));
}
const rel = (x: number, y: number, width: number, height: number): Rect => ({ x, y, width, height });

describe("read-back of KWin's tile sizes", () => {
    it("Rd1: dragging b's left edge moves the split between a and the column", () => {
        const { engine, key, ws, tree } = scenario("row[a, column[b, c]]");
        const geometry = report(ws, { a: rel(0, 0, 860 / 1920, 1), b: rel(860 / 1920, 0, 1060 / 1920, 0.5), c: rel(860 / 1920, 0.5, 1060 / 1920, 0.5) });
        expect(engine.apply([{ kind: "resized", ws: key, geometry }])).toEqual(new Set([wsKey(key)]));
        expect(tree()).toBe(canon("row[a:860/1920, column[b, c]:1060/1920]"));
    });

    it("Rd2: dragging b's bottom edge, reported with the group's own tile", () => {
        const { engine, key, ws, tree } = scenario("row[a, column[b, c]]");
        const geometry = report(ws, { a: rel(0, 0, 0.5, 1), b: rel(0.5, 0, 0.5, 600 / 1080), c: rel(0.5, 600 / 1080, 0.5, 480 / 1080) });
        geometry.set(ws.root?.kind === "group" ? (ws.root.children[1]?.id ?? "") : "", rel(0.5, 0, 0.5, 1));
        engine.apply([{ kind: "resized", ws: key, geometry }]);
        expect(tree()).toBe(canon("row[a, column[b:600/1080, c:480/1080]]"));
    });

    it("Rd3: an unchanged report (or an echo of the driver's write) changes nothing", () => {
        const { engine, key, ws, tree } = scenario("row[a:0.3, column[b:0.6, c]]");
        const geometry = new Map([...engine.rects(key)].map(([win, r]) => [findWindow(ws.root, win)?.node.id as string, r]));
        expect(engine.apply([{ kind: "resized", ws: key, geometry }]).size).toBe(0);
        expect(tree()).toBe(canon("row[a:0.3, column[b:0.6, c]]"));
    });

    it("ignores stale ids, groups with a child missing, and garbage", () => {
        const { engine, key, ws, tree } = scenario("row[a, column[b, c]]");
        const before = tree();
        const garbage: Rect[] = [rel(0, 0, NaN, 1), rel(0, 0, Infinity, 1), rel(0, 0, -1, 1), rel(0, 0, 0, 1), { x: 0 } as Rect];
        for (const bad of garbage) {
            const geometry = report(ws, { a: bad, b: rel(0.5, 0, 0.5, 0.2), c: rel(0.5, 0.2, 0.5, 0.8) });
            geometry.set("n999", rel(0, 0, 5, 5));
            engine.apply([{ kind: "resized", ws: key, geometry }]);
            expect(checkInvariants(engine.state)).toEqual([]);
        }
        // Extents whose sum overflows.
        engine.apply([{ kind: "resized", ws: key, geometry: report(ws, { a: rel(0, 0, 1.7e308, 1), b: rel(0, 0, 1.7e308, 0.2), c: rel(0, 0.2, 1.7e308, 0.8) }) }]);
        // Only the column, whose children were both usable, took new weights.
        expect(tree()).toBe(canon("row[a, column[b:0.2, c:0.8]]"));
        expect(engine.apply([{ kind: "resized", ws: { ...key, desktop: "2" }, geometry: new Map() }]).size).toBe(0);
        expect(engine.apply([{ kind: "resized", ws: key, geometry: report(ws, { b: rel(0, 0, 0.1, 1) }) }]).size).toBe(0);
        expect(before).not.toBe(tree());
    });

    it("renormalises reports that don't add up to the area", () => {
        const { engine, key, ws, tree } = scenario("row[a, b, c]");
        engine.apply([{ kind: "resized", ws: key, geometry: report(ws, { a: rel(0, 0, 1, 1), b: rel(5, 0, 2, 1), c: rel(0, 3, 1, 1) }) }]);
        expect(tree()).toBe(canon("row[a:0.25, b:0.5, c:0.25]"));
    });
});

/**
 * What KWin shows after a drag, as the driver reports it: the tree `shown`
 * (same shape as ws's) laid out over ws's area, every tile (groups too, or
 * leaves only with flat) keyed by the node id of ws's tree at that place.
 */
function shows(ws: ReturnType<typeof scenario>["ws"], shown: string, flat = false): Map<string, Rect> {
    const other = scenario(shown, { output: [ws.area?.width ?? 0, ws.area?.height ?? 0] });
    const placed = rects(other.ws.root, other.ws.area as Rect);
    const out = new Map<string, Rect>();
    const pair = (mine: Node, theirs: Node): void => {
        if (mine.kind === "group" && theirs.kind === "group") theirs.children.forEach((c, i) => pair(mine.children[i] as Node, c));
        else if (mine.kind === "group" || theirs.kind === "group") throw new Error("shows: not the same shape");
        if (!flat || mine.kind !== "group") out.set(mine.id, placed.get(theirs.id) as Rect);
    };
    pair(ws.root as Node, other.ws.root as Node);
    return out;
}

// [case, tree before, what KWin shows after the drag, tree after the read-back]
// on 1920x1080, with COSMIC's 360x240 minimum. In KWin a group whose outer
// edge moves gives the change to its first or last child (KWIN-NOTES.md 67);
// COSMIC rescales its children, and so does the read-back.
const drags: [string, string, string, string][] = [
    ["the a|b edge of row[a, row[b, c]] keeps b:c (spike S8)",
        "row[a, row[b, c]]", "row[a:1056/1920, row[b:384/864, c:480/864]]", "row[a:1056/1920, row[b, c]]"],
    ["dragged the other way",
        "row[a, row[b, c]]", "row[a:864/1920, row[b:576/1056, c:480/1056]]", "row[a:864/1920, row[b, c]]"],
    ["the b|c edge moves only b and c",
        "row[a, row[b, c]]", "row[a, row[b:576/960, c:384/960]]", "row[a, row[b:0.6, c:0.4]]"],
    ["a group's last child absorbs its right edge",
        "row[row[a, b], c]", "row[row[a:480/1056, b:576/1056], c:864/1920]", "row[row[a, b]:1056/1920, c]"],
    ["every level keeps its weights",
        "row[a, row[b, row[c, d]]]", "row[a:864/1920, row[b:576/1056, row[c, d]:480/1056]]", "row[a:864/1920, row[b, row[c, d]]]"],
    ["a cross-axis group's heights hold; its nested row keeps c:d",
        "row[a, column[b, row[c, d]]]", "row[a:1056/1920, column[b, row[c:384/864, d:480/864]]]", "row[a:1056/1920, column[b, row[c, d]]]"],
    ["a column's top edge", "column[a, column[b, c]]", "column[a:560/1080, column[b:250/520, c:270/520]]", "column[a:560/1080, column[b, c]]"],
    // b reached its minimum and KWin pushed the b|c split (KWIN-NOTES.md 103): still one drag of the outer edge.
    ["a minimum push inside the group is still a rescale",
        "row[a:960/1920, row[b:480/960, c]]", "row[a:1100/1920, row[b:360/820, c:460/820]]", "row[a:1100/1920, row[b, c]]"],
    ["Rd1: b's left edge in row[a, column[b, c]]",
        "row[a, column[b, c]]", "row[a:860/1920, column[b, c]:1060/1920]", "row[a:860/1920, column[b, c]:1060/1920]"],
    ["Rd2: b's bottom edge", "row[a, column[b, c]]", "row[a, column[b:600/1080, c:480/1080]]", "row[a, column[b:600/1080, c:480/1080]]"],
    ["Rd3: b's right edge has no neighbour: nothing moved", "row[a, column[b, c]]", "row[a, column[b, c]]", "row[a, column[b, c]]"],
    // Minimum sizes: what KWin's tile minimums didn't stop is undone up to the minimum.
    ["a window dragged below the minimum gets it back from the side that grew",
        "row[x, a, y]", "row[x:1000/1920, a:280/1920, y:640/1920]", "row[x:920/1920, a:360/1920, y:640/1920]"],
    ["a rescaled group keeps every window at the minimum",
        "row[a:840/1920, row[b:700/1080, c]]", "row[a:1040/1920, row[b:500/880, c:380/880]]", "row[a:1040/1920, row[b:520/880, c:360/880]]"],
    ["a window already below the minimum keeps its size but shrinks no further",
        "row[a:300/1920, b]", "row[a:250/1920, b]", "row[a:300/1920, b]"],
    ["and grows freely", "row[a:300/1920, b]", "row[a:320/1920, b]", "row[a:320/1920, b]"],
    // c and d were 240 px, below the minimum already: they keep that, and b gives way.
    ["the minimum covers windows nested in the rescaled group",
        "row[a, row[b, row[c, d]]]", "row[a:1056/1920, row[b:384/864, row[c, d]:480/864]]", "row[a:1056/1920, row[b:384/864, row[c, d]:480/864]]"],
    ["the minimum covers windows nested in the shrinking child",
        "row[a:960/1920, column[b, c]]", "row[a:1700/1920, column[b, c]]", "row[a:1560/1920, column[b, c]]"],
];

describe("read-back of an edge drag (rules doc §6, Rd1-Rd3; PLAN.md, Sizes)", () => {
    it.each(drags)("%s", (_id, before, shown, after) => {
        const { engine, key, ws, tree } = scenario(before);
        const changed = engine.apply([{ kind: "resized", ws: key, geometry: shows(ws, shown) }]);
        expect(tree()).toBe(canon(after));
        expect(checkInvariants(engine.state)).toEqual([]);
        expect(changed.size > 0).toBe(canon(before) !== canon(after));
    });

    it.each(drags.slice(0, 7))("flat, with leaves only, the same: %s", (_id, before, shown, after) => {
        const { engine, key, ws, tree } = scenario(before);
        engine.apply([{ kind: "resized", ws: key, geometry: shows(ws, shown, true) }]);
        expect(tree()).toBe(canon(after));
    });

    it("reading back the driver's rewrite afterwards changes nothing", () => {
        const { engine, key, ws, tree } = scenario("row[a, row[b, c]]");
        engine.apply([{ kind: "resized", ws: key, geometry: shows(ws, "row[a:1056/1920, row[b:384/864, c:480/864]]") }]);
        const after = tree();
        expect(engine.apply([{ kind: "resized", ws: key, geometry: shows(ws, after) }]).size).toBe(0);
        expect(tree()).toBe(after);
    });

    it("with no area, keeps no minimum", () => {
        const { engine, key, ws, tree } = scenario("row[x, a, y]");
        const geometry = shows(ws, "row[x:1000/1920, a:280/1920, y:640/1920]");
        ws.area = ws.outputGeometry = null;
        engine.apply([{ kind: "resized", ws: key, geometry }]);
        expect(tree()).toBe(canon("row[x:1000/1920, a:280/1920, y:640/1920]"));
    });
});

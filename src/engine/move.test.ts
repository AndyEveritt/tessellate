// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from "vitest";
import { checkInvariants, wsKey, type Direction, type WorkspaceKey } from "./index.js";
import { canonMarked, scenario, twoTrees as bothTrees } from "./notation.testing.js";

const D: Record<string, Direction> = { R: "right", L: "left", U: "up", D: "down" };

/** Moves in each direction of dirs (e.g. "RRL"), checking the invariants and what each step reports. */
function run(before: string, dirs: string) {
    const s = scenario(before);
    const targets = [...dirs].map((d) => {
        const dir = D[d] as Direction;
        const target = s.engine.moveTarget(s.key, dir);
        const tree = s.marked();
        const changed = s.engine.apply([{ kind: "move", ws: s.key, dir }]);
        expect(checkInvariants(s.engine.state)).toEqual([]);
        // The edge of the tree: the move does nothing, and the query says so.
        if (target.kind === "edge") expect([changed, s.marked()]).toEqual([new Set(), tree]);
        else expect(changed).toEqual(new Set([wsKey(s.key)]));
        return target.kind;
    });
    return { ...s, targets };
}

const EDGE = "⇒ edge";

// docs/cosmic-tiling-rules.md §3: [id, before, Move directions, after or EDGE].
const cases: [string, string, string, string][] = [
    // MoveFurther: past the edge of the tree nothing moves (D8; COSMIC goes on to an output or a workspace).
    ["M0-1", "a*", "R", EDGE],
    ["M0-2", "a*", "U", EDGE],
    ["M1-1", "column[a*, b]", "R", "row[b, a*]"],
    ["M1-2", "column[a*, b]", "L", "row[a*, b]"],
    ["M1-3", "column[a*, b, c]", "R", "row[column[b, c], a*]"],
    ["M1-4", "row[a*, b]", "U", "column[a*, b]"],
    ["M1-5", "row[x:0.4, column[a*:0.25, b:0.75]:0.6]", "R", "row[x:0.4, row[b:0.5, a*:0.5]:0.6]"],
    ["M1-6", "row[x, column[a*, b]]", "L", "row[x, row[a*, b]]"],
    ["M1-7", "column[row[b, row[c, a*]], d]", "R", "column[row[b, c, a*], d]"],
    ["M1-8", "row[b, column[c, a*]]", "D", "column[row[b, c], a*]"],
    // M2-1 is D2, below.
    ["M2-2", "row[c:0.25, row[a*, b]:0.75]", "L", "row[c:1/6, a*:1/3, b:1/2]"],
    ["M2-3", "row[row[b, c, a*], d]", "R", "row[row[b, c], a*, d]"],
    ["M3-1", "row[a*, stack[+b, c]]", "R", "stack[a*, b, c]"],
    ["M3-2", "row[stack[b, +c], a*]", "L", "stack[b, c, a*]"],
    ["M3-3", "column[stack[+b], a*]", "U", "stack[b, a*]"],
    ["M3-4", "row[x:0.3, column[a*, stack[+b]]:0.7]", "D", "row[x:0.3, stack[b, a*]:0.7]"],
    ["M3-5", "row[a*, stack[+b], c]", "R", "row[row[a*, stack[+b]], c]"],
    ["M3-6", "row[stack[a*], stack[+b]]", "R", "row[stack[+b], stack[a*]]"],
    ["M3-7", "row[column[a, c]*, stack[+b]]", "R", "row[stack[+b], column[a, c]*]"],
    ["M4a-1", "row[a*, row[b, c]]", "R", "row[a*, b, c]"],
    ["M4a-2", "column[a*, column[b, c]]", "D", "column[a*, b, c]"],
    ["M4b-1", "row[row[b, c], a*]", "L", "row[b, c, a*]"],
    ["M4c-1", "row[a*, column[b, c]]", "R", "column[b, a*, c]"],
    ["M4c-2", "column[a*, row[b, c]]", "D", "row[b, a*, c]"],
    ["M4c-3", "row[a*, column[b:0.2, c:0.8]]", "R", "column[b:2/15, a*:1/3, c:8/15]"],
    ["M4c-4", "column[x:0.3, row[a*, column[b, c]]:0.7]", "R", "column[x:0.3, column[b, a*, c]:0.7]"],
    ["M4c-5", "row[column[a, b]*, column[c, d]]", "R", "column[c, column[a, b]*, d]"],
    ["M4d-1", "row[a*, column[b, c, d]]", "R", "column[b, row[a*, c], d]"],
    ["M4d-2", "row[column[b, c, d], a*]", "L", "column[b, row[c, a*], d]"],
    ["M4d-3", "column[a*, row[b, c, d]]", "D", "row[b, column[a*, c], d]"],
    ["M5-1", "row[a*:0.3, b:0.7]", "R", "row[b:0.7, a*:0.3]"],
    ["M5-2", "column[x, row[b, a*]]", "L", "column[x, row[a*, b]]"],
    ["M6-1", "row[a*, b, c]", "R", "row[row[a*, b]:0.5, c:0.5]"],
    ["M6-2", "row[a*:0.2, b:0.3, c:0.5]", "R", "row[row[a*:0.5, b:0.5]:0.375, c:0.625]"],
    ["M6-3", "row[a, b, c*]", "L", "row[a, row[b, c*]]"],
    ["M6-4", "row[a, b*, c]", "R", "row[a, row[b*, c]]"],
    ["M6-5", "row[a*, column[b, c], d]", "R", "row[row[a*, column[b, c]], d]"],
    ["M6-6", "row[a*, b, c]", "RRR", "row[b, a*, c]"],
    ["M7-1", "row[b, a*]", "R", EDGE],
    ["M7-2", "row[b, row[c, a*]]", "R", "row[b, c, a*]"],
    ["M7-3", "column[b, a*]", "D", EDGE],
    ["M7-4", "column[b, a*]", "R", "row[b, a*]"],
    ["M7-5", "row[b, a*]", "L", "row[a*, b]"],
    ["M7-6", "row[b, row[x, row[c, a*]]]", "R", "row[b, row[x, c, a*]]"],
    ["S1-1", "row[stack[a*, b, c], x]", "R", "row[stack[b, a*, c], x]"],
    ["S1-2", "row[stack[a, b*, c], x]", "L", "row[stack[b*, a, c], x]"],
    // S2: the engine sees no key presses, so COSMIC's previous_index never applies.
    ["S2-1", "row[stack[a, b, c*], x]", "R", "row[row[stack[a, +b], c*], x]"],
    ["S2-2", "row[stack[a*, b], x]", "L", "row[row[a*, stack[+b]], x]"],
    ["S2-3", "row[stack[a, b*], x]", "U", "row[column[b*, stack[+a]], x]"],
    ["S2-4", "row[stack[a*, b, c], x]", "D", "row[column[stack[+b, c], a*], x]"],
    ["S3-1", "row[stack[a*], x]", "R", "row[x, stack[a*]]"],
    ["S3-2", "row[stack[a, b]*, x]", "R", "row[x, stack[a, b]*]"],
    // A root stack would be M0; its members leave it instead.
    ["S2 at the root", "stack[a, b*]", "R", "row[stack[+a], b*]"],
    ["S2 at the root, Up", "stack[a*, b]", "U", "column[a*, stack[+b]]"],
];

describe("directional move (rules doc §3)", () => {
    it.each(cases)("%s: %s Move %s", (_id, before, dirs, after) => {
        const s = run(before, dirs);
        expect(s.targets).toEqual([...dirs].map(() => (after === EDGE ? "edge" : "tree")));
        if (after !== EDGE) expect(s.marked()).toBe(canonMarked(after));
    });
    it("M6-6 goes through M6, M5 and M2", () => {
        const s = scenario("row[a*, b, c]");
        const steps = ["row[row[a*, b], c]", "row[row[b, a*], c]", "row[b, a*, c]"].map((after) => {
            s.engine.apply([{ kind: "move", ws: s.key, dir: "right" }]);
            return [s.marked(), canonMarked(after)];
        });
        steps.forEach(([got, want]) => expect(got).toBe(want));
    });
    it("D2: moving out of a subgroup to the right gives the moved window the fresh share (M2-1)", () => {
        // COSMIC inserts the fresh 1/3 at the subgroup's index but puts a
        // after it, so the subgroup (now b) gets 1/3 and a gets its 1/2:
        // row[b:1/3, a*:1/2, c:1/6].
        expect(run("row[row[b, a*]:0.75, c:0.25]", "R").marked()).toBe(canonMarked("row[b:1/2, a*:1/3, c:1/6]"));
        // Down too, and backward was never affected (M2-2).
        expect(run("column[column[b, a*]:0.75, c:0.25]", "D").marked()).toBe(canonMarked("column[b:1/2, a*:1/3, c:1/6]"));
    });
    // D8: COSMIC's MoveFurther leaves the tree here; Tessellate regroups the others and stays on the screen.
    const regroups: [string, string, string, string][] = [
        ["D8-1", "row[a, b, c*]", "R", "row[row[a, b]:0.5, c*:0.5]"],
        ["D8-2", "row[a*, b, c]", "L", "row[a*:0.5, row[b, c]:0.5]"],
        ["D8-3", "column[a, b, c*]", "D", "column[column[a, b]:0.5, c*:0.5]"],
        ["D8-4", "column[a*, b, c]", "U", "column[a*:0.5, column[b, c]:0.5]"],
        ["D8-5: four children", "row[a, b, c, d*]", "R", "row[row[a, b, c]:0.5, d*:0.5]"],
        ["D8-6: a selected group", "row[a, b, column[c, d]*]", "R", "row[row[a, b]:0.5, column[c, d]*:0.5]"],
        ["D8-7: a focused stack", "row[stack[a*, b]*, c, d]", "L", "row[stack[a*, b]*:0.5, row[c, d]:0.5]"],
        ["D8-8: nested groups go along whole", "row[a, column[b, c], d*]", "R", "row[row[a, column[b, c]]:0.5, d*:0.5]"],
    ];
    it.each(regroups)("%s: %s Move %s regroups the rest", (_id, before, dirs, after) => {
        const s = run(before, dirs);
        expect([s.targets, s.marked()]).toEqual([["tree"], canonMarked(after)]);
    });
    // D16: the opposite moves, pressed next, undo them one by one, newest first.
    const back = (dirs: string) => [...dirs].reverse().map((d) => ({ R: "L", L: "R", U: "D", D: "U" })[d] as string).join("");
    it.each([...cases, ...regroups].filter(([, , , after]) => after !== EDGE))("D16: %s: %s, then the opposite moves, gives back the tree, focus and selection exactly", (_id, before, dirs) => {
        // Two scenarios of one text have the same ids.
        const exact = (s: ReturnType<typeof scenario>) => JSON.stringify([s.ws.root, s.ws.focusHistory, s.engine.state.selection]);
        const s = run(before, dirs + back(dirs));
        expect(s.targets.every((t) => t === "tree")).toBe(true);
        expect([exact(s), s.engine.state.trail]).toEqual([exact(scenario(before)), []]);
    });
    it("D8: the node takes half the screen and the others share the rest in their old proportions; then the move is at the edge, and does nothing", () => {
        const s = scenario("row[a:0.32, b:0.48, c*:0.2]");
        s.engine.apply([{ kind: "move", ws: s.key, dir: "right" }]);
        expect(s.marked()).toBe(canonMarked("row[row[a:0.4, b:0.6]:0.5, c*:0.5]"));
        const area = s.ws.area!;
        const r = s.engine.rects(s.key);
        expect(r.get("c")?.width).toBeCloseTo(area.width / 2, 0);
        expect((r.get("a")?.width ?? 0) / (r.get("b")?.width ?? 1)).toBeCloseTo(0.4 / 0.6, 1);
        // Two children left: the edge, as M7-1 (and a lone window, M0-1).
        expect(s.engine.moveTarget(s.key, "right")).toEqual({ kind: "edge", dir: "right" });
        expect(run("row[a, b, c*]", "RR").targets).toEqual(["tree", "edge"]);
    });
    it("D8: a node inside the root, or one moving across it, still follows §3 (M6-4, M1-3)", () => {
        expect(run("row[a, b*, c]", "R").marked()).toBe(canonMarked("row[a, row[b*, c]]"));
        expect(run("row[a, b, c*]", "D").marked()).toBe(canonMarked("column[row[a, b], c*]"));
    });
    it("does nothing, and reports the edge, with nothing tiled focused", () => {
        const s = scenario("row[a, b]", { floating: ["f"], history: ["f", "a"] });
        expect(s.engine.moveTarget(s.key, "left")).toEqual({ kind: "edge", dir: "left" });
        expect(s.engine.apply([{ kind: "move", ws: s.key, dir: "left" }]).size).toBe(0);
        expect(s.engine.moveTarget({ ...s.key, desktop: "none" }, "up")).toEqual({ kind: "edge", dir: "up" });
        expect(s.engine.apply([{ kind: "move", ws: { ...s.key, desktop: "none" }, dir: "up" }]).size).toBe(0);
    });
    it("moves a selected group whole and keeps it selected; a selected root is at every edge", () => {
        const s = run("row[x, column[a*, b]]", "");
        s.engine.apply([{ kind: "selectOut", ws: s.key }, { kind: "move", ws: s.key, dir: "left" }]);
        expect(s.marked()).toBe(canonMarked("row[column[a, b]*, x]"));
        s.engine.apply([{ kind: "selectOut", ws: s.key }, { kind: "selectIn", ws: s.key }, { kind: "selectIn", ws: s.key }]);
        expect(s.marked()).toBe(canonMarked("row[column[a*, b], x]"));
        s.engine.apply([{ kind: "selectOut", ws: s.key }, { kind: "selectOut", ws: s.key }]);
        expect(s.engine.moveTarget(s.key, "down")).toEqual({ kind: "edge", dir: "down" });
    });
});

/** notation.testing.ts twoTrees, plus moving out of the source past the edge of its tree. */
function twoTrees(source: string, target: string, to?: (key: WorkspaceKey) => WorkspaceKey) {
    const s = bothTrees(source, target, to);
    const { toKey } = s;
    /** Moves from the source in direction dir, which must be past the edge of its tree, arriving on the opposite side. */
    const moveOut = (dir: Direction) => {
        expect(s.engine.moveTarget(s.key, dir)).toEqual({ kind: "edge", dir });
        const side = ({ left: "right", right: "left", up: "down", down: "up" } as const)[dir];
        const changed = s.engine.apply([{ kind: "moveTo", from: s.key, to: toKey, side }]);
        expect(checkInvariants(s.engine.state)).toEqual([]);
        return changed;
    };
    return { ...s, moveOut };
}

describe("moving to another workspace (rules doc §3, Arriving on the other side)", () => {
    // [id, tree arrived on, source tree, Move direction past the source's edge, target after].
    const arrivals: [string, string, string, string, string][] = [
        ["A-1", "x", "a*", "R", "row[a*, x]"],
        ["A-2", "x", "a*", "L", "row[x, a*]"],
        ["A-3", "row[x, y]", "a*", "R", "row[a*, row[x, y]]"],
        ["A-4", "x", "row[y, column[a:0.3, b:0.7]*]", "R", "row[column[a:0.3, b:0.7]*, x]"],
        ["A-5", "(empty)", "a*", "R", "a*"],
        ["P14 by a move: Up", "x", "a*", "U", "column[x, a*]"],
        ["P14 by a move: Down", "x", "a*", "D", "column[a*, x]"],
    ];
    it.each(arrivals)("%s: %s, %s moved %s", (_id, target, source, dir, after) => {
        const s = twoTrees(source, target);
        expect(s.moveOut(D[dir] as Direction)).toEqual(new Set([wsKey(s.key), wsKey(s.toKey)]));
        expect(s.marked()).toBe(canonMarked(after));
    });
    it("closes up the source tree as a removal does, and moves the windows' registry and focus history", () => {
        const s = twoTrees("row[x:0.2, column[a, b*]:0.5, y:0.3]", "z");
        s.engine.apply([{ kind: "focus", win: "z" }, { kind: "focus", win: "a" }, { kind: "focus", win: "b" }, { kind: "selectOut", ws: s.key }]);
        s.engine.apply([{ kind: "moveTo", from: s.key, to: s.toKey, side: "left" }]);
        expect(checkInvariants(s.engine.state)).toEqual([]);
        expect([s.tree(), s.marked()]).toEqual([canonMarked("row[x:0.4, y:0.6]"), canonMarked("row[column[a, b]*, z]")]);
        expect(s.engine.state.windows.get("a")).toEqual([{ ws: wsKey(s.toKey), floating: false }]);
        expect([s.ws.focusHistory, s.toWs.focusHistory]).toEqual([[], ["b", "a", "z"]]);
        // With no selection the focused window is the selected node: b moves back alone.
        s.engine.apply([{ kind: "clearSelection" }, { kind: "moveTo", from: s.toKey, to: s.key, side: "right" }]);
        expect(checkInvariants(s.engine.state)).toEqual([]);
        expect([s.marked(), s.tree()]).toEqual([canonMarked("row[a*, z]"), canonMarked("row[row[x:0.4, y:0.6], b]")]);
    });
    it.each([
        ["another screen", (key: WorkspaceKey) => ({ ...key, output: "o2" })],
        ["another desktop", (key: WorkspaceKey) => ({ ...key, desktop: "2" })],
    ])("takes a focused tab alone out of its stack to %s, and the opposite move puts it back in", (_where, to) => {
        const s = twoTrees("row[x, stack[a, b*, c]]", "z", to);
        expect(s.engine.moving(s.key, "moveTo")).toEqual(["b"]);
        s.engine.apply([{ kind: "moveTo", from: s.key, to: s.toKey, side: "left" }]);
        expect(checkInvariants(s.engine.state)).toEqual([]);
        expect([s.tree(), s.marked()]).toEqual([canonMarked("row[x, stack[a, +c]]"), canonMarked("row[b*, z]")]);
        s.engine.apply([{ kind: "moveTo", from: s.toKey, to: s.key, side: "right" }]);
        expect([s.tree(), s.marked()]).toEqual([canonMarked("row[x, stack[a, +b, c]]"), "z"]);
    });
    it("moves a stack whole when it is selected, or has one member", () => {
        const s = twoTrees("row[x, stack[a, b*]]", "z");
        s.engine.apply([{ kind: "selectOut", ws: s.key }]);
        expect(s.engine.moving(s.key, "moveTo")).toEqual(["a", "b"]);
        s.engine.apply([{ kind: "moveTo", from: s.key, to: s.toKey, side: "left" }]);
        expect([s.tree(), s.marked()]).toEqual(["x", canonMarked("row[stack[a, +b]*, z]")]);
        const one = twoTrees("row[x, stack[a*]]", "z");
        one.engine.apply([{ kind: "moveTo", from: one.key, to: one.toKey, side: "left" }]);
        expect([one.tree(), one.marked()]).toEqual(["x", canonMarked("row[stack[a*], z]")]);
    });
    it("keeps the selection on another screen, so the next move takes the same node", () => {
        const s = twoTrees("row[x, column[a*, b]]", "z");
        s.engine.apply([{ kind: "selectOut", ws: s.key }, { kind: "moveTo", from: s.key, to: s.toKey, side: "left" }]);
        expect(s.marked()).toBe(canonMarked("row[column[a, b]*, z]"));
        s.engine.apply([{ kind: "move", ws: s.toKey, dir: "right" }]);
        expect(s.marked()).toBe(canonMarked("row[z, column[a, b]*]"));
    });
    it("D9: keeps the selection on another desktop too, so the next move takes the same node", () => {
        const s = twoTrees("row[x, column[a*, b]]", "z", (key) => ({ ...key, desktop: "2" }));
        s.engine.apply([{ kind: "selectOut", ws: s.key }, { kind: "moveTo", from: s.key, to: s.toKey, side: "left" }]);
        expect(checkInvariants(s.engine.state)).toEqual([]);
        expect([s.marked(), s.toWs.focusHistory[0], s.engine.selection(s.toKey)?.windows]).toEqual([canonMarked("row[column[a, b]*, z]"), "a", ["a", "b"]]);
        s.engine.apply([{ kind: "move", ws: s.toKey, dir: "right" }]);
        expect(s.marked()).toBe(canonMarked("row[z, column[a, b]*]"));
    });
    it("does nothing with nothing tiled focused, onto its own workspace, or onto another activity", () => {
        const none = twoTrees("row[a, b]", "z");
        none.engine.apply([{ kind: "focus", win: "z" }]);
        const same = twoTrees("a*", "z", (key) => key);
        const other = twoTrees("a*", "z", (key) => ({ ...key, activity: "b" }));
        for (const s of [none, same, other]) {
            const before = JSON.stringify([...s.engine.state.windows]);
            expect(s.engine.apply([{ kind: "moveTo", from: s.key, to: s.toKey, side: "left" }]).size).toBe(0);
            expect(JSON.stringify([...s.engine.state.windows])).toBe(before);
        }
    });
});

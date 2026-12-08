// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Direction, FocusTarget, Rect } from "./index.js";
import { focusFrom } from "./navigation.js";
import { scenario } from "./notation.testing.js";
import { findNode, type Location } from "./tree.js";

const D: Record<string, Direction> = { R: "right", L: "left", U: "up", D: "down" };
const win = (win: string): FocusTarget => ({ kind: "window", win });
const edge = (dir: Direction): FocusTarget => ({ kind: "edge", dir });

// docs/cosmic-tiling-rules.md §4: [id, tree, Focus direction, expected].
const cases: [string, string, string, FocusTarget][] = [
    ["F1", "row[a*, b]", "R", win("b")],
    ["F2", "row[a*, b]", "L", edge("left")],
    // D3: Up past the edge goes to the screen above, not the previous workspace.
    ["F3", "row[a*, b]", "U", edge("up")],
    ["F4", "row[a*, column[b, c]]", "R", win("b")],
    ["F5", "row[a*, column[b, c, d]]", "R", win("c")],
    ["F6", "row[column[b, c], a*]", "L", win("b")],
    ["F8", "column[row[b, c], row[x, a*]]", "U", win("c")],
    ["F9", "column[a*, row[b, c]]", "D", win("b")],
    ["F10", "row[a*, row[b, c]]", "R", win("b")],
    ["F11", "row[row[b, c], a*]", "L", win("c")],
    ["F12", "row[a*, column[row[b, c], d]]", "R", win("b")],
    ["F13", "column[row[x, a*], y]", "R", edge("right")],
    ["F14", "column[row[a*, x], y]", "D", win("y")],
    // F16-F18 are D10, below.
    ["F19", "row[stack[a, b*], c]", "U", edge("up")],
    ["entering a stack focuses its active member", "row[a*, stack[b, +c]]", "R", win("c")],
    ["a lone window is at every edge", "a*", "D", edge("down")],
];

describe("directional focus (rules doc §4)", () => {
    it.each(cases)("%s: %s Focus %s", (_id, tree, dir, expected) => {
        const s = scenario(tree);
        const before = JSON.stringify(s.engine.layout(s.key));
        expect(s.engine.focusTarget(s.key, D[dir] as Direction)).toEqual(expected);
        expect(JSON.stringify(s.engine.layout(s.key))).toBe(before);
    });
    // COSMIC steps through the tabs first (F16), then leaves the stack from the
    // tab active when Super was pressed (F17, F18). A stack is one node here:
    // Meta+/ and Meta+? step through the tabs.
    it.each<[string, string, string, FocusTarget]>([
        ["D10, F16: from the first tab, Right leaves the stack", "row[stack[a*, b], c]", "R", win("c")],
        ["D10, F17/F18: from the last tab", "row[stack[a, b*], c]", "R", win("c")],
        ["D10: Left from the last tab, with nothing to the left", "row[stack[a, b*], c]", "L", edge("left")],
        ["D10: Left from the middle tab", "row[x, stack[a, b*, c], y]", "L", win("x")],
        ["D10: Right from the middle tab", "row[x, stack[a, b*, c], y]", "R", win("y")],
        ["D10: entering a stack from the side still takes its active member", "row[c*, stack[a, +b]]", "R", win("b")],
    ])("%s: %s Focus %s", (_id, tree, dir, expected) => {
        const s = scenario(tree);
        expect(s.engine.focusTarget(s.key, D[dir] as Direction)).toEqual(expected);
    });
    it("D1: Down measures to the candidate's top centre (F7)", () => {
        // COSMIC measures to the top-right corner: a(1439,540) vs b(960,540) = 479,
        // c(1920,540) = 481, so b. To the top centres, c(1440,540) is 1 px away.
        const { engine, key } = scenario("column[row[x, a*], row[b, c]]");
        expect(engine.focusTarget(key, "down")).toEqual(win("c"));
    });
    it("F15: from a selected group, measures from the group", () => {
        // The selection ticket starts from the selected node, and the focus command clears it.
        const left = (tree: string) => {
            const { ws, engine, key } = scenario(tree);
            const group = ws.root?.kind === "group" ? ws.root.children[0] : undefined;
            return { ws, engine, key, from: findNode(ws.root, group?.id ?? "") as Location };
        };
        const f15 = left("row[column[a, b*], c]"); // row[column[a, b]*, c]
        expect(focusFrom(f15.ws, f15.from, "right", f15.engine.state.options.maxWindowSize)).toEqual(win("c"));
        // From the group's point (960,539), c(960,270) beats d(960,810); from b (960,809), d wins.
        const tall = left("row[column[a, b*], column[c, d]]");
        expect(focusFrom(tall.ws, tall.from, "right", tall.engine.state.options.maxWindowSize)).toEqual(win("c"));
        expect(tall.engine.focusTarget(tall.key, "right")).toEqual(win("d"));
    });
    it("reports the edge when nothing tiled here has focus", () => {
        const { engine, key } = scenario("row[a, b]", { floating: ["f"], history: ["f", "a"] });
        expect(engine.focusTarget(key, "right")).toEqual(edge("right"));
        expect(scenario("(empty)").engine.focusTarget(key, "left")).toEqual(edge("left"));
        expect(engine.focusTarget({ ...key, desktop: "none" }, "up")).toEqual(edge("up"));
    });
    it("D10: leaves a stack whole even when the tab shown isn't the focused one; cycleTarget steps from the tab shown", () => {
        // n joined the stack and is the tab shown, but KWin hasn't focused it yet.
        const { engine, key, ws } = scenario("row[stack[b*, c], x]");
        engine.apply([{ kind: "add", ws: key, win: "n" }]);
        expect(ws.focusHistory[0]).toBe("b");
        expect(engine.layout(key)).toMatchObject({ children: [{ windows: ["b", "c", "n"], visible: "n" }, { visible: "x" }] });
        expect(engine.focusTarget(key, "left")).toEqual(edge("left"));
        expect(engine.cycleTarget(key, "previous")).toBe("c");
        expect(engine.focusTarget(key, "right")).toEqual(win("x"));
    });
    it("uses the output's geometry before a work area, and the first child before either", () => {
        const { engine, key, ws } = scenario("row[a*, column[b, c, d]]"); // F5
        ws.area = null;
        expect(engine.focusTarget(key, "right")).toEqual(win("c"));
        ws.outputGeometry = null;
        expect(engine.focusTarget(key, "right")).toEqual(win("b"));
    });
});

// Random trees: groups of 2-3 children with weights 1-3, at most 3 deep, so
// every rectangle has a positive size in an area of at least 600 px.
const slot = fc.oneof(fc.constant("?"), fc.integer({ min: 1, max: 3 }).map((n) => `stack[${Array(n).fill("?").join(", ")}]`));
const treeArb = (depth: number): fc.Arbitrary<string> =>
    depth === 0
        ? slot
        : fc.oneof(
              slot,
              fc
                  .tuple(fc.constantFrom("row", "column"), fc.array(fc.tuple(treeArb(depth - 1), fc.integer({ min: 1, max: 3 })), { minLength: 2, maxLength: 3 }))
                  .map(([axis, kids]) => {
                      const total = kids.reduce((sum, [, w]) => sum + w, 0);
                      return `${axis}[${kids.map(([t, w]) => `${t}:${w}/${total}`).join(", ")}]`;
                  }),
          );
const named = treeArb(3).map((t) => {
    let i = 0;
    return t.replace(/\?/g, () => `w${i++}`);
});

/** Whether r lies wholly beyond f's side dir, and so beyond its centre line. */
function beyond(r: Rect, f: Rect, dir: Direction): boolean {
    if (dir === "right") return r.x >= f.x + f.width;
    if (dir === "left") return r.x + r.width <= f.x;
    if (dir === "down") return r.y >= f.y + f.height;
    return r.y + r.height <= f.y;
}

/** Whether f touches area's side dir. */
function touches(area: Rect, f: Rect, dir: Direction): boolean {
    if (dir === "right") return f.x + f.width === area.x + area.width;
    if (dir === "left") return f.x === area.x;
    if (dir === "down") return f.y + f.height === area.y + area.height;
    return f.y === area.y;
}

describe("property: directional focus", () => {
    it("goes to a window beyond the focused one (never another tab of its stack), or reports the edge exactly when it touches it; deterministically", () => {
        const dirArb = fc.constantFrom<Direction>("left", "right", "up", "down");
        const size = fc.integer({ min: 600, max: 3000 });
        fc.assert(
            fc.property(named, fc.nat(), dirArb, size, size, (tree, pick, dir, width, height) => {
                const { engine, key, ws } = scenario(tree, { output: [width, height] });
                const wins = [...engine.rects(key).keys()];
                const from = wins[pick % wins.length] as string;
                engine.apply([{ kind: "focus", win: from }]);
                const rs = engine.rects(key);
                const f = rs.get(from) as Rect;
                const before = JSON.stringify([engine.layout(key), ws.focusHistory]);
                const target = engine.focusTarget(key, dir);
                expect(engine.focusTarget(key, dir)).toEqual(target);
                expect(JSON.stringify([engine.layout(key), ws.focusHistory])).toBe(before);
                const atEdge = touches({ x: 0, y: 0, width, height }, f, dir);
                // A stack is one node (D10): the target is never one of its tabs, which share its rectangle.
                if (target.kind === "edge") expect(atEdge).toBe(true);
                else {
                    expect(atEdge).toBe(false);
                    expect(beyond(rs.get(target.win) as Rect, f, dir)).toBe(true);
                }
            }),
            { numRuns: 500 },
        );
    });
});

/** scenario(tree), then Meta+U ups times from its focused window. */
function selecting(tree: string, ups: number) {
    const s = scenario(tree);
    s.engine.apply(Array.from({ length: ups }, () => ({ kind: "selectOut" as const, ws: s.key })));
    return s;
}

describe("D11: directional focus from a selection at the edge of the tree narrows it", () => {
    // [id, tree, Meta+U presses from its focused window, Focus direction, expected].
    const narrows: [string, string, number, string, FocusTarget][] = [
        ["D11-1: along the group, its last child", "row[a, b*]", 1, "R", win("b")],
        ["D11-2: along the group, its first child", "row[a, b*]", 1, "L", win("a")],
        ["D11-3: across the group, the child holding the focused window", "column[a*, b]", 1, "R", win("a")],
        ["D11-4: the same from the other child", "column[a, b*]", 1, "L", win("b")],
        ["D11-5: down several levels", "column[row[a*, b], c]", 2, "R", win("b")],
        ["D11-6: down several levels, Up, nearest the focused window", "column[row[a, b*], c]", 2, "U", win("b")],
        ["D11-7: a whole-selected stack gives its active member", "row[stack[a, b*], c]", 1, "L", win("b")],
        ["D11-8: a stack inside the group gives its active member", "row[x, stack[a*, b]]", 2, "R", win("a")],
        ["F15: with a window outside the selection that way, focus goes there", "row[column[a, b*], c]", 1, "R", win("c")],
        ["F15 at the edge: narrows", "row[column[a, b*], c]", 1, "L", win("b")],
    ];
    it.each(narrows)("%s: %s, Meta+U ×%i, Focus %s", (_id, tree, ups, dir, expected) => {
        const s = selecting(tree, ups);
        expect(s.engine.state.selection).not.toBeNull();
        const before = JSON.stringify([s.engine.layout(s.key), s.engine.state.selection]);
        expect(s.engine.focusTarget(s.key, D[dir] as Direction)).toEqual(expected);
        expect(JSON.stringify([s.engine.layout(s.key), s.engine.state.selection])).toBe(before);
    });
    it("D11: across the group with the focused window's centre on a boundary, or no rectangles yet, the first in tree order", () => {
        // c spans the width, so from c both a and b are nearest Up: a, the first.
        const wide = selecting("column[row[a, b], c*]", 1);
        expect(wide.engine.focusTarget(wide.key, "up")).toEqual(win("a"));
        const s = selecting("row[x, column[a, b*]]", 2);
        s.ws.area = null;
        s.ws.outputGeometry = null;
        expect(s.engine.focusTarget(s.key, "right")).toEqual(win("a"));
    });
});

describe("property: directional focus from a selection", () => {
    it("goes to a window beyond the selection, or exactly at its edge to a window of the selection touching that side", () => {
        const dirArb = fc.constantFrom<Direction>("left", "right", "up", "down");
        fc.assert(
            fc.property(named, fc.nat(), fc.integer({ min: 1, max: 4 }), dirArb, (tree, pick, ups, dir) => {
                const { engine, key } = scenario(tree);
                const wins = [...engine.rects(key).keys()];
                engine.apply([{ kind: "focus", win: wins[pick % wins.length] as string }, ...Array.from({ length: ups }, () => ({ kind: "selectOut" as const, ws: key }))]);
                const view = engine.selection(key);
                if (!view?.rect) return;
                const target = engine.focusTarget(key, dir);
                expect(target.kind).toBe("window");
                if (target.kind !== "window") return;
                const r = engine.rects(key).get(target.win) as Rect;
                const area = { x: 0, y: 0, width: 1920, height: 1080 };
                if (view.windows.indexOf(target.win) < 0) expect(beyond(r, view.rect, dir)).toBe(true);
                else expect([touches(area, view.rect, dir), touches(view.rect, r, dir)]).toEqual([true, true]);
            }),
            { numRuns: 300 },
        );
    });
});

describe("directional focus from a selection", () => {
    it("walks from the selected group, not the focused window inside it (F15)", () => {
        // From b alone, Down measures from b's bottom centre and picks d; from
        // the selected row it measures from the row's bottom centre and picks c.
        const plain = scenario("column[row[a, b*], row[c, d]]");
        expect(plain.engine.focusTarget(plain.key, "down")).toEqual(win("d"));
        const selected = scenario("column[row[a, b*]*, row[c, d]]");
        expect(selected.engine.focusTarget(selected.key, "down")).toEqual(win("c"));
    });
});

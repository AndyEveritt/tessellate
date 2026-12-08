// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { score, tiledOn } from "./floating.js";
import type { Direction, FocusTarget, Rect, WinRef } from "./index.js";
import { scenario } from "./notation.testing.js";

const win = (w: string): FocusTarget => ({ kind: "window", win: w });
const edge = (dir: Direction): FocusTarget => ({ kind: "edge", dir });
const at = (x: number, y: number, width = 320, height = 240): Rect => ({ x, y, width, height });
/** Frames topmost first, as the controller gives them. */
const frames = (...list: [WinRef, Rect][]) => new Map(list);

// PLAN.md D15. The area is 1920×1080: in row[a, b], a's centre is (480, 540) and b's (1440, 540).
describe("D15: directional focus between floating and tiled windows", () => {
    it.each<[string, string, WinRef[], [WinRef, Rect][], Direction, FocusTarget]>([
        // f's centre (960, 420): 480 along and 120 across from a scores 630, b 960.
        ["a floating window between two tiled ones, nearer than the tree's target", "row[a*, b]", ["a"], [["f", at(800, 300)]], "right", win("f")],
        ["…and from the other side", "row[a, b*]", ["b"], [["f", at(800, 300)]], "left", win("f")],
        ["from it, the tiled window that way", "row[a, b]", ["f", "a"], [["f", at(800, 300)]], "right", win("b")],
        ["from it, the other way", "row[a, b]", ["f", "a"], [["f", at(800, 300)]], "left", win("a")],
        // f's centre (1800, 540) is farther than b's: the tree's b first, then f from b.
        ["a floating window beyond the tree's target waits", "row[a*, b]", ["a"], [["f", at(1640, 420)]], "right", win("b")],
        ["…and is next at the edge of the tree", "row[a, b*]", ["b"], [["f", at(1640, 420)]], "right", win("f")],
        ["on a tie with the tree's target, the floating window (drawn above it)", "row[a*, b]", ["a"], [["f", at(1280, 420)]], "right", win("f")],
        ["up from a tiled window", "column[a, b*]", ["b"], [["f", at(800, 400)]], "up", win("f")],
        ["a floating window centred on the focused one is in no direction", "row[a*, b]", ["a"], [["f", at(320, 420)]], "left", edge("left")],
        ["from a floating window with nothing that way, the edge", "row[a, b]", ["f", "a"], [["f", at(1640, 420)]], "right", edge("right")],
        // From f's centre (1760, 540), g and h score 556 each, the tiled a 800.
        ["between floating windows, the first given (topmost) on a tie", "a", ["f"], [["f", at(1600, 420)], ["h", at(1200, 540)], ["g", at(1200, 300)]], "left", win("h")],
        ["a stack is reached by its active member", "row[a, stack[b, +c]]", ["f", "a"], [["f", at(800, 300)]], "right", win("c")],
        ["a window not floating on this workspace is ignored", "row[a*, b]", ["a"], [["x", at(800, 300)]], "right", win("b")],
        ["from a floating window, every tiled window is a candidate", "column[row[a, b], c]", ["f", "a"], [["f", at(1700, 0, 200, 100)]], "down", win("b")],
    ])("%s: %s, Focus %s", (_id, tree, history, list, dir, expected) => {
        // Every window with a frame floats here, but x, which floats elsewhere.
        const s = scenario(tree, { floating: list.map(([f]) => f).filter((f) => f !== "x"), history });
        expect(s.engine.focusTarget(s.key, dir, frames(...list))).toEqual(expected);
    });

    it("without frames, leaves floating windows out, as before", () => {
        const s = scenario("row[a*, b]", { floating: ["f"], history: ["a", "f"] });
        expect(s.engine.focusTarget(s.key, "right")).toEqual(win("b"));
        const from = scenario("row[a, b]", { floating: ["f"], history: ["f", "a"] });
        expect(from.engine.focusTarget(from.key, "right")).toEqual(edge("right"));
    });

    it("a selection ignores floating windows: it walks, then narrows (D11)", () => {
        const s = scenario("row[column[a, b*], c]", { floating: ["f"] });
        s.engine.apply([{ kind: "selectOut", ws: s.key }]);
        expect(s.engine.focusTarget(s.key, "left", frames(["f", at(0, 0, 100, 100)]))).toEqual(win("b"));
    });

    it("monocle: a floating window that way comes before the next window; from it, the window shown", () => {
        const s = scenario("row[a*, b, c]", { floating: ["f"] });
        s.engine.apply([{ kind: "toggleMonocle", ws: s.key }]);
        const f = frames(["f", at(1500, 420)]);
        expect(s.engine.focusTarget(s.key, "right", f)).toEqual(win("f"));
        expect(s.engine.focusTarget(s.key, "left", f)).toEqual(win("c"));
        s.engine.apply([{ kind: "focus", win: "f" }]);
        expect(s.engine.focusTarget(s.key, "left", f)).toEqual(win("a"));
        expect(s.engine.focusTarget(s.key, "right", f)).toEqual(edge("right"));
    });
});

// Random trees with weights, as in navigation.test.ts, and 1-3 floating windows anywhere on the area.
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
const named = treeArb(2).map((t) => {
    let i = 0;
    return t.replace(/\?/g, () => `w${i++}`);
});
const frameArb = fc.record({ x: fc.integer({ min: -100, max: 1800 }), y: fc.integer({ min: -100, max: 1000 }), width: fc.integer({ min: 1, max: 900 }), height: fc.integer({ min: 1, max: 700 }) });

describe("property: directional focus with floating windows", () => {
    it("goes to a window whose centre lies strictly that way, the nearest by KWin's score from a floating window; from a tiled one, the tree's or a floating window no farther; the edge only with none that way; deterministically", () => {
        const dirArb = fc.constantFrom<Direction>("left", "right", "up", "down");
        fc.assert(
            fc.property(named, fc.array(frameArb, { minLength: 1, maxLength: 3 }), fc.nat(), dirArb, (tree, rects, pick, dir) => {
                const floating = rects.map((_, i) => `f${i}`);
                const s = scenario(tree, { floating });
                const f = new Map(rects.map((r, i) => [`f${i}`, r] as [WinRef, Rect]));
                const tiled = tiledOn(s.ws, s.engine.state.options.maxWindowSize);
                const all = [...f].map(([w, rect]) => ({ win: w, rect })).concat(tiled);
                const from = all[pick % all.length]!;
                s.engine.apply([{ kind: "focus", win: from.win }]);
                const before = JSON.stringify([s.engine.layout(s.key), s.ws.focusHistory]);
                const target = s.engine.focusTarget(s.key, dir, f);
                expect(s.engine.focusTarget(s.key, dir, f)).toEqual(target);
                expect(JSON.stringify([s.engine.layout(s.key), s.ws.focusHistory])).toBe(before);
                const others = all.filter((c) => c.win !== from.win);
                const scored = others.map((c) => ({ ...c, score: score(from.rect, c.rect, dir) }));
                const floatingWay = scored.filter((c) => f.has(c.win) && c.score !== null);
                if (target.kind === "edge") {
                    // Nothing floating that way, nor (from a floating window) anything tiled.
                    expect(floatingWay).toEqual([]);
                    if (f.has(from.win)) expect(scored.filter((c) => c.score !== null)).toEqual([]);
                    return;
                }
                const hit = scored.find((c) => c.win === target.win);
                expect(hit?.score).not.toBeNull();
                const best = Math.min(...floatingWay.map((c) => c.score as number));
                if (f.has(from.win)) expect(hit?.score).toBe(Math.min(best, ...scored.filter((c) => c.score !== null).map((c) => c.score as number)));
                else if (f.has(target.win)) expect(hit?.score).toBe(best);
                else expect(hit!.score!).toBeLessThan(best);
            }),
            { numRuns: 500 },
        );
    });
});

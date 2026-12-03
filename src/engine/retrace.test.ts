// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// PLAN.md D16: the opposite arrow undoes the last move, moveTo, swap or
// resize. The per-case round trips are with each command's cases
// (move.test.ts, swap.test.ts, resize.test.ts); here, what ends a chain,
// moves to other workspaces, and the property.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { commandArb, dirArb } from "./arbitraries.testing.js";
import { checkInvariants, Engine, wsKey, type Command, type Direction, type EngineState, type Rect } from "./index.js";
import { canonMarked, scenario, twoTrees } from "./notation.testing.js";
import { selectedNode } from "./selection.js";

const OPPOSITE: Record<Direction, Direction> = { left: "right", right: "left", up: "down", down: "up" };

/** Everything a step's undo must give back, on every workspace (a moveTo makes the one it goes to: empty ones are left out). */
function exact(state: EngineState): string {
    const spaces = [...state.workspaces]
        .filter(([, ws]) => ws.root || ws.focusHistory.length > 0 || ws.floating.size > 0 || ws.parked.size > 0)
        .map(([k, ws]) => [k, ws.root, ws.focusHistory, [...ws.floating], [...ws.parked]]);
    return JSON.stringify([spaces, [...state.windows], state.selection]);
}

/** KWin's tiles after a drag of the root row's split of s to x px. */
function halves(s: ReturnType<typeof scenario>, x: number): Map<string, Rect> {
    const kids = s.ws.root?.kind === "group" ? s.ws.root.children : [];
    return new Map([
        [kids[0]?.id ?? "", { x: 0, y: 0, width: x, height: 1080 }],
        [kids[1]?.id ?? "", { x, y: 0, width: 1920 - x, height: 1080 }],
    ]);
}

describe("D16: undoing a move", () => {
    it("Right then Left gives back column[a*, b] where COSMIC's Left gives row[a*, b] (M1-1, then M5)", () => {
        const s = scenario("column[a*:0.3, b:0.7]");
        s.engine.apply([{ kind: "move", ws: s.key, dir: "right" }]);
        expect(s.marked()).toBe(canonMarked("row[b, a*]"));
        expect(s.engine.moveTarget(s.key, "left")).toEqual({ kind: "tree" });
        expect(s.engine.apply([{ kind: "move", ws: s.key, dir: "left" }])).toEqual(new Set([wsKey(s.key)]));
        expect(s.marked()).toBe(canonMarked("column[a*:0.3, b:0.7]"));
        // Undone, Right moves again, and Left undoes that; with no step left, Left is a plain move (M1-2).
        s.engine.apply([{ kind: "move", ws: s.key, dir: "right" }, { kind: "move", ws: s.key, dir: "left" }]);
        expect(s.marked()).toBe(canonMarked("column[a*:0.3, b:0.7]"));
        s.engine.apply([{ kind: "move", ws: s.key, dir: "left" }]);
        expect(s.marked()).toBe(canonMarked("row[a*, b]"));
    });

    it("chains: the opposite arrows undo the steps newest first, whatever their kind", () => {
        const s = scenario("row[x, column[a*, b], y]");
        const was = exact(s.engine.state);
        const steps: Command[] = [
            { kind: "move", ws: s.key, dir: "right" },
            { kind: "move", ws: s.key, dir: "up" },
            { kind: "resize", ws: s.key, dir: "left" },
            { kind: "swap", ws: s.key, dir: "down" },
        ];
        s.engine.apply(steps);
        expect(s.engine.state.trail.map((t) => t.kind)).toEqual(["move", "move", "resize", "swap"]);
        // Not the last step's opposite: a step of its own, on top.
        s.engine.apply([{ kind: "resize", ws: s.key, dir: "right" }]);
        expect(s.engine.state.trail).toHaveLength(5);
        s.engine.apply([{ kind: "resize", ws: s.key, dir: "left" }]);
        for (const step of steps.slice().reverse()) {
            if (step.kind === "move" || step.kind === "swap" || step.kind === "resize") s.engine.apply([{ ...step, dir: OPPOSITE[step.dir] }]);
            expect(checkInvariants(s.engine.state)).toEqual([]);
        }
        expect([exact(s.engine.state), s.engine.state.trail]).toEqual([was, []]);
    });

    it("keeps the chain through commands that change nothing: a work area, focusing the focused window, an echo, a move at the edge", () => {
        const s = scenario("row[a*, b]");
        s.engine.apply([{ kind: "move", ws: s.key, dir: "up" }]);
        s.engine.apply([
            { kind: "setArea", ws: s.key, area: { x: 0, y: 0, width: 1000, height: 800 }, output: { x: 0, y: 0, width: 1000, height: 800 } },
            { kind: "focus", win: "a" },
            { kind: "resized", ws: s.key, geometry: new Map() },
            { kind: "move", ws: s.key, dir: "up" },
        ]);
        s.engine.apply([{ kind: "move", ws: s.key, dir: "down" }]);
        expect(s.marked()).toBe(canonMarked("row[a*, b]"));
    });

    // Each changes the workspace, then (where it can) changes it back: the move after is a plain one.
    const events: [string, (s: ReturnType<typeof scenario>) => Command[]][] = [
        ["focusing another window and back", () => [{ kind: "focus", win: "b" }, { kind: "focus", win: "a" }]],
        ["a window opening and closing", (s) => [{ kind: "add", ws: s.key, win: "c" }, { kind: "remove", win: "c" }, { kind: "focus", win: "a" }]],
        ["a floating window opening", (s) => [{ kind: "add", ws: s.key, win: "f", floating: true }]],
        ["rotating and back", (s) => [{ kind: "rotate", ws: s.key, dir: "clockwise" }, { kind: "rotate", ws: s.key, dir: "counterclockwise" }]],
        ["stacking and unstacking", (s) => [{ kind: "toggleStack", ws: s.key }, { kind: "toggleStack", ws: s.key }]],
        ["selecting and back", (s) => [{ kind: "selectOut", ws: s.key }, { kind: "selectIn", ws: s.key }]],
        ["monocle on and off", (s) => [{ kind: "toggleMonocle", ws: s.key }, { kind: "toggleMonocle", ws: s.key }]],
        ["tiling off and on", (s) => [{ kind: "toggleTiling", ws: s.key }, { kind: "toggleTiling", ws: s.key }]],
        ["parking and unparking", () => [{ kind: "park", win: "b", reason: "minimised" }, { kind: "unpark", win: "b", reason: "minimised" }, { kind: "focus", win: "a" }]],
        ["the user's drag of a split", (s) => [{ kind: "resized", ws: s.key, geometry: halves(s, 600) }]],
    ];
    it.each(events)("ends the chain on %s", (_name, event) => {
        const s = scenario("column[a*, b]");
        s.engine.apply([{ kind: "move", ws: s.key, dir: "right" }]);
        s.engine.apply(event(s));
        expect(s.engine.state.trail).toEqual([]);
        s.engine.apply([{ kind: "move", ws: s.key, dir: "left" }]);
        expect(s.tree()).not.toBe("column[a, b]");
    });

    it("undoes only the opposite way, on the same workspace: the same way, across, or elsewhere is a step of its own", () => {
        const s = twoTrees("row[a*, b, c]", "column[x, y]");
        s.engine.apply([{ kind: "move", ws: s.key, dir: "right" }, { kind: "move", ws: s.key, dir: "right" }]);
        expect(s.engine.state.trail).toHaveLength(2);
        s.engine.apply([{ kind: "move", ws: s.key, dir: "down" }]);
        expect(s.engine.state.trail).toHaveLength(3);
        // A step on another workspace starts a new chain.
        s.engine.apply([{ kind: "focus", win: "x" }]);
        expect(s.engine.state.trail).toHaveLength(3);
        s.engine.apply([{ kind: "move", ws: s.toKey, dir: "down" }]);
        expect(s.engine.state.trail.map((t) => t.keys)).toEqual([[wsKey(s.toKey)]]);
    });
});

describe("D16: undoing a move to another workspace", () => {
    it("Meta+Ctrl+Alt+Right then Left: both trees, focus, memberships and a moved selection as before", () => {
        const s = twoTrees("row[x:0.2, column[a, b*]:0.5, y:0.3]", "row[z:0.3, w:0.7]");
        s.engine.apply([{ kind: "focus", win: "a" }, { kind: "focus", win: "b" }, { kind: "selectOut", ws: s.key }]);
        const was = exact(s.engine.state);
        s.engine.apply([{ kind: "moveTo", from: s.key, to: s.toKey, side: "left" }]);
        expect(s.marked()).toBe(canonMarked("row[column[a, b]*, row[z:0.3, w:0.7]]"));
        expect(s.engine.apply([{ kind: "moveTo", from: s.toKey, to: s.key, side: "right" }])).toEqual(new Set([wsKey(s.key), wsKey(s.toKey)]));
        expect(checkInvariants(s.engine.state)).toEqual([]);
        expect(exact(s.engine.state)).toBe(was);
    });

    it("then a move on the screen it went to, undone, then the move back undone: the whole way back", () => {
        const s = twoTrees("row[x, a*]", "column[z, w]");
        const was = exact(s.engine.state);
        s.engine.apply([{ kind: "moveTo", from: s.key, to: s.toKey, side: "left" }, { kind: "move", ws: s.toKey, dir: "down" }]);
        s.engine.apply([{ kind: "move", ws: s.toKey, dir: "up" }, { kind: "moveTo", from: s.toKey, to: s.key, side: "right" }]);
        expect(exact(s.engine.state)).toBe(was);
    });

    it("back another way, or from somewhere else, is a plain move", () => {
        const s = twoTrees("row[x, a*]", "z");
        s.engine.apply([{ kind: "moveTo", from: s.key, to: s.toKey, side: "left" }]);
        // Travelling up, not left: arrives at the bottom, as A-1 says.
        s.engine.apply([{ kind: "moveTo", from: s.toKey, to: s.key, side: "down" }]);
        expect(s.tree()).toBe("column[x, a]");
        const d = twoTrees("row[x, a*]", "z", (key) => ({ ...key, desktop: "2" }));
        d.engine.apply([{ kind: "moveTo", from: d.key, to: d.toKey, side: "left" }]);
        d.engine.apply([{ kind: "moveTo", from: d.toKey, to: { ...d.key, desktop: "3" }, side: "right" }]);
        expect(d.engine.state.trail.map((t) => t.keys[1])).toEqual([wsKey(d.toKey), wsKey({ ...d.key, desktop: "3" })]);
    });
});

describe("property: a step and its opposite (D16)", () => {
    it("gives back the whole state exactly (trees with ids and weights, focus, memberships, selection) whenever the step changed anything", () => {
        const kinds = fc.constantFrom("move" as const, "swap" as const, "resize" as const, "moveTo" as const);
        fc.assert(
            fc.property(fc.array(commandArb(), { maxLength: 80 }), kinds, dirArb, fc.boolean(), (cmds, kind, dir, select) => {
                const engine = new Engine();
                engine.apply(cmds);
                engine.state.workspaces.forEach((ws, k) => {
                    if (!selectedNode(engine.state, ws)) return;
                    if (select) engine.apply([{ kind: "selectOut", ws: ws.key }]);
                    const was = exact(engine.state);
                    const other = { ...ws.key, output: ws.key.output === "o1" ? "o2" : "o1" };
                    const [step, back]: [Command, Command] =
                        kind === "moveTo"
                            ? [{ kind, from: ws.key, to: other, side: OPPOSITE[dir] }, { kind, from: other, to: ws.key, side: dir }]
                            : [{ kind, ws: ws.key, dir }, { kind, ws: ws.key, dir: OPPOSITE[dir] }];
                    if (engine.apply([step]).size === 0) return;
                    expect(exact(engine.state)).not.toBe(was);
                    if (kind === "move") expect(engine.moveTarget(k, OPPOSITE[dir])).toEqual({ kind: "tree" });
                    engine.apply([back]);
                    expect(checkInvariants(engine.state)).toEqual([]);
                    expect(exact(engine.state)).toBe(was);
                });
            }),
            { numRuns: 300 },
        );
    });
});

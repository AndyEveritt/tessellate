// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from "vitest";
import type { Command } from "./commands.js";
import { checkInvariants, wsKey } from "./index.js";
import { canon, scenario } from "./notation.testing.js";
import { checkRemoval } from "./postconditions.testing.js";
import type { ParkReason } from "./types.js";

const park = (win: string, reason: ParkReason = "minimised"): Command => ({ kind: "park", win, reason });
const unpark = (win: string, reason: ParkReason = "minimised"): Command => ({ kind: "unpark", win, reason });
const close = (win: string): Command => ({ kind: "remove", win });

// docs/cosmic-tiling-rules.md §9 has no numbered cases; these are its rules as
// [id, before, park, while parked, after parking and those, after unpark].
const cases: [string, string, string, Command[], string, string][] = [
    // The parent still exists, with one child fewer than the recorded weights: back in place, weights restored.
    ["K1", "row[a:0.2, b:0.3, c:0.5]", "b", [], "row[a:0.286, c:0.714]", "row[a:0.2, b:0.3, c:0.5]"],
    // The parent would collapse: the sibling is recorded and wrapped again.
    ["K2", "row[x:0.4, column[a:0.3, b:0.7]:0.6]", "a", [], "row[x:0.4, b:0.6]", "row[x:0.4, column[a:0.3, b:0.7]:0.6]"],
    ["K3", "row[a:0.3, b:0.7]", "a", [], "b", "row[a:0.3, b:0.7]"],
    ["K4", "a", "a", [], "(empty)", "a"],
    // The parent changed: an equal share at min(index, children).
    ["K5", "row[a, b, c, d]", "b", [close("d")], "row[a, c]", "row[a, b, c]"],
    ["K6", "row[a*:0.2, b:0.3, c:0.5]", "b", [{ kind: "rotate", ws: { activity: "a", output: "o", desktop: "1" }, dir: "clockwise" }], "column[a:0.286, c:0.714]", "column[a:0.19, b:0.333, c:0.476]"],
    ["K7", "row[a, b, c, d]", "d", [close("c")], "row[a, b]", "row[a, b, d]"],
    // The sibling moved: it is wrapped where it is now.
    ["K8", "row[x, column[a, b*]]", "a", [{ kind: "add", ws: { activity: "a", output: "o", desktop: "1" }, win: "n" }], "row[x, column[b, n]]", "row[x, column[column[a, b], n]]"],
    // Parent and sibling gone: placed like a new window, next to the last focused one.
    ["K9", "row[x*, column[a, b]]", "a", [close("b")], "x", "row[x, a]"],
    // Stack members leave their stack and go back into it as the active member (X7-X9 for leaving).
    ["K10", "row[stack[a, +b, c], x]", "b", [], "row[stack[a, +c], x]", "row[stack[a, +b, c], x]"],
    ["K11", "row[stack[a, +b, c], x]", "c", [close("a")], "row[stack[+b], x]", "row[stack[b, +c], x]"],
    ["K12", "row[stack[+a], x:0.7]", "a", [], "x", "row[stack[+a]:0.3, x:0.7]"],
    ["K13", "row[stack[a, +b], x*]", "b", [close("a")], "x", "row[x, b]"],
];

describe("parking (rules doc §9)", () => {
    it.each(cases)("%s: %s, park %s", (_id, before, win, meanwhile, parked, after) => {
        const { engine, key, ws, tree } = scenario(before);
        const snapshot = structuredClone(engine.state);
        expect(engine.apply([park(win)])).toEqual(new Set([wsKey(key)]));
        expect(checkRemoval(snapshot, engine.state, win)).toEqual([]);
        engine.apply(meanwhile);
        expect(tree()).toBe(canon(parked));
        expect([...ws.parked.keys()]).toEqual([win]);
        expect(checkInvariants(engine.state)).toEqual([]);
        expect(engine.apply([unpark(win)])).toEqual(new Set([wsKey(key)]));
        expect(tree()).toBe(canon(after));
        expect(ws.parked.size).toBe(0);
        expect(checkInvariants(engine.state)).toEqual([]);
    });

    it("restores once every reason has ended (maximised, then minimised)", () => {
        const { engine, tree } = scenario("row[a:0.3, b:0.7]");
        expect(engine.apply([park("a", "maximised")]).size).toBe(1);
        expect(engine.apply([park("a", "minimised"), park("a", "minimised")]).size).toBe(0);
        expect(engine.apply([unpark("a", "minimised"), unpark("a", "fullscreen")]).size).toBe(0);
        expect(tree()).toBe("b");
        expect(engine.apply([unpark("a", "maximised")]).size).toBe(1);
        expect(tree()).toBe(canon("row[a:0.3, b:0.7]"));
    });

    it("ignores floating, unknown and unparked windows", () => {
        const { engine, ws, tree } = scenario("row[a, b]", { floating: ["f"] });
        expect(engine.apply([park("f"), park("unknown"), unpark("a"), unpark("unknown")]).size).toBe(0);
        expect([tree(), ws.parked.size, [...ws.floating]]).toEqual([canon("row[a, b]"), 0, ["f"]]);
    });

    it("closing a parked window forgets it, with no layout change", () => {
        const { engine, ws } = scenario("row[a, b]");
        engine.apply([park("a", "fullscreen")]);
        expect(engine.apply([close("a"), unpark("a", "fullscreen")]).size).toBe(0);
        expect([ws.parked.size, engine.state.windows.has("a")]).toEqual([0, false]);
        expect(checkInvariants(engine.state)).toEqual([]);
    });

    it("parks on every activity the window is on, and a repeated add leaves it parked", () => {
        const { engine, key, ws } = scenario("row[a, b]");
        const other = { ...key, activity: "other" };
        engine.apply([{ kind: "add", ws: other, win: "a" }]);
        expect(engine.apply([park("a"), { kind: "add", ws: key, win: "a" }])).toEqual(new Set([wsKey(key), wsKey(other)]));
        expect([ws.parked.has("a"), engine.layout(other)]).toEqual([true, null]);
        expect(checkInvariants(engine.state)).toEqual([]);
        expect(engine.apply([unpark("a")])).toEqual(new Set([wsKey(key), wsKey(other)]));
    });

    it("keeps a window parked when it moves to another workspace, and restores it there as a new window", () => {
        const { engine, key, ws, tree } = scenario("row[stack[a, +b], x*]");
        const desk2 = { ...key, desktop: "2" };
        engine.apply([{ kind: "add", ws: desk2, win: "y" }, { kind: "focus", win: "y" }, park("b", "maximised"), park("b", "minimised")]);
        expect(engine.apply([{ kind: "add", ws: desk2, win: "b", maximised: true }]).size).toBe(0);
        const there = engine.state.workspaces.get(wsKey(desk2));
        expect(there?.parked.get("b")).toEqual({ parent: null, index: 0, axis: "row", weights: [], reasons: ["maximised", "minimised"] });
        expect([tree(), ws.parked.size, engine.layout(desk2)]).toEqual([canon("row[stack[+a], x]"), 0, { kind: "slot", id: expect.any(String), windows: ["y"], visible: "y", header: false }]);
        expect(checkInvariants(engine.state)).toEqual([]);
        expect(engine.apply([unpark("b", "minimised")]).size).toBe(0);
        expect(engine.apply([unpark("b", "maximised")])).toEqual(new Set([wsKey(desk2)]));
        expect(engine.layout(desk2)).toMatchObject({ kind: "split", axis: "row", children: [{ windows: ["y"] }, { windows: ["b"] }] });
        expect(checkInvariants(engine.state)).toEqual([]);
    });

    it("unparks a parked window that moves to another workspace floating", () => {
        const { engine, key, ws } = scenario("row[a, b]");
        const desk2 = { ...key, desktop: "2" };
        engine.apply([park("b", "maximised")]);
        expect(engine.apply([{ kind: "add", ws: desk2, win: "b", floating: true }]).size).toBe(0);
        const there = engine.state.workspaces.get(wsKey(desk2));
        expect([ws.parked.size, there?.parked.size, [...(there?.floating ?? [])]]).toEqual([0, 0, ["b"]]);
        expect(engine.apply([unpark("b", "maximised")]).size).toBe(0);
        expect(checkInvariants(engine.state)).toEqual([]);
    });

    it("keeps a parked window in focus history, so commands don't act behind it", () => {
        const { engine, key, ws, tree } = scenario("row[a, b*]");
        expect(engine.apply([park("b", "maximised"), { kind: "rotate", ws: key, dir: "clockwise" }]).size).toBe(1);
        expect([tree(), ws.focusHistory]).toEqual(["a", ["b"]]);
    });

    it("keeps the selection valid when a selected or focused window parks", () => {
        // The root is selected from c; parking c rebuilds the path down to the first child.
        const s = scenario("row[a, column[b, c*]]");
        s.engine.apply([{ kind: "selectOut", ws: s.key }, { kind: "selectOut", ws: s.key }, park("c")]);
        expect(s.marked()).toBe(canon("row[a, b]") + "*");
        expect(checkInvariants(s.engine.state)).toEqual([]);
        // The selected group collapses: no selection.
        const t = scenario("row[a, column[b, c*]]");
        t.engine.apply([{ kind: "selectOut", ws: t.key }, park("c")]);
        expect(t.engine.state.selection).toBeNull();
        expect(checkInvariants(t.engine.state)).toEqual([]);
    });
});

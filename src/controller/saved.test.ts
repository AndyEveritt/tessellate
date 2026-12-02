// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from "vitest";
import type { WinRef } from "../engine/index.js";
import { scenario, showTree } from "../engine/notation.testing.js";
import { match, parseState, serialise, snapshot, STATE_VERSION, type SavedNode, type SavedState } from "./saved.js";

/** Window a1, a2 … are app "a"; b1 app "b"; and so on. "x…" windows have no app id. */
const appOf = (win: WinRef) => (win.startsWith("x") ? null : win.replace(/\d+$/, ""));

const KEY = { activity: "act", output: "DP-1", desktop: "d1" };

describe("the saved state's format", () => {
    it("reads back what it writes, entries in a stable order", () => {
        const layout: SavedNode = { axis: "row", weights: [0.7, 0.3], children: [{ app: "a" }, { stack: ["b", "c"], active: 1 }] };
        const state: SavedState = {
            version: STATE_VERSION,
            workspaces: [{ ...KEY, desktop: "d2", monocle: true }, { ...KEY, tiling: false, layout }],
        };
        const text = serialise(state);
        expect(parseState(text)).toEqual({ state: { ...state, workspaces: [state.workspaces[1], state.workspaces[0]] }, problem: null });
        expect(serialise(parseState(text).state)).toBe(text);
    });

    it("reads a missing, damaged or unknown file as nothing saved, saying why, and never throws", () => {
        const none = { version: STATE_VERSION, workspaces: [] };
        for (const raw of [null, undefined, ""]) expect(parseState(raw)).toEqual({ state: none, problem: null });
        // What KWIN-NOTES.md 141 shows Settings reads from damaged files: a cut-off string, a list.
        expect(parseState('{"version":1,"worksp')).toEqual({ state: none, problem: "not JSON" });
        expect(parseState(["a", "b"])).toEqual({ state: none, problem: "not a string" });
        expect(parseState('{"version":2,"workspaces":[]}')).toEqual({ state: none, problem: "version 2, not 1" });
        expect(parseState("[1]").problem).toBe("version missing, not 1");
        expect(parseState('{"version":1}')).toEqual({ state: none, problem: null });
    });

    it("drops each entry or layout that isn't well formed, keeping the rest", () => {
        const good = { ...KEY, tiling: false };
        const bad = [
            null, 3, { ...KEY, output: 1 }, { activity: "a", output: "o" },
            // Nothing to keep: no flag and no layout.
            { ...KEY, tiling: true, monocle: false },
            { ...KEY, layout: { axis: "row", weights: [1], children: [{ app: "a" }] } },
            { ...KEY, layout: { axis: "diagonal", weights: [0.5, 0.5], children: [{ app: "a" }, { app: "b" }] } },
            { ...KEY, layout: { axis: "row", weights: [0.5, -1], children: [{ app: "a" }, { app: "b" }] } },
            { ...KEY, layout: { axis: "row", weights: [0.5, 0.5], children: [{ app: "" }, { app: "b" }] } },
            { ...KEY, layout: { stack: [] } },
        ];
        const { state, problem } = parseState(JSON.stringify({ version: 1, workspaces: [good, ...bad] }));
        expect(state.workspaces).toEqual([good]);
        expect(problem).toBe("some entries dropped");
        // A bad layout beside a flag keeps the flag; a bad active tab is the first.
        const kept = parseState(JSON.stringify({ version: 1, workspaces: [{ ...KEY, monocle: true, layout: { app: 7 } }, { ...KEY, desktop: "d2", layout: { stack: ["a"], active: 4 } }] }));
        expect(kept.state.workspaces).toEqual([{ ...KEY, monocle: true }, { ...KEY, desktop: "d2", layout: { stack: ["a"], active: 0 } }]);
    });

    it("reads a tree too deep to be a layout as damage", () => {
        let deep: unknown = { app: "a" };
        for (let i = 0; i < 40; i++) deep = { axis: "row", weights: [0.5, 0.5], children: [deep, { app: "b" }] };
        expect(parseState(JSON.stringify({ version: 1, workspaces: [{ ...KEY, layout: deep }] })).state.workspaces).toEqual([]);
    });
});

describe("snapshot (a tree to save)", () => {
    it("is the tree's shape with each window as its app id", () => {
        const { ws } = scenario("row[a1:0.6, column[stack[b1, +a2], c1]:0.4]");
        expect(snapshot(ws.root, appOf)).toEqual({
            axis: "row", weights: [0.6, 0.4],
            children: [{ app: "a" }, { axis: "column", weights: [0.5, 0.5], children: [{ stack: ["b", "a"], active: 1 }, { app: "c" }] }],
        });
    });

    it("is nothing for no tree, a lone window, or a window with no app id; a lone stack is kept", () => {
        expect(snapshot(scenario("(empty)").ws.root, appOf)).toBeNull();
        expect(snapshot(scenario("a1").ws.root, appOf)).toBeNull();
        expect(snapshot(scenario("row[a1, x1]").ws.root, appOf)).toBeNull();
        expect(snapshot(scenario("stack[a1, +b1]").ws.root, appOf)).toEqual({ stack: ["a", "b"], active: 1 });
    });
});

describe("match (the saved tree's apps back again)", () => {
    const saved = snapshot(scenario("row[a1:0.7, column[stack[b1, +a2], a3]:0.3]").ws.root, appOf) as SavedNode;

    it("matches the same apps, as many windows of each, whatever their order and ids, filling app places in tree order", () => {
        const { engine, key, ws } = scenario("row[a7, column[b9, a5], a6]");
        const m = match(saved, ws.root, appOf);
        expect(m.kind).toBe("match");
        if (m.kind !== "match") return;
        engine.apply([{ kind: "restoreLayout", ws: key, layout: m.layout }]);
        expect(showTree(ws.root)).toBe("row[a7:0.7, column[stack[b9, +a5], a6]:0.3]");
    });

    it("is partial while windows are still to come, and a mismatch once one doesn't fit", () => {
        expect(match(saved, null, appOf).kind).toBe("partial");
        expect(match(saved, scenario("row[a1, b1]").ws.root, appOf).kind).toBe("partial");
        expect(match(saved, scenario("row[a1, c1]").ws.root, appOf).kind).toBe("mismatch");
        expect(match(saved, scenario("row[b1, b2]").ws.root, appOf).kind).toBe("mismatch");
        expect(match(saved, scenario("row[a1, a2, a3, a4]").ws.root, appOf).kind).toBe("mismatch");
        expect(match(saved, scenario("row[a1, x1]").ws.root, appOf).kind).toBe("mismatch");
    });

    it("round-trips: a tree saved and matched by its own windows comes back the same", () => {
        const text = "row[column[a1:0.2, stack[+b1, c1]:0.8]:0.35, a2:0.65]";
        const { engine, key, ws } = scenario(text);
        const before = showTree(ws.root);
        const m = match(snapshot(ws.root, appOf) as SavedNode, ws.root, appOf);
        if (m.kind !== "match") throw new Error(m.kind);
        engine.apply([{ kind: "restoreLayout", ws: key, layout: m.layout }]);
        expect(showTree(ws.root)).toBe(before);
    });
});

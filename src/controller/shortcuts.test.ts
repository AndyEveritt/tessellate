// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The shortcut table and the KWin direction rules it relies on.

import { describe, expect, it } from "vitest";
import { desktopInDirection, gridEdge, gridGrowth, gridShrink, outputInDirection } from "./directions.js";
import { SHORTCUTS } from "./shortcuts.js";

describe("SHORTCUTS", () => {
    it("has a unique, prefixed name and text for every action", () => {
        const names = SHORTCUTS.map((s) => s.name);
        expect(new Set(names).size).toBe(names.length);
        expect(SHORTCUTS.every((s) => s.name.startsWith("Tessellate ") && s.text.startsWith("Tessellate: "))).toBe(true);
        expect(SHORTCUTS.length).toBe(1 + 8 * 4 + 9);
    });

    it("binds only the keys no Plasma 6.8 default uses (docs/plasma-shortcuts.md), and leaves the colliding ones unbound", () => {
        const arrows = (mods: string) => ["Left", "Right", "Up", "Down"].map((k) => `${mods}+${k}`);
        const free = ["Meta+Y", "Meta+F", ...arrows("Meta+Ctrl+Alt"), ...arrows("Meta+Alt+Shift"), ...arrows("Meta+Ctrl+Alt+Shift"), ...arrows("Meta+Ctrl+Shift+Num"), "Meta+U", "Meta+Shift+U", "Meta+M", "Meta+/", "Meta+?", "Meta+S", "Meta+O", "Meta+Shift+O"];
        expect(SHORTCUTS.map((s) => s.key).filter((k) => k !== "").sort()).toEqual(free.sort());
        const unbound = SHORTCUTS.filter((s) => s.key === "").map((s) => s.action.kind);
        expect([...new Set(unbound)].sort()).toEqual(["focus", "move", "moveToDesktop", "switchDesktop"]);
    });

    it("gives the key preset's arrow keys (PLAN.md) to exactly the unbound actions: no HJKL", () => {
        const preset = Object.fromEntries(SHORTCUTS.filter((s) => s.preset).map((s) => [s.name, s.preset]));
        expect(preset).toEqual({
            "Tessellate Focus Left": "Meta+Left", "Tessellate Focus Right": "Meta+Right", "Tessellate Focus Up": "Meta+Up", "Tessellate Focus Down": "Meta+Down",
            "Tessellate Move Left": "Meta+Shift+Left", "Tessellate Move Right": "Meta+Shift+Right", "Tessellate Move Up": "Meta+Shift+Up", "Tessellate Move Down": "Meta+Shift+Down",
            "Tessellate Move to Desktop Left": "Meta+Ctrl+Shift+Left", "Tessellate Move to Desktop Right": "Meta+Ctrl+Shift+Right",
            "Tessellate Move to Desktop Up": "Meta+Ctrl+Shift+Up", "Tessellate Move to Desktop Down": "Meta+Ctrl+Shift+Down",
            "Tessellate Switch Desktop Left": "Meta+Ctrl+Left", "Tessellate Switch Desktop Right": "Meta+Ctrl+Right",
            "Tessellate Switch Desktop Up": "Meta+Ctrl+Up", "Tessellate Switch Desktop Down": "Meta+Ctrl+Down",
        });
        expect(SHORTCUTS.filter((s) => s.preset).every((s) => s.key === "")).toBe(true);
    });
});

describe("outputInDirection (KWin's findOutput)", () => {
    const o = (name: string, x: number, y: number, width = 100, height = 100) => ({ name, geometry: { x, y, width, height } });
    const [a, b, c, below] = [o("a", 0, 0), o("b", 100, 0), o("c", 200, 50), o("below", 0, 100, 300)];
    const all = [c, a, below, b];

    it("steps to the next output by centre among those sharing a band, and stops at the last", () => {
        expect([outputInDirection(all, a, "right")?.name, outputInDirection(all, b, "right")?.name, outputInDirection(all, c, "right")]).toEqual(["b", "c", null]);
        expect([outputInDirection(all, b, "left")?.name, outputInDirection(all, a, "left")]).toEqual(["a", null]);
        // below spans all three: up from it goes to the one whose centre is lowest, c.
        expect([outputInDirection(all, a, "down")?.name, outputInDirection(all, below, "up")?.name, outputInDirection(all, a, "up")]).toEqual(["below", "c", null]);
    });

    it("with wrap, goes round to the other end of the band, which can be the output itself", () => {
        expect([outputInDirection(all, c, "right", true)?.name, outputInDirection(all, a, "left", true)?.name, outputInDirection(all, a, "up", true)?.name]).toEqual(["a", "c", "below"]);
        const alone = o("alone", 0, 500);
        expect(outputInDirection([a, alone], alone, "left", true)?.name).toBe("alone");
    });
});

describe("desktopInDirection (KWin's VirtualDesktopManager::toLeft and the rest)", () => {
    const d = ["1", "2", "3", "4", "5"];

    it("walks Plasma's grid row by row, skipping the short last row's empty cells, wrapping only if asked", () => {
        expect([desktopInDirection(d, 3, "1", "right", false), desktopInDirection(d, 3, "1", "down", false), desktopInDirection(d, 3, "3", "right", false)]).toEqual(["2", "4", null]);
        expect([desktopInDirection(d, 3, "3", "right", true), desktopInDirection(d, 3, "1", "up", true)]).toEqual(["1", "4"]);
        // From 3, down is the empty cell under it: KWin keeps going, and wraps back to 3, so nowhere.
        expect([desktopInDirection(d, 3, "3", "down", false), desktopInDirection(d, 3, "3", "down", true)]).toEqual([null, null]);
        expect(desktopInDirection(["1"], 1, "1", "left", true)).toBe(null);
    });
});

describe("gridEdge (the column or row at an edge of Plasma's grid)", () => {
    it("gives the desktops of that column or row, a short last row's where it has any", () => {
        const edges = (count: number, width: number, height: number) => (["left", "right", "up", "down"] as const).map((dir) => gridEdge(count, { width, height }, dir));
        expect(edges(6, 3, 2)).toEqual([[0, 3], [2, 5], [0, 1, 2], [3, 4, 5]]);
        expect(edges(5, 3, 2)).toEqual([[0, 3], [2], [0, 1, 2], [3, 4]]);
        expect(edges(1, 1, 1)).toEqual([[0], [0], [0], [0]]);
    });
});

describe("gridGrowth (dynamic desktops: a new column or row of Plasma's grid)", () => {
    /** The grid after the growth: the old desktops (letters) where they were, the new ones as "+", row by row. */
    const grown = (rows: string[], dir: "left" | "right" | "up" | "down"): string[] | null => {
        const old = rows.join("").split("");
        const g = gridGrowth(old.length, { width: rows[0]!.length, height: rows.length }, dir, 25);
        if (!g) return null;
        const list = old.slice();
        for (const at of g.positions) list.splice(at, 0, "+");
        const width = list.length / g.rows;
        return Array.from({ length: g.rows }, (_, r) => list.slice(r * width, (r + 1) * width).join(""));
    };

    it("adds a desktop at the end or start of each row, or a whole row at the bottom or top, every desktop keeping its place", () => {
        expect(grown(["abc"], "right")).toEqual(["abc+"]);
        expect(grown(["abcd"], "down")).toEqual(["abcd", "++++"]);
        expect(grown(["abc", "def"], "right")).toEqual(["abc+", "def+"]);
        expect(grown(["abc", "def"], "left")).toEqual(["+abc", "+def"]);
        expect(grown(["abc", "def"], "up")).toEqual(["+++", "abc", "def"]);
        expect(grown(["a"], "down")).toEqual(["a", "+"]);
        expect(grown(["a"], "left")).toEqual(["+a"]);
        expect(gridGrowth(6, { width: 3, height: 2 }, "right", 25)).toEqual({ positions: [3, 7], rows: 2 });
    });

    it("adds nothing to a grid that isn't full, or past the most desktops KWin has", () => {
        expect(gridGrowth(5, { width: 3, height: 2 }, "right", 25)).toBe(null);
        // KWin's rows can outnumber the rows its desktops fill: 4 desktops in 3 rows are 2 wide, the third row empty.
        expect(gridGrowth(4, { width: 2, height: 3 }, "down", 25)).toBe(null);
        expect([gridGrowth(24, { width: 12, height: 2 }, "right", 25), gridGrowth(24, { width: 24, height: 1 }, "right", 25)]).toEqual([null, { positions: [24], rows: 1 }]);
    });
});

describe("gridShrink (dynamic desktops: empty columns and rows at the grid's edges)", () => {
    /** The grid left ("a b / c d"), from rows of desktops where "." marks a removable one. */
    const shrunk = (rows: string[]): string | null => {
        const cells = rows.join(" ").split(" ");
        const g = gridShrink(cells.map((c) => c.startsWith(".")), { width: rows[0]!.split(" ").length, height: rows.length });
        if (!g) return null;
        const left = cells.filter((_, i) => g.positions.indexOf(i) < 0);
        const width = left.length / g.rows;
        return Array.from({ length: g.rows }, (_, r) => left.slice(r * width, (r + 1) * width).join(" ")).join(" / ");
    };

    it("removes the edge columns and rows whose desktops are all removable, again until none is", () => {
        // The maintainer's example: D and H empty, then the whole second row.
        expect(shrunk(["A B C .D", "E F G* .H"])).toBe("A B C / E F G*");
        expect(shrunk(["A B C*", ".E .F .G"])).toBe("A B C*");
        expect(shrunk([".a b c", ".d e f"])).toBe("b c / e f");
        expect(shrunk([".a .b", "c d"])).toBe("c d");
        // A column, then the row that was left removable once it went.
        expect(shrunk(["a .b", ".c .d"])).toBe("a");
        expect(gridShrink([false, false, true, false, true, false], { width: 3, height: 2 })).toEqual(null);
        expect(gridShrink([false, false, true, false, false, true], { width: 3, height: 2 })).toEqual({ positions: [2, 5], rows: 2 });
    });

    it("never removes the last column or row, nor anything from a grid that isn't full", () => {
        expect(shrunk([".a"])).toBe(null);
        expect(shrunk([".a .b .c"])).toBe(".a");
        expect(shrunk([".a", ".b"])).toBe(".a");
        expect(gridShrink([true, true, true], { width: 2, height: 2 })).toBe(null);
    });
});

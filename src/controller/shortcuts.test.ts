// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The shortcut table and the KWin direction rules it relies on.

import { describe, expect, it } from "vitest";
import { outputInDirection } from "./directions.js";
import { SHORTCUTS } from "./shortcuts.js";

describe("SHORTCUTS", () => {
    it("has a unique, prefixed name and text for every action", () => {
        const names = SHORTCUTS.map((s) => s.name);
        expect(new Set(names).size).toBe(names.length);
        expect(SHORTCUTS.every((s) => s.name.startsWith("Tessellate ") && s.text.startsWith("Tessellate: "))).toBe(true);
        expect(SHORTCUTS.length).toBe(1 + 5 * 4 + 8);
    });

    it("binds only the keys no Plasma 6.8 default uses (docs/plasma-shortcuts.md), and leaves the colliding ones unbound", () => {
        const arrows = (mods: string) => ["Left", "Right", "Up", "Down"].map((k) => `${mods}+${k}`);
        const free = ["Meta+Y", ...arrows("Meta+Ctrl+Alt"), ...arrows("Meta+Alt+Shift"), "Meta+U", "Meta+Shift+U", "Meta+M", "Meta+/", "Meta+?", "Meta+S", "Meta+O"];
        expect(SHORTCUTS.map((s) => s.key).filter((k) => k !== "").sort()).toEqual(free.sort());
        const unbound = SHORTCUTS.filter((s) => s.key === "").map((s) => s.action.kind);
        expect([...new Set(unbound)].sort()).toEqual(["float", "focus", "move", "moveToDesktop"]);
    });
});

describe("outputInDirection (KWin's findOutput, no wrap)", () => {
    const o = (name: string, x: number, y: number, width = 100, height = 100) => ({ name, geometry: { x, y, width, height } });
    const [a, b, c, below] = [o("a", 0, 0), o("b", 100, 0), o("c", 200, 50), o("below", 0, 100, 300)];
    const all = [c, a, below, b];

    it("steps to the next output by centre among those sharing a band, and stops at the last", () => {
        expect([outputInDirection(all, a, "right")?.name, outputInDirection(all, b, "right")?.name, outputInDirection(all, c, "right")]).toEqual(["b", "c", null]);
        expect([outputInDirection(all, b, "left")?.name, outputInDirection(all, a, "left")]).toEqual(["a", null]);
        // below spans all three: up from it goes to the one whose centre is lowest, c.
        expect([outputInDirection(all, a, "down")?.name, outputInDirection(all, below, "up")?.name, outputInDirection(all, a, "up")]).toEqual(["below", "c", null]);
    });
});

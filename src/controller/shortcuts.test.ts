// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The shortcut table and the KWin direction rules it relies on.

import { describe, expect, it } from "vitest";
import { desktopInDirection, outputInDirection } from "./directions.js";
import { SHORTCUTS } from "./shortcuts.js";

describe("SHORTCUTS", () => {
    it("has a unique, prefixed name and text for every action", () => {
        const names = SHORTCUTS.map((s) => s.name);
        expect(new Set(names).size).toBe(names.length);
        expect(SHORTCUTS.every((s) => s.name.startsWith("Tessellate ") && s.text.startsWith("Tessellate: "))).toBe(true);
        expect(SHORTCUTS.length).toBe(1 + 6 * 4 + 8);
    });

    it("binds only the keys no Plasma 6.8 default uses (docs/plasma-shortcuts.md), and leaves the colliding ones unbound", () => {
        const arrows = (mods: string) => ["Left", "Right", "Up", "Down"].map((k) => `${mods}+${k}`);
        const free = ["Meta+Y", ...arrows("Meta+Ctrl+Alt"), ...arrows("Meta+Alt+Shift"), ...arrows("Meta+Ctrl+Alt+Shift"), "Meta+U", "Meta+Shift+U", "Meta+M", "Meta+/", "Meta+?", "Meta+S", "Meta+O"];
        expect(SHORTCUTS.map((s) => s.key).filter((k) => k !== "").sort()).toEqual(free.sort());
        const unbound = SHORTCUTS.filter((s) => s.key === "").map((s) => s.action.kind);
        expect([...new Set(unbound)].sort()).toEqual(["float", "focus", "move", "moveToDesktop"]);
    });

    it("gives the COSMIC preset's keys (PLAN.md) to exactly the unbound actions: no HJKL", () => {
        const preset = Object.fromEntries(SHORTCUTS.filter((s) => s.preset).map((s) => [s.name, s.preset]));
        expect(preset).toEqual({
            "Tessellate Focus Left": "Meta+Left", "Tessellate Focus Right": "Meta+Right", "Tessellate Focus Up": "Meta+Up", "Tessellate Focus Down": "Meta+Down",
            "Tessellate Move Left": "Meta+Shift+Left", "Tessellate Move Right": "Meta+Shift+Right", "Tessellate Move Up": "Meta+Shift+Up", "Tessellate Move Down": "Meta+Shift+Down",
            "Tessellate Move to Desktop Left": "Meta+Ctrl+Shift+Left", "Tessellate Move to Desktop Right": "Meta+Ctrl+Shift+Right",
            "Tessellate Move to Desktop Up": "Meta+Ctrl+Shift+Up", "Tessellate Move to Desktop Down": "Meta+Ctrl+Shift+Down",
            "Tessellate Toggle Float": "Meta+G",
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

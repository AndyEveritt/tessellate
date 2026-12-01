// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The shortcut table.

import { describe, expect, it } from "vitest";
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

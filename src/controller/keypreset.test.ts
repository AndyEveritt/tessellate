// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The key preset's plans and record (keypreset.ts), on KGlobalAccel maps
// like Plasma 6.8's (docs/plasma-shortcuts.md).

import { describe, expect, it } from "vitest";
import { keyCode, planApply, PRESET, sequencesFrom, steps, type ActionId, type Binding, type Sequence } from "./keypreset.js";

const k = (text: string): Sequence => [keyCode(text)];
const id = (component: string, action: string): ActionId => ({ component, action, componentName: component.toUpperCase(), actionName: `${action}!` });
const bind = (component: string, action: string, ...keys: (string | Sequence)[]): Binding =>
    ({ id: id(component, action), keys: keys.map((x) => (typeof x === "string" ? k(x) : x)), context: "default" });

/** Plasma 6.8's actions on the preset's keys, and Tessellate's preset actions unbound. */
function plasma(): Binding[] {
    return [
        bind("kwin", "Window Quick Tile Left", "Meta+Left"), bind("kwin", "Window Quick Tile Right", "Meta+Right"),
        bind("kwin", "Window Quick Tile Top", "Meta+Up"), bind("kwin", "Window Quick Tile Bottom", "Meta+Down"),
        bind("kwin", "Window to Previous Screen", "Meta+Shift+Left"), bind("kwin", "Window to Next Screen", "Meta+Shift+Right"),
        bind("kwin", "Window One Desktop to the Left", "Meta+Ctrl+Shift+Left"), bind("kwin", "Window One Desktop to the Right", "Meta+Ctrl+Shift+Right"),
        bind("kwin", "Window One Desktop Up", "Meta+Ctrl+Shift+Up"), bind("kwin", "Window One Desktop Down", "Meta+Ctrl+Shift+Down"),
        bind("kwin", "Grid View", "Meta+G"),
        ...PRESET.map((p) => bind("kwin", p.action)),
    ];
}

/** KGlobalAccel after the changes: each changed action's keys replaced. */
function after(bindings: readonly Binding[], changes: readonly { id: ActionId; after: readonly Sequence[] }[]): Binding[] {
    return bindings.map((b) => ({ ...b, keys: changes.find((c) => c.id.action === b.id.action && c.id.component === b.id.component)?.after ?? b.keys }));
}

const keysOf = (bindings: readonly Binding[], action: string) => bindings.find((b) => b.id.action === action)!.keys;

describe("keyCode", () => {
    it("gives Qt's codes, as KGlobalAccel has them", () => {
        expect(keyCode("Meta+Left")).toBe(0x10000000 | 0x01000012);
        expect(keyCode("Meta+Ctrl+Shift+Down")).toBe(0x10000000 | 0x04000000 | 0x02000000 | 0x01000015);
        expect(keyCode("Meta+G")).toBe(0x10000047);
        expect(() => keyCode("Meta+Hyper+G")).toThrow();
        expect(() => keyCode("Meta+F13")).toThrow();
    });
});

describe("sequencesFrom", () => {
    it("drops the padding and empty sequences, and refuses anything else", () => {
        expect(sequencesFrom([[0x10000047, 0, 0, 0], [0x10000041, 0x4b, 0, 0], [0, 0, 0, 0]])).toEqual([[0x10000047], [0x10000041, 0x4b]]);
        expect(sequencesFrom([])).toEqual([]);
        expect(sequencesFrom([["Meta+G"]])).toBeNull();
        expect(sequencesFrom("x")).toBeNull();
    });
});

describe("planApply", () => {
    it("takes exactly the preset's keys from Plasma's actions and gives them to Tessellate's, nothing else", () => {
        const map = [...plasma(), bind("kwin", "Overview", "Meta+W"), bind("kwin", "Switch One Desktop to the Left", "Meta+Ctrl+Left")];
        const plan = planApply(map);
        expect(plan.changes).toHaveLength(11 + 13);
        expect(plan.takings.every((t) => t.blocked === null)).toBe(true);
        const next = after(map, plan.changes);
        for (const p of PRESET) expect(keysOf(next, p.action)).toEqual([[p.key]]);
        for (const a of ["Window Quick Tile Left", "Window to Next Screen", "Window One Desktop Up", "Grid View"]) expect(keysOf(next, a)).toEqual([]);
        expect(keysOf(next, "Overview")).toEqual([k("Meta+W")]);
        expect(plan.takings.find((t) => t.key.keyText === "Meta+G")!.from.map((f) => f.action)).toEqual(["Grid View"]);
        expect(plan.takings.find((t) => t.key.keyText === "Meta+Shift+Up")!.from).toEqual([]);
    });

    it("keeps a holder's other keys and Tessellate's own bindings, and takes a key from every holder", () => {
        const map = plasma().map((b) =>
            b.id.action === "Window Quick Tile Left" ? bind("kwin", b.id.action, "Meta+Left", "Ctrl+Alt+Left")
            : b.id.action === "Tessellate Focus Left" ? bind("kwin", b.id.action, "Meta+H")
            : b);
        map.push(bind("org.kde.app", "launch", "Meta+G"));
        const next = after(map, planApply(map).changes);
        expect(keysOf(next, "Window Quick Tile Left")).toEqual([k("Ctrl+Alt+Left")]);
        expect(keysOf(next, "Tessellate Focus Left")).toEqual([k("Meta+H"), k("Meta+Left")]);
        expect(keysOf(next, "launch")).toEqual([]);
    });

    it("is idempotent: applied again, it changes nothing", () => {
        const once = after(plasma(), planApply(plasma()).changes);
        const again = planApply(once);
        expect(again.changes).toEqual([]);
        expect(again.takings.every((t) => t.has && t.from.length === 0)).toBe(true);
    });

    it("leaves a key alone where a multi-key sequence or another context would be lost, or Tessellate isn't registered", () => {
        const map = plasma().map((b) =>
            b.id.action === "Grid View" ? bind("kwin", b.id.action, "Meta+G", [keyCode("Meta+K"), keyCode("G")])
            : b.id.action === "Window Quick Tile Top" ? { ...b, context: "other" }
            : b).filter((b) => b.id.action !== "Tessellate Move Down");
        const plan = planApply(map);
        const blocked = Object.fromEntries(plan.takings.filter((t) => t.blocked).map((t) => [t.key.keyText, t.blocked]));
        expect(blocked).toEqual({ "Meta+G": "sequence", "Meta+Up": "context", "Meta+Shift+Down": "unregistered" });
        const touched = plan.changes.map((c) => c.id.action);
        for (const a of ["Grid View", "Tessellate Toggle Float", "Window Quick Tile Top", "Tessellate Focus Up"]) expect(touched).not.toContain(a);
    });
});

describe("steps", () => {
    it("takes keys away first, then gives the new ones, as System Settings does", () => {
        const s = steps([
            { id: id("kwin", "Tessellate Focus Left"), before: [], after: [k("Meta+Left")] },
            { id: id("kwin", "Window Quick Tile Left"), before: [k("Meta+Left"), k("Ctrl+Left")], after: [k("Ctrl+Left")] },
            { id: id("kwin", "both"), before: [k("Meta+A")], after: [k("Meta+B")] },
        ]);
        expect(s.map((x) => [x.id.action, x.keys])).toEqual([
            ["Window Quick Tile Left", [k("Ctrl+Left")]], ["both", []],
            ["Tessellate Focus Left", [k("Meta+Left")]], ["both", [k("Meta+B")]],
        ]);
    });
});

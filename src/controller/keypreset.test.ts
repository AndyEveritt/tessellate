// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The key preset's plans and record (keypreset.ts), on KGlobalAccel maps
// like Plasma 6.8's (docs/plasma-shortcuts.md).

import { describe, expect, it } from "vitest";
import {
    keyCode, mergeRecord, planApply, planRestore, PRESET, recordFromText, recordKeys, recordToText, sequencesFrom, steps,
    type ActionId, type Binding, type Sequence,
} from "./keypreset.js";

const k = (text: string): Sequence => [keyCode(text)];
const id = (component: string, action: string): ActionId => ({ component, action, componentName: component.toUpperCase(), actionName: `${action}!` });
const bind = (component: string, action: string, ...keys: (string | Sequence)[]): Binding =>
    ({ id: id(component, action), keys: keys.map((x) => (typeof x === "string" ? k(x) : x)), context: "default" });

/** Plasma 6.8's actions on the preset's keys, Grid View on Meta+G (which the preset leaves alone), and Tessellate's preset actions unbound. */
function plasma(): Binding[] {
    return [
        bind("kwin", "Window Quick Tile Left", "Meta+Left"), bind("kwin", "Window Quick Tile Right", "Meta+Right"),
        bind("kwin", "Window Quick Tile Top", "Meta+Up"), bind("kwin", "Window Quick Tile Bottom", "Meta+Down"),
        bind("kwin", "Window to Previous Screen", "Meta+Shift+Left"), bind("kwin", "Window to Next Screen", "Meta+Shift+Right"),
        bind("kwin", "Window One Desktop to the Left", "Meta+Ctrl+Shift+Left"), bind("kwin", "Window One Desktop to the Right", "Meta+Ctrl+Shift+Right"),
        bind("kwin", "Window One Desktop Up", "Meta+Ctrl+Shift+Up"), bind("kwin", "Window One Desktop Down", "Meta+Ctrl+Shift+Down"),
        bind("kwin", "Switch One Desktop to the Left", "Meta+Ctrl+Left"), bind("kwin", "Switch One Desktop to the Right", "Meta+Ctrl+Right"),
        bind("kwin", "Switch One Desktop Up", "Meta+Ctrl+Up"), bind("kwin", "Switch One Desktop Down", "Meta+Ctrl+Down"),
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
        expect(sequencesFrom([[[0x10000047, 0, 0, 0]], [[0x10000041, 0x4b, 0, 0]], [[0, 0, 0, 0]]])).toEqual([[0x10000047], [0x10000041, 0x4b]]);
        expect(sequencesFrom([[0x10000047], [0x10000041, 0x4b]])).toEqual([[0x10000047], [0x10000041, 0x4b]]);
        expect(sequencesFrom([])).toEqual([]);
        expect(sequencesFrom([["Meta+G"]])).toBeNull();
        expect(sequencesFrom("x")).toBeNull();
    });
});

describe("planApply", () => {
    it("takes exactly the preset's arrow keys from Plasma's actions and gives them to Tessellate's, nothing else", () => {
        const map = [...plasma(), bind("kwin", "Overview", "Meta+W")];
        const plan = planApply(map);
        expect(plan.changes).toHaveLength(14 + 16);
        expect(plan.takings.every((t) => t.blocked === null)).toBe(true);
        const next = after(map, plan.changes);
        for (const p of PRESET) expect(keysOf(next, p.action)).toEqual([[p.key]]);
        for (const a of ["Window Quick Tile Left", "Window to Next Screen", "Window One Desktop Up", "Switch One Desktop to the Left"]) expect(keysOf(next, a)).toEqual([]);
        expect(keysOf(next, "Overview")).toEqual([k("Meta+W")]);
        expect(keysOf(next, "Grid View")).toEqual([k("Meta+G")]);
        expect(plan.changes.map((c) => c.id.action)).not.toContain("Grid View");
        expect(plan.takings.find((t) => t.key.keyText === "Meta+Shift+Left")!.from.map((f) => f.action)).toEqual(["Window to Previous Screen"]);
        expect(plan.takings.find((t) => t.key.keyText === "Meta+Shift+Up")!.from).toEqual([]);
    });

    it("keeps a holder's other keys and Tessellate's own bindings, and takes a key from every holder", () => {
        const map = plasma().map((b) =>
            b.id.action === "Window Quick Tile Left" ? bind("kwin", b.id.action, "Meta+Left", "Ctrl+Alt+Left")
            : b.id.action === "Tessellate Focus Left" ? bind("kwin", b.id.action, "Meta+H")
            : b);
        map.push(bind("org.kde.app", "launch", "Meta+Down", "Meta+Alt+J"));
        const next = after(map, planApply(map).changes);
        expect(keysOf(next, "Window Quick Tile Left")).toEqual([k("Ctrl+Alt+Left")]);
        expect(keysOf(next, "Window Quick Tile Bottom")).toEqual([]);
        expect(keysOf(next, "Tessellate Focus Left")).toEqual([k("Meta+H"), k("Meta+Left")]);
        expect(keysOf(next, "launch")).toEqual([k("Meta+Alt+J")]);
    });

    it("is idempotent: applied again, it changes nothing", () => {
        const once = after(plasma(), planApply(plasma()).changes);
        const again = planApply(once);
        expect(again.changes).toEqual([]);
        expect(again.takings.every((t) => t.has && t.from.length === 0)).toBe(true);
    });

    it("leaves a key alone where a multi-key sequence or another context would be lost, or Tessellate isn't registered", () => {
        const map = plasma().map((b) =>
            b.id.action === "Window to Next Screen" ? bind("kwin", b.id.action, "Meta+Shift+Right", [keyCode("Meta+K"), keyCode("G")])
            : b.id.action === "Window Quick Tile Top" ? { ...b, context: "other" }
            : b).filter((b) => b.id.action !== "Tessellate Move Down");
        const plan = planApply(map);
        const blocked = Object.fromEntries(plan.takings.filter((t) => t.blocked).map((t) => [t.key.keyText, t.blocked]));
        expect(blocked).toEqual({ "Meta+Shift+Right": "sequence", "Meta+Up": "context", "Meta+Shift+Down": "unregistered" });
        const touched = plan.changes.map((c) => c.id.action);
        for (const a of ["Window to Next Screen", "Tessellate Move Right", "Window Quick Tile Top", "Tessellate Focus Up"]) expect(touched).not.toContain(a);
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

describe("the record", () => {
    it("round-trips through text, and refuses anything that isn't one", () => {
        const record = mergeRecord(null, planApply(plasma()).changes, false);
        expect(recordFromText(recordToText(record))).toEqual(record);
        expect(recordFromText("")).toBeNull();
        expect(recordFromText('{"version":2,"complete":true,"changes":[]}')).toBeNull();
        expect(recordFromText('{"version":1,"complete":true,"changes":[{"id":{"component":"kwin","action":"x","componentName":"","actionName":""},"before":[["Meta+G"]],"after":[]}]}')).toBeNull();
    });

    it("keeps each action's first original when merged again", () => {
        const first = mergeRecord(null, [{ id: id("kwin", "Window Quick Tile Left"), before: [k("Meta+Left")], after: [] }], true);
        const merged = mergeRecord(first, [{ id: id("kwin", "Window Quick Tile Left"), before: [k("Meta+J")], after: [] }, { id: id("kwin", "x"), before: [], after: [k("Meta+X")] }], false);
        expect(merged.complete).toBe(false);
        expect(merged.changes.map((c) => [c.id.action, c.before])).toEqual([["Window Quick Tile Left", [k("Meta+Left")]], ["x", []]]);
        expect(recordKeys(merged)).toEqual([k("Meta+Left"), k("Meta+X")]);
    });
});

describe("planRestore", () => {
    const original = plasma();
    const plan = planApply(original);
    const record = mergeRecord(null, plan.changes, true);
    const applied = after(original, plan.changes);

    it("puts back every binding as it was", () => {
        const restore = planRestore(record, applied);
        expect(restore.skipped).toEqual([]);
        expect(after(applied, restore.changes)).toEqual(original);
        expect(planRestore(record, original).changes).toEqual([]);
    });

    it("restores a half-made apply exactly", () => {
        const half = after(original, plan.changes.slice(0, 7));
        expect(after(half, planRestore(mergeRecord(null, plan.changes, false), half).changes)).toEqual(original);
    });

    it("keeps what the user changed since, and doesn't give back a key another action has now", () => {
        const since = applied.map((b) =>
            b.id.action === "Window Quick Tile Left" ? bind("kwin", b.id.action, "Ctrl+Alt+Left")
            : b.id.action === "Tessellate Focus Right" ? bind("kwin", b.id.action, "Meta+Right", "Meta+L")
            : b);
        // The user gave Meta+Down to an app of theirs, taking it from Tessellate.
        since.push(bind("org.kde.app", "launch", "Meta+Down"));
        since[since.findIndex((b) => b.id.action === "Tessellate Focus Down")] = bind("kwin", "Tessellate Focus Down");
        const restore = planRestore(record, since);
        const next = after(since, restore.changes);
        expect(keysOf(next, "Window Quick Tile Left")).toEqual([k("Ctrl+Alt+Left"), k("Meta+Left")]);
        expect(keysOf(next, "Tessellate Focus Right")).toEqual([k("Meta+L")]);
        expect(keysOf(next, "Window Quick Tile Bottom")).toEqual([]);
        expect(keysOf(next, "launch")).toEqual([k("Meta+Down")]);
        expect(restore.skipped).toEqual([{ id: record.changes.find((c) => c.id.action === "Window Quick Tile Bottom")!.id, key: k("Meta+Down"), reason: "taken" }]);
    });

    it("skips an action that is gone or now has a multi-key sequence", () => {
        const since = applied
            .filter((b) => b.id.action !== "Window to Next Screen")
            .map((b) => (b.id.action === "Window Quick Tile Top" ? bind("kwin", b.id.action, [keyCode("Meta+K"), keyCode("U")]) : b));
        const restore = planRestore(record, since);
        expect(restore.skipped.map((s) => [s.id.action, s.reason])).toEqual([["Window Quick Tile Top", "sequence"], ["Window to Next Screen", "unregistered"]]);
        expect(restore.changes.map((c) => c.id.action)).not.toContain("Window Quick Tile Top");
    });
});

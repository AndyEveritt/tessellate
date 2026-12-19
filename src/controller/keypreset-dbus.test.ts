// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// KeyPreset (keypreset-dbus.ts) against a fake KGlobalAccel that answers on
// a later turn, as DBusCall does, and a fake state file.

import { describe, expect, it } from "vitest";
import { keyCode, PRESET, type ActionId, type Sequence } from "./keypreset.js";
import { ANSWERED_KEY, KeyPreset, RECORD_KEY, sequenceText, type GlobalAccel, type PresetResult, type StateStore } from "./keypreset-dbus.js";

interface Action { id: ActionId; keys: Sequence[]; context: string }

/** KGlobalAccel's registry, answering each call once flush() runs, each sequence a struct of four codes as DBusCall gives it. */
class FakeAccel implements GlobalAccel {
    readonly actions: Action[] = [];
    readonly events: string[] = [];
    private readonly queue: (() => void)[] = [];
    /** setKeys calls left before every later one fails; Infinity: none fail. */
    failAfter = Infinity;

    add(component: string, action: string, ...keys: string[]): this {
        this.actions.push({ id: { component, action, componentName: component, actionName: `${action}!` }, keys: keys.map((k) => [keyCode(k)]), context: "default" });
        return this;
    }

    keysOf(action: string): string[] {
        return this.actions.find((a) => a.id.action === action)!.keys.map(sequenceText).sort();
    }

    snapshot(): string {
        return JSON.stringify(this.actions.map((a) => [a.id.action, a.keys.map(sequenceText).sort()]));
    }

    actionsWithKey(key: number, reply: (infos: unknown[] | null) => void): void {
        this.queue.push(() => reply(this.actions.filter((a) => a.keys.some((s) => s.length === 1 && s[0] === key))
            .map((a) => [a.id.action, a.id.actionName, a.id.component, a.id.componentName, a.context, "Default Context", a.keys.map((s) => s[0]), []])));
    }

    keys(component: string, action: string, reply: (sequences: unknown[] | null) => void): void {
        this.queue.push(() => reply((this.actions.find((a) => a.id.component === component && a.id.action === action)?.keys ?? []).map((s) => [[...s, 0, 0, 0].slice(0, 4)])));
    }

    setKeys(id: ActionId, keys: number[], reply: (ok: boolean) => void): void {
        this.queue.push(() => {
            if (this.failAfter <= 0) return reply(false);
            this.failAfter--;
            this.events.push(`set ${id.action}`);
            const a = this.actions.find((x) => x.id.component === id.component && x.id.action === id.action);
            if (a) a.keys = keys.map((k) => [k]);
            reply(true);
        });
    }

    flush(): void {
        while (this.queue.length) this.queue.shift()!();
    }
}

class FakeStore implements StateStore {
    readonly values = new Map<string, string>();
    failWrites = false;
    constructor(private readonly events: string[]) {}
    read(key: string): string {
        return this.values.get(key) ?? "";
    }
    write(key: string, value: string): boolean {
        if (this.failWrites) return false;
        this.events.push(`write ${key}`);
        this.values.set(key, value);
        return true;
    }
    remove(key: string): boolean {
        this.values.delete(key);
        return true;
    }
}

function setup() {
    const accel = new FakeAccel()
        .add("kwin", "Window Quick Tile Left", "Meta+Left").add("kwin", "Window Quick Tile Right", "Meta+Right")
        .add("kwin", "Window Quick Tile Top", "Meta+Up").add("kwin", "Window Quick Tile Bottom", "Meta+Down")
        .add("kwin", "Window to Previous Screen", "Meta+Shift+Left").add("kwin", "Window to Next Screen", "Meta+Shift+Right")
        .add("kwin", "Window One Desktop to the Left", "Meta+Ctrl+Shift+Left").add("kwin", "Window One Desktop to the Right", "Meta+Ctrl+Shift+Right")
        .add("kwin", "Window One Desktop Up", "Meta+Ctrl+Shift+Up").add("kwin", "Window One Desktop Down", "Meta+Ctrl+Shift+Down")
        .add("kwin", "Switch One Desktop to the Left", "Meta+Ctrl+Left").add("kwin", "Switch One Desktop to the Right", "Meta+Ctrl+Right")
        .add("kwin", "Switch One Desktop Up", "Meta+Ctrl+Up").add("kwin", "Switch One Desktop Down", "Meta+Ctrl+Down")
        .add("kwin", "Grid View", "Meta+G").add("kwin", "Overview", "Meta+W");
    for (const p of PRESET) accel.add("kwin", p.action);
    const store = new FakeStore(accel.events);
    const logs: string[] = [];
    const preset = new KeyPreset(accel, store, (m) => logs.push(m));
    const run = (f: (done: (r: PresetResult) => void) => void): PresetResult => {
        let result: PresetResult | null = null;
        f((r) => {
            result = r;
        });
        accel.flush();
        expect(result).not.toBeNull();
        return result!;
    };
    return { accel, store, logs, preset, apply: () => run((d) => preset.apply(d)), restore: () => run((d) => preset.restore(d)) };
}

describe("KeyPreset", () => {
    it("applies: records first, then takes each preset key from Plasma for Tessellate, and marks the record complete", () => {
        const { accel, store, preset, apply } = setup();
        expect(apply()).toMatchObject({ kind: "applied", changed: 30 });
        expect(accel.events[0]).toBe(`write ${RECORD_KEY}`);
        expect(accel.events.at(-1)).toBe(`write ${RECORD_KEY}`);
        expect(accel.keysOf("Tessellate Focus Left")).toEqual(["Meta+Left"]);
        expect(accel.keysOf("Tessellate Move to Desktop Down")).toEqual(["Meta+Ctrl+Shift+Down"]);
        expect(accel.keysOf("Window One Desktop Down")).toEqual([]);
        expect(accel.keysOf("Grid View")).toEqual(["Meta+G"]);
        expect(accel.keysOf("Overview")).toEqual(["Meta+W"]);
        expect(JSON.parse(store.read(RECORD_KEY)).complete).toBe(true);
        expect(preset.applied).toBe(true);
    });

    it("applied again, changes nothing and keeps the originals", () => {
        const { accel, store, apply } = setup();
        apply();
        const record = store.read(RECORD_KEY);
        const events = accel.events.length;
        expect(apply()).toMatchObject({ kind: "applied", changed: 0 });
        expect(accel.events.slice(events).filter((e) => e.startsWith("set"))).toEqual([]);
        expect(store.read(RECORD_KEY)).toBe(record);
    });

    it("applied by a version whose preset had fewer keys, then again: takes only the new keys, keeps the originals, and Restore gives back all of them", () => {
        const { accel, store, apply, restore } = setup();
        accel.actions.find((a) => a.id.action === "Window Quick Tile Left")!.keys.push([keyCode("Ctrl+Alt+Left")]);
        const before = accel.snapshot();
        // 1.1's preset, without Switch Desktop's keys.
        new KeyPreset(accel, store, () => {}, PRESET.filter((p) => !p.action.startsWith("Tessellate Switch Desktop "))).apply(() => {});
        accel.flush();
        expect([accel.keysOf("Switch One Desktop Up"), accel.keysOf("Tessellate Switch Desktop Up")]).toEqual([["Meta+Ctrl+Up"], []]);
        const events = accel.events.length;
        expect(apply()).toMatchObject({ kind: "applied", changed: 8 });
        const set = accel.events.slice(events).filter((e) => e.startsWith("set"));
        expect(set).toHaveLength(8);
        expect(set.every((e) => e.includes("Switch"))).toBe(true);
        expect([accel.keysOf("Switch One Desktop Up"), accel.keysOf("Tessellate Switch Desktop Up"), accel.keysOf("Tessellate Focus Left")]).toEqual([[], ["Meta+Ctrl+Up"], ["Meta+Left"]]);
        expect(restore()).toMatchObject({ kind: "restored", changed: 30 });
        expect([accel.snapshot(), store.read(RECORD_KEY)]).toEqual([before, ""]);
    });

    it("writes no record when there is nothing to change", () => {
        const { accel, store, preset, apply } = setup();
        for (const p of PRESET) accel.actions.find((a) => a.id.action === p.action)!.keys = [[p.key]];
        for (const a of accel.actions) if (!a.id.action.startsWith("Tessellate ")) a.keys = [];
        expect(apply()).toMatchObject({ kind: "applied", changed: 0 });
        expect(store.values.has(RECORD_KEY)).toBe(false);
        expect(preset.applied).toBe(false);
    });

    it("restores exactly what the user had, a customised binding included, and removes the record", () => {
        const { accel, store, preset, apply, restore } = setup();
        accel.actions.find((a) => a.id.action === "Window Quick Tile Left")!.keys.push([keyCode("Ctrl+Alt+Left")]);
        const before = accel.snapshot();
        apply();
        expect(accel.keysOf("Window Quick Tile Left")).toEqual(["Ctrl+Alt+Left"]);
        expect(restore()).toMatchObject({ kind: "restored", changed: 30 });
        expect(accel.snapshot()).toBe(before);
        expect(store.read(RECORD_KEY)).toBe("");
        expect(preset.applied).toBe(false);
        expect(restore()).toEqual({ kind: "nothing" });
    });

    it("changes nothing if the record can't be saved", () => {
        const { accel, store, apply } = setup();
        const before = accel.snapshot();
        store.failWrites = true;
        expect(apply()).toMatchObject({ kind: "failed" });
        expect(accel.snapshot()).toBe(before);
    });

    it("interrupted, leaves an incomplete record that Restore undoes", () => {
        const { accel, store, apply, restore } = setup();
        const before = accel.snapshot();
        accel.failAfter = 9;
        expect(apply()).toMatchObject({ kind: "failed" });
        expect(accel.snapshot()).not.toBe(before);
        expect(JSON.parse(store.read(RECORD_KEY)).complete).toBe(false);
        accel.failAfter = Infinity;
        expect(restore()).toMatchObject({ kind: "restored" });
        expect(accel.snapshot()).toBe(before);
    });

    it("never acts on a record it can't read, nor while it is busy", () => {
        const { accel, store, preset, apply, restore } = setup();
        const before = accel.snapshot();
        store.values.set(RECORD_KEY, "{broken");
        expect(apply()).toMatchObject({ kind: "failed" });
        expect(restore()).toMatchObject({ kind: "failed" });
        expect(accel.snapshot()).toBe(before);
        expect(store.read(RECORD_KEY)).toBe("{broken");
        store.values.delete(RECORD_KEY);
        const results: string[] = [];
        preset.apply((r) => results.push(r.kind));
        preset.restore((r) => results.push(r.kind));
        accel.flush();
        expect(results).toEqual(["busy", "applied"]);
    });

    it("previews the plan without changing anything, and remembers the dialog's answer", () => {
        const { accel, preset } = setup();
        const before = accel.snapshot();
        let takings: string[] = [];
        preset.preview((plan) => {
            takings = plan!.takings.map((t) => `${t.key.keyText}: ${t.from.map((f) => f.actionName).join()}`);
        });
        accel.flush();
        expect(takings).toContain("Meta+Shift+Left: Window to Previous Screen!");
        expect(takings.some((t) => t.startsWith("Meta+G"))).toBe(false);
        expect(takings).toContain("Meta+Shift+Up: ");
        expect(accel.snapshot()).toBe(before);
        expect(preset.answered).toBe(false);
        preset.answer();
        expect(preset.answered).toBe(true);
        expect(preset.applied).toBe(false);
        expect(ANSWERED_KEY).not.toBe(RECORD_KEY);
    });
});

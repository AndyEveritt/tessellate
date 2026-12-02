// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later

import { describe, expect, it } from "vitest";
import { Guard } from "./guard.js";
import { DimInactive, dimsInactive, highlightFor, showsBorder, type Effects, type HighlightMode } from "./highlight.js";
import { DEFAULT_SETTINGS } from "./settings.js";
import { setup } from "./setup.testing.js";

/** KWin's effects as Effects.qml reaches them: replies wait until reply() is called, as D-Bus replies come later. */
class FakeEffects implements Effects {
    loaded = new Set<string>();
    /** kwinrc [Plugins] <id>Enabled. */
    enabled = new Set<string>();
    /** Whether loadEffect works (KWin refuses an effect it doesn't support). */
    supported = true;
    readonly calls: string[] = [];
    private readonly pending: (() => void)[] = [];

    isLoaded(id: string, reply: (loaded: boolean | null) => void): void {
        this.calls.push(`isLoaded ${id}`);
        const loaded = this.loaded.has(id);
        this.pending.push(() => reply(loaded));
    }

    load(id: string, reply: (loaded: boolean | null) => void): void {
        this.calls.push(`load ${id}`);
        const ok = this.supported && !this.loaded.has(id);
        if (ok) this.loaded.add(id);
        this.pending.push(() => reply(ok));
    }

    unload(id: string): void {
        this.calls.push(`unload ${id}`);
        this.loaded.delete(id);
    }

    enabledInSettings(id: string): boolean {
        return this.enabled.has(id);
    }

    /** Delivers the replies so far, and those they lead to. */
    reply(): void {
        while (this.pending.length > 0) this.pending.shift()!();
    }

    /** Delivers the oldest reply only. */
    replyOne(): void {
        this.pending.shift()?.();
    }

    /** Fails every reply so far (the D-Bus call failed). */
    fail(): void {
        this.pending.splice(0);
    }
}

function dim(effects = new FakeEffects()) {
    const log: string[] = [];
    return { effects, log, dim: new DimInactive(effects, new Guard((m) => log.push(m)), (m) => log.push(m)) };
}

describe("the highlight setting", () => {
    it("is Border, DimInactive, Both or Off in any case; anything else is Border", () => {
        expect(["Border", "DimInactive", "Both", "Off"].map(highlightFor)).toEqual(["Border", "DimInactive", "Both", "Off"]);
        expect(["diminactive", " off ", "BOTH"].map(highlightFor)).toEqual(["DimInactive", "Off", "Both"]);
        expect([undefined, "", "Dim", 3, null].map(highlightFor)).toEqual(["Border", "Border", "Border", "Border", "Border"]);
    });

    it("draws the border for Border and Both, dims for DimInactive and Both, neither for Off", () => {
        const modes = ["Border", "DimInactive", "Both", "Off"] as const;
        expect(modes.map(showsBorder)).toEqual([true, false, true, false]);
        expect(modes.map(dimsInactive)).toEqual([false, true, true, false]);
    });
});

describe("Dim Inactive", () => {
    it("is loaded when it wasn't, owned, and unloaded on stop", () => {
        const t = dim();
        t.dim.start();
        t.effects.reply();
        expect(t.effects.calls).toEqual(["isLoaded diminactive", "load diminactive"]);
        expect(t.dim.owned).toBe(true);
        t.dim.stop();
        expect(t.effects.loaded.has("diminactive")).toBe(false);
        expect(t.log).toEqual([]);
    });

    it("is left alone when it was loaded already: the user's", () => {
        const t = dim();
        t.effects.loaded.add("diminactive");
        t.dim.start();
        t.effects.reply();
        t.dim.stop();
        expect(t.effects.calls).toEqual(["isLoaded diminactive"]);
        expect(t.effects.loaded.has("diminactive")).toBe(true);
    });

    it("stays loaded when the user enables it in System Settings meanwhile", () => {
        const t = dim();
        t.dim.start();
        t.effects.reply();
        t.effects.enabled.add("diminactive");
        t.dim.stop();
        expect(t.effects.calls).not.toContain("unload diminactive");
        expect(t.effects.loaded.has("diminactive")).toBe(true);
    });

    it("stopped before KWin answers: nothing loaded, a late answer ignored; stopped while loading: unloaded", () => {
        const asking = dim();
        asking.dim.start();
        asking.dim.stop();
        asking.effects.reply();
        expect(asking.effects.calls).toEqual(["isLoaded diminactive"]);

        const loading = dim();
        loading.dim.start();
        // KWin answers that it isn't loaded and gets the load, whose reply hasn't come.
        loading.effects.replyOne();
        loading.dim.stop();
        loading.effects.reply();
        expect(loading.effects.calls).toEqual(["isLoaded diminactive", "load diminactive", "unload diminactive"]);
        expect(loading.effects.loaded.has("diminactive")).toBe(false);
        expect(loading.dim.owned).toBe(false);
    });

    it("logs and owns nothing when KWin can't load it or can't be asked", () => {
        const unsupported = dim();
        unsupported.effects.supported = false;
        unsupported.dim.start();
        unsupported.effects.reply();
        unsupported.dim.stop();
        expect(unsupported.dim.owned).toBe(false);
        expect(unsupported.effects.calls).toEqual(["isLoaded diminactive", "load diminactive"]);
        expect(unsupported.log).toEqual(["Tessellate: KWin didn't load its Dim Inactive effect"]);

        const broken = dim();
        broken.dim.start();
        broken.effects.fail();
        broken.dim.stop();
        expect(broken.effects.calls).toEqual(["isLoaded diminactive"]);
    });
});

describe("Controller: the highlight setting", () => {
    function run(highlight: string | undefined) {
        const effects = new FakeEffects();
        const t = setup({}, undefined, { settings: { highlight: highlightFor(highlight) }, effects });
        effects.reply();
        t.open("a");
        t.open("b");
        t.settle();
        const framed = t.ui.focus.shown !== null;
        t.controller.trigger("Tessellate Grow Selection");
        t.settle();
        const selected = t.ui.selection.shown !== null;
        const dimmed = effects.loaded.has("diminactive");
        t.controller.dispose();
        return { framed, selected, dimmed, after: effects.loaded.has("diminactive"), log: t.log };
    }

    it("Border (the default) frames the active window; DimInactive dims; Both does both; Off neither, and every mode shows the selection", () => {
        expect(run(undefined)).toEqual({ framed: true, selected: true, dimmed: false, after: false, log: [] });
        expect(run("Border")).toEqual({ framed: true, selected: true, dimmed: false, after: false, log: [] });
        expect(run("DimInactive")).toEqual({ framed: false, selected: true, dimmed: true, after: false, log: [] });
        expect(run("Both")).toEqual({ framed: true, selected: true, dimmed: true, after: false, log: [] });
        expect(run("Off")).toEqual({ framed: false, selected: true, dimmed: false, after: false, log: [] });
    });
});

describe("Controller: a new highlight setting", () => {
    it("takes effect at once: Dim Inactive loaded or unloaded, the focus frame shown or hidden", () => {
        const effects = new FakeEffects();
        const t = setup({}, undefined, { effects });
        t.open("a");
        t.settle();
        expect([t.ui.focus.shown !== null, effects.loaded.has("diminactive")]).toEqual([true, false]);
        const configure = (highlight: HighlightMode) => {
            t.controller.configure({ ...DEFAULT_SETTINGS, highlight });
            effects.reply();
            t.settle();
            return [t.ui.focus.shown !== null, effects.loaded.has("diminactive")];
        };
        expect(configure("DimInactive")).toEqual([false, true]);
        // Both still dims: Dim Inactive isn't asked for again.
        expect(configure("Both")).toEqual([true, true]);
        expect(effects.calls).toEqual(["isLoaded diminactive", "load diminactive"]);
        expect(configure("Off")).toEqual([false, false]);
        expect(configure("Border")).toEqual([true, false]);
        t.controller.dispose();
        expect(t.log).toEqual([]);
    });
});

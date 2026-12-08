// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The controller's settings, given when it starts and changed by
// configure() (the settings page); the highlight's are in highlight.test.ts.

import { describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, type Settings } from "./settings.js";
import { setup } from "./setup.testing.js";

const TWO_DESKTOPS = { desktops: 2 };

describe("Controller: settings", () => {
    it("pads the roots it tiles with the gap (8 px by default)", () => {
        for (const [gap, padding] of [[undefined, 8], [12, 12]] as const) {
            const t = setup({}, undefined, { settings: { gap } });
            t.open("a");
            t.settle();
            expect(t.kwin.rootTile(t.kwin.outputs[0]!, t.kwin.currentDesktop).padding).toBe(padding);
        }
    });

    it("puts a new gap on the desktop on screen at once and on another when it is shown", () => {
        const t = setup(TWO_DESKTOPS);
        const [one, two] = t.kwin.desktops;
        const a = t.open("a");
        t.settle();
        t.kwin.setCurrentDesktop(two!);
        t.open("b", { desktops: [two!] });
        t.settle();
        t.kwin.setCurrentDesktop(one!);
        t.settle();
        t.controller.configure({ ...DEFAULT_SETTINGS, gap: 20 });
        t.settle();
        const padding = (d: number) => t.kwin.rootTile(t.kwin.outputs[0]!, t.kwin.desktops[d]!).padding;
        expect([padding(0), padding(1)]).toEqual([20, 8]);
        expect(a.frameGeometry).toEqual({ x: 20, y: 20, width: 1560, height: 860 });
        t.kwin.setCurrentDesktop(two!);
        t.settle();
        expect(padding(1)).toBe(20);
    });

    it("floats the windows of a floating class, and tiles them again when it is taken off", () => {
        const t = setup();
        t.open("a");
        t.open("b", { type: { resourceClass: "org.kde.kcalc" } });
        t.settle();
        expect(t.tree()).toBe("row[a, b]");
        const configure = (floatingClasses: string[]) => {
            t.controller.configure({ ...DEFAULT_SETTINGS, floatingClasses });
            t.settle();
            return t.tree();
        };
        expect(configure(["org.kde.kcalc"])).toBe("a");
        expect(configure(["steam"])).toBe("row[a, b]");
        // From the start, too.
        const s = setup({}, undefined, { settings: { floatingClasses: ["fake"] } });
        s.open("c");
        s.settle();
        expect(s.tree()).toBe("empty");
    });

    it("gives the engine the stack and minimum size settings, and the actions the resize step", () => {
        const t = setup();
        t.open("a");
        const w = t.open("float", { type: { transient: true }, frame: { x: 100, y: 100, width: 500, height: 400 } });
        t.settle();
        const next: Settings = { ...DEFAULT_SETTINGS, joinActiveStack: false, minimumWindowWidth: 500, minimumWindowHeight: 300, keyboardResizeStep: 100 };
        t.controller.configure(next);
        t.settle();
        expect(t.controller.engine.state.options).toEqual({ joinActiveStack: false, minWindowSize: { width: 500, height: 300 }, maxWindowSize: { width: 0, height: 0 } });
        t.controller.trigger("Tessellate Resize Right");
        t.settle();
        expect(w.frameGeometry).toEqual({ x: 100, y: 100, width: 600, height: 400 });
    });

    it("caps each window's frame at the maximum size, adding the gap for the tile, at once on screen and on another desktop when shown", () => {
        const t = setup(TWO_DESKTOPS);
        const [one, two] = t.kwin.desktops;
        const a = t.open("a");
        t.settle();
        t.kwin.setCurrentDesktop(two!);
        const b = t.open("b", { desktops: [two!] });
        t.settle();
        t.kwin.setCurrentDesktop(one!);
        t.settle();
        t.controller.configure({ ...DEFAULT_SETTINGS, maxWindowWidth: 1000, maxWindowHeight: 600 });
        t.settle();
        expect(t.controller.engine.state.options.maxWindowSize).toEqual({ width: 1008, height: 608 });
        expect(a.frameGeometry).toEqual({ x: 300, y: 150, width: 1000, height: 600 });
        t.kwin.setCurrentDesktop(two!);
        t.settle();
        expect(b.frameGeometry).toEqual({ x: 300, y: 150, width: 1000, height: 600 });
        t.controller.configure(DEFAULT_SETTINGS);
        t.settle();
        expect(b.frameGeometry).toEqual({ x: 8, y: 8, width: 1584, height: 884 });
    });

    it("gives the engine a percentage as a fraction of the work area, gap included: at 50% two windows fill the screen as with no limit", () => {
        const t = setup();
        const a = t.open("a");
        t.settle();
        t.controller.configure({ ...DEFAULT_SETTINGS, minimumWindowWidth: { fraction: 0.2 }, maxWindowWidth: { fraction: 0.5 } });
        t.settle();
        expect(t.controller.engine.state.options).toMatchObject({ minWindowSize: { width: { fraction: 0.2 }, height: 240 }, maxWindowSize: { width: { fraction: 0.5 }, height: 0 } });
        // One window: half the 1600 px work area, its gap inside, centred.
        expect(a.frameGeometry).toEqual({ x: 404, y: 8, width: 792, height: 884 });
        const b = t.open("b");
        t.settle();
        const halves = [{ x: 8, y: 8, width: 788, height: 884 }, { x: 804, y: 8, width: 788, height: 884 }];
        expect([a.frameGeometry, b.frameGeometry]).toEqual(halves);
        t.controller.configure(DEFAULT_SETTINGS);
        t.settle();
        expect([a.frameGeometry, b.frameGeometry]).toEqual(halves);
    });

    it("logs every engine command and each tick's time with debug on, and nothing with it off", () => {
        const t = setup();
        const info = vi.mocked(console.info);
        info.mockClear();
        t.open("a");
        t.settle();
        expect(info).not.toHaveBeenCalled();
        t.controller.configure({ ...DEFAULT_SETTINGS, debug: true });
        t.open("b");
        t.settle();
        const lines = info.mock.calls.map((c) => String(c[0]));
        expect(lines[0]).toMatch(/^Tessellate debug: settings \{"gap":8,/);
        expect(lines).toContainEqual(expect.stringMatching(/^Tessellate debug: \{"kind":"add",/));
        expect(lines).toContainEqual(expect.stringMatching(/^Tessellate debug: tick \d+ ms$/));
    });

    it("ignores settings after it has stopped", () => {
        const t = setup();
        t.controller.dispose();
        t.controller.configure({ ...DEFAULT_SETTINGS, gap: 20 });
        expect(t.ticks).toEqual([]);
        expect(t.log).toEqual([]);
    });
});

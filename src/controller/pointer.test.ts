// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The pointer following keyboard focus against the fake KWin (pointer.ts):
// which actions move it, when, and when it stays where it is.

import type { Window } from "kwin-api";
import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "./settings.js";
import { setup } from "./setup.testing.js";

const OUTPUTS = [
    { name: "Virtual-0", geometry: { x: 0, y: 0, width: 1600, height: 900 } },
    { name: "Virtual-1", geometry: { x: 1600, y: 0, width: 1600, height: 900 } },
];
/** The centres of the two halves of Virtual-0's tiled area (8 px gaps), and of Virtual-1's whole. */
const LEFT = { x: 402, y: 450 };
const RIGHT = { x: 1198, y: 450 };
const OTHER = { x: 2400, y: 450 };

/**
 * A controller with the setting on (or `on: false`), whose MoveMouseToFocus
 * does what KWin's does: the pointer to the active window's centre
 * (KWIN-NOTES.md 192). `fail`: the call fails instead.
 */
function keys(opts: { on?: boolean; fail?: boolean; desktops?: number } = {}) {
    const calls: { x: number; y: number }[] = [];
    const t = setup({ outputs: OUTPUTS, desktops: opts.desktops ?? 1 }, () => {}, {
        settings: { pointerFollowsFocus: opts.on ?? true },
        pointer: {
            centre: (done) => {
                const f = t.kwin.workspace.activeWindow?.frameGeometry;
                if (!opts.fail && f) t.kwin.cursor = { x: f.x + f.width / 2, y: f.y + f.height / 2 };
                calls.push({ ...t.kwin.cursor });
                done(!opts.fail);
            },
        },
    });
    const press = (...names: string[]): void => {
        names.forEach((n) => t.controller.trigger(n));
        t.settle();
    };
    const openAll = (captions: string[], o = 0): Window[] =>
        captions.map((c) => {
            const w = t.open(c, { output: t.kwin.outputs[o] });
            t.settle();
            return w;
        });
    return { ...t, press, openAll, calls };
}

describe("the pointer following keyboard focus", () => {
    it("goes to the centre of the window Meta+arrow focuses, there and back", () => {
        const t = keys();
        t.openAll(["a", "b"]);
        t.press("Tessellate Focus Left");
        expect([t.kwin.workspace.activeWindow?.caption, t.calls]).toEqual(["a", [LEFT]]);
        t.press("Tessellate Focus Right");
        expect(t.calls).toEqual([LEFT, RIGHT]);
    });

    it("stays where it is when it is over the window focused already", () => {
        const t = keys();
        t.openAll(["a", "b"]);
        t.kwin.cursor = { x: 100, y: 800 };
        t.press("Tessellate Focus Left");
        expect([t.kwin.workspace.activeWindow?.caption, t.calls]).toEqual(["a", []]);
    });

    it("never moves with the setting off, and does once it is turned on", () => {
        const t = keys({ on: false });
        t.openAll(["a", "b"]);
        t.press("Tessellate Focus Left");
        t.press("Tessellate Swap Right");
        expect([t.tree(), t.calls]).toEqual(["row[b, a]", []]);
        t.controller.configure({ ...DEFAULT_SETTINGS, pointerFollowsFocus: true });
        t.press("Tessellate Focus Left");
        expect(t.calls).toEqual([LEFT]);
    });

    it("never moves for focus that isn't a Tessellate key's: a click, Alt+Tab", () => {
        const t = keys();
        const [a, b] = t.openAll(["a", "b"]);
        t.kwin.activate(a!);
        t.settle();
        t.kwin.activate(b!);
        t.settle();
        expect(t.calls).toEqual([]);
    });

    it("follows a move or swap of the focused window, and a tab cycled to in a stack, but not a resize, a stack or monocle toggled", () => {
        const t = keys();
        t.openAll(["a", "b"]);
        t.press("Tessellate Swap Left");
        expect(t.calls).toEqual([LEFT]);
        t.kwin.cursor = { x: 0, y: 0 };
        t.press("Tessellate Move Right");
        expect(t.calls).toEqual([LEFT, RIGHT]);
        t.kwin.cursor = { x: 0, y: 0 };
        t.press("Tessellate Resize Left", "Tessellate Toggle Monocle", "Tessellate Toggle Monocle", "Tessellate Grow Selection", "Tessellate Toggle Stack");
        expect(t.calls.length).toBe(2);
        const before = t.kwin.workspace.activeWindow;
        t.press("Tessellate Next");
        expect([t.kwin.workspace.activeWindow !== before, t.calls.length]).toEqual([true, 3]);
    });

    it("follows a floating window nudged with the keyboard, but not one floated or tiled with Meta+F", () => {
        const t = keys();
        const [, b] = t.openAll(["a", "b"]);
        t.press("Tessellate Toggle Float");
        expect(t.calls).toEqual([]);
        const f = b!.frameGeometry;
        t.press("Tessellate Move Right");
        expect(t.calls).toEqual([{ x: f.x + 48 + f.width / 2, y: f.y + f.height / 2 }]);
        t.press("Tessellate Toggle Float");
        expect(t.calls.length).toBe(1);
    });

    it("waits until a window moved to another screen has its frame there, a slow client acking later", () => {
        const t = keys();
        const [, b] = t.openAll(["a", "b"]);
        t.kwin.stall(b!, true);
        t.press("Tessellate Move to Screen Right");
        expect(t.calls).toEqual([]);
        t.kwin.stall(b!, false);
        t.settle();
        expect(t.calls).toEqual([OTHER]);
    });

    it("follows a window moved to another desktop, onto that desktop", () => {
        const t = keys({ desktops: 2 });
        t.openAll(["a", "b"]);
        t.press("Tessellate Move to Desktop Right");
        expect([t.kwin.currentDesktop.id, t.calls]).toEqual([t.kwin.desktops[1]!.id, [{ x: 800, y: 450 }]]);
    });

    it("for several actions in quick succession, goes only where the last left focus; and gives up if the user moves the pointer meanwhile", () => {
        const t = keys();
        const [, b] = t.openAll(["a", "b"]);
        t.kwin.stall(b!, true);
        t.press("Tessellate Move to Screen Right", "Tessellate Focus Left");
        t.kwin.stall(b!, false);
        t.settle();
        expect([t.kwin.workspace.activeWindow?.caption, t.calls]).toEqual(["a", [{ x: 800, y: 450 }]]);
        t.press("Tessellate Focus Right");
        expect(t.calls).toEqual([{ x: 800, y: 450 }, OTHER]);
        t.kwin.stall(b!, true);
        t.press("Tessellate Move to Screen Left");
        t.kwin.cursor = { x: 10, y: 10 };
        t.kwin.stall(b!, false);
        t.settle();
        expect(t.calls.length).toBe(2);
    });

    it("goes to a window that keeps a size of its own in its tile, smaller (a terminal's cell grid) or taller (its minimum, under a title bar)", () => {
        const t = keys();
        const cells = (n: number) => (s: { width: number; height: number }) => ({ width: s.width - (s.width % n), height: s.height - (s.height % n) });
        t.openAll(["a"]);
        const b = t.open("b", { keeps: cells(100) });
        t.settle();
        const c = t.open("c", { titleBar: 30, type: { minSize: { width: 150, height: 600 } }, keeps: (s) => ({ width: s.width, height: Math.max(s.height, 600) }) });
        t.settle();
        expect([t.tree(), b.frameGeometry, c.frameGeometry]).toEqual([
            "row[a, column[b, c]]", { x: 804, y: 8, width: 700, height: 400 }, { x: 804, y: 454, width: 788, height: 630 },
        ]);
        const centre = (w: Window) => ({ x: w.frameGeometry.x + w.frameGeometry.width / 2, y: w.frameGeometry.y + w.frameGeometry.height / 2 });
        t.press("Tessellate Focus Up");
        t.press("Tessellate Focus Down");
        expect([t.kwin.workspace.activeWindow?.caption, t.calls]).toEqual(["c", [centre(b), centre(c)]]);
    });

    it("waits for a window that keeps a size of its own to take it where a move put it", () => {
        const t = keys();
        t.openAll(["a"]);
        const b = t.open("b", { keeps: (s) => ({ width: s.width - (s.width % 100), height: s.height - (s.height % 100) }) });
        t.settle();
        t.kwin.stall(b, true);
        t.press("Tessellate Swap Left");
        expect([t.tree(), t.calls]).toEqual(["row[b, a]", []]);
        t.kwin.stall(b, false);
        t.settle();
        expect([b.frameGeometry, t.calls]).toEqual([{ x: 8, y: 8, width: 700, height: 800 }, [{ x: 358, y: 408 }]]);
    });

    it("drops a follow still waiting for its window at the next key, so it never moves the pointer later", () => {
        const t = keys();
        const [, b] = t.openAll(["a", "b"]);
        t.kwin.stall(b!, true);
        t.press("Tessellate Move to Screen Right");
        t.press("Tessellate Resize Left");
        t.kwin.stall(b!, false);
        t.settle();
        expect(t.calls).toEqual([]);
    });

    it("logs once when KWin's action can't be called, and carries on", () => {
        const t = keys({ fail: true });
        t.openAll(["a", "b"]);
        t.press("Tessellate Focus Left");
        expect(t.calls.length).toBe(1);
        t.press("Tessellate Focus Right");
        expect([t.calls.length, t.log.filter((m) => m.includes("pointer")).length]).toEqual([2, 1]);
    });
});

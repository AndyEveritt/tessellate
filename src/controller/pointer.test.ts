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
 * and MoveMouseToCenter do what KWin's do: the pointer to the active
 * window's centre, or to the active screen's (KWIN-NOTES.md 192, 199),
 * each call listed where it left the pointer (`screen`: MoveMouseToCenter).
 * `fail`: the call fails instead.
 */
function keys(opts: { on?: boolean; fail?: boolean; desktops?: number } = {}) {
    const calls: { x: number; y: number; screen?: string }[] = [];
    const t = setup({ outputs: OUTPUTS, desktops: opts.desktops ?? 1 }, () => {}, {
        settings: { pointerFollowsFocus: opts.on ?? true },
        pointer: {
            centre: (done) => {
                const f = t.kwin.workspace.activeWindow?.frameGeometry;
                if (!opts.fail && f) t.kwin.cursor = { x: f.x + f.width / 2, y: f.y + f.height / 2 };
                calls.push({ ...t.kwin.cursor });
                done(!opts.fail);
            },
            screen: (done) => {
                const o = t.kwin.workspace.activeScreen;
                if (!opts.fail) t.kwin.cursor = { x: o.geometry.x + o.geometry.width / 2, y: o.geometry.y + o.geometry.height / 2 };
                calls.push({ ...t.kwin.cursor, screen: o.name });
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

    it("never moves for focus that isn't a Tessellate key's on the pointer's screen: a click, Alt+Tab", () => {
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

describe("the pointer following focus to another desktop or screen", () => {
    const [D1, D2] = ["Virtual-0", "Virtual-1"];

    it("goes to the window focused after a desktop switch, whatever switched it, unless it is over it already", () => {
        const t = keys({ desktops: 2 });
        const [, two] = t.kwin.desktops;
        t.openAll(["a", "b"]);
        t.kwin.setCurrentDesktop(two!);
        t.settle();
        t.openAll(["c"]);
        t.calls.length = 0;
        t.kwin.cursor = { x: 100, y: 800 };
        t.kwin.setCurrentDesktop(t.kwin.desktops[0]!);
        t.settle();
        expect([t.kwin.workspace.activeWindow?.caption, t.calls]).toEqual(["b", [RIGHT]]);
        t.kwin.setCurrentDesktop(two!);
        t.settle();
        expect([t.kwin.workspace.activeWindow?.caption, t.calls]).toEqual(["c", [RIGHT]]);
    });

    it("after a switch to an empty desktop, goes to the centre of the screen focus was on, unless it is on that screen already (Q34)", () => {
        const t = keys({ desktops: 2 });
        t.openAll(["a"]);
        const [one, two] = t.kwin.desktops;
        t.kwin.cursor = { x: 10, y: 10 };
        t.kwin.setCurrentDesktop(two!);
        t.settle();
        expect([t.kwin.workspace.activeWindow, t.calls]).toEqual([null, []]);
        t.kwin.setCurrentDesktop(one!);
        t.settle();
        t.calls.length = 0;
        // In KWin a pointer motion makes its screen the active one (KWIN-NOTES.md 199), so this arises only when
        // focus went to Virtual-0 without the pointer (the setting off then); the fake moves no active screen.
        t.kwin.cursor = { x: 2000, y: 10 };
        t.kwin.setCurrentDesktop(two!);
        t.settle();
        expect([t.kwin.workspace.activeWindow, t.calls]).toEqual([null, [{ x: 800, y: 450, screen: D1 }]]);
    });

    it("waits after a desktop switch until the window focused there has arrived in its tile", () => {
        const t = keys({ desktops: 2 });
        const [, b] = t.openAll(["a", "b"]);
        b!.desktops = [t.kwin.desktops[1]!];
        t.settle();
        t.kwin.cursor = { x: 2, y: 2 };
        t.kwin.stall(b!, true);
        t.kwin.setCurrentDesktop(t.kwin.desktops[1]!);
        t.settle();
        expect([t.kwin.workspace.activeWindow?.caption, t.calls]).toEqual(["b", []]);
        t.kwin.stall(b!, false);
        t.settle();
        expect(t.calls).toEqual([{ x: 800, y: 450 }]);
    });

    it("follows the window that ends up focused after a desktop switch, not one activated on the way", () => {
        const t = keys({ desktops: 2 });
        const [, two] = t.kwin.desktops;
        t.openAll(["a"]);
        t.kwin.setCurrentDesktop(two!);
        t.settle();
        const [b] = t.openAll(["b", "c"]);
        t.kwin.setCurrentDesktop(t.kwin.desktops[0]!);
        t.settle();
        t.calls.length = 0;
        // KWin activates c, the front of the desktop's focus chain; then b is activated before the turn ends.
        t.kwin.signals.currentDesktopChanged.connect((_p, d) => {
            if (d === two && t.kwin.workspace.activeWindow !== b) t.kwin.activate(b!);
        });
        t.kwin.cursor = { x: 800, y: 450 };
        t.kwin.setCurrentDesktop(two!);
        t.settle();
        expect([t.kwin.workspace.activeWindow?.caption, t.calls]).toEqual(["b", [LEFT]]);
    });

    it("follows focus onto another screen: a new window there, Alt+Tab, KWin's Switch to Screen", () => {
        const t = keys();
        const [a] = t.openAll(["a"]);
        const [c] = t.openAll(["c"], 1);
        expect(t.calls).toEqual([OTHER]);
        t.kwin.activate(a!);
        t.settle();
        expect(t.calls).toEqual([OTHER, { x: 800, y: 450 }]);
        t.kwin.switchToOutput(t.kwin.outputs[1]!);
        t.settle();
        expect([t.kwin.workspace.activeWindow, t.calls]).toEqual([c, [OTHER, { x: 800, y: 450 }, OTHER]]);
    });

    it("goes to the centre of a screen focused with only its desktop window, by KWin's Switch to Screen or Tessellate's focus past the edge", () => {
        const t = keys();
        t.openAll(["a"]);
        t.kwin.addWindow({ caption: "desktop", output: t.kwin.outputs[1], frame: OUTPUTS[1]!.geometry, type: { desktopWindow: true, normalWindow: false } });
        t.settle();
        t.kwin.switchToOutput(t.kwin.outputs[1]!);
        t.settle();
        expect([t.kwin.workspace.activeWindow?.caption, t.calls]).toEqual(["desktop", [{ x: 2400, y: 450, screen: D2 }]]);
        t.kwin.activate(t.kwin.windows.find((w) => w.caption === "a")!);
        t.settle();
        t.calls.length = 0;
        t.kwin.cursor = { x: 10, y: 10 };
        t.press("Tessellate Focus Right");
        expect([t.kwin.plasma, t.calls.map((c) => !!c.screen)]).toEqual([["slotSwitchToRightScreen"], [true]]);
    });

    it("never moves for a click, which leaves the pointer on the clicked window's screen", () => {
        const t = keys();
        const [a] = t.openAll(["a"]);
        const [c] = t.openAll(["c"], 1);
        t.calls.length = 0;
        t.kwin.cursor = { x: 100, y: 100 };
        t.kwin.activate(a!);
        t.settle();
        t.kwin.cursor = { x: 2000, y: 100 };
        t.kwin.activate(c!);
        t.settle();
        expect(t.calls).toEqual([]);
    });

    it("never moves with the setting off", () => {
        const t = keys({ on: false, desktops: 2 });
        const [a] = t.openAll(["a"]);
        t.openAll(["c"], 1);
        t.kwin.activate(a!);
        t.kwin.switchToOutput(t.kwin.outputs[1]!);
        t.kwin.setCurrentDesktop(t.kwin.desktops[1]!);
        t.settle();
        expect(t.calls).toEqual([]);
    });
});

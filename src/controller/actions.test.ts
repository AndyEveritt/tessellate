// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The keyboard actions against the fake KWin: what each one does to KWin's
// tiles, windows, desktops and focus, and when it falls back to Plasma's
// own action instead (recorded by the fake as FakeKWin.plasma).

import type { Window } from "kwin-api";
import { describe, expect, it, vi } from "vitest";
import { wsKey } from "../engine/index.js";
import type { ControllerOptions } from "./index.js";
import { DEFAULT_SETTINGS } from "./settings.js";
import { setup } from "./setup.testing.js";

const TWO_OUTPUTS = [
    { name: "Virtual-0", geometry: { x: 0, y: 0, width: 1600, height: 900 } },
    { name: "Virtual-1", geometry: { x: 1600, y: 0, width: 1600, height: 900 } },
];

/** The user's three screens (logical px): a wide one, a laptop below it offset right, a portrait one right of the wide one offset down. */
const THREE_OUTPUTS = [
    { name: "Virtual-0", geometry: { x: 0, y: 0, width: 3440, height: 1440 } },
    { name: "Virtual-1", geometry: { x: 1392, y: 1440, width: 2048, height: 1280 } },
    { name: "Virtual-2", geometry: { x: 3440, y: 175, width: 1080, height: 1920 } },
];

/**
 * A controller on two outputs side by side, or `outputs` (and `desktops`
 * desktops in `desktopRows` rows, and the controller's `options`), and
 * press(name) to trigger a shortcut and settle.
 */
function keys(opts: { desktops?: number; desktopRows?: number; outputs?: typeof TWO_OUTPUTS; options?: Partial<ControllerOptions> } = {}) {
    const t = setup({ outputs: opts.outputs ?? TWO_OUTPUTS, desktops: opts.desktops ?? 1, desktopRows: opts.desktopRows }, () => {}, opts.options);
    const press = (name: string): void => {
        t.controller.trigger(name);
        t.settle();
    };
    /** Opens windows in turn on output o, settling after each. */
    const openAll = (captions: string[], o = 0): Window[] =>
        captions.map((c) => {
            const w = t.open(c, { output: t.kwin.outputs[o] });
            t.settle();
            return w;
        });
    const active = () => t.kwin.workspace.activeWindow?.caption;
    /** The captions the selection highlight goes around; undefined while hidden (Window objects make failing diffs hang). */
    const selected = () => t.ui.selection.shown?.above.map((w) => w.caption);
    return { ...t, press, openAll, active, selected };
}

describe("shortcuts: triggering", () => {
    it("runs an action on the next tick, after what was queued before it; an unknown name does nothing", () => {
        const t = keys();
        const [a] = t.openAll(["a", "b", "c"]);
        // a's focus is queued, so the selection grows from a, to the root, not from c.
        t.kwin.activate(a!);
        t.controller.trigger("Tessellate Grow Selection");
        t.controller.trigger("Tessellate No Such Action");
        expect(t.ui.selection.shown).toBe(null);
        t.settle();
        expect(t.ui.selection.shown?.rect).toEqual({ x: 8, y: 8, width: 1584, height: 884 });
        expect(t.log).toEqual([]);
    });
});

describe("shortcuts: focus", () => {
    it("follows the tree walk; past its edge, the last-focused window on the screen that way; then nowhere", () => {
        const t = keys();
        const [, b] = t.openAll(["a", "b"]);
        const [x] = t.openAll(["x", "y"], 1);
        t.kwin.activate(x!);
        t.kwin.activate(b!);
        t.settle();
        t.press("Tessellate Focus Left");
        expect(t.active()).toBe("a");
        t.press("Tessellate Focus Left");
        expect(t.active()).toBe("a");
        t.kwin.activate(b!);
        t.press("Tessellate Focus Right");
        expect(t.active()).toBe("x");
        t.press("Tessellate Focus Right");
        expect(t.active()).toBe("y");
        t.press("Tessellate Focus Right");
        expect([t.active(), t.kwin.plasma]).toEqual(["y", []]);
    });

    it("from a selection, goes to the window beyond it, or at the edge of the tree narrows it to its edge window, never leaving the screen (D11)", () => {
        const t = keys();
        const [a, b, c] = t.openAll(["a", "b", "c"]);
        t.openAll(["x"], 1);
        // row[a, column[b, c]]: column[b, c] selected from c, Right is the edge: c, the one nearest c.
        t.kwin.activate(c!);
        t.press("Tessellate Grow Selection");
        t.press("Tessellate Focus Right");
        expect([t.active(), t.selected(), t.ui.focus.shown?.above.map((w) => w.caption)]).toEqual(["c", undefined, ["c"]]);
        // From b, the same.
        t.kwin.activate(b!);
        t.press("Tessellate Grow Selection");
        t.press("Tessellate Focus Right");
        expect([t.active(), t.selected()]).toEqual(["b", undefined]);
        // The whole tree selected from b: Left narrows to a, Right to b; x on the other screen never gets focus.
        t.press("Tessellate Grow Selection");
        t.press("Tessellate Grow Selection");
        t.press("Tessellate Focus Left");
        expect([t.active(), t.selected()]).toEqual(["a", undefined]);
        t.kwin.activate(b!);
        t.press("Tessellate Grow Selection");
        t.press("Tessellate Grow Selection");
        t.press("Tessellate Focus Right");
        expect([t.active(), t.selected(), t.kwin.plasma]).toEqual(["b", undefined, []]);
        // With a window beyond the selection, focus goes there and the selection ends, as before.
        t.press("Tessellate Grow Selection");
        t.press("Tessellate Focus Left");
        expect([t.active(), t.selected(), a!.output.name]).toEqual(["a", undefined, "Virtual-0"]);
    });

    it("onto a screen with no window, switches to that screen (KWin's Switch to Screen)", () => {
        const t = keys();
        t.openAll(["a"]);
        t.press("Tessellate Focus Right");
        expect(t.kwin.plasma).toEqual(["slotSwitchToRightScreen"]);
    });

    it("falls back to Plasma's quick tile with tiling off, for a floating window too", () => {
        const t = keys();
        t.openAll(["a"]);
        t.press("Tessellate Toggle Tiling");
        t.press("Tessellate Focus Up");
        t.open("dialog", { type: { transient: true } });
        t.settle();
        t.press("Tessellate Focus Left");
        expect(t.kwin.plasma).toEqual(["slotWindowQuickTileTop", "slotWindowQuickTileLeft"]);
    });

    it("D15: reaches floating windows: from one, the nearest window that way; from a tiled one, a floating window nearer than the tree's; then the screen that way", () => {
        const t = keys();
        t.openAll(["a", "b"]);
        // a's centre is (400, 450) and b's (1200, 450) in the work area; f's (800, 450).
        const f = t.open("f", { type: { transient: true }, frame: { x: 650, y: 350, width: 300, height: 200 } });
        t.settle();
        expect(t.tree()).toBe("row[a, b]");
        const steps = (dirs: string[]) =>
            dirs.map((d) => {
                t.press(`Tessellate Focus ${d}`);
                return t.active();
            });
        expect(steps(["Right", "Left", "Left", "Right", "Right", "Left"])).toEqual(["b", "f", "a", "f", "b", "f"]);
        expect(t.kwin.plasma).toEqual([]);
        // Up or down nothing is that way, and no screen: nothing happens.
        expect(steps(["Up", "Down"])).toEqual(["f", "f"]);
        t.press("Tessellate Focus Right");
        t.press("Tessellate Focus Right");
        expect(t.kwin.plasma).toEqual(["slotSwitchToRightScreen"]);
        // A minimised floating window is passed over.
        t.kwin.activate(t.kwin.windows[0]!);
        t.settle();
        f.minimized = true;
        t.settle();
        expect(steps(["Right"])).toEqual(["b"]);
    });

    it("in monocle, Next, Previous and the arrows cycle through the screen's windows", () => {
        const t = keys();
        t.openAll(["a", "b", "c"]);
        t.press("Tessellate Toggle Monocle");
        expect(t.tree()).toBe("a+b+c");
        t.press("Tessellate Next");
        expect(t.active()).toBe("a");
        t.press("Tessellate Previous");
        expect(t.active()).toBe("c");
        t.press("Tessellate Focus Left");
        expect(t.active()).toBe("b");
        t.press("Tessellate Toggle Monocle");
        expect(t.tree()).toBe("row[a, column[b, c]]");
    });
});

describe("shortcuts: moving", () => {
    it("moves within the tree; at the edge of the layout it regroups the rest, then does nothing, never leaving the screen (D8)", () => {
        const t = keys();
        const [a, b] = t.openAll(["a", "b"]);
        t.openAll(["x"], 1);
        t.kwin.activate(b!);
        t.press("Tessellate Move Left");
        expect(t.tree()).toBe("row[b, a]");
        t.press("Tessellate Move Right");
        expect(t.tree()).toBe("row[a, b]");
        // Two children: the edge. Nothing moves, and no Plasma action runs.
        t.press("Tessellate Move Right");
        expect([t.tree(), t.tree(1), b!.output.name, t.active(), t.kwin.plasma]).toEqual(["row[a, b]", "x", "Virtual-0", "b", []]);
        // row[a, b, c] (c opens below b, the column turns counterclockwise into a row, a enters it: M4a).
        t.openAll(["c"]);
        t.press("Tessellate Rotate Counterclockwise");
        t.kwin.activate(a!);
        t.press("Tessellate Move Right");
        expect(t.tree()).toBe("row[a, b, c]");
        // Three children: b and c regroup, a staying at the left edge and growing to half the screen.
        t.press("Tessellate Move Left");
        expect(t.tree()).toBe("row[a, row[b, c]]");
        // Half of the 1600 px output, less the 8 px gap: full at the screen's edge, half between tiles.
        expect(a!.frameGeometry.width).toBe(800 - 8 - 4);
        t.press("Tessellate Move Left");
        expect([t.tree(), t.tree(1), a!.output.name, t.kwin.plasma]).toEqual(["row[a, row[b, c]]", "x", "Virtual-0", []]);
    });

    it("moves past the edge of the layout to the screen that way only with the setting on (the moveCrossesScreens setting, D8)", () => {
        const t = setup({ outputs: TWO_OUTPUTS }, () => {}, { settings: { moveCrossesScreens: true } });
        t.open("a", { output: t.kwin.outputs[0] });
        t.settle();
        const b = t.open("b", { output: t.kwin.outputs[0] });
        t.settle();
        t.open("x", { output: t.kwin.outputs[1] });
        t.settle();
        t.kwin.activate(b);
        t.controller.trigger("Tessellate Move Right");
        t.settle();
        expect([t.tree(), t.tree(1), b.output.name, t.kwin.workspace.activeWindow?.caption]).toEqual(["a", "row[b, x]", "Virtual-1", "b"]);
        expect(t.controller.engine.state.windows.get(String(b.internalId))).toEqual([{ ws: wsKey({ activity: "activity-1", output: "Virtual-1", desktop: "desktop-1" }), floating: false }]);
    });

    it("moves the whole selection to another screen, keeping its shape, and keeps it selected there", () => {
        const t = keys();
        t.openAll(["a", "b", "c"]);
        t.press("Tessellate Grow Selection");
        t.press("Tessellate Move to Screen Right");
        expect([t.tree(), t.tree(1)]).toEqual(["a", "column[b, c]"]);
        expect(t.kwin.windows.map((w) => w.output.name)).toEqual(["Virtual-0", "Virtual-1", "Virtual-1"]);
        expect(t.ui.selection.shown?.above.map((w) => w.caption)).toEqual(["b", "c"]);
        t.press("Tessellate Move to Screen Right");
        expect(t.tree(1)).toBe("column[b, c]");
    });

    it("moves the whole selection to the desktop that way and keeps it selected there, highlighted on that desktop (D9)", () => {
        const t = keys({ desktops: 2 });
        const [one, two] = t.kwin.desktops;
        const [, b, c] = t.openAll(["a", "b", "c"]);
        t.kwin.activate(b!);
        t.press("Tessellate Grow Selection");
        // The active window's desktops go last, so KWin's focus chain activates it on the new desktop (KWIN-NOTES.md 88).
        const order: string[] = [];
        for (const w of [b!, c!]) w.desktopsChanged.connect(() => order.push(w.caption));
        t.press("Tessellate Move to Desktop Right");
        expect([t.kwin.currentDesktop, b!.desktops, c!.desktops, t.tree(0, two), t.active(), order]).toEqual([two, [two], [two], "column[b, c]", "b", ["c", "b"]]);
        expect([t.ui.selection.shown?.desktops, t.ui.selection.shown?.above.map((w) => w.caption), t.ui.focus.shown?.rect]).toEqual([[two], ["b", "c"], undefined]);
        // The next move takes the whole selection again.
        t.press("Tessellate Move to Desktop Left");
        expect([t.kwin.currentDesktop, t.tree(0, one), t.ui.selection.shown?.desktops]).toEqual([one, "row[a, column[b, c]]", [one]]);
    });

    it("keeps focus, and so the selection, with the window that had it when KWin activates another as it shows the desktop (D9; KWIN-NOTES.md 114)", () => {
        const t = keys({ desktops: 2 });
        const [, two] = t.kwin.desktops;
        const [, b, c] = t.openAll(["a", "b", "c"]);
        t.kwin.activate(b!);
        t.press("Tessellate Grow Selection");
        // b's slow client is still reported on the screen it left: KWin's focus chain passes it over for c.
        let picks = 0;
        t.kwin.workspace.currentDesktopChanged.connect(() => {
            if (picks++ === 0) t.kwin.activate(c!);
        });
        t.press("Tessellate Move to Desktop Right");
        expect([t.kwin.currentDesktop, t.tree(0, two), t.active(), t.selected()]).toEqual([two, "column[b, c]", "b", ["b", "c"]]);
        // And the user's own focus change still ends it.
        t.kwin.activate(c!);
        t.settle();
        expect([t.active(), t.selected()]).toEqual(["c", undefined]);
    });

    it("sends a floating window to the screen that way as KWin does, and falls back to Plasma's screen moves", () => {
        const t = keys();
        t.openAll(["a"]);
        const dialog = t.open("dialog", { type: { transient: true } });
        t.settle();
        t.press("Tessellate Move to Screen Right");
        expect([dialog.output.name, t.tree(1)]).toEqual(["Virtual-1", "empty"]);
        // Floating: Meta+Shift+arrows nudge it (D12). Tiling off there: Plasma's action.
        t.press("Tessellate Move Left");
        expect([dialog.frameGeometry.x, t.kwin.plasma]).toEqual([1652, []]);
        t.press("Tessellate Toggle Tiling");
        t.press("Tessellate Move Left");
        expect(t.kwin.plasma).toEqual(["slotWindowToPrevScreen"]);
    });

    it("D12: nudges the active floating window 48 px, clamped to its screen's work area", () => {
        const t = keys();
        t.openAll(["a"]);
        const w = t.open("float", { type: { transient: true }, frame: { x: 100, y: 70, width: 500, height: 400 } });
        t.settle();
        const frame = () => w.frameGeometry;
        t.press("Tessellate Move Right");
        expect(frame()).toEqual({ x: 148, y: 70, width: 500, height: 400 });
        for (let i = 0; i < 4; i++) t.press("Tessellate Move Left");
        t.press("Tessellate Move Up");
        t.press("Tessellate Move Up");
        expect(frame()).toEqual({ x: 0, y: 0, width: 500, height: 400 });
        for (let i = 0; i < 30; i++) t.press("Tessellate Move Right");
        for (let i = 0; i < 30; i++) t.press("Tessellate Move Down");
        expect([frame(), w.output.name, t.tree(), t.kwin.plasma]).toEqual([{ x: 1100, y: 500, width: 500, height: 400 }, "Virtual-0", "a", []]);
        // Two steps in one tick, before the client acks the first, still make two.
        t.controller.trigger("Tessellate Move Left");
        t.controller.trigger("Tessellate Move Left");
        t.settle();
        expect(frame().x).toBe(1004);
    });

    it("D16: a nudge right after one the opposite way undoes it, clamped or not; any other action ends that", () => {
        const t = keys();
        t.openAll(["a"]);
        const w = t.open("float", { type: { transient: true }, frame: { x: 20, y: 70, width: 500, height: 400 } });
        t.settle();
        const x = () => w.frameGeometry.x;
        // Left stops at the screen's edge after 20 px; Right goes back those 20, not 48.
        t.press("Tessellate Move Left");
        t.press("Tessellate Move Right");
        expect(x()).toBe(20);
        t.press("Tessellate Move Left");
        t.press("Tessellate Toggle Monocle");
        t.press("Tessellate Move Right");
        expect(x()).toBe(48);
    });

    it("D12: forgets the frame it last asked for a floating window once the window closes", () => {
        const t = keys();
        t.openAll(["a"]);
        const w = t.open("float", { type: { transient: true } });
        t.settle();
        const asked = (t.controller as unknown as { actions: { asked: Map<string, unknown> } }).actions.asked;
        t.press("Tessellate Move Right");
        expect([...asked.keys()]).toEqual([String(w.internalId)]);
        t.kwin.closeWindow(w);
        t.settle();
        expect(asked.size).toBe(0);
    });

    it("D12: Right and Down always grow a floating window, Left and Up always shrink it from its right and bottom edges, never below 360x240 or its minimum", () => {
        const t = keys();
        t.openAll(["a"]);
        const w = t.open("float", { type: { transient: true, minSize: { width: 150, height: 300 } }, frame: { x: 1000, y: 100, width: 500, height: 400 } });
        t.settle();
        const frame = () => w.frameGeometry;
        // Right grows the right edge: 100 px of room on a 1600 px screen, so 48, then 48 again.
        t.press("Tessellate Resize Right");
        expect(frame()).toEqual({ x: 1000, y: 100, width: 548, height: 400 });
        t.press("Tessellate Resize Right");
        expect(frame()).toEqual({ x: 1000, y: 100, width: 596, height: 400 });
        // 4 px left at the screen's edge: those, then the left edge goes out for the other 44. Still growing.
        t.press("Tessellate Resize Right");
        expect(frame()).toEqual({ x: 956, y: 100, width: 644, height: 400 });
        // Left right after it undoes it exactly, the left edge going back too (D16); Right again grows it again.
        t.press("Tessellate Resize Left");
        expect(frame()).toEqual({ x: 1000, y: 100, width: 596, height: 400 });
        t.press("Tessellate Resize Right");
        // Otherwise Left always shrinks, from the right edge, even with room on the left.
        t.kwin.activate(t.kwin.windows[0]!);
        t.kwin.activate(w);
        t.press("Tessellate Resize Left");
        expect(frame()).toEqual({ x: 956, y: 100, width: 596, height: 400 });
        // Down grows the bottom edge; Up shrinks it again, the top staying put, down to the 300 px minimum.
        t.press("Tessellate Resize Down");
        expect(frame()).toEqual({ x: 956, y: 100, width: 596, height: 448 });
        for (let i = 0; i < 6; i++) t.press("Tessellate Resize Up");
        expect(frame()).toEqual({ x: 956, y: 100, width: 596, height: 300 });
        // Width stops at COSMIC's 360, the larger.
        for (let i = 0; i < 10; i++) t.press("Tessellate Resize Left");
        expect(frame()).toEqual({ x: 956, y: 100, width: 360, height: 300 });
        // Held: steps before the client acks build on each other.
        t.controller.trigger("Tessellate Resize Down");
        t.controller.trigger("Tessellate Resize Down");
        t.settle();
        expect([frame(), t.tree(), t.kwin.plasma]).toEqual([{ x: 956, y: 100, width: 360, height: 396 }, "a", []]);
    });

    it("moves to the desktop that way in Plasma's grid and shows it; Plasma's action for a floating window", () => {
        const t = keys({ desktops: 2 });
        const [one, two] = t.kwin.desktops;
        const [, b] = t.openAll(["a", "b"]);
        t.press("Tessellate Move to Desktop Left");
        expect(t.kwin.currentDesktop).toBe(one);
        t.press("Tessellate Move to Desktop Right");
        expect([t.kwin.currentDesktop, b!.desktops, t.tree(0, two), t.active()]).toEqual([two, [two], "b", "b"]);
        // Desktop one's tiles are rewritten once it is on screen again (KWin keeps b in them meanwhile).
        t.kwin.setCurrentDesktop(one!);
        t.settle();
        expect(t.tree(0, one)).toBe("a");
        t.kwin.activate(t.kwin.windows[0]!);
        t.open("dialog", { type: { transient: true } });
        t.settle();
        t.press("Tessellate Move to Desktop Left");
        expect(t.kwin.plasma).toEqual(["slotWindowToDesktopLeft"]);
    });
});

describe("shortcuts: move to desktop with dynamic desktops", () => {
    const dynamic = (desktops: number, desktopRows = 1, wrap = false) =>
        keys({ desktops, desktopRows, options: { settings: { dynamicDesktops: true }, wrapDesktops: () => wrap } });
    /** The desktops, row by row, each by its number in the fake ("desktop-<n>"), the window's desktop marked with *. */
    const grid = (t: ReturnType<typeof keys>, w: Window) => {
        const { width, height } = t.kwin.workspace.desktopGridSize;
        const names = t.kwin.desktops.map((d) => d.id.replace("desktop-", "") + (w.desktops.indexOf(d) >= 0 ? "*" : ""));
        return Array.from({ length: height }, (_, r) => names.slice(r * width, (r + 1) * width).join(" "));
    };

    it("past the right edge adds a column, then past the bottom a row, and the window goes there, shown, even with Navigation wraps around; moving back removes them", () => {
        const t = dynamic(3, 1, true);
        t.kwin.setCurrentDesktop(t.kwin.desktops[2]!);
        const [, b] = t.openAll(["a", "b"]);
        t.press("Tessellate Move to Desktop Right");
        expect([grid(t, b!), t.kwin.currentDesktop.id, t.tree(0), t.active()]).toEqual([["1 2 3 4*"], "desktop-4", "b", "b"]);
        t.press("Tessellate Move to Desktop Down");
        expect([grid(t, b!), t.kwin.currentDesktop.id, t.kwin.savedRows, t.active()]).toEqual([["1 2 3 4", "5 6 7 8*"], "desktop-8", 2, "b"]);
        // Desktops that are there already are where the window goes; the column it left, empty, goes.
        t.press("Tessellate Move to Desktop Left");
        expect([grid(t, b!), t.kwin.currentDesktop.id, t.kwin.savedRows]).toEqual([["1 2 3", "5 6 7*"], "desktop-7", 2]);
        t.press("Tessellate Move to Desktop Up");
        expect([grid(t, b!), t.kwin.currentDesktop.id, t.kwin.savedRows, t.tree(0), t.log]).toEqual([["1 2 3*"], "desktop-3", 1, "column[a, b]", []]);
    });

    it("past the left or top edge adds the column or row at the start, every desktop keeping its place", () => {
        const t = dynamic(4, 2);
        const [, b] = t.openAll(["a", "b"]);
        t.press("Tessellate Move to Desktop Left");
        expect([grid(t, b!), t.kwin.currentDesktop.id]).toEqual([["5* 1 2", "6 3 4"], "desktop-5"]);
        t.press("Tessellate Move to Desktop Up");
        expect([grid(t, b!), t.kwin.currentDesktop.id, t.kwin.savedRows]).toEqual([["7* 8 9", "5 1 2", "6 3 4"], "desktop-7", 3]);
        // Each named as KWin's Add Desktop names it, for the count then: every name stays unique.
        expect(t.kwin.desktops.map((d) => d.name.replace("Desktop ", ""))).toEqual(["7", "8", "9", "5", "1", "2", "6", "3", "4"]);
    });

    it("creates each new desktop in its place, never moving one, so Plasma's pager has them in order (KWIN-NOTES.md 209)", () => {
        const t = dynamic(4, 2);
        t.kwin.setCurrentDesktop(t.kwin.desktops[1]!);
        t.openAll(["a", "b"]);
        const create = vi.spyOn(t.kwin, "createDesktop");
        const move = vi.spyOn(t.kwin, "moveDesktop");
        t.press("Tessellate Move to Desktop Right");
        expect([create.mock.calls, move.mock.calls]).toEqual([[[2, "Desktop 5"], [5, "Desktop 6"]], []]);
    });

    it("one column given a row below still has KWin save its rows: the new desktop gets its name after them", () => {
        const t = dynamic(1);
        const [, b] = t.openAll(["a", "b"]);
        t.press("Tessellate Move to Desktop Down");
        expect([grid(t, b!), t.kwin.savedRows, t.kwin.desktops.map((d) => d.name)]).toEqual([["1", "2*"], 2, ["Desktop 1", "Desktop 2"]]);
    });

    it("skips a name a desktop has already: the user's, or one left from a column removed", () => {
        const t = dynamic(2);
        t.kwin.desktops[0]!.name = "Desktop 3";
        t.kwin.setCurrentDesktop(t.kwin.desktops[1]!);
        t.openAll(["a"]);
        t.press("Tessellate Move to Desktop Right");
        expect(t.kwin.desktops.map((d) => d.name)).toEqual(["Desktop 3", "Desktop 2", "Desktop 4"]);
    });

    it("adds nothing with the setting off, to a grid that isn't full, or past KWin's 25 desktops", () => {
        const off = keys({ desktops: 2 });
        const [, b] = off.openAll(["a", "b"]);
        off.press("Tessellate Move to Desktop Right");
        off.press("Tessellate Move to Desktop Right");
        expect(grid(off, b!)).toEqual(["1 2*"]);
        const short = dynamic(3, 2);
        const [, c] = short.openAll(["a", "c"]);
        short.press("Tessellate Move to Desktop Right");
        short.press("Tessellate Move to Desktop Right");
        expect(grid(short, c!)).toEqual(["1 2*", "3"]);
        const full = dynamic(25, 1, true);
        full.kwin.setCurrentDesktop(full.kwin.desktops[24]!);
        const [, d] = full.openAll(["a", "d"]);
        full.press("Tessellate Move to Desktop Right");
        // Wrapped round, as without the setting.
        expect([full.kwin.desktops.length, d!.desktops.map((x) => x.id)]).toEqual([25, ["desktop-1"]]);
    });

    it("adds the column for a window Tessellate doesn't tile, then Plasma's action moves it there", () => {
        const t = dynamic(2);
        t.kwin.setCurrentDesktop(t.kwin.desktops[1]!);
        t.openAll(["a"]);
        t.open("dialog", { type: { transient: true } });
        t.settle();
        t.press("Tessellate Move to Desktop Right");
        expect([t.kwin.desktops.map((d) => d.id), t.kwin.plasma]).toEqual([["desktop-1", "desktop-2", "desktop-3"], ["slotWindowToDesktopRight"]]);
        // Not at the edge: only Plasma's action; the desktop the dialog left, empty, goes again.
        t.press("Tessellate Move to Desktop Left");
        expect([t.kwin.desktops.length, t.kwin.plasma]).toEqual([2, ["slotWindowToDesktopRight", "slotWindowToDesktopLeft"]]);
    });

    it("removes the column or row at the start too, and forgets each desktop gone", () => {
        const t = dynamic(4, 2);
        const [, b] = t.openAll(["a", "b"]);
        t.press("Tessellate Move to Desktop Left");
        t.press("Tessellate Move to Desktop Up");
        expect(grid(t, b!)).toEqual(["7* 8 9", "5 1 2", "6 3 4"]);
        t.press("Tessellate Move to Desktop Down");
        expect([grid(t, b!), t.kwin.savedRows]).toEqual([["5* 1 2", "6 3 4"], 2]);
        t.press("Tessellate Move to Desktop Right");
        expect([grid(t, b!), t.kwin.savedRows, t.tree(0), t.log]).toEqual([["1* 2", "3 4"], 2, "row[a, b]", []]);
        const desktops = Array.from(t.controller.engine.state.workspaces.values()).map((ws) => ws.key.desktop);
        expect(desktops.filter((d) => t.kwin.desktops.every((x) => x.id !== d))).toEqual([]);
    });

    it("keeps a desktop that has held no window since Tessellate started, or holds a minimised one, or is shown; nothing with the setting off", () => {
        const t = dynamic(3);
        t.kwin.setCurrentDesktop(t.kwin.desktops[2]!);
        const [, b, c] = t.openAll(["a", "b", "c"]);
        t.press("Tessellate Move to Desktop Right");
        // c's desktop, the fourth, is new; desktops 1 and 2 have held no window.
        expect(grid(t, c!)).toEqual(["1 2 3 4*"]);
        c!.minimized = true;
        t.kwin.setCurrentDesktop(t.kwin.desktops[0]!);
        t.settle();
        expect(t.kwin.desktops.length).toBe(4);
        // Closed, c leaves its desktop empty, but shown it stays.
        t.kwin.setCurrentDesktop(t.kwin.desktops[3]!);
        t.settle();
        c!.closeWindow();
        t.settle();
        expect(t.kwin.desktops.length).toBe(4);
        t.controller.configure({ ...DEFAULT_SETTINGS, dynamicDesktops: false });
        t.kwin.setCurrentDesktop(t.kwin.desktops[0]!);
        t.settle();
        expect(t.kwin.desktops.length).toBe(4);
        // Turned on, the setting removes the fourth only: the first is empty too, but since before.
        t.controller.configure({ ...DEFAULT_SETTINGS, dynamicDesktops: true });
        t.settle();
        expect([t.kwin.desktops.map((d) => d.id), b!.desktops.map((d) => d.id), t.log]).toEqual([["desktop-1", "desktop-2", "desktop-3"], ["desktop-3"], []]);
    });
});

describe("shortcuts: switch desktop", () => {
    const dynamic = (desktops: number, desktopRows = 1, wrap = false, dynamicDesktops = true) => {
        const t = keys({ desktops, desktopRows, options: { settings: { dynamicDesktops }, wrapDesktops: () => wrap } });
        t.kwin.wrapDesktops = wrap;
        return t;
    };
    /** The desktops, row by row, each by its number in the fake ("desktop-<n>"), the one shown marked with *. */
    const grid = (t: ReturnType<typeof keys>) => {
        const { width, height } = t.kwin.workspace.desktopGridSize;
        const names = t.kwin.desktops.map((d) => d.id.replace("desktop-", "") + (d === t.kwin.currentDesktop ? "*" : ""));
        return Array.from({ length: height }, (_, r) => names.slice(r * width, (r + 1) * width).join(" "));
    };

    it("is Plasma's Switch One Desktop, with tiling on or off, a floating window focused or none, and moves no window", () => {
        const t = dynamic(4, 2, false, false);
        const [a] = t.openAll(["a"]);
        t.press("Tessellate Switch Desktop Right");
        expect([grid(t), t.active(), a!.desktops.map((d) => d.id)]).toEqual([["1 2*", "3 4"], undefined, ["desktop-1"]]);
        t.press("Tessellate Switch Desktop Down");
        t.press("Tessellate Switch Desktop Left");
        t.press("Tessellate Switch Desktop Up");
        expect([grid(t), t.active(), t.tree()]).toEqual([["1* 2", "3 4"], "a", "a"]);
        t.press("Tessellate Toggle Float");
        t.press("Tessellate Switch Desktop Right");
        t.press("Tessellate Switch Desktop Left");
        t.press("Tessellate Toggle Tiling");
        t.press("Tessellate Switch Desktop Down");
        expect([grid(t), a!.desktops.map((d) => d.id)]).toEqual([["1 2", "3* 4"], ["desktop-1"]]);
        expect(t.kwin.plasma).toEqual(["Right", "Down", "Left", "Up", "Right", "Left", "Down"].map((d) => `slotSwitchDesktop${d}`));
    });

    it("past the edge of a column or row that holds a window adds one there and shows it; back, it goes again", () => {
        const t = dynamic(1);
        t.openAll(["a"]);
        for (const [there, back, want] of [["Right", "Left", ["1 2*"]], ["Left", "Right", ["3* 1"]], ["Down", "Up", ["1", "4*"]], ["Up", "Down", ["5*", "1"]]] as const) {
            t.press(`Tessellate Switch Desktop ${there}`);
            expect(grid(t), there).toEqual(want);
            t.press(`Tessellate Switch Desktop ${back}`);
            expect([grid(t), t.active(), t.kwin.savedRows], back).toEqual([["1*"], "a", 1]);
        }
        expect(t.log).toEqual([]);
    });

    it("stops at an edge whose column or row holds no window, such as the one it just added; a window opened there lets it go on", () => {
        const t = dynamic(1);
        t.openAll(["a"]);
        for (let i = 0; i < 3; i++) t.press("Tessellate Switch Desktop Right");
        expect(grid(t)).toEqual(["1 2*"]);
        t.openAll(["b"]);
        t.press("Tessellate Switch Desktop Right");
        expect(grid(t)).toEqual(["1 2 3*"]);
        // The row holds a and b, if not on the desktop shown: a row below is added.
        t.press("Tessellate Switch Desktop Down");
        expect(grid(t)).toEqual(["1 2 3", "4 5 6*"]);
    });

    it("counts a minimised window, not one on all desktops, as removal does", () => {
        const t = dynamic(1);
        const all = t.open("all");
        all.desktops = [];
        t.settle();
        t.press("Tessellate Switch Desktop Right");
        expect(grid(t)).toEqual(["1*"]);
        const [a] = t.openAll(["a"]);
        a!.minimized = true;
        t.settle();
        t.press("Tessellate Switch Desktop Right");
        expect(grid(t)).toEqual(["1 2*"]);
    });

    it("with Navigation wraps around, wraps and adds nothing, while a moved window still does", () => {
        const t = dynamic(2, 1, true);
        t.openAll(["a", "b"]);
        t.press("Tessellate Switch Desktop Left");
        expect(grid(t)).toEqual(["1 2*"]);
        t.openAll(["c"]);
        t.press("Tessellate Switch Desktop Right");
        expect(grid(t)).toEqual(["1* 2"]);
        t.press("Tessellate Move to Desktop Left");
        expect(grid(t)).toEqual(["3* 1 2"]);
    });

    it("adds nothing with the setting off, to a grid that isn't full, or past KWin's 25 desktops", () => {
        const off = dynamic(1, 1, false, false);
        const short = dynamic(3, 2);
        const full = dynamic(25);
        for (const t of [off, short, full]) {
            t.openAll(["a"]);
            t.press("Tessellate Switch Desktop Left");
            expect(t.kwin.currentDesktop).toBe(t.kwin.desktops[0]);
        }
        expect([off, short, full].map((t) => t.kwin.desktops.length)).toEqual([1, 3, 25]);
    });
});

describe("shortcuts: selection, rotation, resize, stack, float", () => {
    it("grows and shrinks the selection, highlighting it instead of the focused window; focus elsewhere ends it", () => {
        const t = keys();
        const [a, b, c] = t.openAll(["a", "b", "c"]);
        t.press("Tessellate Grow Selection");
        const box = { x: b!.frameGeometry.x, y: b!.frameGeometry.y, width: b!.frameGeometry.width, height: c!.frameGeometry.y + c!.frameGeometry.height - b!.frameGeometry.y };
        expect([t.ui.selection.shown?.rect, t.ui.focus.shown]).toEqual([box, null]);
        t.press("Tessellate Grow Selection");
        expect(t.ui.selection.shown?.rect).toEqual({ x: 8, y: 8, width: 1584, height: 884 });
        t.press("Tessellate Shrink Selection");
        t.press("Tessellate Shrink Selection");
        expect([t.ui.selection.shown, t.ui.focus.shown?.above]).toEqual([null, [c]]);
        t.press("Tessellate Grow Selection");
        t.kwin.activate(a!);
        t.settle();
        expect(t.ui.selection.shown).toBe(null);
    });

    it("rotates the parent of the focused window or the selection, clockwise and back (D18)", () => {
        const t = keys();
        t.openAll(["a", "b", "c"]);
        t.press("Tessellate Toggle Orientation");
        expect(t.tree()).toBe("row[a, row[c, b]]");
        t.press("Tessellate Rotate Counterclockwise");
        expect(t.tree()).toBe("row[a, column[b, c]]");
        t.press("Tessellate Grow Selection");
        t.press("Tessellate Toggle Orientation");
        expect(t.tree()).toBe("column[a, column[b, c]]");
        t.press("Tessellate Toggle Orientation");
        expect(t.tree()).toBe("row[column[b, c], a]");
        t.press("Tessellate Rotate Counterclockwise");
        expect(t.tree()).toBe("column[a, column[b, c]]");
    });

    it("resizes by 48 px a step", () => {
        const t = keys();
        const [a] = t.openAll(["a", "b"]);
        t.kwin.activate(a!);
        t.press("Tessellate Resize Right");
        expect(a!.tile?.absoluteGeometry.width).toBe(848);
        t.press("Tessellate Resize Left");
        expect(a!.tile?.absoluteGeometry.width).toBe(800);
    });

    it("stacks and unstacks the focused window (one tile under a tab-bar header, one member shown)", () => {
        const t = keys();
        t.openAll(["a", "b"]);
        t.press("Tessellate Grow Selection");
        t.press("Tessellate Toggle Stack");
        expect(t.tree()).toMatch(/^column\[_, (a\+b|b\+a)\]$/);
        expect(t.controller.engine.layout(wsKey({ activity: "activity-1", output: "Virtual-0", desktop: "desktop-1" }))).toMatchObject({ kind: "slot", windows: ["{fake-window-1}", "{fake-window-2}"], header: true });
        t.press("Tessellate Toggle Stack");
        expect(t.tree()).toBe("row[a, b]");
    });

    it("floats the focused window or every selected one, raised, and tiles a window it floated again", () => {
        const t = keys();
        const [a, b, c] = t.openAll(["a", "b", "c"]);
        t.press("Tessellate Toggle Float");
        expect([t.tree(), c!.tile, c!.frameGeometry, t.kwin.raised]).toEqual(["row[a, b]", null, { x: 100, y: 100, width: 300, height: 200 }, ["c"]]);
        t.press("Tessellate Toggle Float");
        expect(t.tree()).toBe("row[a, column[b, c]]");
        t.kwin.activate(b!);
        t.press("Tessellate Grow Selection");
        t.press("Tessellate Toggle Float");
        expect([t.tree(), t.kwin.raised]).toEqual(["a", ["c", "b", "c"]]);
        // A window the rules float stays floating.
        t.kwin.activate(a!);
        const dialog = t.open("dialog", { type: { transient: true } });
        t.press("Tessellate Toggle Float");
        expect([t.tree(), dialog.tile]).toEqual(["a", null]);
    });

    it("tiles a window of a floating class, which only floats by default, and floats it again", () => {
        const t = keys();
        t.openAll(["a"]);
        t.controller.configure({ ...DEFAULT_SETTINGS, floatingClasses: ["org.kde.kcalc", "steam"] });
        const calc = t.open("calc", { type: { resourceClass: "org.kde.kcalc" } });
        t.settle();
        expect([t.tree(), calc.tile]).toEqual(["a", null]);
        t.kwin.activate(calc);
        t.press("Tessellate Toggle Float");
        expect(t.tree()).toBe("row[a, calc]");
        // Another list of classes leaves the user's choice alone.
        t.controller.configure({ ...DEFAULT_SETTINGS, floatingClasses: ["org.kde.kcalc"] });
        t.settle();
        expect(t.tree()).toBe("row[a, calc]");
        t.press("Tessellate Toggle Float");
        expect([t.tree(), calc.tile]).toEqual(["a", null]);
        t.press("Tessellate Toggle Float");
        expect(t.tree()).toBe("row[a, calc]");
        // A dialog of a floating class is a dialog: it stays floating.
        const dialog = t.open("calc dialog", { type: { resourceClass: "org.kde.kcalc", transient: true } });
        t.settle();
        t.kwin.activate(dialog);
        t.press("Tessellate Toggle Float");
        expect([t.tree(), dialog.tile]).toEqual(["row[a, calc]", null]);
    });
});

describe("shortcuts: swap (PLAN.md D14)", () => {
    it("swaps the focused window or the selection with the window that way, each tile keeping its size; nothing at the edge, for a floating window or with tiling off", () => {
        const t = keys();
        const [a, b, c] = t.openAll(["a", "b", "c"]);
        t.kwin.activate(a!);
        t.press("Tessellate Resize Right");
        const frames = () => [a, b, c].map((w) => w!.frameGeometry);
        const [fa, fb, fc] = frames();
        t.press("Tessellate Swap Right");
        expect([t.tree(), frames(), t.active()]).toEqual(["row[b, column[a, c]]", [fb, fa, fc], "a"]);
        t.press("Tessellate Swap Down");
        expect([t.tree(), t.active()]).toEqual(["row[b, column[c, a]]", "a"]);
        t.press("Tessellate Swap Right");
        expect([t.tree(), t.kwin.plasma]).toEqual(["row[b, column[c, a]]", []]);
        // A selection swaps whole.
        t.press("Tessellate Grow Selection");
        t.press("Tessellate Swap Left");
        expect([t.tree(), t.selected()]).toEqual(["row[column[c, a], b]", ["c", "a"]]);
        t.kwin.activate(b!);
        t.press("Tessellate Toggle Float");
        t.press("Tessellate Swap Left");
        expect(t.tree()).toBe("column[c, a]");
        t.kwin.activate(a!);
        t.press("Tessellate Toggle Tiling");
        t.press("Tessellate Swap Up");
        t.press("Tessellate Toggle Tiling");
        expect(t.tree()).toBe("column[c, a]");
    });
});

describe("shortcuts: swap desktop", () => {
    /** The desktops' ids in KWin's order, each by its number in the fake ("desktop-<n>"). */
    const ids = (t: ReturnType<typeof keys>) => t.kwin.desktops.map((d) => d.id.replace("desktop-", "")).join(" ");
    const names = (t: ReturnType<typeof keys>) => t.kwin.desktops.map((d) => d.name);
    const swapped = (t: ReturnType<typeof keys>) => t.ui.osd.shown.filter((m) => m.kind === "desktopSwapped");
    const DEFAULT_NAMES = ["Desktop 1", "Desktop 2", "Desktop 3", "Desktop 4"];

    it("swaps the current desktop with its neighbour in the grid, which stays shown; default names follow the places; the opposite arrow swaps back", () => {
        const t = keys({ desktops: 4, desktopRows: 2 });
        const one = t.kwin.desktops[0]!;
        t.openAll(["a"]);
        t.press("Tessellate Swap Desktop Right");
        expect([ids(t), names(t), t.kwin.currentDesktop, t.active()]).toEqual(["2 1 3 4", DEFAULT_NAMES, one, "a"]);
        t.press("Tessellate Swap Desktop Left");
        expect([ids(t), names(t), t.kwin.currentDesktop]).toEqual(["1 2 3 4", DEFAULT_NAMES, one]);
        t.press("Tessellate Swap Desktop Down");
        expect([ids(t), names(t), t.kwin.currentDesktop]).toEqual(["3 2 1 4", DEFAULT_NAMES, one]);
        t.press("Tessellate Swap Desktop Up");
        expect([ids(t), names(t)]).toEqual(["1 2 3 4", DEFAULT_NAMES]);
        // Each names the other desktop as it was named before the swap.
        expect(swapped(t)).toEqual(["Desktop 2", "Desktop 1", "Desktop 3", "Desktop 1"].map((name) => ({ kind: "desktopSwapped", name })));
        expect(t.log).toEqual([]);
    });

    it("past the grid's edge swaps with the other end of the row or column, even with KWin's wrapping off, and never adds desktops", () => {
        const t = keys({ desktops: 3, options: { settings: { dynamicDesktops: true }, wrapDesktops: () => false } });
        t.kwin.setCurrentDesktop(t.kwin.desktops[2]!);
        t.openAll(["a"]);
        t.press("Tessellate Swap Desktop Right");
        expect([ids(t), names(t), t.kwin.currentDesktop.id]).toEqual(["3 2 1", DEFAULT_NAMES.slice(0, 3), "desktop-3"]);
        t.press("Tessellate Swap Desktop Left");
        expect(ids(t)).toBe("1 2 3");
        // One row: no other desktop above or below.
        t.press("Tessellate Swap Desktop Up");
        t.press("Tessellate Swap Desktop Down");
        expect([ids(t), swapped(t).length]).toEqual(["1 2 3", 2]);
    });

    it("skips the empty cells of a short last row as KWin's navigation does; nothing where the desktop is alone in its column, or with one desktop", () => {
        const t = keys({ desktops: 5, desktopRows: 2 });
        // [1 2 3 / 4 5]: from 3, down has only 3 itself.
        t.kwin.setCurrentDesktop(t.kwin.desktops[2]!);
        t.press("Tessellate Swap Desktop Down");
        expect([ids(t), swapped(t)]).toEqual(["1 2 3 4 5", []]);
        // From 5, down wraps round to 2; up from 2's old place goes past the empty cell back to 5.
        t.kwin.setCurrentDesktop(t.kwin.desktops[4]!);
        t.press("Tessellate Swap Desktop Down");
        expect([ids(t), t.kwin.currentDesktop.id]).toEqual(["1 5 3 4 2", "desktop-5"]);
        t.press("Tessellate Swap Desktop Up");
        expect(ids(t)).toBe("1 2 3 4 5");
        const alone = keys();
        const move = vi.spyOn(alone.kwin, "moveDesktop");
        for (const dir of ["Left", "Right", "Up", "Down"]) alone.press(`Tessellate Swap Desktop ${dir}`);
        expect([move.mock.calls, alone.ui.osd.shown]).toEqual([[], []]);
    });

    it("keeps both names when either isn't KWin's default for its place: a name then goes with its desktop", () => {
        const t = keys({ desktops: 3 });
        t.kwin.desktops[1]!.name = "Work";
        t.press("Tessellate Swap Desktop Right");
        expect([ids(t), names(t), swapped(t)]).toEqual(["2 1 3", ["Work", "Desktop 1", "Desktop 3"], [{ kind: "desktopSwapped", name: "Work" }]]);
        // Desktop 1 is in the second place now, so its name is no longer that place's default.
        t.press("Tessellate Swap Desktop Right");
        expect([ids(t), names(t)]).toEqual(["2 3 1", ["Work", "Desktop 3", "Desktop 1"]]);
    });

    it("each desktop keeps its windows, tiles, tiling state and monocle; it acts with tiling off too", () => {
        const t = keys({ desktops: 2 });
        const [one, two] = t.kwin.desktops;
        const [a] = t.openAll(["a", "b"]);
        t.kwin.setCurrentDesktop(two!);
        t.openAll(["c", "d"]);
        t.press("Tessellate Toggle Monocle");
        t.kwin.setCurrentDesktop(one!);
        t.kwin.activate(a!);
        t.press("Tessellate Toggle Tiling");
        t.press("Tessellate Swap Desktop Right");
        const ws = (d: typeof one) => t.controller.engine.state.workspaces.get(wsKey({ activity: "activity-1", output: "Virtual-0", desktop: d!.id }));
        expect([ids(t), t.kwin.currentDesktop, t.tree(0, one), t.tree(0, two), ws(one)?.tiling, ws(two)?.monocle]).toEqual(["2 1", one, "empty", "c+d", false, true]);
        t.press("Tessellate Toggle Tiling");
        expect([t.tree(0, one), t.active()]).toEqual(["row[a, b]", "a"]);
        expect(t.log).toEqual([]);
    });

    it("with dynamic desktops, a desktop the swap leaves empty at the grid's edge goes, as any other", () => {
        const t = keys({ desktops: 3, options: { settings: { dynamicDesktops: true } } });
        const [one, two] = t.kwin.desktops;
        t.kwin.setCurrentDesktop(two!);
        const [x] = t.openAll(["x"]);
        t.kwin.setCurrentDesktop(one!);
        t.openAll(["a"]);
        // Desktop 2 has held a window, and is empty once it closes, but in the middle it stays.
        x!.closeWindow();
        t.settle();
        expect(ids(t)).toBe("1 2 3");
        t.press("Tessellate Swap Desktop Right");
        expect([ids(t), t.kwin.currentDesktop, t.tree(0, one), t.log]).toEqual(["1 3", one, "a", []]);
    });
});

describe("shortcuts: float at the window's own size", () => {
    it("a window KWin kept a tile's size for (moved to another screen while tiled) floats at its own size", () => {
        const t = keys();
        const [, b] = t.openAll(["a", "b"]);
        // Plasma's Window to Next Screen: KWin untiles it and keeps its tile's size (KWIN-NOTES.md 81), and Tessellate tiles it there.
        t.kwin.sendToOutput(b!, t.kwin.outputs[1]!);
        t.settle();
        expect([t.tree(0), t.tree(1)]).toEqual(["a", "b"]);
        t.press("Tessellate Toggle Float");
        expect([t.tree(1), b!.tile]).toEqual(["empty", null]);
        // KWin gave it back the frame it had when tiled there: a tile's size. Tessellate puts its own size back, centred there.
        const f = b!.frameGeometry;
        expect([f.width, f.height, f.x >= 1600]).toEqual([300, 200, true]);
        // Then the user's size is its own.
        b!.frameGeometry = { ...f, width: 500 };
        t.settle();
        t.press("Tessellate Toggle Float");
        t.press("Tessellate Toggle Float");
        expect(b!.frameGeometry.width).toBe(500);
    });
});

describe("shortcuts: tiling on and off (Meta+Y)", () => {
    it("off gives the root back to the user's layout and untiles every window; new windows stay floating; on tiles them all again", () => {
        const t = keys();
        const [a, b] = t.openAll(["a", "b"]);
        t.press("Tessellate Toggle Tiling");
        expect([t.tree(), a!.tile, b!.tile, t.ui.focus.shown]).toEqual(["empty", null, null, null]);
        t.open("c");
        t.settle();
        expect(t.tree()).toBe("empty");
        t.press("Tessellate Grow Selection");
        t.press("Tessellate Toggle Stack");
        t.press("Tessellate Toggle Tiling");
        expect(t.tree()).toBe("row[a, column[b, c]]");
        expect(t.tree(1)).toBe("empty");
    });
});

describe("shortcuts: before KWin has caught up with a move to another screen", () => {
    /** Runs the ticks queued so far, without letting clients ack: a slow client hasn't redrawn yet. */
    const tick = (t: ReturnType<typeof keys>): void => t.ticks.splice(0).forEach((f) => f());

    it("a key pressed before the moved window reaches its new screen in KWin acts where the engine moved it", () => {
        const t = keys({ outputs: THREE_OUTPUTS });
        const [a] = t.openAll(["a", "b"]);
        t.kwin.activate(a!);
        t.settle();
        // Too wide for the portrait screen: KWin resizes it, so it is still on the first screen until its client acks.
        t.controller.trigger("Tessellate Move to Screen Right");
        tick(t);
        expect(a!.output.name).toBe("Virtual-0");
        t.controller.trigger("Tessellate Move to Screen Left");
        tick(t);
        t.settle();
        expect([t.tree(0), t.tree(1), t.tree(2), a!.output.name]).toEqual(["b", "a", "empty", "Virtual-1"]);
        expect(t.kwin.plasma).toEqual([]);
    });

    it("KWin's late report of the window on a screen it has left doesn't move it back", () => {
        const t = keys({ outputs: THREE_OUTPUTS });
        const [a] = t.openAll(["a", "b"]);
        t.openAll(["c"], 2);
        t.kwin.activate(a!);
        t.settle();
        t.controller.trigger("Tessellate Move to Screen Down");
        tick(t);
        t.controller.trigger("Tessellate Move to Screen Right");
        tick(t);
        // The client acks the configure that put it on the laptop's screen, then the last one.
        t.kwin.setOutput(a!, t.kwin.outputs[1]!);
        t.settle();
        expect([t.tree(0), t.tree(1), t.tree(2), a!.output.name]).toEqual(["b", "empty", "row[a, c]", "Virtual-2"]);
    });

    it("KWin's late report of the screen a window left, after it reported it arriving, doesn't move it back (KWIN-NOTES.md 100)", () => {
        const t = keys();
        const [, b] = t.openAll(["a", "b"]);
        t.press("Tessellate Move to Screen Right");
        expect([t.tree(0), t.tree(1)]).toEqual(["a", "b"]);
        t.controller.trigger("Tessellate Move to Screen Left");
        tick(t);
        // KWin moved it at once (a plain move) and reported it here; the driver has put it in its tile here.
        expect([b!.output.name, b!.tile, t.tree(0)]).toEqual(["Virtual-0", t.kwin.rootTile(t.kwin.outputs[0]!, t.kwin.currentDesktop).tiles[1], "row[a, b]"]);
        // The slow client acks a configure from before the move: KWin reports it on the screen it left.
        t.kwin.setOutput(b!, t.kwin.outputs[1]!);
        tick(t);
        expect([t.tree(0), t.tree(1)]).toEqual(["row[a, b]", "empty"]);
        // Then the last one: it fills its tile here, and the arrival is over.
        t.settle();
        expect([t.tree(0), t.tree(1), b!.output.name]).toEqual(["row[a, b]", "empty", "Virtual-0"]);
        // A later move of the user's own (Plasma's Window to Next Screen) is followed.
        t.kwin.sendToOutput(b!, t.kwin.outputs[1]!);
        t.settle();
        expect([t.tree(0), t.tree(1)]).toEqual(["a", "b"]);
    });

    it("a window sent away and back before KWin reported it gone still follows the user's next move, to another desktop", () => {
        const t = keys({ outputs: THREE_OUTPUTS, desktops: 2 });
        const [a] = t.openAll(["a", "b"]);
        t.kwin.activate(a!);
        t.settle();
        t.controller.trigger("Tessellate Move to Screen Down");
        tick(t);
        t.controller.trigger("Tessellate Move to Screen Up");
        tick(t);
        t.settle();
        // Up right after Down undoes it (D16): back where it was, not under b.
        expect([t.tree(0), t.tree(1), a!.output.name]).toEqual(["row[a, b]", "empty", "Virtual-0"]);
        // Plasma's Window to Desktop 2: KWin keeps it in its tile there (KWIN-NOTES.md 87).
        const two = t.kwin.desktops[1]!;
        a!.desktops = [two];
        t.settle();
        expect(t.tree(0)).toBe("b");
        t.kwin.setCurrentDesktop(two);
        t.settle();
        expect(t.tree(0)).toBe("a");
    });

    it("focus onto a screen with no window starts KWin's Switch to Screen from KWin's active screen, the pointer's", () => {
        const t = keys({ outputs: THREE_OUTPUTS });
        t.openAll(["a"], 1);
        t.openAll(["c"], 2);
        t.kwin.activate(t.kwin.windows[0]!);
        t.kwin.movePointer(t.kwin.outputs[2]!);
        // Up from the laptop is the wide screen; from the portrait one, Switch to Screen Above wraps round to itself.
        t.press("Tessellate Focus Up");
        expect(t.kwin.plasma).toEqual(["slotSwitchToRightScreen"]);
    });

    it("from a screen with no window, where KWin activated plasmashell's desktop, focus goes on from that screen; nothing moves the desktop", () => {
        const t = keys({ outputs: THREE_OUTPUTS });
        const [a] = t.openAll(["a"]);
        // Switch to Screen activates the screen's desktop window (KWIN-NOTES.md 139), a window Tessellate ignores.
        const desktop = (o: number) => t.kwin.addWindow({ caption: `desktop ${o}`, output: t.kwin.outputs[o], type: { desktopWindow: true, normalWindow: false } });
        const [laptop, portrait] = [desktop(1), desktop(2)];
        t.press("Tessellate Focus Right");
        expect(t.kwin.plasma).toEqual(["slotSwitchToRightScreen"]);
        t.kwin.activate(portrait);
        t.settle();
        // Left right after Right goes on from the portrait screen, not back to a (D17 retraces within one screen only):
        // left of it is the laptop's, empty too: KWin's Switch to Screen from the active screen, the portrait one.
        t.press("Tessellate Focus Left");
        expect(t.kwin.plasma).toEqual(["slotSwitchToRightScreen", "slotSwitchToLeftScreen"]);
        t.kwin.activate(laptop);
        t.settle();
        // Up from the laptop: the window last focused on the wide screen.
        t.press("Tessellate Focus Up");
        expect(t.active()).toBe("a");
        // With the desktop active, the keys that move windows leave it where it is (and a stays where it is).
        t.kwin.activate(portrait);
        t.settle();
        t.press("Tessellate Move to Screen Left");
        t.press("Tessellate Move to Screen Up");
        expect([portrait.output.name, a!.output.name, t.tree(0)]).toEqual(["Virtual-2", "Virtual-0", "a"]);
    });
});

describe("shortcuts: a window that stays active as it changes workspace", () => {
    // KWin sends no windowActivated for a window that is already active (KWIN-NOTES.md 88, 89): the keys must still act on it.

    it("floating, taken to another desktop by Plasma's action and back, then tiled: the keys move it, not the window focused before it", () => {
        const t = keys({ desktops: 2 });
        const [one, two] = t.kwin.desktops;
        const [, b] = t.openAll(["a", "b"]);
        t.press("Tessellate Toggle Float");
        t.press("Tessellate Move to Desktop Right");
        expect([t.kwin.plasma, b!.desktops.map((d) => d.id), t.active()]).toEqual([["slotWindowToDesktopRight"], [two!.id], "b"]);
        t.press("Tessellate Move to Desktop Left");
        expect([b!.desktops.map((d) => d.id), t.active()]).toEqual([[one!.id], "b"]);
        t.press("Tessellate Toggle Float");
        expect([t.tree(0, one), t.active()]).toEqual(["row[a, b]", "b"]);
        t.press("Tessellate Move to Desktop Right");
        expect([t.kwin.currentDesktop.id, b!.desktops.map((d) => d.id), t.tree(0, two), t.active()]).toEqual([two!.id, [two!.id], "b", "b"]);
    });

    it("tiled, taken to another desktop by Plasma's own action: the keys act on it there", () => {
        const t = keys({ desktops: 2 });
        const [one, two] = t.kwin.desktops;
        const [, b] = t.openAll(["a", "b"]);
        t.kwin.windowToDesktop(1, 0);
        t.settle();
        expect([t.kwin.currentDesktop.id, t.tree(0, two), t.active()]).toEqual([two!.id, "b", "b"]);
        t.press("Tessellate Move to Desktop Left");
        expect([t.kwin.currentDesktop.id, b!.desktops.map((d) => d.id), t.tree(0, one), t.active()]).toEqual([one!.id, [one!.id], "row[a, b]", "b"]);
    });

    it("tiled, sent to another screen by KWin's Window to Screen: the keys act on it there", () => {
        const t = keys();
        const [, b] = t.openAll(["a", "b"]);
        t.openAll(["c"], 1);
        t.kwin.activate(b!);
        t.settle();
        t.kwin.sendToOutput(b!, t.kwin.outputs[1]!);
        t.settle();
        expect([t.tree(0), t.tree(1), t.active()]).toEqual(["a", "row[c, b]", "b"]);
        t.press("Tessellate Move Left");
        expect([t.tree(1), t.active()]).toEqual(["row[b, c]", "b"]);
    });

    it("tiled on a screen unplugged and plugged in again, which Tessellate sends it back to: the keys act on it there", () => {
        const t = keys();
        const right = t.kwin.outputs[1]!;
        t.openAll(["a"]);
        const [b] = t.openAll(["b", "c"], 1);
        t.kwin.activate(b!);
        t.settle();
        t.kwin.unplug(right);
        t.settle();
        t.kwin.plug(right);
        t.settle();
        expect([t.tree(0), t.tree(1), b!.output.name, t.active()]).toEqual(["a", "row[b, c]", "Virtual-1", "b"]);
        t.press("Tessellate Move Right");
        expect([t.tree(1), t.active()]).toEqual(["row[c, b]", "b"]);
    });

    it("floated and tiled again on its desktop: the keys still act on it", () => {
        const t = keys();
        t.openAll(["a", "b"]);
        t.press("Tessellate Toggle Float");
        t.press("Tessellate Toggle Float");
        t.press("Tessellate Move Left");
        expect([t.tree(), t.active()]).toEqual(["row[b, a]", "b"]);
    });
});

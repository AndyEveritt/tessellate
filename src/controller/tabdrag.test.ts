// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// A stack's tab dragged out of its bar, against the fake KWin: the tab bar
// (FakeUi) reports the pointer, its release and Escape, and the controller
// runs the same drag as for a window moved by its title bar (drag.ts): the
// zone query, the outline on the tick after, the drop, cancel and float.

import type { Window } from "kwin-api";
import { describe, expect, it, vi } from "vitest";
import { SLOT_DELAY, ZONE_DELAY } from "./drag.js";
import { setup } from "./setup.testing.js";

const KEY = { activity: "activity-1", output: "Virtual-0", desktop: "desktop-1" };
const OUTPUTS = [
    { name: "Virtual-0", geometry: { x: 0, y: 0, width: 1600, height: 900 } },
    { name: "Virtual-1", geometry: { x: 1600, y: 0, width: 1600, height: 900 } },
];
/** With the default 8 px gap: the left quarter and half of Virtual-0, the whole of Virtual-1. */
const LEFT_QUARTER = { x: 8, y: 8, width: 388, height: 884 };
const LEFT = { x: 8, y: 8, width: 788, height: 884 };
const OTHER = { x: 1608, y: 8, width: 1584, height: 884 };

/** row[a, stack[b, c]] on Virtual-0, c shown; out(w, x, y) and end(w, x, y) play the tab bar's reports. */
function stacked() {
    const t = setup({ outputs: OUTPUTS });
    const open = (caption: string): Window => {
        const w = t.open(caption);
        t.settle();
        return w;
    };
    const a = open("a");
    const b = open("b");
    t.controller.trigger("Tessellate Toggle Stack");
    t.settle();
    const c = open("c");
    const bars = t.ui.tabBars;
    const out = (w: Window, x: number, y: number, overBar = false) => {
        bars.handlers!.dragOut(w, x, y, overBar);
        t.settle();
    };
    const end = (w: Window, x: number, y: number, dropped = true) => {
        bars.handlers!.dragEnd(w, x, y, dropped);
        t.settle();
    };
    return { ...t, a, b, c, bars, out, end };
}

describe("Controller: dragging a tab out of its stack's bar", () => {
    it("leaves its stack once a zone takes effect: the stack shows its next member, the tab is hidden till it lands, and the placeholder stays empty; dropped there, shown and focused", () => {
        const t = stacked();
        expect([t.tree(), t.b.minimized, t.kwin.workspace.activeWindow]).toEqual(["row[a, column[_, b+c]]", true, t.c]);
        // a's left part: nothing moves for 500 ms.
        t.out(t.b, 100, 450);
        expect([t.tree(), t.kwin.outline, t.bars.shown()[0]?.tabs.length]).toEqual(["row[a, column[_, b+c]]", null, 2]);
        t.advance(SLOT_DELAY);
        // b leaves its stack and splits a: hidden in the stack's tile meanwhile (KWin moves nothing). The bar holds the
        // pointer, so it keeps b's tab (dimmed, TabStrip.qml) till the drag ends: a new list of tabs would end it.
        expect([t.tree(), t.b.minimized, t.kwin.outline, t.bars.shown()[0]?.tabs.map((tab) => tab.window), t.bars.shown()[0]?.active]).toEqual([
            "row[row[_, a], column[_, b+c]]", true, LEFT_QUARTER, [t.b, t.c], 1,
        ]);
        const query = vi.spyOn(t.controller.engine, "dropTarget");
        t.out(t.b, 110, 460);
        t.out(t.b, 120, 470);
        // The same zone: no new prediction.
        expect(query).toHaveBeenCalledTimes(2);
        expect(query.mock.results[1]?.value).toBe(query.mock.results[0]?.value);
        t.kwin.writes.length = 0;
        t.end(t.b, 120, 470);
        expect([t.tree(), t.b.minimized, t.b.frameGeometry, t.kwin.workspace.activeWindow, t.kwin.outline, t.bars.shown()[0]?.tabs.map((tab) => tab.window)]).toEqual([
            "row[row[b, a], column[_, c]]", false, LEFT_QUARTER, t.b, null, [t.c],
        ]);
        // Only b's tile: shown after being hidden, it is managed again into it for its frame (KWIN-NOTES.md 51).
        expect(t.kwin.writes).toEqual(["Virtual-0/desktop-1 [0,0] manage b", "Virtual-0/desktop-1 [0,0] unmanage b", "Virtual-0/desktop-1 [0,0] manage b"]);
        expect(t.log).toEqual([]);
    });

    it("dragged out while it is the member shown and focused: the next member shows and takes focus", () => {
        const t = stacked();
        t.out(t.c, 100, 450);
        t.advance(SLOT_DELAY);
        expect([t.tree(), t.c.minimized, t.b.minimized, t.kwin.workspace.activeWindow]).toEqual(["row[row[_, a], column[_, b+c]]", true, false, t.b]);
        t.end(t.c, 100, 450);
        expect([t.tree(), t.c.minimized, t.b.minimized, t.kwin.workspace.activeWindow]).toEqual(["row[row[c, a], column[_, b]]", false, false, t.c]);
        expect(t.log).toEqual([]);
    });

    it("a stack of one: its bar stays, holding the pointer, while its stack is closed up; Escape brings the stack back", () => {
        const t = setup({ outputs: OUTPUTS });
        t.open("a");
        t.settle();
        const b = t.open("b");
        t.settle();
        t.controller.trigger("Tessellate Toggle Stack");
        t.settle();
        expect(t.tree()).toBe("row[a, column[_, b]]");
        const [bar] = t.ui.tabBars.shown();
        t.ui.tabBars.handlers!.dragOut(b, 100, 450, false);
        t.settle();
        t.advance(SLOT_DELAY);
        // A stack of one moves as a stack: the placeholder is one, empty (rules doc difference 22), and its bar there.
        const [moved] = t.ui.tabBars.shown();
        expect([t.tree(), b.minimized, moved?.tabs, moved?.rect.x]).toEqual(["row[column[_, _], a]", true, bar?.tabs, 8]);
        t.ui.cancelKey.press();
        t.ui.tabBars.handlers!.dragEnd(b, 0, 0, false);
        t.settle();
        expect([t.tree(), b.minimized, t.ui.tabBars.shown().length, t.log]).toEqual(["row[a, column[_, b]]", false, 1, []]);
    });

    it("stacks onto another window's middle, and drops on the other output", () => {
        const t = stacked();
        t.out(t.b, 400, 450);
        t.advance(SLOT_DELAY);
        // A stack zone: the layout without b, the stack outlined.
        expect([t.tree(), t.kwin.outline]).toEqual(["row[a, column[_, b+c]]", LEFT]);
        t.end(t.b, 400, 450);
        expect(t.tree()).toBe("row[column[_, a+b], column[_, c]]");
        expect([t.a.minimized, t.b.minimized]).toEqual([true, false]);
        // To the other output: its stack closes up at once, and the other output shows it once its zone takes effect.
        t.out(t.b, 2400, 450);
        expect([t.tree(1), t.a.minimized, t.b.minimized, t.kwin.outline]).toEqual(["empty", false, true, null]);
        t.advance(ZONE_DELAY);
        expect([t.tree(1), t.kwin.outline]).toEqual(["_", OTHER]);
        t.end(t.b, 2400, 450);
        expect([t.tree(0), t.tree(1), t.b.frameGeometry, t.b.minimized]).toEqual(["row[column[_, a], column[_, c]]", "b", OTHER, false]);
    });

    it("cancels back over its own bar and on Escape: back in its stack at once, and the outline goes", () => {
        const t = stacked();
        t.out(t.b, 100, 450);
        t.advance(SLOT_DELAY);
        expect(t.kwin.outline).toEqual(LEFT_QUARTER);
        // Back over the bar (where it reorders): back in its stack, no outline; released there, nothing else happens.
        t.out(t.b, 900, 20, true);
        expect([t.tree(), t.kwin.outline, t.bars.shown()[0]?.tabs.length]).toEqual(["row[a, column[_, b+c]]", null, 2]);
        t.end(t.b, 900, 20, false);
        expect([t.tree(), t.b.minimized, t.kwin.workspace.activeWindow]).toEqual(["row[a, column[_, b+c]]", true, t.c]);
        // Escape, taken while the drag lasts: the drag is cancelled, and the bar told, which reports a release that doesn't drop.
        t.out(t.b, 100, 450);
        t.advance(SLOT_DELAY);
        expect([t.ui.cancelKey.held, t.tree()]).toEqual([true, "row[row[_, a], column[_, b+c]]"]);
        t.ui.cancelKey.press();
        expect([t.kwin.outline, t.bars.calls.at(-1)]).toEqual([null, "cancelDrag"]);
        t.settle();
        expect(t.tree()).toBe("row[a, column[_, b+c]]");
        t.end(t.b, 0, 0, false);
        expect([t.tree(), t.b.minimized, t.kwin.outline, t.ui.cancelKey.held]).toEqual(["row[a, column[_, b+c]]", true, null, false]);
        // Later reports start a new drag.
        t.out(t.b, 100, 450);
        t.advance(SLOT_DELAY);
        expect(t.kwin.outline).toEqual(LEFT_QUARTER);
        expect(t.log).toEqual([]);
    });

    it("Toggle Float during the drag hides the outline and drops it floating under the pointer at its own size", () => {
        const t = stacked();
        t.out(t.b, 400, 450);
        t.controller.trigger("Tessellate Toggle Float");
        t.settle();
        expect(t.kwin.outline).toBeNull();
        t.out(t.b, 600, 500);
        expect(t.kwin.outline).toBeNull();
        const framed: unknown[] = [];
        const show = t.ui.focus.show.bind(t.ui.focus);
        t.ui.focus.show = (rect, desktops, above) => {
            framed.push({ ...rect });
            show(rect, desktops, above);
        };
        t.end(t.b, 600, 500);
        expect([t.tree(), t.b.tile, t.b.minimized, t.kwin.workspace.activeWindow]).toEqual(["row[a, column[_, c]]", null, false, t.b]);
        const f = t.b.frameGeometry;
        expect([f.x <= 600 && 600 < f.x + f.width, f.y <= 500 && 500 < f.y + f.height, f.width < 788]).toEqual([true, true, true]);
        // The focus frame starts on it once it is under the pointer, not where it was (FocusFrame never travels).
        expect(framed.length > 0 && framed.every((r) => JSON.stringify(r) === JSON.stringify(f))).toBe(true);
    });

    it("over a screen with tiling off floats it there, under the pointer", () => {
        const t = stacked();
        t.controller.engine.apply([{ kind: "toggleTiling", ws: { ...KEY, output: "Virtual-1" } }]);
        t.out(t.b, 2400, 450);
        expect(t.kwin.outline).toBeNull();
        t.end(t.b, 2400, 450);
        expect([t.tree(0), t.tree(1), t.b.tile, t.b.output.name]).toEqual(["row[a, column[_, c]]", "empty", null, "Virtual-1"]);
    });

    it("ends when the member closes mid-drag, and hides the outline", () => {
        const t = stacked();
        t.out(t.b, 100, 450);
        t.kwin.closeWindow(t.b);
        expect(t.kwin.outline).toBeNull();
        t.settle();
        // The bar's release of a window that is gone does nothing.
        t.end(t.b, 100, 450);
        expect([t.tree(), t.kwin.outline, t.log]).toEqual(["row[a, column[_, c]]", null, []]);
    });
});

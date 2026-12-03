// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// A stack's tab dragged out of its bar, against the fake KWin: the tab bar
// (FakeUi) reports the pointer, its release and Escape, and the controller
// runs the same drag as for a window moved by its title bar (drag.ts): the
// zone query, the outline on the tick after, the drop, cancel and float.

import type { Window } from "kwin-api";
import { describe, expect, it, vi } from "vitest";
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
    it("outlines where the tab would land on the tick after each report and drops it there, shown and focused; till then nothing moves", () => {
        const t = stacked();
        expect([t.tree(), t.b.minimized, t.kwin.workspace.activeWindow]).toEqual(["row[a, column[_, b+c]]", true, t.c]);
        const query = vi.spyOn(t.controller.engine, "dropTarget");
        // a's left part: b leaves its stack and splits a.
        t.out(t.b, 100, 450);
        expect(t.kwin.outline).toEqual(LEFT_QUARTER);
        t.out(t.b, 110, 460);
        // The same zone: no new prediction.
        expect(query).toHaveBeenCalledTimes(2);
        expect(query.mock.results[1]?.value).toBe(query.mock.results[0]?.value);
        // The member stays hidden in its stack, and the bar shown, until the drop.
        expect([t.tree(), t.b.minimized, t.bars.shown().length]).toEqual(["row[a, column[_, b+c]]", true, 1]);
        t.end(t.b, 110, 460);
        expect([t.tree(), t.b.minimized, t.b.frameGeometry, t.kwin.workspace.activeWindow, t.kwin.outline]).toEqual([
            "row[row[b, a], column[_, c]]", false, LEFT_QUARTER, t.b, null,
        ]);
        expect(t.log).toEqual([]);
    });

    it("stacks onto another window's middle, and drops on the other output", () => {
        const t = stacked();
        t.out(t.b, 400, 450);
        expect(t.kwin.outline).toEqual(LEFT);
        t.end(t.b, 400, 450);
        expect(t.tree()).toBe("row[column[_, a+b], column[_, c]]");
        expect([t.a.minimized, t.b.minimized]).toEqual([true, false]);
        t.out(t.b, 2400, 450);
        expect(t.kwin.outline).toEqual(OTHER);
        t.end(t.b, 2400, 450);
        expect([t.tree(0), t.tree(1), t.b.frameGeometry, t.b.minimized]).toEqual(["row[column[_, a], column[_, c]]", "b", OTHER, false]);
    });

    it("cancels back over its own bar and on Escape: nothing moves, and the outline goes", () => {
        const t = stacked();
        t.out(t.b, 100, 450);
        expect(t.kwin.outline).toEqual(LEFT_QUARTER);
        // Back over the bar (where it reorders): no outline; released there, nothing else happens.
        t.out(t.b, 900, 20, true);
        expect(t.kwin.outline).toBeNull();
        t.end(t.b, 900, 20, false);
        expect([t.tree(), t.b.minimized, t.kwin.workspace.activeWindow]).toEqual(["row[a, column[_, b+c]]", true, t.c]);
        // Escape, taken while the drag lasts: the drag is cancelled, and the bar told, which reports a release that doesn't drop.
        t.out(t.b, 100, 450);
        expect(t.ui.cancelKey.held).toBe(true);
        t.ui.cancelKey.press();
        expect([t.kwin.outline, t.bars.calls.at(-1)]).toEqual([null, "cancelDrag"]);
        t.end(t.b, 0, 0, false);
        expect([t.tree(), t.b.minimized, t.kwin.outline, t.ui.cancelKey.held]).toEqual(["row[a, column[_, b+c]]", true, null, false]);
        // Later reports start a new drag.
        t.out(t.b, 100, 450);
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

// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Dragging tiled windows against the fake KWin (drag.ts): COSMIC's delays
// before a zone takes effect, the layouts the drag shows meanwhile (live
// reflow) and the size the dragged window takes there, drops into zones on
// this and the other output, cancelling, dropping floating, and what can
// happen mid-drag.

import type { Window } from "kwin-api";
import { describe, expect, it, vi } from "vitest";
import { SLOT_DELAY, ZONE_DELAY } from "./drag.js";
import { setup } from "./setup.testing.js";

const KEY = { activity: "activity-1", output: "Virtual-0", desktop: "desktop-1" };
const OUTPUTS = [
    { name: "Virtual-0", geometry: { x: 0, y: 0, width: 1600, height: 900 } },
    { name: "Virtual-1", geometry: { x: 1600, y: 0, width: 1600, height: 900 } },
];
/** With the default 8 px gap: the left and right halves of Virtual-0, the whole of each output. */
const LEFT = { x: 8, y: 8, width: 788, height: 884 };
const RIGHT = { x: 804, y: 8, width: 788, height: 884 };
const WHOLE = { x: 8, y: 8, width: 1584, height: 884 };
const OTHER = { x: 1608, y: 8, width: 1584, height: 884 };
/** The dragged window's sizes: in half or the whole of an output, as a stack's member there (below its 32 px tab bar), and floating (as the fake opens windows). */
const HALF = { width: 788, height: 884 };
const FULL = { width: 1584, height: 884 };
const STACKED_HALF = { width: 788, height: 856 };
const STACKED_WHOLE = { width: 1584, height: 856 };
const FLOAT = { width: 300, height: 200 };
/** A window's frame size. */
const size = (w: Window) => ({ width: w.frameGeometry.width, height: w.frameGeometry.height });

/** row[a, b] on Virtual-0; drag(w, ...points) starts dragging w's title bar, steps through the points, and runs the tick after. */
function two() {
    const t = setup({ outputs: OUTPUTS });
    const a = t.open("a");
    const b = t.open("b");
    t.settle();
    const drag = (w: Window, ...points: [number, number][]) => {
        const f = w.frameGeometry;
        t.kwin.startMove(w, { x: f.x + 100, y: f.y + 10 });
        for (const [x, y] of points) t.kwin.stepMove(w, { x, y });
        t.settle();
    };
    const drop = (w: Window) => {
        t.kwin.finishMove(w);
        t.settle();
    };
    /** A step to (x, y), and its tick. */
    const step = (w: Window, x: number, y: number) => {
        t.kwin.stepMove(w, { x, y });
        t.settle();
    };
    return { ...t, a, b, drag, drop, step };
}

describe("Controller: dragging a tiled window", () => {
    it("keeps the slot for 500 ms, then closes it up and opens the placeholder where the window will land; drops it there", () => {
        const t = two();
        const slot = t.b.tile;
        t.drag(t.b, [100, 450]);
        t.settle();
        // KWin untiled it on the first motion; its slot stays, empty, and nothing is in effect yet.
        expect([t.b.tile, slot?.windows, t.tree(), t.kwin.outline]).toEqual([null, [], "row[a, _]", null]);
        t.advance(SLOT_DELAY - 1);
        expect([t.tree(), t.kwin.outline]).toEqual(["row[a, _]", null]);
        // The pointer hasn't moved: the clock's wait takes it there.
        t.advance(1);
        expect([t.tree(), t.a.frameGeometry, size(t.b), t.kwin.outline]).toEqual(["row[_, a]", RIGHT, HALF, null]);
        // The window shows where it lands, so KWin's outline never does.
        t.step(t.b, 110, 450);
        expect([size(t.b), t.kwin.outline]).toEqual([HALF, null]);
        // The drop writes nothing but the window into the placeholder's tile.
        t.kwin.writes.length = 0;
        t.drop(t.b);
        expect([t.tree(), t.b.frameGeometry, t.a.frameGeometry, t.kwin.outline]).toEqual(["row[b, a]", LEFT, RIGHT, null]);
        expect(t.kwin.writes).toEqual(["Virtual-0/desktop-1 [0] manage b"]);
        expect(t.log).toEqual([]);
    });

    it("works the zone out once per tick, and runs no new prediction while it stays the same", () => {
        const t = two();
        const query = vi.spyOn(t.controller.engine, "dropTarget");
        t.drag(t.b, [100, 440], [100, 450]);
        t.settle();
        expect(query).toHaveBeenCalledTimes(1);
        t.step(t.b, 110, 460);
        expect(query).toHaveBeenCalledTimes(2);
        expect(query.mock.results[1]?.value).toBe(query.mock.results[0]?.value);
    });

    it("takes a new zone 150 ms after the pointer left the one in effect, the placeholder and its gaps holding it; released before, the new zone counts at once", () => {
        const t = two();
        t.drag(t.b, [100, 450]);
        t.advance(SLOT_DELAY);
        expect(t.tree()).toBe("row[_, a]");
        // Over the placeholder, and the gap beside it: the zone in effect holds, however long.
        t.step(t.b, 300, 200);
        t.step(t.b, 800, 450);
        t.advance(1000);
        expect([t.tree(), size(t.b)]).toEqual(["row[_, a]", HALF]);
        // a's right part, as a now is: a split to its right, once 150 ms have passed.
        t.step(t.b, 1500, 450);
        t.advance(ZONE_DELAY - 1);
        expect([t.tree(), size(t.b)]).toEqual(["row[_, a]", HALF]);
        t.advance(1);
        expect([t.tree(), t.a.frameGeometry, size(t.b)]).toEqual(["row[a, _]", LEFT, HALF]);
        // Back to a's left part, now on the left, and released within 150 ms: it lands there, where it was released
        // (unlike COSMIC's Z22, PLAN.md decisions log, Q27), not where the outline showed.
        t.step(t.b, 100, 450);
        t.advance(ZONE_DELAY - 1);
        expect([t.tree(), size(t.b)]).toEqual(["row[a, _]", HALF]);
        t.drop(t.b);
        expect([t.tree(), t.b.frameGeometry, t.a.frameGeometry]).toEqual(["row[b, a]", LEFT, RIGHT]);
    });

    it("released within 500 ms of leaving its own slot, over another window's zone: drops there at once", () => {
        const t = two();
        t.drag(t.b, [100, 450]);
        t.advance(SLOT_DELAY - 1);
        expect([t.tree(), size(t.b), t.kwin.outline]).toEqual(["row[a, _]", HALF, null]);
        t.drop(t.b);
        expect([t.tree(), t.b.frameGeometry, t.a.frameGeometry, t.kwin.outline]).toEqual(["row[b, a]", LEFT, RIGHT, null]);
        expect(t.log).toEqual([]);
    });

    it("released with the pointer still after a stack zone took effect, it stacks, though the stack's window has grown under the pointer", () => {
        const t = two();
        t.drag(t.b, [400, 450]);
        t.advance(SLOT_DELAY);
        // a fills the screen, b takes a member's size; the pointer is now over a's left part.
        expect([t.tree(), size(t.b), t.kwin.outline]).toEqual(["a", STACKED_WHOLE, null]);
        // b's resize, acked, moved its frame with no step: with the pointer where it was, the zone stays however long.
        t.advance(1000);
        expect([t.tree(), size(t.b)]).toEqual(["a", STACKED_WHOLE]);
        t.drop(t.b);
        expect([t.tree(), t.a.minimized, t.b.minimized]).toEqual(["column[_, a+b]", true, false]);
    });

    it("holds a stack zone in effect while the pointer stays in the middle third that gave it, though the target has grown and it is over its left part now", () => {
        const t = two();
        t.drag(t.b, [400, 450]);
        t.advance(SLOT_DELAY);
        expect([t.tree(), size(t.b)]).toEqual(["a", STACKED_WHOLE]);
        // Jitter within a's old middle third, with a step: over the grown a's left part, the stack holds past 150 ms.
        t.step(t.b, 410, 460);
        t.advance(ZONE_DELAY * 2);
        expect([t.tree(), size(t.b)]).toEqual(["a", STACKED_WHOLE]);
        // And with no step, the window's frame changing as KWin catches up (KWIN-NOTES.md 189).
        t.kwin.cursor = { x: 395, y: 445 };
        const f = t.b.frameGeometry;
        t.b.frameGeometry = { x: f.x - 15, y: f.y - 15, width: f.width, height: f.height };
        t.settle();
        t.advance(ZONE_DELAY * 2);
        expect([t.tree(), size(t.b)]).toEqual(["a", STACKED_WHOLE]);
        // Out of it, towards a's left edge: the split, 150 ms later.
        t.step(t.b, 150, 450);
        t.advance(ZONE_DELAY - 1);
        expect(t.tree()).toBe("a");
        t.advance(1);
        expect([t.tree(), size(t.b)]).toEqual(["row[_, a]", HALF]);
        // The area went with the zone: back in it, the pointer is over the placeholder, and the split holds.
        t.step(t.b, 400, 450);
        t.advance(ZONE_DELAY * 2);
        expect([t.tree(), size(t.b)]).toEqual(["row[_, a]", HALF]);
        t.drop(t.b);
        expect(t.tree()).toBe("row[b, a]");
    });

    it("released within 150 ms of a nudge within the stack after a stack zone took effect, it still stacks: a release inside the zone in effect lands there", () => {
        const t = two();
        t.drag(t.b, [400, 450]);
        t.advance(SLOT_DELAY);
        expect([t.tree(), size(t.b), t.kwin.outline]).toEqual(["a", STACKED_WHOLE, null]);
        // Nudged: over a's left part of the grown a, which waits its 150 ms.
        t.step(t.b, 401, 451);
        t.advance(ZONE_DELAY - 1);
        expect([t.tree(), size(t.b), t.kwin.outline]).toEqual(["a", STACKED_WHOLE, null]);
        t.drop(t.b);
        expect([t.tree(), t.a.minimized, t.b.minimized]).toEqual(["column[_, a+b]", true, false]);
    });

    it("moved out of the stack's rectangle after a stack zone took effect and released within 150 ms, it drops into the zone waiting there", () => {
        const t = two();
        const c = t.open("c");
        t.settle();
        expect(t.tree()).toBe("row[a, column[b, c]]");
        t.drag(c, [400, 450]);
        t.advance(SLOT_DELAY);
        expect([t.tree(), size(c)]).toEqual(["row[a, b]", STACKED_HALF]);
        // Over b's left part, outside a's rectangle, released before its 150 ms: b's split, not the stack.
        t.step(c, 1000, 450);
        t.advance(ZONE_DELAY - 1);
        expect(size(c)).toEqual(STACKED_HALF);
        t.drop(c);
        expect(t.tree()).toBe("row[a, row[c, b]]");
    });

    it("released over its own slot, before it has closed, it cancels, however long it was held there or elsewhere", () => {
        const t = two();
        t.drag(t.b, [1200, 450]);
        t.advance(1000);
        t.drop(t.b);
        expect([t.tree(), t.b.frameGeometry]).toEqual(["row[a, b]", RIGHT]);
        // Over a's left part for less than 500 ms, then back over its slot: back in it.
        t.drag(t.b, [100, 450]);
        t.advance(SLOT_DELAY - 100);
        t.step(t.b, 1200, 450);
        t.drop(t.b);
        expect([t.tree(), t.b.frameGeometry, t.kwin.outline]).toEqual(["row[a, b]", RIGHT, null]);
    });

    it("released over the placeholder, the zone in effect counts, even with another zone waiting just before", () => {
        const t = two();
        t.drag(t.b, [100, 450]);
        t.advance(SLOT_DELAY);
        expect(t.tree()).toBe("row[_, a]");
        // Over a's right part for less than 150 ms, then back over the placeholder: it holds.
        t.step(t.b, 1500, 450);
        t.advance(ZONE_DELAY - 50);
        t.step(t.b, 300, 200);
        t.drop(t.b);
        expect([t.tree(), t.b.frameGeometry, t.a.frameGeometry]).toEqual(["row[b, a]", LEFT, RIGHT]);
    });

    it("counts the time out of the zone in effect from when the pointer left it: a step back into it resets nothing", () => {
        const t = two();
        const c = t.open("c");
        t.settle();
        expect(t.tree()).toBe("row[a, column[b, c]]");
        // c onto a's middle third: a stack; the layout shows the tree without c, and the outline the stack.
        t.drag(c, [400, 450]);
        t.advance(SLOT_DELAY);
        expect([t.tree(), size(c)]).toEqual(["row[a, b]", STACKED_HALF]);
        // Out to b's middle, back over a's, and out to b's again after 100 ms: b's takes effect 150 ms after the first leave.
        t.step(c, 1200, 450);
        t.advance(50);
        t.step(c, 400, 450);
        t.advance(50);
        t.step(c, 1200, 450);
        expect([t.tree(), size(c)]).toEqual(["row[a, b]", STACKED_HALF]);
        t.advance(ZONE_DELAY - 100);
        expect([t.tree(), size(c)]).toEqual(["row[a, b]", STACKED_HALF]);
        t.drop(c);
        expect(t.tree()).toBe("row[a, column[_, b+c]]");
    });

    it("stacks, splits and inserts into groups as COSMIC does (§10)", () => {
        const t = two();
        const c = t.open("c");
        t.settle();
        expect(t.tree()).toBe("row[a, column[b, c]]");
        // The column's top band: c goes first in it.
        t.drag(c, [1200, 45]);
        t.advance(SLOT_DELAY);
        t.drop(c);
        expect(t.tree()).toBe("row[a, column[c, b]]");
        // a's middle third: a stack (a header tile over its members).
        t.drag(c, [400, 450]);
        t.advance(SLOT_DELAY);
        expect([size(c), t.kwin.outline]).toEqual([STACKED_HALF, null]);
        t.drop(c);
        expect(t.tree()).toBe("row[column[_, a+c], b]");
    });

    it("cancels over its own slot and on Escape, which it takes while the drag lasts: the layout as it was at once, back in its slot on release, not floating", () => {
        const t = two();
        const slot = t.b.tile;
        // Away and back over its own slot within 500 ms: nothing took effect.
        t.drag(t.b, [100, 450]);
        t.advance(SLOT_DELAY - 100);
        t.step(t.b, 1200, 450);
        t.drop(t.b);
        expect([t.tree(), t.b.tile, t.b.frameGeometry]).toEqual(["row[a, b]", slot, RIGHT]);
        expect(t.ui.cancelKey.held).toBe(false);
        t.drag(t.b, [100, 450]);
        t.advance(SLOT_DELAY);
        expect([t.ui.cancelKey.held, t.tree(), size(t.b)]).toEqual([true, "row[_, a]", HALF]);
        // KWin never sees the key (KWIN-NOTES.md 178): its move goes on till the release, with nothing shown and the slot open again.
        t.ui.cancelKey.press();
        expect(t.kwin.outline).toBeNull();
        t.settle();
        expect([t.tree(), t.a.frameGeometry, t.kwin.outline]).toEqual(["row[a, _]", LEFT, null]);
        t.step(t.b, 1500, 450);
        t.advance(1000);
        expect([t.tree(), t.kwin.outline]).toEqual(["row[a, _]", null]);
        t.drop(t.b);
        expect([t.tree(), t.b.tile, t.kwin.outline, t.ui.cancelKey.held]).toEqual(["row[a, b]", slot, null, false]);
        // Still tiled for Toggle Float: it floats.
        t.controller.trigger("Tessellate Toggle Float");
        t.settle();
        expect(t.tree()).toBe("a");
    });

    it("Toggle Float during the drag closes the slot, hides the outline and drops it floating where it is; again, and a zone takes effect anew", () => {
        const t = two();
        t.drag(t.b, [100, 450]);
        t.advance(SLOT_DELAY);
        t.controller.trigger("Tessellate Toggle Float");
        expect(t.kwin.outline).toBeNull();
        t.settle();
        // The layout as the drop will leave it.
        expect([t.tree(), t.a.frameGeometry]).toEqual(["a", WHOLE]);
        t.step(t.b, 1500, 450);
        t.advance(1000);
        expect([t.tree(), size(t.b), t.kwin.outline]).toEqual(["a", FLOAT, null]);
        // Dropped floating: at its floating size, where it was dropped.
        t.drop(t.b);
        expect([t.tree(), t.b.tile, size(t.b)]).toEqual(["a", null, FLOAT]);
        // A second press tiles it again (the user floated it).
        t.kwin.activate(t.b);
        t.controller.trigger("Tessellate Toggle Float");
        t.settle();
        expect(t.tree()).toBe("row[a, b]");
        t.drag(t.b, [100, 450]);
        t.controller.trigger("Tessellate Toggle Float");
        t.controller.trigger("Tessellate Toggle Float");
        t.settle();
        expect([t.tree(), size(t.b)]).toEqual(["a", HALF]);
        // The slot closed: the next zone takes effect after 150 ms.
        t.advance(ZONE_DELAY);
        expect([t.tree(), size(t.b)]).toEqual(["row[_, a]", HALF]);
        t.drop(t.b);
        expect(t.tree()).toBe("row[b, a]");
    });

    it("closes the slot as the pointer goes to another output, where zones start with none in effect; drops on it, whichever output KWin says the window is on", () => {
        const t = two();
        t.drag(t.b, [2400, 450]);
        t.settle();
        expect([t.tree(0), t.tree(1), t.a.frameGeometry, size(t.b), t.kwin.outline]).toEqual(["a", "empty", WHOLE, HALF, null]);
        t.advance(ZONE_DELAY);
        expect([t.tree(0), t.tree(1), size(t.b)]).toEqual(["a", "_", FULL]);
        t.kwin.writes.length = 0;
        t.drop(t.b);
        expect([t.tree(0), t.tree(1), t.b.frameGeometry]).toEqual(["a", "b", OTHER]);
        expect(t.kwin.writes).toEqual(["Virtual-1/desktop-1 [0] manage b"]);
        // Back onto a's middle, with KWin moving it to that output during the drag: a stack zone outlines the stack, the layout without b.
        t.drag(t.b, [800, 450]);
        t.b.frameGeometry = { x: 600, y: 300, width: 400, height: 300 };
        t.kwin.flush();
        t.advance(ZONE_DELAY);
        expect([t.tree(0), t.tree(1), size(t.b)]).toEqual(["a", "empty", STACKED_WHOLE]);
        t.drop(t.b);
        expect([t.tree(0), t.tree(1)]).toEqual(["column[_, a+b]", "empty"]);
    });

    it("released on another output before a zone took effect there, it drops into the zone under the pointer, also with no step since it got there (KWIN-NOTES.md 165)", () => {
        const t = two();
        t.drag(t.b, [2400, 450]);
        expect([t.tree(0), t.tree(1)]).toEqual(["a", "empty"]);
        t.drop(t.b);
        expect([t.tree(0), t.tree(1)]).toEqual(["a", "b"]);
        t.drag(t.b, [2400, 450]);
        // KWin held the move for a client that hadn't redrawn: the pointer is over a's left part, with no step to say so.
        t.kwin.cursor = { x: 100, y: 450 };
        t.drop(t.b);
        expect([t.tree(0), t.tree(1), t.b.frameGeometry]).toEqual(["row[b, a]", "empty", LEFT]);
    });

    it("drops into the zone even when KWin's Shift snap tiled it elsewhere on release; snapped into its own tile, it was over its own slot: cancelled", () => {
        const t = two();
        t.drag(t.b, [100, 450]);
        t.advance(SLOT_DELAY);
        t.kwin.dropInTile(t.a.tile!, t.b);
        t.drop(t.b);
        expect(t.tree()).toBe("row[b, a]");
        const slot = t.a.tile!;
        t.drag(t.a, [1200, 450]);
        t.kwin.dropInTile(slot, t.a);
        t.drop(t.a);
        expect([t.tree(), t.a.tile]).toEqual(["row[b, a]", slot]);
    });

    it("undoes KWin's maximise at the top edge, unless dropped floating", () => {
        const t = two();
        t.drag(t.b, [800, 2]);
        t.advance(SLOT_DELAY);
        t.b.setMaximize(true, true);
        t.drop(t.b);
        expect([t.tree(), t.b.maximizeMode]).toEqual(["column[b, a]", 0]);
        t.drag(t.b, [800, 2]);
        t.controller.trigger("Tessellate Toggle Float");
        t.b.setMaximize(true, true);
        t.drop(t.b);
        expect([t.tree(), t.b.maximizeMode]).toEqual(["a", 3]);
        // Unmaximised, it floats: the user dropped it floating.
        t.b.setMaximize(false, false);
        t.settle();
        expect([t.tree(), t.b.tile]).toEqual(["a", null]);
    });

    it("keeps up with the tree changing mid-drag: the layout and the preview are worked out again, the dragged slot left empty", () => {
        const t = two();
        t.drag(t.b, [100, 450]);
        t.settle();
        const c = t.open("c");
        t.settle();
        expect(t.tree()).toBe("row[a, column[_, c]]");
        expect(c.frameGeometry).toEqual({ x: 804, y: 454, width: 788, height: 438 });
        // b leaves its slot first, so c takes the right half: a's left part splits a.
        t.advance(SLOT_DELAY);
        expect([t.tree(), size(t.b)]).toEqual(["row[row[_, a], c]", { width: 388, height: 884 }]);
        // c closes: the preview is worked out again, the zone still in effect.
        t.kwin.closeWindow(c);
        t.settle();
        expect([t.tree(), size(t.b)]).toEqual(["row[_, a]", HALF]);
        t.drop(t.b);
        expect([t.tree(), t.log]).toEqual(["row[b, a]", []]);
    });

    it("forgets a window closed mid-drag, hides the outline, and the layout is the engine's again", () => {
        const t = two();
        t.drag(t.b, [100, 450]);
        t.advance(SLOT_DELAY);
        expect(t.tree()).toBe("row[_, a]");
        t.kwin.closeWindow(t.b);
        expect(t.kwin.outline).toBeNull();
        t.settle();
        expect([t.tree(), t.a.frameGeometry, t.kwin.outline, t.log]).toEqual(["a", WHOLE, null, []]);
    });

    it("dragged from where it was alone, its screen shows nothing tiled once its slot closes; Escape brings it back", () => {
        const t = setup({ outputs: OUTPUTS });
        const a = t.open("a");
        t.settle();
        t.kwin.startMove(a, { x: 100, y: 20 });
        t.kwin.stepMove(a, { x: 2400, y: 450 });
        t.settle();
        expect([t.tree(0), t.tree(1)]).toEqual(["empty", "empty"]);
        t.advance(ZONE_DELAY);
        expect([t.tree(0), t.tree(1)]).toEqual(["empty", "_"]);
        t.ui.cancelKey.press();
        t.settle();
        expect([t.tree(0), t.tree(1)]).toEqual(["_", "empty"]);
        t.kwin.finishMove(a);
        t.settle();
        expect([t.tree(0), t.tree(1), t.log]).toEqual(["a", "empty", []]);
    });

    it("shows the tab bars, the focus frame and the selection as the layout on screen has them", () => {
        const t = two();
        t.controller.trigger("Tessellate Toggle Stack");
        t.settle();
        const c = t.open("c");
        t.settle();
        expect(t.tree()).toBe("row[a, column[_, b+c]]");
        const [bar] = t.ui.tabBars.shown();
        expect([bar?.rect.x, bar?.rect.width, t.ui.focus.shown?.above]).toEqual([804, 788, [c]]);
        // a to the other screen: the stack takes the whole of this one, its bar and c's focus frame with it.
        t.drag(t.a, [2400, 450]);
        t.settle();
        expect(t.tree()).toBe("column[_, b+c]");
        const [wide] = t.ui.tabBars.shown();
        expect([wide?.rect.x, wide?.rect.width, wide?.tabs.map((tab) => tab.window)]).toEqual([8, 1584, [t.b, c]]);
        expect(t.ui.focus.shown?.rect.width).toBe(1584);
        t.drop(t.a);
        expect([t.tree(0), t.tree(1)]).toEqual(["column[_, b+c]", "a"]);
    });

    it("in monocle: the screen is one slot, so the drag cancels there and nothing reflows; another screen takes it", () => {
        const t = two();
        t.controller.engine.apply([{ kind: "toggleMonocle", ws: KEY }]);
        t.drag(t.b, [100, 450]);
        t.advance(SLOT_DELAY);
        expect(t.kwin.outline).toBeNull();
        t.drop(t.b);
        expect(t.tree()).toBe("a+b");
        t.drag(t.b, [2400, 450]);
        t.advance(ZONE_DELAY);
        expect([t.tree(0), t.tree(1)]).toEqual(["a", "_"]);
        t.drop(t.b);
        expect([t.tree(0), t.tree(1)]).toEqual(["a", "b"]);
    });

    it("drops on a screen with tiling off as KWin does: floating there, no outline of ours", () => {
        const t = two();
        t.controller.engine.apply([{ kind: "toggleTiling", ws: { ...KEY, output: "Virtual-1" } }]);
        t.drag(t.b, [2400, 450]);
        t.advance(1000);
        expect([t.tree(0), size(t.b)]).toEqual(["a", FLOAT]);
        t.b.frameGeometry = { x: 2200, y: 300, width: 400, height: 300 };
        t.kwin.flush();
        t.drop(t.b);
        expect([t.tree(0), t.tree(1), t.b.tile]).toEqual(["a", "empty", null]);
        // Tiling on again there tiles it.
        t.kwin.activate(t.b);
        t.controller.trigger("Tessellate Toggle Tiling");
        t.settle();
        expect(t.tree(1)).toBe("b");
        // Released over that screen while KWin still has most of it on this one: it floats here.
        t.controller.trigger("Tessellate Toggle Tiling");
        t.settle();
        t.drag(t.a, [2400, 450]);
        t.drop(t.a);
        expect([t.tree(0), t.a.tile]).toEqual(["empty", null]);
    });

    it("leaves a floating window's drag to KWin", () => {
        const t = two();
        const f = t.open("f", { type: { transient: true } });
        t.settle();
        t.kwin.startMove(f, { x: 150, y: 110 });
        t.kwin.stepMove(f, { x: 100, y: 450 });
        t.advance(SLOT_DELAY);
        // Nor is Escape taken: KWin cancels the move itself.
        expect([t.kwin.outline, t.ui.cancelKey.held, t.tree()]).toEqual([null, false, "row[a, b]"]);
        f.frameGeometry = { x: 2200, y: 300, width: 400, height: 300 };
        t.kwin.flush();
        t.drop(f);
        expect([t.tree(0), t.tree(1), f.tile]).toEqual(["row[a, b]", "empty", null]);
    });
});

describe("Controller: a dragged window takes the size it will land at", () => {
    /** row[a, column[b, c]]: c's own slot is the screen's bottom right quarter. */
    function three() {
        const t = two();
        const c = t.open("c");
        t.settle();
        expect(t.tree()).toBe("row[a, column[b, c]]");
        return { ...t, c };
    }
    const QUARTER = { width: 788, height: 438 };
    const SPLIT = { width: 388, height: 884 };

    it("leaves its tile at its tile's size as KWin's move starts, in the same turn: one configure, and never the pre-tile size", () => {
        const t = three();
        const before = t.kwin.configures(t.c).length;
        const showOutline = vi.spyOn(t.kwin.workspace, "showOutline");
        t.kwin.startMove(t.c, { x: 1000, y: 470 });
        // Out of its tile in the Started handler, before KWin's first motion untiles it to its pre-tile size.
        expect(t.c.tile).toBeNull();
        t.kwin.stepMove(t.c, { x: 1000, y: 480 });
        t.settle();
        expect([t.tree(), size(t.c), t.kwin.configures(t.c).slice(before)]).toEqual(["row[a, column[b, _]]", QUARTER, [QUARTER]]);
        t.advance(SLOT_DELAY);
        t.kwin.finishMove(t.c);
        t.settle();
        expect([t.tree(), size(t.c), showOutline.mock.calls]).toEqual(["row[a, column[b, c]]", QUARTER, []]);
    });

    it("counts a frame change with no step as one: a move KWin stalled on a slow client catches up on its ack, and the pointer at rest still gets its zone", () => {
        const t = three();
        t.kwin.startMove(t.c, { x: 1000, y: 470 });
        t.settle();
        // Until the client acks, KWin swallows the motions with no step (KWIN-NOTES.md 185): the pointer goes on to a's left part.
        t.kwin.cursor = { x: 100, y: 450 };
        t.settle();
        t.advance(SLOT_DELAY);
        expect([t.tree(), size(t.c)]).toEqual(["row[a, column[b, _]]", QUARTER]);
        // The ack: KWin puts the window under the pointer, still with no step (189).
        const before = t.kwin.configures(t.c).length;
        t.c.frameGeometry = { x: 0, y: 440, width: QUARTER.width, height: QUARTER.height };
        t.settle();
        t.advance(SLOT_DELAY);
        // The zone took effect with no motion, and the fit's own frame change asked for nothing more (settle allows 20 ticks).
        expect([t.tree(), size(t.c), t.kwin.configures(t.c).slice(before)]).toEqual(["row[row[_, a], b]", SPLIT, [SPLIT]]);
        t.advance(1000);
        expect(t.kwin.configures(t.c).slice(before)).toEqual([SPLIT]);
        t.kwin.finishMove(t.c);
        t.settle();
        expect([t.tree(), size(t.c)]).toEqual(["row[row[c, a], b]", SPLIT]);
    });

    it("takes the size of each zone that takes effect, once, in the same turn as the layout; Escape gives it its own slot's again", () => {
        const t = three();
        const showOutline = vi.spyOn(t.kwin.workspace, "showOutline");
        t.drag(t.c, [100, 450]);
        const before = t.kwin.configures(t.c).length;
        t.advance(SLOT_DELAY);
        // a's left part: a split, the placeholder a quarter of the screen wide.
        expect([t.tree(), size(t.c)]).toEqual(["row[row[_, a], b]", SPLIT]);
        // Over the placeholder, however long: nothing more is asked of it.
        t.step(t.c, 120, 400);
        t.advance(1000);
        expect(t.kwin.configures(t.c).slice(before)).toEqual([SPLIT]);
        // b's middle: a stack, its member's frame below the tab bar.
        t.step(t.c, 1200, 450);
        t.advance(ZONE_DELAY);
        expect([t.tree(), size(t.c), t.kwin.configures(t.c).slice(before)]).toEqual(["row[a, b]", STACKED_HALF, [SPLIT, STACKED_HALF]]);
        t.ui.cancelKey.press();
        t.settle();
        expect([t.tree(), size(t.c), showOutline.mock.calls]).toEqual(["row[a, column[b, _]]", QUARTER, []]);
        t.kwin.finishMove(t.c);
        t.settle();
        expect([t.tree(), size(t.c)]).toEqual(["row[a, column[b, c]]", QUARTER]);
    });

    it("never asks for the size its client still has while it hasn't acked another: once it has (KWIN-NOTES.md 113)", () => {
        const t = three();
        t.drag(t.c, [100, 450]);
        // A slow client: KWin sends the zone's size, which it doesn't ack yet.
        t.kwin.stall(t.c, true);
        t.advance(SLOT_DELAY);
        expect([t.tree(), size(t.c), t.kwin.configures(t.c).at(-1)]).toEqual(["row[row[_, a], b]", QUARTER, SPLIT]);
        // Escape: its own slot's size is the one it still has, which KWin would apply with no configure, and the ack undo.
        const before = t.kwin.configures(t.c).length;
        t.ui.cancelKey.press();
        t.settle();
        expect([t.tree(), size(t.c), t.kwin.configures(t.c).length]).toEqual(["row[a, column[b, _]]", QUARTER, before]);
        // It acks the zone's size, and then is asked for its own slot's.
        t.kwin.stall(t.c, false);
        t.settle();
        expect([size(t.c), t.kwin.configures(t.c).slice(before)]).toEqual([QUARTER, [QUARTER]]);
    });
});

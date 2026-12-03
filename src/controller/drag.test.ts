// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Dragging tiled windows against the fake KWin (drag.ts): the outline on the
// tick after each step, drops into zones on this and the other output,
// cancelling, dropping floating, and what can happen mid-drag.

import type { Window } from "kwin-api";
import { describe, expect, it, vi } from "vitest";
import { setup } from "./setup.testing.js";

const KEY = { activity: "activity-1", output: "Virtual-0", desktop: "desktop-1" };
const OUTPUTS = [
    { name: "Virtual-0", geometry: { x: 0, y: 0, width: 1600, height: 900 } },
    { name: "Virtual-1", geometry: { x: 1600, y: 0, width: 1600, height: 900 } },
];
/** With the default 8 px gap: the left and right halves of Virtual-0, the whole of Virtual-1. */
const LEFT = { x: 8, y: 8, width: 788, height: 884 };
const RIGHT = { x: 804, y: 8, width: 788, height: 884 };
const OTHER = { x: 1608, y: 8, width: 1584, height: 884 };

/** row[a, b] on Virtual-0; drag(w, ...points) starts dragging w's title bar and steps through the points. */
function two() {
    const t = setup({ outputs: OUTPUTS });
    const a = t.open("a");
    const b = t.open("b");
    t.settle();
    const drag = (w: Window, ...points: [number, number][]) => {
        const f = w.frameGeometry;
        t.kwin.startMove(w, { x: f.x + 100, y: f.y + 10 });
        for (const [x, y] of points) t.kwin.stepMove(w, { x, y });
    };
    const drop = (w: Window) => {
        t.kwin.finishMove(w);
        t.settle();
    };
    return { ...t, a, b, drag, drop };
}

describe("Controller: dragging a tiled window", () => {
    it("outlines where it would land on the tick after each step, and drops it there", () => {
        const t = two();
        const slot = t.b.tile;
        t.drag(t.b, [100, 450]);
        // KWin untiled it on the first motion; its slot stays, empty.
        expect([t.b.tile, slot?.windows, t.tree()]).toEqual([null, [], "row[a, _]"]);
        // KWin hides the outline after the step; the tick shows it again.
        expect(t.kwin.outline).toBeNull();
        t.settle();
        expect(t.kwin.outline).toEqual(LEFT);
        t.kwin.stepMove(t.b, { x: 1400, y: 100 });
        t.settle();
        // Its own slot: no outline, KWin's included.
        expect(t.kwin.outline).toBeNull();
        t.kwin.stepMove(t.b, { x: 100, y: 450 });
        t.drop(t.b);
        expect([t.tree(), t.b.frameGeometry, t.kwin.outline]).toEqual(["row[b, a]", LEFT, null]);
        expect(t.log).toEqual([]);
    });

    it("works the zone out once per tick, and runs no new prediction while it stays the same", () => {
        const t = two();
        const query = vi.spyOn(t.controller.engine, "dropTarget");
        t.drag(t.b, [100, 440], [100, 450]);
        t.settle();
        expect(query).toHaveBeenCalledTimes(1);
        t.kwin.stepMove(t.b, { x: 110, y: 460 });
        t.settle();
        expect(query).toHaveBeenCalledTimes(2);
        expect(query.mock.results[1]?.value).toBe(query.mock.results[0]?.value);
        expect(t.kwin.outline).toEqual(LEFT);
    });

    it("stacks, splits and inserts into groups as COSMIC does (§10)", () => {
        const t = two();
        const c = t.open("c");
        t.settle();
        expect(t.tree()).toBe("row[a, column[b, c]]");
        // The column's top band: c goes first in it.
        t.drag(c, [1200, 45]);
        t.drop(c);
        expect(t.tree()).toBe("row[a, column[c, b]]");
        // a's middle third: a stack (a header tile over its members).
        t.drag(c, [400, 450]);
        t.settle();
        expect(t.kwin.outline).toEqual({ x: 8, y: 8, width: 788, height: 884 });
        t.drop(c);
        expect(t.tree()).toBe("row[column[_, a+c], b]");
    });

    it("cancels over its own slot and on Escape, which it takes while the drag lasts: back in its slot on release, not floating", () => {
        const t = two();
        const slot = t.b.tile;
        t.drag(t.b, [1200, 450]);
        t.drop(t.b);
        expect([t.tree(), t.b.tile, t.b.frameGeometry]).toEqual(["row[a, b]", slot, RIGHT]);
        expect(t.ui.cancelKey.held).toBe(false);
        t.drag(t.b, [100, 450]);
        t.settle();
        expect([t.ui.cancelKey.held, t.kwin.outline]).toEqual([true, LEFT]);
        // KWin never sees the key (KWIN-NOTES.md 178): its move goes on till the release, with nothing shown.
        t.ui.cancelKey.press();
        expect(t.kwin.outline).toBeNull();
        t.kwin.stepMove(t.b, { x: 110, y: 450 });
        t.settle();
        expect([t.tree(), t.kwin.outline]).toEqual(["row[a, _]", null]);
        t.drop(t.b);
        expect([t.tree(), t.b.tile, t.kwin.outline, t.ui.cancelKey.held]).toEqual(["row[a, b]", slot, null, false]);
        // Still tiled for Toggle Float: it floats.
        t.controller.trigger("Tessellate Toggle Float");
        t.settle();
        expect(t.tree()).toBe("a");
    });

    it("Toggle Float during the drag drops it floating where it is, and hides the outline; again, and it drops in the zone", () => {
        const t = two();
        t.drag(t.b, [100, 450]);
        t.settle();
        t.controller.trigger("Tessellate Toggle Float");
        expect(t.kwin.outline).toBeNull();
        t.kwin.stepMove(t.b, { x: 110, y: 450 });
        t.settle();
        expect(t.kwin.outline).toBeNull();
        t.drop(t.b);
        expect([t.tree(), t.b.tile]).toEqual(["a", null]);
        // A second press tiles it again (the user floated it).
        t.kwin.activate(t.b);
        t.controller.trigger("Tessellate Toggle Float");
        t.settle();
        expect(t.tree()).toBe("row[a, b]");
        t.drag(t.b, [100, 450]);
        t.controller.trigger("Tessellate Toggle Float");
        t.controller.trigger("Tessellate Toggle Float");
        t.settle();
        expect(t.kwin.outline).toEqual(LEFT);
        t.drop(t.b);
        expect(t.tree()).toBe("row[b, a]");
    });

    it("drops on the other output, whichever output KWin says the window is on", () => {
        const t = two();
        t.drag(t.b, [2400, 450]);
        t.settle();
        expect(t.kwin.outline).toEqual(OTHER);
        t.drop(t.b);
        expect([t.tree(0), t.tree(1), t.b.frameGeometry]).toEqual(["a", "b", OTHER]);
        // Back, with KWin moving it to that output during the drag.
        t.drag(t.b, [800, 450]);
        // Dragged there: its output follows its frame (KWIN-NOTES.md 93).
        t.b.frameGeometry = { x: 600, y: 300, width: 400, height: 300 };
        t.kwin.flush();
        t.drop(t.b);
        expect([t.tree(0), t.tree(1)]).toEqual(["column[_, a+b]", "empty"]);
    });

    it("drops where the pointer is released, even with no step since it got there (KWIN-NOTES.md 165)", () => {
        const t = two();
        t.drag(t.b, [100, 450]);
        t.settle();
        expect(t.kwin.outline).toEqual(LEFT);
        // KWin held the move for a client that hadn't redrawn: the pointer is on the other output, with no step to say so.
        t.kwin.cursor = { x: 2400, y: 450 };
        t.drop(t.b);
        expect([t.tree(0), t.tree(1)]).toEqual(["a", "b"]);
    });

    it("drops into the zone even when KWin's Shift snap tiled it elsewhere on release; snapped into its own tile, it was over its own slot: cancelled", () => {
        const t = two();
        t.drag(t.b, [100, 450]);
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

    it("keeps up with the tree changing mid-drag: the layout is applied, the dragged slot left empty", () => {
        const t = two();
        t.drag(t.b, [100, 450]);
        t.settle();
        const c = t.open("c");
        t.settle();
        expect(t.tree()).toBe("row[a, column[_, c]]");
        expect(c.frameGeometry).toEqual({ x: 804, y: 454, width: 788, height: 438 });
        // b leaves its slot first, so c takes the right half: a's left part splits a.
        expect(t.kwin.outline).toEqual({ x: 8, y: 8, width: 388, height: 884 });
        t.drop(t.b);
        expect(t.tree()).toBe("row[row[b, a], c]");
    });

    it("forgets a window closed mid-drag, and hides the outline", () => {
        const t = two();
        t.drag(t.b, [100, 450]);
        t.settle();
        t.kwin.closeWindow(t.b);
        expect(t.kwin.outline).toBeNull();
        t.settle();
        expect([t.tree(), t.kwin.outline, t.log]).toEqual(["a", null, []]);
    });

    it("in monocle: the screen is one slot, so the drag cancels there; another screen takes it", () => {
        const t = two();
        t.controller.engine.apply([{ kind: "toggleMonocle", ws: KEY }]);
        t.drag(t.b, [100, 450]);
        t.settle();
        expect(t.kwin.outline).toBeNull();
        t.drop(t.b);
        expect(t.tree()).toBe("a+b");
        t.drag(t.b, [2400, 450]);
        t.drop(t.b);
        expect([t.tree(0), t.tree(1)]).toEqual(["a", "b"]);
    });

    it("drops on a screen with tiling off as KWin does: floating there, no outline of ours", () => {
        const t = two();
        t.controller.engine.apply([{ kind: "toggleTiling", ws: { ...KEY, output: "Virtual-1" } }]);
        t.drag(t.b, [2400, 450]);
        t.settle();
        expect(t.kwin.outline).toBeNull();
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
        t.settle();
        // Nor is Escape taken: KWin cancels the move itself.
        expect([t.kwin.outline, t.ui.cancelKey.held]).toEqual([null, false]);
        f.frameGeometry = { x: 2200, y: 300, width: 400, height: 300 };
        t.kwin.flush();
        t.drop(f);
        expect([t.tree(0), t.tree(1), f.tile]).toEqual(["row[a, b]", "empty", null]);
    });
});

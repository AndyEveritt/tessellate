// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Floating windows above tiled ones (layers.ts) against the fake KWin,
// which records the script's constraints as "below < above" captions.

import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "./settings.js";
import { setup } from "./setup.testing.js";

const TWO_OUTPUTS = [
    { name: "Virtual-0", geometry: { x: 0, y: 0, width: 1600, height: 900 } },
    { name: "Virtual-1", geometry: { x: 1600, y: 0, width: 1600, height: 900 } },
];

function layers(opts: { desktops?: number } = {}) {
    const t = setup({ outputs: TWO_OUTPUTS, desktops: opts.desktops ?? 1 });
    const press = (name: string): void => {
        t.controller.trigger(name);
        t.settle();
    };
    const constraints = () => t.kwin.constraints.slice().sort();
    return { ...t, press, constraints };
}

describe("floating windows above tiled ones", () => {
    it("constrains each floating window above each tiled window of its desktop and screen, as it floats, opens or tiles", () => {
        const t = layers();
        const [a, b] = [t.open("a"), t.open("b")];
        t.settle();
        t.open("c");
        t.settle();
        expect(t.constraints()).toEqual([]);
        t.press("Tessellate Toggle Float");
        expect([t.tree(), t.constraints()]).toEqual(["row[a, b]", ["a < c", "b < c"]]);
        // A window opened later is constrained under c too; one on the other screen isn't.
        t.open("d");
        t.open("x", { output: t.kwin.outputs[1] });
        t.settle();
        expect(t.constraints()).toEqual(["a < c", "b < c", "d < c"]);
        // c tiles again: let go of, and not raised (it has focus and is on top).
        t.kwin.activate(t.kwin.windows[2]!);
        t.settle();
        t.press("Tessellate Toggle Float");
        expect([t.constraints(), t.kwin.raised]).toEqual([[], ["c"]]);
        expect([a.tile, b.tile]).not.toContain(null);
    });

    it("leaves a dialog's own parent to KWin, which keeps it above already", () => {
        const t = layers();
        const a = t.open("a");
        t.open("b");
        t.settle();
        t.open("dialog", { transientFor: a });
        t.settle();
        expect([t.tree(), t.constraints()]).toEqual(["row[a, b]", ["b < dialog"]]);
    });

    it("leaves out a tiled window kept above, a floating one kept below or maximised, and a tiled window being dragged, until that ends", () => {
        const t = layers();
        const a = t.open("a");
        const b = t.open("b");
        t.settle();
        const c = t.open("c", { type: { resourceClass: "float-me" } });
        t.controller.configure({ ...DEFAULT_SETTINGS, floatingClasses: ["float-me"] });
        t.settle();
        expect(t.constraints()).toEqual(["a < c", "b < c"]);
        a.keepAbove = true;
        t.settle();
        expect(t.constraints()).toEqual(["b < c"]);
        a.keepAbove = false;
        c.keepBelow = true;
        t.settle();
        expect(t.constraints()).toEqual([]);
        c.keepBelow = false;
        t.settle();
        c.setMaximize(true, true);
        t.settle();
        expect(t.constraints()).toEqual([]);
        c.setMaximize(false, false);
        t.settle();
        t.kwin.startMove(b, { x: 1200, y: 20 });
        t.settle();
        expect(t.constraints()).toEqual(["a < c"]);
        t.kwin.cancelMove(b);
        t.settle();
        expect(t.constraints()).toEqual(["a < c", "b < c"]);
    });

    it("lets go of a desktop's floating windows when its tiling goes off, raising them bottom to top, and of every one when Tessellate stops", () => {
        const t = layers();
        t.open("a");
        t.open("b");
        t.settle();
        const f = t.open("f", { type: { resourceClass: "float-me" } });
        const g = t.open("g", { type: { resourceClass: "float-me" } });
        t.controller.configure({ ...DEFAULT_SETTINGS, floatingClasses: ["float-me"] });
        t.settle();
        t.kwin.activate(f);
        t.settle();
        expect(t.constraints()).toEqual(["a < f", "a < g", "b < f", "b < g"]);
        t.kwin.raised.length = 0;
        t.kwin.activate(t.kwin.windows[0]!);
        t.press("Tessellate Toggle Tiling");
        expect([t.constraints(), t.kwin.raised]).toEqual([[], ["g", "f"]]);
        t.press("Tessellate Toggle Tiling");
        expect(t.constraints()).toEqual(["a < f", "a < g", "b < f", "b < g"]);
        t.kwin.raised.length = 0;
        t.kwin.activate(g);
        t.controller.dispose();
        expect([t.constraints(), t.kwin.raised]).toEqual([[], ["f", "g"]]);
    });

    it("forgets the constraints of a window that closes, which KWin drops with it", () => {
        const t = layers();
        const a = t.open("a");
        t.open("b");
        t.settle();
        t.open("c");
        t.settle();
        t.press("Tessellate Toggle Float");
        a.closeWindow();
        t.settle();
        expect(t.constraints()).toEqual(["b < c"]);
        t.controller.dispose();
        expect(t.constraints()).toEqual([]);
    });

    it("leaves out windows the user never switches to, such as Plasma's OSD: not kept above, never focused by the arrows", () => {
        const t = layers();
        const [a, b] = [t.open("a"), t.open("b")];
        t.settle();
        // Plasma's OSD, at the bottom centre: a special window, which floats, nearer to the left of b than a is.
        t.open("osd", { frame: { x: 661, y: 553, width: 278, height: 40 }, type: { specialWindow: true, normalWindow: false } });
        t.kwin.activate(b);
        t.settle();
        expect([t.tree(), t.constraints()]).toEqual(["row[a, b]", []]);
        t.press("Tessellate Focus Left");
        expect(t.kwin.workspace.activeWindow).toBe(a);
    });
});

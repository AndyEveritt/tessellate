// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The move indicator against the fake KWin (indicator.ts): which keyboard
// moves flash it, around which node, and which don't.

import type { Window } from "kwin-api";
import { describe, expect, it } from "vitest";
import { SLOT_DELAY } from "./drag.js";
import { setup } from "./setup.testing.js";
import type { HighlightMode } from "./highlight.js";
import { framesIn } from "./indicator.js";
import { DEFAULT_SETTINGS } from "./settings.js";

const OUTPUTS = [
    { name: "Virtual-0", geometry: { x: 0, y: 0, width: 1600, height: 900 } },
    { name: "Virtual-1", geometry: { x: 1600, y: 0, width: 1600, height: 900 } },
];
/** With the default 8 px gap: the whole of Virtual-0's tiled area, its right half, the whole of Virtual-1's. */
const WHOLE = { x: 8, y: 8, width: 1584, height: 884 };
const RIGHT = { x: 804, y: 8, width: 788, height: 884 };
const OTHER = { x: 1608, y: 8, width: 1584, height: 884 };

function keys(opts: { desktops?: number; highlight?: HighlightMode } = {}) {
    const t = setup({ outputs: OUTPUTS, desktops: opts.desktops ?? 1 }, () => {}, { settings: opts.highlight ? { highlight: opts.highlight } : {} });
    const press = (...names: string[]): void => {
        names.forEach((n) => t.controller.trigger(n));
        t.settle();
    };
    const openAll = (captions: string[]): Window[] =>
        captions.map((c) => {
            const w = t.open(c);
            t.settle();
            return w;
        });
    /** The last flash: its rectangle, and the captions of the windows it is kept above; undefined if none. */
    const flashed = () => {
        const f = t.ui.destination.flashes.at(-1);
        return f && { rect: f.rect, above: f.above.map((w) => w.caption) };
    };
    const count = () => t.ui.destination.flashes.length;
    return { ...t, press, openAll, flashed, count };
}

describe("the move indicator", () => {
    it("flashes the moved window's new parent, here the root: the whole tiled area, on its desktop, above its windows", () => {
        const t = keys();
        t.openAll(["a", "b"]);
        t.press("Tessellate Move Left");
        expect([t.tree(), t.flashed()]).toEqual(["row[b, a]", { rect: WHOLE, above: ["b", "a"] }]);
        expect(t.ui.destination.shown?.desktops).toEqual([t.kwin.currentDesktop]);
        // At the edge nothing moves, and nothing flashes.
        t.press("Tessellate Move Left");
        expect(t.count()).toBe(1);
    });

    it("flashes the stack a window joins, with its tab bar, and again for a tab moved within it", () => {
        const t = keys();
        const [, b, c] = t.openAll(["a", "b", "c"]);
        t.kwin.activate(c!);
        t.press("Tessellate Toggle Stack");
        t.kwin.activate(b!);
        t.press("Tessellate Move Down");
        expect([t.tree(), t.flashed()]).toEqual(["row[a, column[_, c+b]]", { rect: RIGHT, above: ["b"] }]);
        t.press("Tessellate Move Left");
        expect([t.ui.tabBars.shown()[0]?.tabs.map((tab) => tab.window.caption), t.count(), t.flashed()]).toEqual([["b", "c"], 2, { rect: RIGHT, above: ["b"] }]);
        // Past its last tab it leaves the stack, sharing the stack's slot with it: that new group.
        t.press("Tessellate Move Right", "Tessellate Move Right");
        expect([t.tree(), t.count(), t.flashed()]).toEqual(["row[a, row[column[_, c], b]]", 3, { rect: RIGHT, above: ["c", "b"] }]);
    });

    it("flashes the group a swap puts the window in; a second move retargets it, and two in one tick flash once, where the last went", () => {
        const t = keys();
        const [a] = t.openAll(["a", "b", "c"]);
        t.kwin.activate(a!);
        t.press("Tessellate Swap Right");
        expect([t.tree(), t.flashed()]).toEqual(["row[b, column[a, c]]", { rect: RIGHT, above: ["a", "c"] }]);
        t.press("Tessellate Swap Left");
        expect([t.tree(), t.count(), t.flashed()]).toEqual(["row[a, column[b, c]]", 2, { rect: WHOLE, above: ["a", "b", "c"] }]);
        t.press("Tessellate Swap Right", "Tessellate Swap Left");
        expect([t.tree(), t.count(), t.flashed()]).toEqual(["row[a, column[b, c]]", 3, { rect: WHOLE, above: ["a", "b", "c"] }]);
    });

    it("waits until the windows have their new frames: never apart from them", () => {
        const t = keys();
        const [a] = t.openAll(["a", "b", "c"]);
        t.kwin.activate(a!);
        t.controller.trigger("Tessellate Swap Right");
        // The ticks run, but a's client hasn't acked its new size: a is still on the left.
        for (let i = 0; i < 3; i++) t.ticks.splice(0).forEach((f) => f());
        expect([t.count(), a!.frameGeometry.x]).toEqual([0, 8]);
        t.settle();
        expect([t.tree(), t.flashed()]).toEqual(["row[b, column[a, c]]", { rect: RIGHT, above: ["a", "c"] }]);
        // Flashed once.
        t.settle();
        expect(t.count()).toBe(1);
    });

    it("flashes where a selection went, beside its own highlight, whatever the highlight setting", () => {
        const t = keys({ highlight: "Off" });
        const [, b] = t.openAll(["a", "b", "c"]);
        t.kwin.activate(b!);
        t.press("Tessellate Grow Selection", "Tessellate Move Left");
        expect([t.tree(), t.flashed()]).toEqual(["row[column[b, c], a]", { rect: WHOLE, above: ["b", "c", "a"] }]);
        expect(t.ui.selection.shown?.above.map((w) => w.caption)).toEqual(["b", "c"]);
        // The setting changed while Tessellate runs: still flashes, the focus frame now drawn beside it.
        t.controller.configure({ ...DEFAULT_SETTINGS, highlight: "Border" });
        t.press("Tessellate Shrink Selection", "Tessellate Shrink Selection", "Tessellate Move Left");
        expect([t.tree(), t.count(), t.flashed()?.rect, t.ui.focus.shown?.above.map((w) => w.caption)]).toEqual(["row[row[b, c], a]", 2, { x: 8, y: 8, width: 788, height: 884 }, ["b"]]);
    });

    it("flashes on the other screen for a move to it; not for a move to another desktop, a drag, or in monocle", () => {
        const t = keys({ desktops: 2 });
        const [a, b] = t.openAll(["a", "b"]);
        t.press("Tessellate Move to Screen Right");
        expect([t.tree(1), t.flashed()]).toEqual(["b", { rect: OTHER, above: ["b"] }]);
        t.press("Tessellate Move to Screen Left");
        t.press("Tessellate Move to Desktop Right");
        expect([t.tree(0, t.kwin.desktops[1]), t.count()]).toEqual(["b", 2]);
        expect(t.flashed()?.rect).toEqual(WHOLE);
        t.press("Tessellate Move to Desktop Left");
        const f = a!.frameGeometry;
        t.kwin.startMove(a!, { x: f.x + 100, y: f.y + 10 });
        t.kwin.stepMove(a!, { x: 1400, y: 450 });
        t.settle();
        t.advance(SLOT_DELAY);
        t.kwin.finishMove(a!);
        t.settle();
        expect([t.tree(), t.count()]).toEqual(["row[b, a]", 2]);
        t.kwin.activate(b!);
        t.press("Tessellate Toggle Monocle", "Tessellate Move Right");
        expect(t.count()).toBe(2);
    });

    it("hides when Tessellate stops", () => {
        const t = keys();
        t.openAll(["a", "b"]);
        t.press("Tessellate Move Left");
        t.controller.dispose();
        expect(t.ui.destination.shown).toBeNull();
    });

    it("framesIn: the gap in full at the area's edges, half between tiles", () => {
        const area = { x: 100, y: 0, width: 1000, height: 500 };
        expect(framesIn(area, area, 8)).toEqual({ x: 108, y: 8, width: 984, height: 484 });
        expect(framesIn({ x: 600, y: 0, width: 500, height: 250 }, area, 8)).toEqual({ x: 604, y: 8, width: 488, height: 238 });
    });
});

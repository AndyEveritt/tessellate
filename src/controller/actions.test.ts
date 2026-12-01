// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The keyboard actions against the fake KWin: what each one does to KWin's
// tiles, windows, desktops and focus.

import type { Window } from "kwin-api";
import { describe, expect, it } from "vitest";
import { wsKey } from "../engine/index.js";
import { setup } from "./setup.testing.js";

const TWO_OUTPUTS = [
    { name: "Virtual-0", geometry: { x: 0, y: 0, width: 1600, height: 900 } },
    { name: "Virtual-1", geometry: { x: 1600, y: 0, width: 1600, height: 900 } },
];

/** A controller on two outputs side by side (and `desktops` desktops), and press(name) to trigger a shortcut and settle. */
function keys(opts: { desktops?: number } = {}) {
    const t = setup({ outputs: TWO_OUTPUTS, desktops: opts.desktops ?? 1 });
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
    return { ...t, press, openAll, active };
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

describe("shortcuts: selection, flip, resize, stack", () => {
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

    it("flips the parent of the focused window or the selection", () => {
        const t = keys();
        t.openAll(["a", "b", "c"]);
        t.press("Tessellate Toggle Orientation");
        expect(t.tree()).toBe("row[a, row[b, c]]");
        t.press("Tessellate Grow Selection");
        t.press("Tessellate Toggle Orientation");
        expect(t.tree()).toBe("column[a, row[b, c]]");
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

    it("stacks and unstacks the focused window (shown in one tile under a tab-bar header; hiding members is a later ticket)", () => {
        const t = keys();
        t.openAll(["a", "b"]);
        t.press("Tessellate Grow Selection");
        t.press("Tessellate Toggle Stack");
        expect(t.tree()).toMatch(/^column\[_, (a\+b|b\+a)\]$/);
        expect(t.controller.engine.layout(wsKey({ activity: "activity-1", output: "Virtual-0", desktop: "desktop-1" }))).toMatchObject({ kind: "slot", windows: ["{fake-window-1}", "{fake-window-2}"], header: true });
        t.press("Tessellate Toggle Stack");
        expect(t.tree()).toBe("row[a, b]");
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

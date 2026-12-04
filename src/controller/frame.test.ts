// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The focus frame round a floating window, against the fake KWin (PLAN.md,
// Visual integration: the focus frame): which floating windows get it,
// when it hides, how it follows the window, and where it starts. The
// frame round tiled windows: echoes.test.ts.

import type { Window } from "kwin-api";
import { describe, expect, it } from "vitest";
import type { Rect } from "../ui/index.js";
import { highlightFor } from "./highlight.js";
import { DEFAULT_SETTINGS } from "./settings.js";
import { setup } from "./setup.testing.js";

const TWO_OUTPUTS = [
    { name: "Virtual-0", geometry: { x: 0, y: 0, width: 1600, height: 900 } },
    { name: "Virtual-1", geometry: { x: 1600, y: 0, width: 1600, height: 900 } },
];
const KEY = { activity: "activity-1", output: "Virtual-0", desktop: "desktop-1" };
const DIALOG = { x: 400, y: 200, width: 500, height: 400 };

/** row[a, b] on Virtual-0 and a dialog of a floating over them, active; press(name) triggers a shortcut and settles. */
function floating(opts: Parameters<typeof setup>[2] = {}) {
    const t = setup({ outputs: TWO_OUTPUTS }, undefined, opts);
    const a = t.open("a");
    t.settle();
    const b = t.open("b");
    t.settle();
    const d = t.open("d", { transientFor: a, frame: DIALOG });
    t.settle();
    const press = (name: string): void => {
        t.controller.trigger(name);
        t.settle();
    };
    /** Who the frame goes round, and where; null while hidden. */
    const frame = () => (t.ui.focus.shown ? { around: t.ui.focus.shown.above.map((w) => w.caption), rect: t.ui.focus.shown.rect } : null);
    const around = (w: Window, rect: Rect = w.frameGeometry) => ({ around: [w.caption], rect });
    return { ...t, a, b, d, press, frame, around };
}

describe("Controller: the focus frame round a floating window", () => {
    it("goes round the active floating window on its desktop, above it, and back round a tiled window activated", () => {
        const t = floating();
        expect([t.tree(), t.frame(), t.ui.focus.shown?.desktops]).toEqual(["row[a, b]", t.around(t.d, DIALOG), t.d.desktops]);
        t.kwin.activate(t.b);
        t.settle();
        expect(t.frame()).toEqual(t.around(t.b));
        t.kwin.activate(t.d);
        t.settle();
        expect(t.frame()).toEqual(t.around(t.d, DIALOG));
        // Floated by Meta+F, or by a floating class: the same.
        t.kwin.activate(t.b);
        t.press("Tessellate Toggle Float");
        expect([t.tree(), t.frame()]).toEqual(["a", t.around(t.b)]);
        const c = t.open("c", { type: { resourceClass: "float-me" }, frame: { x: 200, y: 100, width: 300, height: 300 } });
        t.controller.configure({ ...DEFAULT_SETTINGS, floatingClasses: ["float-me"] });
        t.settle();
        expect([t.tree(), t.frame()]).toEqual(["a", t.around(c, { x: 200, y: 100, width: 300, height: 300 })]);
        expect(t.log).toEqual([]);
    });

    it("leaves out floating windows outside the floating layer (popups, OSDs) and those Tessellate doesn't manage, and any with tiling off", () => {
        const t = floating();
        t.open("osd", { type: { specialWindow: true } });
        t.settle();
        expect(t.frame()).toBe(null);
        t.open("menu", { type: { popupWindow: true } });
        t.settle();
        expect(t.frame()).toBe(null);
        t.open("panel", { type: { dock: true } });
        t.settle();
        expect(t.frame()).toBe(null);
        t.kwin.activate(t.d);
        t.settle();
        expect(t.frame()).toEqual(t.around(t.d, DIALOG));
        t.press("Tessellate Toggle Tiling");
        expect([t.tree(), t.frame()]).toEqual(["empty", null]);
        t.press("Tessellate Toggle Tiling");
        expect([t.tree(), t.frame()]).toEqual(["row[a, b]", t.around(t.d, DIALOG)]);
        // On a desktop with tiling off from the start.
        const other = t.open("x", { output: t.kwin.outputs[1], frame: { x: 1700, y: 100, width: 400, height: 300 } });
        t.settle();
        t.controller.engine.apply([{ kind: "toggleTiling", ws: { ...KEY, output: "Virtual-1" } }]);
        t.settle();
        t.kwin.activate(t.open("y", { output: t.kwin.outputs[1], transientFor: other, frame: { x: 1800, y: 200, width: 300, height: 200 } }));
        t.settle();
        expect(t.frame()).toBe(null);
    });

    it("hides while the user drags or resizes it, and comes back where it ends", () => {
        const t = floating();
        t.kwin.startMove(t.d);
        t.settle();
        expect(t.frame()).toBe(null);
        t.d.frameGeometry = { x: 300, y: 250, width: 500, height: 400 };
        t.kwin.stepMove(t.d, { x: 500, y: 260 });
        t.settle();
        expect(t.frame()).toBe(null);
        t.kwin.finishMove(t.d);
        t.settle();
        expect(t.frame()).toEqual(t.around(t.d, { x: 300, y: 250, width: 500, height: 400 }));
        t.kwin.startResize(t.d);
        t.settle();
        expect(t.frame()).toBe(null);
        t.d.frameGeometry = { x: 300, y: 250, width: 600, height: 400 };
        t.kwin.flush();
        t.settle();
        expect(t.frame()).toBe(null);
        t.kwin.finishResize(t.d);
        t.settle();
        expect(t.frame()).toEqual(t.around(t.d, { x: 300, y: 250, width: 600, height: 400 }));
    });

    it("hides while it is fullscreen or maximised", () => {
        const t = floating();
        t.kwin.activate(t.b);
        t.press("Tessellate Toggle Float");
        expect(t.frame()).toEqual(t.around(t.b));
        t.b.fullScreen = true;
        t.settle();
        expect(t.frame()).toBe(null);
        t.b.fullScreen = false;
        t.settle();
        expect(t.frame()).toEqual(t.around(t.b));
        t.b.setMaximize(true, true);
        t.settle();
        expect([t.b.frameGeometry, t.frame()]).toEqual([{ x: 0, y: 0, width: 1600, height: 900 }, null]);
        t.b.setMaximize(false, false);
        t.settle();
        expect(t.frame()).toEqual(t.around(t.b));
    });

    it("in monocle goes round the window shown, filling its tile, following the cycle, and round a floating window over it", () => {
        const t = floating();
        t.kwin.activate(t.b);
        t.press("Tessellate Toggle Monocle");
        // The one tile, less the gap the band goes in.
        const full = { x: 8, y: 8, width: 1584, height: 884 };
        expect([t.b.frameGeometry, t.frame()]).toEqual([full, t.around(t.b)]);
        t.press("Tessellate Next");
        expect([t.a.frameGeometry, t.frame()]).toEqual([full, t.around(t.a)]);
        t.kwin.activate(t.d);
        t.settle();
        expect(t.frame()).toEqual(t.around(t.d, DIALOG));
        t.kwin.activate(t.a);
        t.settle();
        expect(t.frame()).toEqual(t.around(t.a));
        // Leaving monocle: round a in its own tile again.
        t.press("Tessellate Toggle Monocle");
        expect([t.a.frameGeometry.width < 1584, t.frame()]).toEqual([true, t.around(t.a)]);
    });

    it("follows it: a nudge, a keyboard resize, a move or resize by the app, each at once", () => {
        const t = floating();
        const calls = t.ui.focus.calls.length;
        t.press("Tessellate Move Right");
        expect(t.frame()).toEqual(t.around(t.d, { ...DIALOG, x: 448 }));
        t.press("Tessellate Resize Down");
        expect(t.frame()).toEqual(t.around(t.d, { ...DIALOG, x: 448, height: 448 }));
        // The app moves itself: the frame follows on frameGeometryChanged, before any tick.
        t.d.frameGeometry = { x: 100, y: 120, width: 500, height: 448 };
        expect(t.frame()).toEqual(t.around(t.d, { x: 100, y: 120, width: 500, height: 448 }));
        t.d.frameGeometry = { x: 100, y: 120, width: 640, height: 480 };
        t.kwin.flush();
        expect(t.frame()).toEqual(t.around(t.d, { x: 100, y: 120, width: 640, height: 480 }));
        // Moved with the window: it never hid in between.
        expect(t.ui.focus.calls.slice(calls).filter((c) => c === "hide")).toEqual([]);
    });

    it("starts on a new floating window where it opened, at once", () => {
        const t = floating();
        const e = t.open("e", { transientFor: t.b, frame: { x: 900, y: 300, width: 320, height: 240 } });
        t.ticks.splice(0).forEach((f) => f());
        expect(t.frame()).toEqual(t.around(e, { x: 900, y: 300, width: 320, height: 240 }));
    });

    it("doesn't start on a window floated from a selection until it is back at its own size, and never shows in between", () => {
        const t = floating();
        t.kwin.activate(t.b);
        t.settle();
        t.press("Tessellate Grow Selection");
        expect([t.ui.selection.shown?.above.map((w) => w.caption), t.frame()]).toEqual([["a", "b"], null]);
        const shown: Rect[] = [];
        const show = t.ui.focus.show.bind(t.ui.focus);
        t.ui.focus.show = (rect, desktops, above) => {
            shown.push({ ...rect });
            show(rect, desktops, above);
        };
        t.controller.trigger("Tessellate Toggle Float");
        // The driver lets go of b; KWin moves it back to its frame from before it tiled, once the client acks, and then Tessellate gives it its own size.
        for (let i = 0; i < 6; i++) {
            t.ticks.splice(0).forEach((f) => f());
            expect(shown.every((r) => r.width === 300 && r.height === 200)).toBe(true);
            t.kwin.flush();
        }
        t.settle();
        expect([t.tree(), t.frame()]).toEqual(["empty", t.around(t.b)]);
        expect(shown.length).toBeGreaterThan(0);
        expect(shown.every((r) => JSON.stringify(r) === JSON.stringify(t.b.frameGeometry))).toBe(true);
    });

    it("draws for Border and Both, not for DimInactive or Off", () => {
        const framed = (highlight: string) => floating({ settings: { highlight: highlightFor(highlight) } }).frame()?.around;
        expect(["Border", "Both", "DimInactive", "Off"].map(framed)).toEqual([["d"], ["d"], undefined, undefined]);
    });
});

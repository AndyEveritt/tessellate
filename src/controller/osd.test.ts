// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// When the keyboard actions put a message on Plasma's OSD (PLAN.md, Visual
// integration), as the fake UI records them; Osd.qml turns each into an
// icon and a translated text.

import { describe, expect, it } from "vitest";
import { setup } from "./setup.testing.js";

function keys() {
    const t = setup();
    const press = (name: string): void => {
        t.controller.trigger(name);
        t.settle();
    };
    const openAll = (captions: string[]) =>
        captions.map((c) => {
            const w = t.open(c);
            t.settle();
            return w;
        });
    /** The messages shown since the last call. */
    const shown = () => t.ui.osd.shown.splice(0);
    return { ...t, press, openAll, shown };
}

describe("OSD messages", () => {
    it("Meta+Y says whether tiling is now on or off on this desktop", () => {
        const t = keys();
        t.openAll(["a"]);
        t.press("Tessellate Toggle Tiling");
        t.press("Tessellate Toggle Tiling");
        expect(t.shown()).toEqual([{ kind: "tiling", on: false }, { kind: "tiling", on: true }]);
    });

    it("monocle says which window it shows of how many, on Meta+M and as Next, Previous and the arrows cycle; off when it ends", () => {
        const t = keys();
        const [a] = t.openAll(["a", "b", "c"]);
        t.kwin.activate(a!);
        t.settle();
        t.press("Tessellate Toggle Monocle");
        t.press("Tessellate Next");
        t.press("Tessellate Focus Right");
        t.press("Tessellate Previous");
        t.press("Tessellate Toggle Monocle");
        expect(t.shown()).toEqual([
            { kind: "monocle", on: true, index: 1, count: 3 },
            { kind: "monocle", on: true, index: 2, count: 3 },
            { kind: "monocle", on: true, index: 3, count: 3 },
            { kind: "monocle", on: true, index: 2, count: 3 },
            { kind: "monocle", on: false },
        ]);
    });

    it("monocle on an empty desktop says it is on", () => {
        const t = keys();
        t.press("Tessellate Toggle Monocle");
        expect(t.shown()).toEqual([{ kind: "monocle", on: true, index: 0, count: 0 }]);
    });

    it("growing and shrinking the selection say how many windows it holds, 1 back at the focused window", () => {
        const t = keys();
        t.openAll(["a", "b", "c"]);
        t.press("Tessellate Grow Selection");
        t.press("Tessellate Grow Selection");
        t.press("Tessellate Grow Selection");
        t.press("Tessellate Shrink Selection");
        t.press("Tessellate Shrink Selection");
        expect(t.shown()).toEqual([2, 3, 3, 2, 1].map((count) => ({ kind: "selected", count })));
    });

    it("nothing for actions whose result is plain to see, for new windows, for stack tabs, or with nothing tiled to act on", () => {
        const t = keys();
        t.openAll(["a", "b"]);
        for (const name of ["Move Left", "Focus Right", "Swap Left", "Resize Right", "Toggle Orientation", "Toggle Stack", "Next", "Toggle Stack", "Toggle Float"]) t.press(`Tessellate ${name}`);
        // The floating window has focus: nothing tiled to select.
        t.press("Tessellate Grow Selection");
        expect(t.shown()).toEqual([]);
    });
});

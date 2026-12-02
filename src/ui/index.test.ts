// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later

import type { VirtualDesktop, Window } from "kwin-api";
import { describe, expect, it } from "vitest";
import { FakeUi } from "./fake.testing.js";
import { NO_UI } from "./index.js";

describe("the controller's UI", () => {
    it("NO_UI, the controller's default, draws nothing", () => {
        expect(() => NO_UI.focus.show({ x: 0, y: 0, width: 1, height: 1 }, [], [])).not.toThrow();
        expect(() => NO_UI.selection.hide()).not.toThrow();
        expect(() => NO_UI.destination.flash({ x: 0, y: 0, width: 1, height: 1 }, [], [])).not.toThrow();
        expect(() => NO_UI.tabBars.hide("n1")).not.toThrow();
        expect(() => NO_UI.osd.show({ kind: "tiling", on: true })).not.toThrow();
    });

    it("FakeUi records the last show and hide of each highlight", () => {
        const ui = new FakeUi();
        const desktop = { id: "d1" } as VirtualDesktop;
        const window = { caption: "a" } as Window;
        const rect = { x: 1, y: 2, width: 3, height: 4 };
        ui.focus.show(rect, [desktop], [window]);
        expect(ui.focus.shown).toEqual({ rect, desktops: [desktop], above: [window] });
        expect(ui.selection.shown).toBeNull();
        ui.focus.hide();
        expect(ui.focus.shown).toBeNull();
        expect(ui.focus.calls).toEqual(["show", "hide"]);
    });
});

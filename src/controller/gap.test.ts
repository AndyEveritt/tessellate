// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later

import { describe, expect, it } from "vitest";
import { NO_UI } from "../ui/index.js";
import { FakeUi } from "../ui/fake.testing.js";
import { gapFor } from "./gap.js";
import { setup } from "./setup.testing.js";

describe("gapFor", () => {
    const ui = new FakeUi(); // a 3 px border, as FocusFrame.qml's

    it("is the setting, 8 px by default", () => {
        expect(gapFor(12, ui)).toBe(12);
        expect(gapFor("6", ui)).toBe(6);
        expect(gapFor(undefined, ui)).toBe(8);
        expect([gapFor("", ui), gapFor("wide", ui), gapFor(null, ui), gapFor(Infinity, ui)]).toEqual([8, 8, 8, 8]);
    });

    it("leaves room for the focus border: at least its width plus 2 px", () => {
        expect([gapFor(4, ui), gapFor(0, ui), gapFor(-3, ui), gapFor(5, ui)]).toEqual([5, 5, 5, 5]);
        expect(gapFor(1, NO_UI)).toBe(2);
    });
});

describe("Controller: the gap", () => {
    it("pads the roots it tiles with the gap setting, clamped (8 px by default)", () => {
        for (const [gap, padding] of [[undefined, 8], [12, 12], [2, 5]] as const) {
            const t = setup({}, undefined, { gap });
            t.open("a");
            t.settle();
            expect(t.kwin.rootTile(t.kwin.outputs[0]!, t.kwin.currentDesktop).padding).toBe(padding);
        }
    });
});

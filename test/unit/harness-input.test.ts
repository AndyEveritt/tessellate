// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later

import { describe, expect, it } from "vitest";
import { keyCode } from "../harness/input.js";

describe("keyCode", () => {
    it("maps names to evdev codes (linux/input-event-codes.h)", () => {
        expect(["A", "k", "M", "1", "0", "Q", "F1", "F10", "F12", "Return", "Left", "Meta", "Ctrl"].map(keyCode))
            .toEqual([30, 37, 50, 2, 11, 16, 59, 68, 88, 28, 105, 125, 29]);
    });

    it("passes raw codes through and rejects unknown names", () => {
        expect(keyCode(183)).toBe(183);
        expect(() => keyCode("Hyper")).toThrow(/Unknown key/);
    });
});

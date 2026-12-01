// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later

import { describe, expect, it } from "vitest";
import { componentPath, keyFromString, keyToString } from "../harness/shortcuts.js";

describe("Qt key codes", () => {
    it.each([
        [0x10000000 | 0x59, "Meta+Y"],
        [0x10000000 | 0x02000000 | 0x01000012, "Meta+Shift+Left"],
        [0x10000000 | 0x04000000 | 0x08000000 | 0x01000013, "Meta+Ctrl+Alt+Up"],
        [0x10000000 | 0x2f, "Meta+/"],
        [0x10000000 | 0x3f, "Meta+?"],
        [0x10000000 | 0x2b, "Meta++"],
        [0x08000000 | 0x20, "Alt+Space"],
        [0x10000000 | 0x01000017, "Meta+PgDown"],
        [0x01000022, "Meta"],
        [0x01000009, "Print"],
    ])("%i is %s, and back", (code, text) => {
        expect(keyToString(code)).toBe(text);
        expect(keyFromString(text)).toBe(code);
    });

    it("rejects unknown names", () => {
        expect(() => keyFromString("Hyper+A")).toThrow(/modifier/);
        expect(() => keyFromString("Meta+NoSuchKey")).toThrow(/key/);
    });
});

describe("componentPath", () => {
    it("maps a component name to its D-Bus object path", () => {
        expect(componentPath("KDE Keyboard Layout Switcher")).toBe("/component/KDE_Keyboard_Layout_Switcher");
        expect(componentPath("org.kde.spectacle.desktop")).toBe("/component/org_kde_spectacle_desktop");
    });
});

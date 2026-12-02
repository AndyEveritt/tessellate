// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later

import { describe, expect, it } from "vitest";
import { classify, type WindowFacts } from "./rules.js";

const INT_MAX = 2147483647;

/** A normal, resizable Wayland toplevel on one desktop, as KWin reports a Qt window. */
const normal: WindowFacts = {
    managed: true, deleted: false, outline: false, desktopWindow: false, dock: false,
    normalWindow: true, dialog: false, transient: false, specialWindow: false, popupWindow: false,
    minSize: { width: 150, height: 150 }, maxSize: { width: INT_MAX, height: INT_MAX },
    pid: 4242, resourceClass: "org.example.app", resourceName: "app", desktops: 1,
    moveable: true, moveableAcrossScreens: true, resizeable: true, inputMethod: false,
};
const kind = (facts: Partial<WindowFacts>) => classify({ ...normal, ...facts }).kind;

describe("classify", () => {
    it("tiles a normal, resizable window on one desktop", () => {
        expect(kind({})).toBe("tile");
        // A minimum size alone doesn't make it fixed.
        expect(kind({ minSize: { width: 600, height: 400 } })).toBe("tile");
        expect(kind({ minSize: { width: 600, height: 400 }, maxSize: { width: 600, height: 900 } })).toBe("tile");
    });

    it.each<[string, Partial<WindowFacts>]>([
        ["not a client", { managed: false }],
        ["deleted", { deleted: true }],
        ["KWin's outline, or a tab bar marked as one (KWIN-NOTES 34, 40)", { outline: true }],
        ["the desktop", { desktopWindow: true, normalWindow: false }],
        ["a panel", { dock: true, normalWindow: false, specialWindow: true }],
        // As KWin 6.8 reports the greeter: KWin's own process, on every desktop, unmovable (KWIN-NOTES 164).
        ["the lock screen", { resourceName: "kwin_wayland", resourceClass: "kwin_wayland", pid: 77, desktops: 0, moveable: false, moveableAcrossScreens: false, resizeable: false }],
        ["a client KWin started itself, however KWin lets it be moved", { resourceName: "kwin_wayland", resourceClass: "kwin_wayland", pid: 77 }],
        ["a layer-shell surface of normal type (the logout screen, a full-screen overlay)", { desktops: 0, moveable: false, moveableAcrossScreens: false, resizeable: false }],
        ["an input method's panel", { inputMethod: true }],
    ])("ignores %s", (_, facts) => {
        expect(kind(facts)).toBe("ignore");
    });

    it("still tiles a fullscreen window, which KWin lets nobody move or resize but can go to another screen", () => {
        expect(kind({ moveable: false, resizeable: false })).toBe("tile");
    });

    it.each<[string, Partial<WindowFacts>]>([
        ["an X11 dialog", { dialog: true, normalWindow: false }],
        ["a Wayland dialog, which is a normal-type transient (KWIN-NOTES 18)", { transient: true }],
        ["a utility window", { normalWindow: false }],
        ["a splash screen", { normalWindow: false, specialWindow: true }],
        ["a popup", { popupWindow: true }],
        ["a fixed-size window (minimum = maximum)", { minSize: { width: 300, height: 200 }, maxSize: { width: 300, height: 200 } }],
        ["a KWin internal window (no client process)", { pid: -1, resourceClass: "" }],
        ["a window on all desktops", { desktops: 0 }],
        ["a window on two desktops", { desktops: 2 }],
    ])("floats %s", (_, facts) => {
        expect(kind(facts)).toBe("float");
    });

    it("floats a window whose class or resource name is a floating class, in any case; nothing else", () => {
        const classes = ["org.example.app", "steam"];
        expect(classify(normal, classes)).toEqual({ kind: "float", why: "a floating class (settings)" });
        expect(classify({ ...normal, resourceClass: "Org.Example.App" }, classes).kind).toBe("float");
        expect(classify({ ...normal, resourceClass: "steam_app", resourceName: "STEAM" }, classes).kind).toBe("float");
        expect(classify({ ...normal, resourceClass: "org.example" }, classes).kind).toBe("tile");
        expect(classify(normal, []).kind).toBe("tile");
        // Windows Tessellate ignores stay ignored.
        expect(classify({ ...normal, dock: true }, classes).kind).toBe("ignore");
    });

    it("says why", () => {
        expect(classify({ ...normal, transient: true }).why).toBe("transient for another window");
    });
});

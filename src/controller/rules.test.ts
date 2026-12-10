// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later

import { describe, expect, it } from "vitest";
import { classify, FLOATING_CLASS, type WindowFacts } from "./rules.js";

const INT_MAX = 2147483647;

/** A normal, resizable Wayland toplevel on one desktop, as KWin reports a Qt window. */
const normal: WindowFacts = {
    managed: true, deleted: false, outline: false, desktopWindow: false, dock: false,
    normalWindow: true, dialog: false, transient: false, specialWindow: false, popupWindow: false,
    minSize: { width: 150, height: 150 }, maxSize: { width: INT_MAX, height: INT_MAX },
    pid: 4242, resourceClass: "org.example.app", resourceName: "app", desktops: 1,
    moveable: true, moveableAcrossScreens: true, resizeable: true, inputMethod: false, skipTaskbar: false, skipSwitcher: false, opacity: 1,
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
        // As KWin reports Xwayland Video Bridge's window: a normal X11 window, kept mapped at opacity 0, skipping the taskbar and switcher.
        ["an invisible window (opacity 0), even of a floating class", { opacity: 0, resourceClass: "xwaylandvideobridge", resourceName: "xwaylandvideobridge", skipTaskbar: true, skipSwitcher: true }],
    ])("ignores %s", (_, facts) => {
        expect(kind(facts)).toBe("ignore");
        expect(classify({ ...normal, ...facts }, ["xwaylandvideobridge"]).kind).toBe("ignore");
    });

    it("tiles a window that is only nearly transparent, and floats an invisible KWin internal window as it floats the others", () => {
        expect(kind({ opacity: 0.01 })).toBe("tile");
        expect(kind({ opacity: 0.5 })).toBe("tile");
        expect(kind({ opacity: 0, pid: -1, resourceClass: "" })).toBe("float");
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
        // As KWin 6.8 reports Plasma's panel settings: a normal, movable toplevel with no parent it knows (KWIN-NOTES 208).
        ["a window kept out of the taskbar and the window switcher (Plasma's panel settings)", { resourceClass: "org.kde.plasmashell", resourceName: "plasmashell", skipTaskbar: true, skipSwitcher: true }],
    ])("floats %s", (_, facts) => {
        expect(kind(facts)).toBe("float");
    });

    it("floats a window whose class or resource name is a floating class, in any case, if nothing else floats it; nothing else", () => {
        const classes = ["org.example.app", "steam"];
        expect(classify(normal, classes)).toBe(FLOATING_CLASS);
        expect(classify({ ...normal, resourceClass: "Org.Example.App" }, classes).kind).toBe("float");
        expect(classify({ ...normal, resourceClass: "steam_app", resourceName: "STEAM" }, classes).kind).toBe("float");
        expect(classify({ ...normal, resourceClass: "org.example" }, classes).kind).toBe("tile");
        expect(classify(normal, []).kind).toBe("tile");
        // Windows Tessellate ignores stay ignored, and the other rules come first: Meta+F can tile only FLOATING_CLASS.
        expect(classify({ ...normal, dock: true }, classes).kind).toBe("ignore");
        expect(classify({ ...normal, transient: true }, classes)).toEqual({ kind: "float", why: "transient for another window" });
    });

    it("tiles a window kept out of only one of the taskbar and the window switcher, as plasmashell's other settings windows are out of neither", () => {
        expect(kind({ skipTaskbar: true })).toBe("tile");
        expect(kind({ skipSwitcher: true })).toBe("tile");
        expect(kind({ resourceClass: "org.kde.plasmashell", resourceName: "plasmashell" })).toBe("tile");
    });

    it("floats a shell surface by its own rule before the floating classes", () => {
        const shell = { ...normal, resourceClass: "org.kde.plasmashell", resourceName: "plasmashell", skipTaskbar: true, skipSwitcher: true };
        const verdict = classify(shell, ["org.kde.plasmashell"]);
        expect(verdict.kind).toBe("float");
        expect(verdict).not.toBe(FLOATING_CLASS);
        expect(verdict.why).toMatch(/taskbar and the window switcher/);
    });

    it("says why", () => {
        expect(classify({ ...normal, transient: true }).why).toBe("transient for another window");
    });
});

// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Which windows Tessellate tiles (PLAN.md, UX principle 1: tiling is on by
// default, and dialogs and other floating-type windows always float; Feature
// spec, "Floating exceptions"). Pure: the rules read a plain WindowFacts,
// which factsOf() copies from a KWin Window, so they are tested without KWin.

import type { Window } from "kwin-api";

/** What the rules look at, as KWin's Window reports it (kwin-api names). */
export interface WindowFacts {
    /** False for windows KWin doesn't manage as clients (Window::isClient). */
    managed: boolean;
    deleted: boolean;
    /** KWin's outline, or an internal window marked as one (KWIN-NOTES.md 34, 40). */
    outline: boolean;
    desktopWindow: boolean;
    dock: boolean;
    normalWindow: boolean;
    dialog: boolean;
    transient: boolean;
    specialWindow: boolean;
    popupWindow: boolean;
    minSize: { width: number; height: number };
    maxSize: { width: number; height: number };
    /** -1 for KWin's own internal windows (Window::pid, not overridden by InternalWindow). */
    pid: number;
    resourceClass: string;
    /** On Wayland the executable's name; on X11 WM_CLASS's instance name. */
    resourceName: string;
    /** How many virtual desktops it is on; 0 for all of them. */
    desktops: number;
    /** Whether the user can move it, move it to another screen, resize it: none of the three for a surface Plasma places itself (KWIN-NOTES.md 164). */
    moveable: boolean;
    moveableAcrossScreens: boolean;
    resizeable: boolean;
    /** An input method's panel (a virtual keyboard). */
    inputMethod: boolean;
    /** Kept out of the taskbar and out of the window switcher (Alt+Tab): both for a shell surface such as Plasma's panel settings (KWIN-NOTES.md 208). */
    skipTaskbar: boolean;
    skipSwitcher: boolean;
    /** 0 to 1; an X11 client's _NET_WM_WINDOW_OPACITY, known when the window is added (KWIN-NOTES.md 171). */
    opacity: number;
}

/** resourceName (and class) of a Wayland client whose connection KWin made itself, so whose process is KWin's: the lock screen's greeter (KWIN-NOTES.md 164). */
const KWIN_OWN_CLIENT = "kwin_wayland";

/** Leave the window alone; float it; or tile it. `why` is for logs and tests. */
export type Verdict = { kind: "ignore" | "float" | "tile"; why: string };

/**
 * A window nobody can see (opacity 0), such as the one Xwayland Video Bridge
 * keeps mapped the whole time it runs, for X11 apps to pick for screen
 * sharing: there is nothing to arrange. The controller tracks it once it
 * becomes visible (an X11 app fading in).
 */
export const INVISIBLE: Verdict = { kind: "ignore", why: "invisible (opacity 0), such as Xwayland Video Bridge's window" };

/**
 * The lock screen's greeter, one per output, a client KWin started itself
 * (KWIN-NOTES.md 164). The controller notes the greeters, as the last one's
 * going ends the lock.
 */
export const LOCK_SCREEN: Verdict = { kind: "ignore", why: "a client KWin started itself: the lock screen" };

/**
 * A window that would tile but for the floatingClasses setting: it floats
 * by default, and Meta+F can tile it (Controller.floats).
 */
export const FLOATING_CLASS: Verdict = { kind: "float", why: "a floating class (settings)" };

/**
 * The rules, first match wins. Ignored windows get no commands at all: they
 * are not windows a user arranges. Floating ones are managed (focus history,
 * moves) but not tiled. `floatingClasses` (the setting, in lower case)
 * floats a window whose class or resource name is one of them, in any case,
 * if no other rule floats it: FLOATING_CLASS, the one verdict the user can
 * override.
 */
export function classify(f: WindowFacts, floatingClasses: readonly string[] = []): Verdict {
    if (!f.managed || f.deleted) return { kind: "ignore", why: "not a managed client" };
    if (f.outline) return { kind: "ignore", why: "an outline" };
    if (f.desktopWindow || f.dock) return { kind: "ignore", why: "the desktop or a panel" };
    if (isInternal(f)) return { kind: "float", why: "a KWin internal window" };
    if (f.inputMethod) return { kind: "ignore", why: "an input method's panel" };
    // Session-level windows nobody arranges (KWin's internal windows, Tessellate's own among them, float above): no focus frame, no layer, nothing saved.
    if (f.pid >= 0 && f.resourceName === KWIN_OWN_CLIENT) return LOCK_SCREEN;
    if (!f.moveable && !f.moveableAcrossScreens && !f.resizeable) return { kind: "ignore", why: "placed by the session, not the user: a layer-shell surface (the logout screen, a full-screen overlay)" };
    if (f.opacity === 0) return INVISIBLE;
    if (f.specialWindow) return { kind: "float", why: "a special window (splash, toolbar, notification, OSD, ...)" };
    if (f.popupWindow) return { kind: "float", why: "a popup" };
    if (f.dialog) return { kind: "float", why: "a dialog" };
    // Wayland dialogs are never dialog-type; they are transient (KWIN-NOTES.md 18).
    if (f.transient) return { kind: "float", why: "transient for another window" };
    // Plasma's panel settings is a normal toplevel with no parent KWin knows, placed by plasmashell over its panel (KWIN-NOTES.md 208). Both flags, as an app may hide from one of them alone.
    if (f.skipTaskbar && f.skipSwitcher) return { kind: "float", why: "kept out of the taskbar and the window switcher: a shell surface (Plasma's panel settings)" };
    if (!f.normalWindow) return { kind: "float", why: "not a normal window (utility, menu, ...)" };
    if (isFixedSize(f)) return { kind: "float", why: "fixed size" };
    // The engine keeps a window in one tree per activity (PLAN.md, Activities).
    if (f.desktops !== 1) return { kind: "float", why: "on several desktops" };
    if (floatingClasses.length > 0 && (floatingClasses.indexOf(f.resourceClass.toLowerCase()) >= 0 || floatingClasses.indexOf(f.resourceName.toLowerCase()) >= 0)) return FLOATING_CLASS;
    return { kind: "tile", why: "a normal window" };
}

/**
 * One of KWin's internal windows (Tessellate's own frames and tab bars among
 * them): KWin's process, no class (Window::pid's -1, KWIN-NOTES.md 212).
 */
export function isInternal(f: Pick<WindowFacts, "pid" | "resourceClass">): boolean {
    return f.pid < 0 && f.resourceClass === "";
}

/** Minimum and maximum size equal: KWin can't resize it, and Tile.manage refuses it (tile.cpp). 0 means no maximum. */
function isFixedSize(f: WindowFacts): boolean {
    const { minSize: min, maxSize: max } = f;
    return max.width > 0 && max.height > 0 && min.width >= max.width && min.height >= max.height;
}

/** The facts of a KWin window. */
export function factsOf(w: Window): WindowFacts {
    const size = (s: { width: number; height: number } | null | undefined) => ({ width: s?.width ?? 0, height: s?.height ?? 0 });
    return {
        managed: w.managed,
        deleted: w.deleted,
        outline: w.outline,
        desktopWindow: w.desktopWindow,
        dock: w.dock,
        normalWindow: w.normalWindow,
        dialog: w.dialog,
        transient: w.transient,
        specialWindow: w.specialWindow,
        popupWindow: w.popupWindow,
        minSize: size(w.minSize),
        maxSize: size(w.maxSize),
        pid: w.pid,
        resourceClass: w.resourceClass,
        resourceName: w.resourceName,
        desktops: w.onAllDesktops ? 0 : w.desktops.length,
        moveable: w.moveable,
        moveableAcrossScreens: w.moveableAcrossScreens,
        resizeable: w.resizeable,
        inputMethod: w.inputMethod,
        skipTaskbar: w.skipTaskbar,
        skipSwitcher: w.skipSwitcher,
        opacity: w.opacity,
    };
}

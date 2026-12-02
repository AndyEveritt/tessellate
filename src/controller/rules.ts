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
}

/** Leave the window alone; float it; or tile it. `why` is for logs and tests. */
export type Verdict = { kind: "ignore" | "float" | "tile"; why: string };

/**
 * The rules, first match wins. Ignored windows get no commands at all: they
 * are not windows a user arranges. Floating ones are managed (focus history,
 * moves) but never tiled. `floatingClasses` (the setting, in lower case)
 * floats a window whose class or resource name is one of them, in any case.
 */
export function classify(f: WindowFacts, floatingClasses: readonly string[] = []): Verdict {
    if (!f.managed || f.deleted) return { kind: "ignore", why: "not a managed client" };
    if (f.outline) return { kind: "ignore", why: "an outline" };
    if (f.desktopWindow || f.dock) return { kind: "ignore", why: "the desktop or a panel" };
    if (f.pid < 0 && f.resourceClass === "") return { kind: "float", why: "a KWin internal window" };
    if (floatingClasses.length > 0 && (floatingClasses.indexOf(f.resourceClass.toLowerCase()) >= 0 || floatingClasses.indexOf(f.resourceName.toLowerCase()) >= 0)) {
        return { kind: "float", why: "a floating class (settings)" };
    }
    if (f.specialWindow) return { kind: "float", why: "a special window (splash, toolbar, notification, OSD, ...)" };
    if (f.popupWindow) return { kind: "float", why: "a popup" };
    if (f.dialog) return { kind: "float", why: "a dialog" };
    // Wayland dialogs are never dialog-type; they are transient (KWIN-NOTES.md 18).
    if (f.transient) return { kind: "float", why: "transient for another window" };
    if (!f.normalWindow) return { kind: "float", why: "not a normal window (utility, menu, ...)" };
    if (isFixedSize(f)) return { kind: "float", why: "fixed size" };
    // The engine keeps a window in one tree per activity (PLAN.md, Activities).
    if (f.desktops !== 1) return { kind: "float", why: "on several desktops" };
    return { kind: "tile", why: "a normal window" };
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
    };
}

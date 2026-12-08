// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The corners of the focus frame and the selection highlight (FocusFrame.qml;
// PLAN.md, Visual integration): the borderRadius setting, or with
// matchWindowCorners the corners of the windows they go round. A script can't
// read a window's corner radius (KWin keeps it in C++ only, KWIN-NOTES.md
// 145), so this works it out as the window decoration draws it: Breeze's
// rounds the corners of every window it decorates, tiled ones included, as
// Tessellate's tiles have padding (146), by 2.5 × its small spacing; any
// other decoration, and windows without one (drawing their own, or set to
// have none), get square corners, which never cover the window.

import type { Window } from "kwin-api";
import type { Rect } from "../ui/index.js";

/** The radius of each corner, in logical px. */
export interface Corners {
    readonly topLeft: number;
    readonly topRight: number;
    readonly bottomRight: number;
    readonly bottomLeft: number;
}

/** How the window decoration rounds the windows it decorates: the top corners (its title bar) and the bottom ones, in logical px. */
export interface Decoration {
    readonly top: number;
    readonly bottom: number;
}

/** What frameCorners needs: the matchWindowCorners and borderRadius settings and the decoration. */
export interface CornerStyle {
    readonly match: boolean;
    readonly radius: number;
    readonly decoration: Decoration;
}

/** What frameCorners reads of a window. */
export type CornerWindow = Pick<Window, "frameGeometry" | "clientGeometry" | "noBorder">;

export const SQUARE: Corners = { topLeft: 0, topRight: 0, bottomRight: 0, bottomLeft: 0 };
export const BREEZE = "org.kde.breeze";

/** Breeze's Metrics::Frame_FrameRadius, in units of the decoration's small spacing. */
const FRAME_RADIUS = 2.5;

/**
 * KDecoration's small spacing for a title font whose "M" is capHeight px
 * high: that height made even, a quarter of it, at least 2
 * (DecorationSettings::updateUnits).
 */
export function smallSpacing(capHeight: number): number {
    let grid = Math.round(capHeight);
    if (grid % 2 !== 0) grid += 1;
    return Math.max(2, Math.floor(grid / 4));
}

/**
 * The title font from kdeglobals [WM] activeFont as QSettings reads it (a
 * list: family, point size, ...): its family and point size; null if it
 * isn't set (it is then the general font).
 */
export function titleFont(raw: unknown): { family: string; pointSize: number } | null {
    const parts = Array.isArray(raw) ? raw.map(String) : typeof raw === "string" ? raw.split(",") : [];
    const family = (parts[0] ?? "").trim();
    const pointSize = Number(parts[1]);
    return family !== "" && pointSize > 0 ? { family, pointSize } : null;
}

/** true or false as KConfig writes them; anything else is `fallback`. */
function flag(raw: unknown, fallback: boolean): boolean {
    const text = String(raw ?? "").trim().toLowerCase();
    if (text === "true") return true;
    if (text === "false") return false;
    return fallback;
}

/**
 * The decoration from kwinrc [org.kde.kdecoration2] (`kwinrc(key)`),
 * breezerc [Common] (`breezerc(key)`), raw values or undefined, and the
 * height of the title font's "M". Breeze: the title bar's corners are
 * rounded; the bottom ones too if windows have borders, or if they have
 * none (Breeze's recommended size, which "BorderSizeAuto" picks) and
 * RoundedCorners is on (both the defaults). Others: square.
 */
export function readDecoration(kwinrc: (key: string) => unknown, breezerc: (key: string) => unknown, capHeight: number): Decoration {
    const library = String(kwinrc("library") ?? "").trim() || BREEZE;
    if (library !== BREEZE) return { top: 0, bottom: 0 };
    const radius = FRAME_RADIUS * smallSpacing(capHeight);
    const size = flag(kwinrc("BorderSizeAuto"), true) ? "None" : String(kwinrc("BorderSize") ?? "").trim() || "Normal";
    const bottom = size !== "None" || flag(breezerc("RoundedCorners"), true);
    return { top: radius, bottom: bottom ? radius : 0 };
}

/** Whether the compositor decorates w: it has a frame round its client area (a title bar at least). */
function decorated(w: CornerWindow): boolean {
    const f = w.frameGeometry;
    const c = w.clientGeometry;
    return !w.noBorder && (f.x !== c.x || f.y !== c.y || f.width !== c.width || f.height !== c.height);
}

/**
 * The corners of a frame round `rect` (global logical px) over `windows`:
 * the setting's radius at every corner; with "match windows", at each
 * corner of rect the radius of the window whose frame has that corner
 * (give or take a pixel), and square where none has (a tab bar's, or an
 * empty corner of a selection).
 */
export function frameCorners(rect: Rect, windows: readonly CornerWindow[], style: CornerStyle): Corners {
    if (!style.match) return { topLeft: style.radius, topRight: style.radius, bottomRight: style.radius, bottomLeft: style.radius };
    const near = (a: number, b: number) => Math.abs(a - b) <= 1;
    const right = rect.x + rect.width;
    const bottom = rect.y + rect.height;
    /** The radius at the corner where the window's edges pass at x and y (left or right, top or bottom). */
    const corner = (x: (f: Rect) => boolean, y: (f: Rect) => boolean, radius: number): number => {
        const w = windows.find((win) => x(win.frameGeometry) && y(win.frameGeometry));
        return w && decorated(w) ? radius : 0;
    };
    const atLeft = (f: Rect) => near(f.x, rect.x);
    const atRight = (f: Rect) => near(f.x + f.width, right);
    const atTop = (f: Rect) => near(f.y, rect.y);
    const atBottom = (f: Rect) => near(f.y + f.height, bottom);
    const d = style.decoration;
    return {
        topLeft: corner(atLeft, atTop, d.top),
        topRight: corner(atRight, atTop, d.top),
        bottomRight: corner(atRight, atBottom, d.bottom),
        bottomLeft: corner(atLeft, atBottom, d.bottom),
    };
}

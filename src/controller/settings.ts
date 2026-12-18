// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Tessellate's settings (PLAN.md, Settings): kwinrc [Script-tessellate],
// which the settings page writes (package/contents/config/main.xml declares
// them, contents/ui/config.ui shows them). Config.qml reads the raw values
// and readSettings checks and clamps them, so the rest of the code sees only
// valid settings. SETTINGS and main.xml must agree (settings.test.ts).

import type { Extent } from "../engine/index.js";
import { highlightFor, type HighlightMode } from "./highlight.js";

export interface Settings {
    /** Logical px between windows and at the screen's edges; at least borderWidth + 2, as the border is drawn in the gap. */
    gap: number;
    highlight: HighlightMode;
    /** The focus frame's width in logical px (the selection's band is twice it). */
    borderWidth: number;
    /** The frames are in the accent colour (Kirigami's highlight colour, following the colour scheme), else in borderColor. */
    useAccentColor: boolean;
    /** The frames' colour when useAccentColor is off: #rrggbb. */
    borderColor: string;
    /** The frames are as round as the windows' corners (corners.ts), else borderRadius. */
    matchWindowCorners: boolean;
    /** The frames' corner radius in logical px when matchWindowCorners is off. */
    borderRadius: number;
    /** Tiled windows lose their title bars (Window.noBorder; Driver, title bars). */
    hideTitleBars: boolean;
    /** New windows join the active stack (PLAN.md D4). */
    joinActiveStack: boolean;
    /** Meta+Shift+arrow at the edge of the layout goes on to the screen that way (PLAN.md D8). */
    moveCrossesScreens: boolean;
    /** Move to Desktop past the edge of Plasma's desktop grid adds a column or row of desktops there, and empty edge columns and rows go again (desktopgrid.ts). */
    dynamicDesktops: boolean;
    /** After a keyboard action focuses a window or moves the focused one, a desktop switch, or focus going to another screen, the pointer goes to the focused window's centre (pointer.ts). */
    pointerFollowsFocus: boolean;
    /** Window classes (Wayland app ids) or resource names that float by default (Meta+F tiles them), in lower case. */
    floatingClasses: string[];
    /** Meta+Alt+arrow (and Meta+Shift+arrow on a floating window) step, in logical px. */
    keyboardResizeStep: number;
    /**
     * The least size a tiled window's tile is resized to: logical px, or a
     * fraction of the work area of the screen it tiles on, as the tile's
     * share, gap included (each size's unit, <key>Unit, picks <key> or
     * <key>Percent).
     */
    minimumWindowWidth: Extent;
    minimumWindowHeight: Extent;
    /**
     * The most a tiled window spans as its share of a layout centred on the
     * screen (PLAN.md, Maximum window size): its frame in logical px, or a
     * fraction of the work area, as the tile's share, gap included (0.5:
     * two windows fill it); 0: no limit (limitWindowWidth,
     * limitWindowHeight off). Never below the matching minimum: here when
     * both are px, else per screen once resolved (engine windowSizes).
     */
    maxWindowWidth: Extent;
    maxWindowHeight: Extent;
    /** Log every engine command (`Tessellate debug: <json>`) and each tick's time (`Tessellate debug: tick <ms> ms`). */
    debug: boolean;
}

/** The window sizes, each with a unit (<key>Unit) choosing between <key> (px) and <key>Percent. */
type SizeKey = "minimumWindowWidth" | "minimumWindowHeight" | "maxWindowWidth" | "maxWindowHeight";
type IntKey = "gap" | "borderWidth" | "borderRadius" | "keyboardResizeStep" | SizeKey | `${SizeKey}Percent`;
type BoolKey = "useAccentColor" | "matchWindowCorners" | "hideTitleBars" | "joinActiveStack" | "moveCrossesScreens" | "dynamicDesktops" | "pointerFollowsFocus" | "limitWindowWidth" | "limitWindowHeight" | "debug";

/** A window size's units (main.xml's choices): logical px, or a percentage of the screen's work area. */
const SIZE_UNITS = ["Pixels", "Percent"] as const;

/** Each setting's kwinrc key, KConfigXT type, default and range, as main.xml declares them. */
export const SETTINGS = {
    gap: { type: "Int", default: 8, min: 0, max: 64 },
    highlight: { type: "Enum", default: "Border", choices: ["Border", "DimInactive", "Both", "Off"] },
    borderWidth: { type: "Int", default: 3, min: 1, max: 16 },
    useAccentColor: { type: "Bool", default: true },
    // A String, not a Color: KConfig writes a Color as r,g,b, and its page widget is KDE's KColorButton.
    borderColor: { type: "String", default: "#3daee9" },
    // Matching has a checkbox of its own, not a special value. Before it, borderRadius=-1 meant matching:
    // clamped to 0, it still does while matchWindowCorners is unset, as the page shows it.
    matchWindowCorners: { type: "Bool", default: true },
    borderRadius: { type: "Int", default: 8, min: 0, max: 32 },
    hideTitleBars: { type: "Bool", default: false },
    joinActiveStack: { type: "Bool", default: true },
    moveCrossesScreens: { type: "Bool", default: false },
    dynamicDesktops: { type: "Bool", default: false },
    pointerFollowsFocus: { type: "Bool", default: false },
    floatingClasses: { type: "String", default: "" },
    keyboardResizeStep: { type: "Int", default: 48, min: 8, max: 400 },
    // Each size has a unit of its own, and a value for each unit, so switching units never reinterprets one.
    // A percentage is of the work area, as each window's share with its gap. Defaults: resizing stops at a
    // quarter of the screen (as four windows side by side share it); at most 50% wide is two windows filling
    // the screen, the usual wide-screen choice; 100% high is no limit in effect until the user lowers it.
    minimumWindowWidth: { type: "Int", default: 360, min: 100, max: 2000 },
    minimumWindowWidthUnit: { type: "Enum", default: "Pixels", choices: SIZE_UNITS },
    minimumWindowWidthPercent: { type: "Int", default: 25, min: 5, max: 100 },
    minimumWindowHeight: { type: "Int", default: 240, min: 100, max: 2000 },
    minimumWindowHeightUnit: { type: "Enum", default: "Pixels", choices: SIZE_UNITS },
    minimumWindowHeightPercent: { type: "Int", default: 25, min: 5, max: 100 },
    // Each limit has a checkbox of its own, not a special value (0: no limit).
    limitWindowWidth: { type: "Bool", default: false },
    maxWindowWidth: { type: "Int", default: 1600, min: 100, max: 16384 },
    maxWindowWidthUnit: { type: "Enum", default: "Pixels", choices: SIZE_UNITS },
    maxWindowWidthPercent: { type: "Int", default: 50, min: 5, max: 100 },
    limitWindowHeight: { type: "Bool", default: false },
    maxWindowHeight: { type: "Int", default: 1200, min: 100, max: 16384 },
    maxWindowHeightUnit: { type: "Enum", default: "Pixels", choices: SIZE_UNITS },
    maxWindowHeightPercent: { type: "Int", default: 100, min: 5, max: 100 },
    debug: { type: "Bool", default: false },
} as const;

/** A whole number in the setting's range: a number, or text that is one, rounded and clamped; anything else is the default. */
function int(key: IntKey, raw: unknown): number {
    const s = SETTINGS[key];
    const value = typeof raw === "number" || typeof raw === "string" ? Number(raw) : NaN;
    if (!Number.isFinite(value) || String(raw).trim() === "") return s.default;
    return Math.min(s.max, Math.max(s.min, Math.round(value)));
}

/** true or false, as KConfig writes them (or 1/0, yes/no, on/off), in any case; anything else is the default. */
function bool(key: BoolKey, raw: unknown): boolean {
    if (typeof raw === "boolean") return raw;
    const text = typeof raw === "string" || typeof raw === "number" ? String(raw).trim().toLowerCase() : "";
    if (["true", "1", "yes", "on"].indexOf(text) >= 0) return true;
    if (["false", "0", "no", "off"].indexOf(text) >= 0) return false;
    return SETTINGS[key].default;
}

/**
 * A colour as #rrggbb in lower case: #rgb or #rrggbb, or r,g,b as KConfig
 * writes a colour (QSettings reads it as a list); anything else is the
 * default.
 */
export function colorFor(raw: unknown): string {
    const text = (Array.isArray(raw) ? raw.join(",") : typeof raw === "string" ? raw : "").trim().toLowerCase();
    const hex = (n: number) => (n < 16 ? "0" : "") + n.toString(16);
    if (/^#[0-9a-f]{6}$/.test(text)) return text;
    if (/^#[0-9a-f]{3}$/.test(text)) return "#" + text.slice(1).split("").map((c) => c + c).join("");
    const rgb = /^(\d{1,3}) *, *(\d{1,3}) *, *(\d{1,3})$/.exec(text);
    if (rgb && rgb.slice(1).every((n) => Number(n) <= 255)) return "#" + rgb.slice(1).map((n) => hex(Number(n))).join("");
    return SETTINGS.borderColor.default;
}

/**
 * The floating classes: one per line or separated by commas (QSettings
 * reads an unquoted list with commas as an array), in lower case, without
 * blanks or repeats.
 */
export function classesFor(raw: unknown): string[] {
    const text = Array.isArray(raw) ? raw.join(",") : typeof raw === "string" ? raw : "";
    const out: string[] = [];
    for (const part of text.split(/[,\n]/)) {
        const c = part.trim().toLowerCase();
        if (c !== "" && out.indexOf(c) < 0) out.push(c);
    }
    return out;
}

/** A window size in its unit: px, or its percentage as a fraction of the work area (Percent, in any case). */
function size(key: SizeKey, read: (key: string) => unknown): Extent {
    const unit = read(`${key}Unit`);
    const percent = typeof unit === "string" && unit.trim().toLowerCase() === "percent";
    return percent ? { fraction: int(`${key}Percent`, read(`${key}Percent`)) / 100 } : int(key, read(key));
}

/**
 * A maximum: 0 (no limit) when its limit is off, else at least the matching
 * minimum when both are px; a percentage can't be compared with px until
 * resolved on a screen, where the engine raises it (windowSizes).
 */
function maximum(limit: boolean, max: Extent, min: Extent): Extent {
    if (!limit) return 0;
    return typeof max === "number" && typeof min === "number" ? Math.max(max, min) : max;
}

/** Every setting from read(key) (a raw kwinrc value, or undefined when unset), checked and clamped. */
export function readSettings(read: (key: string) => unknown): Settings {
    const borderWidth = int("borderWidth", read("borderWidth"));
    const minimumWindowWidth = size("minimumWindowWidth", read);
    const minimumWindowHeight = size("minimumWindowHeight", read);
    return {
        gap: Math.max(int("gap", read("gap")), borderWidth + 2),
        highlight: highlightFor(read("highlight")),
        borderWidth,
        useAccentColor: bool("useAccentColor", read("useAccentColor")),
        borderColor: colorFor(read("borderColor")),
        matchWindowCorners: bool("matchWindowCorners", read("matchWindowCorners")),
        borderRadius: int("borderRadius", read("borderRadius")),
        hideTitleBars: bool("hideTitleBars", read("hideTitleBars")),
        joinActiveStack: bool("joinActiveStack", read("joinActiveStack")),
        moveCrossesScreens: bool("moveCrossesScreens", read("moveCrossesScreens")),
        dynamicDesktops: bool("dynamicDesktops", read("dynamicDesktops")),
        pointerFollowsFocus: bool("pointerFollowsFocus", read("pointerFollowsFocus")),
        floatingClasses: classesFor(read("floatingClasses")),
        keyboardResizeStep: int("keyboardResizeStep", read("keyboardResizeStep")),
        minimumWindowWidth,
        minimumWindowHeight,
        maxWindowWidth: maximum(bool("limitWindowWidth", read("limitWindowWidth")), size("maxWindowWidth", read), minimumWindowWidth),
        maxWindowHeight: maximum(bool("limitWindowHeight", read("limitWindowHeight")), size("maxWindowHeight", read), minimumWindowHeight),
        debug: bool("debug", read("debug")),
    };
}

/** The settings when kwinrc has none. */
export const DEFAULT_SETTINGS: Settings = readSettings(() => undefined);

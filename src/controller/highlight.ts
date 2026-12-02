// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The active-window highlight setting (PLAN.md, Visual integration and
// Settings): Border (the focus frame, FocusFrame.qml), DimInactive (KWin's
// own Dim Inactive effect, loaded while Tessellate runs), Both, or Off; and
// the border's width. main.qml reads both from kwinrc [Script-tessellate].

import type { Guard } from "./guard.js";

export type HighlightMode = "Border" | "DimInactive" | "Both" | "Off";

const MODES: readonly HighlightMode[] = ["Border", "DimInactive", "Both", "Off"];

/** The focus frame's width in logical px when the setting doesn't say (PLAN.md). */
export const DEFAULT_BORDER_WIDTH = 3;
/** The widest border: the gap is at least this plus 2 px (gapFor), and wider frames only hide the screen. */
export const MAX_BORDER_WIDTH = 16;
/** KWin's Dim Inactive effect (its plugin id). */
export const DIM_INACTIVE = "diminactive";

/** The highlight for a setting: one of MODES, in any case; anything else is Border, the default. */
export function highlightFor(setting: unknown): HighlightMode {
    const text = typeof setting === "string" ? setting.trim().toLowerCase() : "";
    return MODES.find((m) => m.toLowerCase() === text) ?? "Border";
}

/** Whether the mode draws the focus frame around the active window. */
export function showsBorder(mode: HighlightMode): boolean {
    return mode === "Border" || mode === "Both";
}

/** Whether the mode loads KWin's Dim Inactive effect. */
export function dimsInactive(mode: HighlightMode): boolean {
    return mode === "DimInactive" || mode === "Both";
}

/**
 * The border width for a setting, in whole logical px from 1 to
 * MAX_BORDER_WIDTH: the setting (a number, or text that is one), rounded
 * and clamped; anything else gives DEFAULT_BORDER_WIDTH. The selection
 * highlight's band is twice this.
 */
export function borderWidthFor(setting: unknown): number {
    const value = typeof setting === "number" || typeof setting === "string" ? Number(setting) : NaN;
    if (!Number.isFinite(value) || String(setting).trim() === "") return DEFAULT_BORDER_WIDTH;
    return Math.min(MAX_BORDER_WIDTH, Math.max(1, Math.round(value)));
}

/**
 * KWin's effects as main.qml reaches them (Effects.qml): org.kde.kwin.Effects
 * over D-Bus, whose replies come on a later turn of KWin's event loop (null:
 * the call failed), and kwinrc [Plugins] <id>Enabled, the user's choice in
 * System Settings → Desktop Effects.
 */
export interface Effects {
    isLoaded(id: string, reply: (loaded: boolean | null) => void): void;
    load(id: string, reply: (loaded: boolean | null) => void): void;
    unload(id: string): void;
    enabledInSettings(id: string): boolean;
}

/**
 * KWin's Dim Inactive effect while Tessellate runs, never touching the
 * user's own choice. start() asks KWin whether the effect is loaded: if it
 * is, it is the user's (enabled in System Settings, or loaded by something
 * else) and stays theirs; if not, Tessellate loads it and owns it. stop()
 * unloads it only if Tessellate owns it (or asked KWin to load it and the
 * reply hasn't come yet) and kwinrc doesn't enable it by then: a user who
 * turns it on in System Settings meanwhile writes that, and KWin's own
 * load of it does nothing, as it is loaded (KWIN-NOTES.md 140, 141).
 * Loading over D-Bus isn't saved anywhere (61), so after a KWin restart
 * there is nothing to clean up.
 */
export class DimInactive {
    private state: "idle" | "asking" | "loading" | "owned" | "theirs" | "failed" | "stopped" = "idle";

    constructor(private readonly effects: Effects, private readonly guard: Guard, private readonly log: (message: string) => void) {}

    /** Whether Tessellate loaded the effect (and will unload it on stop). */
    get owned(): boolean {
        return this.state === "owned";
    }

    start(): void {
        if (this.state !== "idle") return;
        this.state = "asking";
        this.effects.isLoaded(DIM_INACTIVE, this.guard.wrap("Dim Inactive", (loaded: boolean | null) => {
            if (this.state !== "asking") return;
            if (loaded !== false) {
                this.state = loaded ? "theirs" : "failed";
                if (loaded === null) this.log("Tessellate: couldn't ask KWin whether Dim Inactive is loaded; leaving it alone");
                return;
            }
            this.state = "loading";
            this.effects.load(DIM_INACTIVE, this.guard.wrap("Dim Inactive", (ok: boolean | null) => {
                if (this.state !== "loading") return;
                this.state = ok ? "owned" : "failed";
                if (!ok) this.log("Tessellate: KWin didn't load its Dim Inactive effect");
            }));
        }));
    }

    stop(): void {
        const mine = this.state === "loading" || this.state === "owned";
        this.state = "stopped";
        if (mine && !this.effects.enabledInSettings(DIM_INACTIVE)) this.effects.unload(DIM_INACTIVE);
    }
}

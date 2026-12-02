// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// What tessellate-anim animates, and when it leaves a change alone: pure
// logic, driven by the KWin glue in main.ts (which owns the KWin calls,
// through AnimHost) and by the unit tests with a fake host.
//
// A frame geometry change of a normal window animates from the old rectangle
// to the new one: its size (KWin's Size, which scales the window about its
// centre) and its centre (Position, an absolute point), as KWin's maximise
// effect does with Size and Translation. Both are absolute, so a change that
// comes mid-animation retargets them: KWin starts again from the value shown
// now, and nothing jumps. Effects can't see script state (KWIN-NOTES.md 59),
// so every non-interactive change of a normal window animates, Tessellate's
// or not, except those below (`Skip`).

export interface Rect {
    x: number;
    y: number;
    width: number;
    height: number;
}

/** What the animator reads of a window (KWin's EffectWindow has these properties). */
export interface AnimWindow {
    readonly caption: string;
    readonly geometry: Rect;
    readonly managed: boolean;
    readonly normalWindow: boolean;
    /** A script's or KWin's own QML window (focus frame, tab bar, outline): never animated. */
    readonly internalWindow: unknown;
    readonly outline: boolean;
    readonly deleted: boolean;
    readonly visible: boolean;
    readonly fullScreen: boolean;
    readonly minimized: boolean;
    /** In an interactive move or resize. */
    readonly move: boolean;
    readonly resize: boolean;
}

/** The KWin side: animations and the clock. */
export interface AnimHost<W> {
    /** Milliseconds, for marks and settling. */
    now(): number;
    /** The animation's length for the global animation speed; 1 or less when animations are off. */
    duration(): number;
    /** Starts animating window from `from` to its frame `to`; returns the animation ids. */
    animate(window: W, from: Rect, to: Rect, duration: number): number[];
    /** Retargets running animations to `to`, from what they show now; false if they have ended. */
    retarget(ids: number[], to: Rect, duration: number): boolean;
    cancel(ids: number[]): void;
    /** Debug log (main.ts prints it only with the effect's Debug setting). */
    log(event: string, window: W, extra: Record<string, unknown>): void;
}

/** Why a change isn't animated, or a running animation is cancelled. */
export type Skip =
    | "type" // not a managed normal window: dialogs, panels, internal and outline windows
    | "hidden" // not visible: minimised, on another desktop or activity
    | "fullScreen"
    | "interactive" // the user moves or resizes a window (any window: neighbours follow a resize)
    | "settling" // just after an interactive resize: the client's last acks
    | "maximize" // KWin's maximise effect animates these
    | "fullScreenChange"
    | "unminimize" // Squash animates these
    | "added" // the window opening animation's
    | "instant" // animation speed set to instant
    | "small"
    | "empty";

/** Changes smaller than this (px, on every edge) aren't worth animating. */
export const MIN_CHANGE = 3;
/** A mark skips the window's next change if it comes within this time (ms). */
export const MARK_MS = 1000;
/** After an interactive resize, no change animates for this long (ms). */
export const SETTLE_MS = 300;

export function rectOf(r: Rect): Rect {
    return { x: r.x, y: r.y, width: r.width, height: r.height };
}

/** Whether any edge moves by MIN_CHANGE or more. */
export function significant(from: Rect, to: Rect): boolean {
    const edges = (r: Rect) => [r.x, r.y, r.x + r.width, r.y + r.height];
    const a = edges(from);
    const b = edges(to);
    return a.some((v, i) => Math.abs(v - (b[i] as number)) >= MIN_CHANGE);
}

interface Running {
    ids: number[];
    to: Rect;
}

interface Mark {
    reason: Skip;
    until: number;
}

export class Animator<W extends AnimWindow> {
    private readonly running = new Map<W, Running>();
    private readonly marks = new Map<W, Mark>();
    private interactive: W | null = null;
    private interactiveResize = false;
    private settleUntil = 0;

    constructor(private readonly host: AnimHost<W>) {}

    /** Whether window is being animated now. */
    animating(window: W): boolean {
        return this.running.has(window);
    }

    /** KWin changed window's frame from `old` to its geometry now. */
    geometryChanged(window: W, old: Rect): void {
        const from = rectOf(old);
        const to = rectOf(window.geometry);
        const run = this.running.get(window);
        const duration = this.host.duration();
        const reason = this.skip(window, from, to, duration, run !== undefined);
        if (reason !== null) {
            if (run) this.stop(window, run, reason);
            // Not the internal windows' many moves (the focus frame's): they would drown the log.
            else if (reason !== "type") this.host.log("skip", window, { reason, from, to });
            return;
        }
        if (run) {
            if (this.host.retarget(run.ids, to, duration)) {
                run.to = to;
                this.host.log("retarget", window, { to, duration });
                return;
            }
            // Just ended: the window shows `from` now.
            this.host.cancel(run.ids);
            this.running.delete(window);
        }
        this.running.set(window, { ids: this.host.animate(window, from, to, duration), to });
        this.host.log("start", window, { from, to, duration });
    }

    private skip(window: W, from: Rect, to: Rect, duration: number, running: boolean): Skip | null {
        if (!window.managed || !window.normalWindow || window.internalWindow || window.outline || window.deleted) return "type";
        if (!window.visible || window.minimized) return "hidden";
        if (window.fullScreen) return "fullScreen";
        if (window.move || window.resize || this.interactive) return "interactive";
        if (this.host.now() < this.settleUntil) return "settling";
        const mark = this.takeMark(window);
        if (mark) return mark;
        if (duration <= 1) return "instant";
        // A running animation follows every change, however small, or it would end off target.
        if (running) return null;
        if (from.width <= 0 || from.height <= 0) return "empty";
        if (!significant(from, to)) return "small";
        return null;
    }

    /** Skips window's next change (within MARK_MS) for `reason`, and stops its animation. */
    mark(window: W, reason: Skip): void {
        this.marks.set(window, { reason, until: this.host.now() + MARK_MS });
        this.cancel(window, reason);
    }

    private takeMark(window: W): Skip | null {
        const mark = this.marks.get(window);
        if (!mark) return null;
        this.marks.delete(window);
        return this.host.now() <= mark.until ? mark.reason : null;
    }

    /** The user starts moving or resizing window. */
    interactiveStarted(window: W): void {
        this.interactive = window;
        this.interactiveResize = window.resize;
        this.cancel(window, "interactive");
        this.host.log("interactiveStarted", window, { resize: window.resize });
    }

    interactiveFinished(window: W): void {
        if (this.interactiveResize) this.settleUntil = this.host.now() + SETTLE_MS;
        this.interactive = null;
        this.interactiveResize = false;
        this.host.log("interactiveFinished", window, {});
    }

    /** Stops window's animation, if any: it shows its frame at once. */
    cancel(window: W, reason: Skip): void {
        const run = this.running.get(window);
        if (run) this.stop(window, run, reason);
    }

    private stop(window: W, run: Running, reason: Skip): void {
        this.host.cancel(run.ids);
        this.running.delete(window);
        this.host.log("cancel", window, { reason });
    }

    /** KWin ended window's animation. */
    ended(window: W): void {
        if (this.running.delete(window)) this.host.log("end", window, {});
    }

    /** The window closed: forget it (KWin drops its animations when it goes). */
    closed(window: W): void {
        if (this.running.delete(window)) this.host.log("closed", window, {});
        this.marks.delete(window);
        if (this.interactive === window) this.interactiveFinished(window);
    }
}

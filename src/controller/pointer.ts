// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The pointer follows focus (the pointerFollowsFocus setting, off by
// default; PLAN.md, Settings), to the centre of the window focused:
// after a Tessellate keyboard action that focuses another window or moves
// the focused one (actions.ts calls follow()); after any desktop switch,
// to the window focused on the new desktop, whatever switched it (KWin
// doesn't say: a key, the pager, Overview); and whenever focus goes to a
// window on another screen than the pointer's (Alt+Tab, Switch to Screen,
// a new window), which a click never does. It goes once the window shows
// on its desktop and has arrived where Tessellate put it (a slow client
// acks later, KWIN-NOTES.md 26), unless it is over the window already.
// Arrived needn't be its tile's frame to the pixel: a client can keep a
// size of its own (placed in index.ts). With nothing to focus there (an
// empty desktop, a screen with only its desktop window), it goes to the
// centre of KWin's active screen: the new screen, or after a desktop
// switch the one focus was on (KWIN-NOTES.md 199).
// Scripts can't move the pointer, so KWin's own actions "Center Pointer in
// Focused Window" (MoveMouseToFocus) and "Center Pointer in Screen"
// (MoveMouseToCenter) do it, through KGlobalAccel's invokeShortcut
// (KWIN-NOTES.md 192; main.qml's Pointer.qml).

import type { Output, Window } from "kwin-api";
import type { Workspace } from "kwin-api/qml";
import type { Point, Rect, WinRef } from "../engine/index.js";
import { outputAt } from "./drag.js";

/** A window's frame, and the frame Tessellate gives it in its tile (null: none). */
export interface Where {
    frame: Rect;
    want: Rect | null;
}

/** KWin's actions that move the pointer (main.qml's Pointer.qml): done(ok) on a later turn, false if the call failed. */
export interface PointerWarp {
    /** MoveMouseToFocus: to the active window's centre. */
    centre(done: (ok: boolean) => void): void;
    /** MoveMouseToCenter: to the active screen's centre. */
    screen(done: (ok: boolean) => void): void;
}

/** What the pointer's following needs from the controller. */
export interface PointerHost {
    readonly workspace: Workspace;
    /** Whether the setting is on. */
    enabled(): boolean;
    /** The WinRef of a window the controller manages; null for any other. */
    ref(w: Window): WinRef | null;
    /** The frame Tessellate gives the window in its tile; null for none. */
    want(ref: WinRef): Rect | null;
    /** Whether the window shows on a workspace on screen, and has arrived where Tessellate put it since it was `since`: where the pointer can follow it. */
    placed(ref: WinRef, since: Where): boolean;
    /** KWin's pointer actions; null without them (no pointer is moved). */
    readonly warp: PointerWarp | null;
    log(message: string): void;
}

/** Where the pointer goes, and where it was when that was decided. */
type Pending =
    /** A window (KWin can activate a new one before the controller manages it), and where it was then. */
    | { kind: "window"; window: Window; cursor: Point; since: Where }
    /** Whatever has focus once a desktop switch is over, decided at the end of the tick; the window KWin focused, and where, as it switched. */
    | { kind: "desktop"; cursor: Point; seen: Target | null }
    /**
     * The active screen's centre, while the window active then (a desktop
     * window, or none) keeps focus; `stay`: not if the pointer is on that
     * screen already (an empty desktop's, Q34).
     */
    | { kind: "screen"; cursor: Point; active: Window | null; stay?: boolean };

/** Where the pointer goes once a desktop switch is over. */
type Target = Exclude<Pending, { kind: "desktop" }>;

export class PointerFollow {
    private pending: Pending | null = null;
    private failed = false;

    constructor(private readonly host: PointerHost) {}

    /** A keyboard action focused the active window or moved it: the pointer goes there once it is placed (update). */
    follow(): void {
        this.pending = this.toWindow(this.host.workspace.activeWindow, this.cursor());
    }

    /** A keyboard action made another screen active with no window of ours to focus there (Switch to Screen): the pointer goes to its centre. */
    screen(): void {
        this.pending = this.host.enabled() ? { kind: "screen", cursor: this.cursor(), active: this.host.workspace.activeWindow } : null;
    }

    /**
     * KWin showed another desktop on output (a switch comes once for each
     * output, KWIN-NOTES.md 200): on the active output, where KWin gives
     * the new desktop focus, the pointer goes to what has focus at the end
     * of the tick, past the activations on the way. Not inside Tessellate's
     * own switch (keepingFocus), whose action follows the window it moved.
     */
    switched(output: Output | null): void {
        if (!this.host.enabled() || (output && output.name !== this.host.workspace.activeScreen?.name)) return;
        const cursor = this.cursor();
        this.pending = { kind: "desktop", cursor, seen: this.toWindow(this.host.workspace.activeWindow, cursor) };
    }

    /**
     * KWin activated w, other than for Tessellate's keepingFocus: on another
     * screen than the pointer's (a click never is), the pointer goes there,
     * to the screen's centre for its desktop window. During a desktop
     * switch, the switch decides.
     */
    activated(w: Window | null): void {
        if (!w || !this.host.enabled() || this.pending?.kind === "desktop") return;
        const cursor = this.cursor();
        const under = outputAt(this.host.workspace.screens, cursor);
        if (!w.output || !under || w.output.name === under.name) return;
        this.pending = w.desktopWindow ? { kind: "screen", cursor, active: w } : this.toWindow(w, cursor);
    }

    /** Another keyboard action: a follow still waiting for its window is dropped, so it never moves the pointer later. */
    lapse(): void {
        this.pending = null;
    }

    /**
     * At the end of a tick: once the window to follow is placed, and still
     * focused, centres the pointer in it, unless the pointer is over it
     * already; a screen's centre at once. Till then it waits, a tick at a
     * time; focus elsewhere, the pointer moved by the user, another key
     * (lapse) or event, or the setting turned off meanwhile, and it gives
     * up.
     */
    update(): void {
        const { workspace, warp } = this.host;
        const w = workspace.activeWindow;
        const waiting = this.pending;
        const pending = waiting?.kind === "desktop" ? this.settled(waiting, w) : waiting;
        this.pending = pending;
        if (!pending) return;
        const cursor = this.cursor();
        const focused = pending.kind === "window" ? w === pending.window : w === pending.active;
        if (!warp || !this.host.enabled() || !focused || cursor.x !== pending.cursor.x || cursor.y !== pending.cursor.y) {
            this.pending = null;
            return;
        }
        if (pending.kind === "screen") {
            this.pending = null;
            const under = outputAt(workspace.screens, cursor);
            if (pending.stay && under && under.name === workspace.activeScreen?.name) return;
            warp.screen((ok) => this.done(ok, "MoveMouseToCenter"));
            return;
        }
        const ref = w && this.host.ref(w);
        if (ref === null || !w) {
            this.pending = null;
            return;
        }
        if (!this.host.placed(ref, pending.since)) return;
        this.pending = null;
        const f = w.frameGeometry;
        if (cursor.x >= f.x && cursor.x < f.x + f.width && cursor.y >= f.y && cursor.y < f.y + f.height) return;
        warp.centre((ok) => this.done(ok, "MoveMouseToFocus"));
    }

    /**
     * What a desktop switch leaves focused, w: the screen's centre for its
     * desktop window or none, else w, from where it was as KWin switched if
     * KWin focused it then.
     */
    private settled(pending: { cursor: Point; seen: Target | null }, w: Window | null): Target | null {
        if (!w || w.desktopWindow) return { kind: "screen", cursor: pending.cursor, active: w, stay: true };
        const seen = pending.seen;
        return seen?.kind === "window" && seen.window === w ? seen : this.toWindow(w, pending.cursor);
    }

    /** To w from where the pointer is; where w is now, and the frame Tessellate gives it if it manages it already. */
    private toWindow(w: Window | null, cursor: Point): Target | null {
        if (!w || !this.host.enabled()) return null;
        const ref = this.host.ref(w);
        return { kind: "window", window: w, cursor, since: { frame: rect(w.frameGeometry), want: ref === null ? null : this.host.want(ref) } };
    }

    private cursor(): Point {
        return point(this.host.workspace.cursorPos);
    }

    private done(ok: boolean, action: string): void {
        if (ok || this.failed) return;
        this.failed = true;
        this.host.log(`Tessellate: could not move the pointer: KWin's ${action} action failed (logged once)`);
    }
}

function point(p: Point): Point {
    return { x: p.x, y: p.y };
}

function rect(r: Rect): Rect {
    return { x: r.x, y: r.y, width: r.width, height: r.height };
}

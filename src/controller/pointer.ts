// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The pointer follows keyboard focus (the pointerFollowsFocus setting,
// off by default; PLAN.md, Settings): after a Tessellate keyboard action
// that focuses another window or moves the focused one (actions.ts calls
// follow()), the pointer goes to the centre of the active window, once
// that window shows on its desktop and has arrived where Tessellate put
// it (a slow client acks later, KWIN-NOTES.md 26), unless it is over the
// window already. Arrived needn't be its tile's frame to the pixel: a
// client can keep a size of its own (placed in index.ts).
// Scripts can't move the pointer, so KWin's own "Center Pointer in Focused
// Window" action (MoveMouseToFocus) does it, through KGlobalAccel's
// invokeShortcut (KWIN-NOTES.md 192; main.qml's Pointer.qml). Only after
// Tessellate's keys: KWin's activation doesn't say what caused it, and a
// click or Alt+Tab never moves the pointer.

import type { Window } from "kwin-api";
import type { Workspace } from "kwin-api/qml";
import type { Point, Rect, WinRef } from "../engine/index.js";

/** A window's frame, and the frame Tessellate gives it in its tile (null: none). */
export interface Where {
    frame: Rect;
    want: Rect | null;
}

/** KWin's MoveMouseToFocus (main.qml's Pointer.qml): done(ok) on a later turn, false if the call failed. */
export interface PointerWarp {
    centre(done: (ok: boolean) => void): void;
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
    /** KWin's MoveMouseToFocus; null without one (no pointer is moved). */
    readonly warp: PointerWarp | null;
    log(message: string): void;
}

export class PointerFollow {
    /** The window the last keyboard action left focused, where the pointer was then, and where the window was. */
    private pending: { ref: WinRef; cursor: Point; since: Where } | null = null;
    private failed = false;

    constructor(private readonly host: PointerHost) {}

    /** A keyboard action focused the active window or moved it: the pointer goes there once it is placed (update). */
    follow(): void {
        const { workspace } = this.host;
        const w = workspace.activeWindow;
        const ref = w && this.host.enabled() ? this.host.ref(w) : null;
        this.pending = !w || ref === null ? null : { ref, cursor: point(workspace.cursorPos), since: { frame: rect(w.frameGeometry), want: this.host.want(ref) } };
    }

    /** Another keyboard action: a follow still waiting for its window is dropped, so it never moves the pointer later. */
    lapse(): void {
        this.pending = null;
    }

    /**
     * At the end of a tick: once the window the last action focused is
     * placed, and still focused, centres the pointer in it, unless the
     * pointer is over it already. Till then it waits, a tick at a time;
     * focus elsewhere, the pointer moved by the user, another key (lapse),
     * or the setting turned off meanwhile, and it gives up.
     */
    update(): void {
        const pending = this.pending;
        if (!pending) return;
        const { workspace, warp } = this.host;
        const w = workspace.activeWindow;
        const cursor = point(workspace.cursorPos);
        if (!warp || !this.host.enabled() || !w || this.host.ref(w) !== pending.ref || cursor.x !== pending.cursor.x || cursor.y !== pending.cursor.y) {
            this.pending = null;
            return;
        }
        if (!this.host.placed(pending.ref, pending.since)) return;
        this.pending = null;
        const f = w.frameGeometry;
        if (cursor.x >= f.x && cursor.x < f.x + f.width && cursor.y >= f.y && cursor.y < f.y + f.height) return;
        warp.centre((ok) => {
            if (ok || this.failed) return;
            this.failed = true;
            this.host.log("Tessellate: could not move the pointer: KWin's MoveMouseToFocus action failed (logged once)");
        });
    }
}

function point(p: Point): Point {
    return { x: p.x, y: p.y };
}

function rect(r: Rect): Rect {
    return { x: r.x, y: r.y, width: r.width, height: r.height };
}

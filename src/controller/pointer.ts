// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The pointer follows keyboard focus (the pointerFollowsFocus setting,
// off by default; PLAN.md, Settings): after a Tessellate keyboard action
// that focuses another window or moves the focused one (actions.ts calls
// follow()), the pointer goes to the centre of the active window, once
// that window has its new frame and shows on its desktop (a slow client
// acks later, KWIN-NOTES.md 26), unless it is over the window already.
// Scripts can't move the pointer, so KWin's own "Center Pointer in Focused
// Window" action (MoveMouseToFocus) does it, through KGlobalAccel's
// invokeShortcut (KWIN-NOTES.md 192; main.qml's Pointer.qml). Only after
// Tessellate's keys: KWin's activation doesn't say what caused it, and a
// click or Alt+Tab never moves the pointer.

import type { Window } from "kwin-api";
import type { Workspace } from "kwin-api/qml";
import type { Point, WinRef } from "../engine/index.js";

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
    /** Whether the window has the frame Tessellate gave it last, on a workspace on screen: where the pointer can follow it. */
    placed(ref: WinRef): boolean;
    /** KWin's MoveMouseToFocus; null without one (no pointer is moved). */
    readonly warp: PointerWarp | null;
    log(message: string): void;
}

export class PointerFollow {
    /** The window the last keyboard action left focused, and where the pointer was then. */
    private pending: { ref: WinRef; cursor: Point } | null = null;
    private failed = false;

    constructor(private readonly host: PointerHost) {}

    /** A keyboard action focused the active window or moved it: the pointer goes there once it is placed (update). */
    follow(): void {
        const { workspace } = this.host;
        const w = workspace.activeWindow;
        const ref = w && this.host.enabled() ? this.host.ref(w) : null;
        this.pending = ref === null ? null : { ref, cursor: point(workspace.cursorPos) };
    }

    /**
     * At the end of a tick: once the window the last action focused is
     * placed, and still focused, centres the pointer in it, unless the
     * pointer is over it already. Till then it waits, a tick at a time;
     * focus elsewhere, the pointer moved by the user, or the setting turned
     * off meanwhile, and it gives up.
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
        if (!this.host.placed(pending.ref)) return;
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

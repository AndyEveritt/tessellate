// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Retracing focus (PLAN.md D17): Meta+arrow, pressed right after a
// Meta+arrow the opposite way, goes back to the window that one came from,
// where the tree walk (Engine.focusTarget, unchanged) would go on from
// where focus is now: in `row[a, column[b, c*]]`, Left gives a and Right
// gives c again, not b. The jumps chain, so the opposite arrows retrace
// them newest first. A layer over the walk: actions.ts asks it first and
// tells it each jump; anything else that moves focus, or changes the
// layout of a workspace a jump went from or to, ends the chain. The
// engine's moves, swaps and resizes retrace the same way (retrace.ts, D16).

import type { Direction, WinRef } from "../engine/index.js";

const OPPOSITE: Record<Direction, Direction> = { left: "right", right: "left", up: "down", down: "up" };
/** Jumps kept, oldest dropped first. */
const LIMIT = 64;

/** One Meta+arrow press that moved focus from a window to another, or onto a screen with none of ours. */
export interface Jump {
    from: WinRef;
    /** null: a screen with no window of ours (KWin then activates its desktop, or nothing), keys[1]'s. */
    to: WinRef | null;
    dir: Direction;
    /** The wsKeys of the workspaces it went from and to (the same, within a screen). */
    keys: string[];
}

export class FocusTrail {
    private jumps: Jump[] = [];

    /**
     * The window the last jump came from, if dir is its opposite and focus
     * is still where it landed: on window at, or with none of ours (at
     * null) on the workspace key it went to; else null.
     */
    back(dir: Direction, at: WinRef | null, key: string): WinRef | null {
        const last = this.jumps[this.jumps.length - 1];
        const there = last && last.to === at && (at !== null || last.keys[1] === key);
        return last && there && last.dir === OPPOSITE[dir] ? last.from : null;
    }

    /** The last jump was retraced (back's window is being activated). */
    retraced(): void {
        this.jumps.pop();
    }

    /** A press moved focus: chained to the last jump if it starts where that one landed, else the first of a new chain. */
    went(jump: Jump): void {
        const last = this.jumps[this.jumps.length - 1];
        if (last?.to !== jump.from) this.jumps = [];
        this.jumps.push(jump);
        if (this.jumps.length > LIMIT) this.jumps.shift();
    }

    /** KWin activated ref (null: no window of ours, such as a screen's desktop): anything but where the last jump landed ends the chain. */
    activated(ref: WinRef | null): void {
        const last = this.jumps[this.jumps.length - 1];
        if (last && last.to !== ref) this.clear();
    }

    /** The layouts of these workspaces (wsKeys) changed: a chain that went through any of them ends. */
    changed(keys: ReadonlySet<string>): void {
        if (this.jumps.some((j) => j.keys.some((k) => keys.has(k)))) this.clear();
    }

    clear(): void {
        this.jumps = [];
    }
}

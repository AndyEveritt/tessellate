// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Dynamic desktops (the dynamicDesktops setting; PLAN.md, Keyboard
// shortcuts): Move to Desktop past the edge of Plasma's desktop grid adds a
// column or row of desktops on that side first, so the window has
// somewhere to go, and empty columns and rows at the grid's edges go again.
// Every other desktop keeps its place in the grid (directions.ts
// gridGrowth and gridShrink plan which desktops come and go).

import type { VirtualDesktop } from "kwin-api";
import type { Workspace } from "kwin-api/qml";
import type { Direction } from "../engine/index.js";
import { gridGrowth, gridShrink } from "./directions.js";
import { isInternal } from "./rules.js";

/** The most desktops KWin has (VirtualDesktopManager::maximum, KWIN-NOTES.md 211). */
const MAX_DESKTOPS = 25;

export class DesktopGrid {
    /**
     * The ids of the desktops Tessellate added since it started. Only those,
     * and desktops that held a window while it watched (held), may be
     * removed again once empty, so desktops waiting for session restore to
     * bring their windows back never are.
     */
    readonly added = new Set<string>();
    /** The ids of the desktops that have held a window since Tessellate started, as update() found them. */
    private readonly held = new Set<string>();
    /** The ids of the desktops update() last found. */
    private known: string[] = [];

    constructor(private readonly workspace: Workspace) {}

    /**
     * Adds a column (left, right) or row (up, down) of desktops on that side
     * of a full grid; whether it did. Nothing past KWin's most desktops.
     */
    grow(dir: Direction): boolean {
        const ws = this.workspace;
        const plan = gridGrowth(ws.desktops.length, ws.desktopGridSize, dir, MAX_DESKTOPS);
        if (!plan) return false;
        // KWin saves the grid's rows when a desktop is created or moved, but not when a
        // script sets them (KWIN-NOTES.md 210), so they are set as soon as there are
        // enough desktops for them, and if KWin saved nothing after that (one column
        // given a row at the bottom), the last desktop is moved away and back.
        let saved = true;
        let last: { desktop: VirtualDesktop; at: number } | null = null;
        for (const at of plan.positions) {
            const before = new Set(ws.desktops.map((d) => d.id));
            // At the end, so KWin names it as its own Add Desktop does, then moved into its place (209).
            ws.createDesktop(ws.desktops.length, "");
            const desktop = ws.desktops.find((d) => !before.has(d.id));
            if (!desktop) break;
            saved = true;
            this.added.add(desktop.id);
            if (ws.desktopGridSize.height !== plan.rows && ws.desktops.length >= plan.rows) {
                ws.desktopGridHeight = plan.rows;
                saved = false;
            }
            if (ws.desktops.findIndex((d) => d.id === desktop.id) !== at) {
                ws.moveDesktop(desktop, at);
                saved = true;
            }
            last = { desktop, at };
        }
        if (!saved && last) {
            ws.moveDesktop(last.desktop, last.at > 0 ? last.at - 1 : last.at + 1);
            ws.moveDesktop(last.desktop, last.at);
        }
        return last !== null;
    }

    /**
     * Notes which desktops hold a window; then, if `remove`, removes the
     * columns and rows at the edges of a full grid whose desktops are all
     * empty, shown on no screen, and were added by Tessellate or held a
     * window since it started. Returns the ids of the desktops gone since
     * the last call, removed here or by anyone else.
     */
    update(remove: boolean): string[] {
        const ws = this.workspace;
        // A window on every desktop holds none of them, nor does one of KWin's own (an outline, Tessellate's
        // frames and tab bars, KWIN-NOTES.md 212); minimised, floating and other activities' windows do.
        const occupied = new Set<string>();
        for (const w of ws.windows) {
            if (w.deleted || w.onAllDesktops || w.outline || isInternal(w)) continue;
            for (const d of w.desktops) occupied.add(d.id);
        }
        occupied.forEach((id) => this.held.add(id));
        if (remove) this.shrink(occupied);
        const now = ws.desktops.map((d) => d.id);
        const gone = this.known.filter((id) => now.indexOf(id) < 0);
        this.known = now;
        for (const id of gone) {
            this.added.delete(id);
            this.held.delete(id);
        }
        return gone;
    }

    private shrink(occupied: Set<string>): void {
        const ws = this.workspace;
        const shown = new Set(ws.screens.map((o) => ws.currentDesktopForScreen(o).id));
        const desktops = ws.desktops;
        const removable = desktops.map((d) => !occupied.has(d.id) && !shown.has(d.id) && (this.added.has(d.id) || this.held.has(d.id)));
        const plan = gridShrink(removable, ws.desktopGridSize);
        if (!plan) return;
        // The rows first: KWin saves them with each desktop removed after (KWIN-NOTES.md 210, 213).
        if (plan.rows !== ws.desktopGridSize.height) ws.desktopGridHeight = plan.rows;
        for (const d of plan.positions.map((i) => desktops[i]!)) ws.removeDesktop(d);
    }
}

// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Dynamic desktops (the dynamicDesktops setting; PLAN.md, Keyboard
// shortcuts): Move to Desktop past the edge of Plasma's desktop grid adds a
// column or row of desktops on that side first, so the window has
// somewhere to go. Every desktop keeps its place in the grid
// (directions.ts gridGrowth plans where the new ones go).

import type { VirtualDesktop } from "kwin-api";
import type { Workspace } from "kwin-api/qml";
import type { Direction } from "../engine/index.js";
import { gridGrowth } from "./directions.js";

/** The most desktops KWin has (VirtualDesktopManager::maximum, KWIN-NOTES.md 211). */
const MAX_DESKTOPS = 25;

export class DesktopGrid {
    /**
     * The ids of the desktops Tessellate added since it started. Only those,
     * and desktops that held a window while it watched, may be removed again
     * once empty, so desktops waiting for session restore never are.
     */
    readonly added = new Set<string>();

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
}

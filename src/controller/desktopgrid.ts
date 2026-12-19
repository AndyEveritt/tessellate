// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Dynamic desktops (the dynamicDesktops setting; PLAN.md, Keyboard
// shortcuts): Move to Desktop or Switch Desktop past the edge of Plasma's
// desktop grid adds a column or row of desktops on that side first, so
// there is somewhere to go, and empty columns and rows at the grid's edges
// go again.
// Every other desktop keeps its place in the grid (directions.ts
// gridGrowth and gridShrink plan which desktops come and go).

import type { VirtualDesktop } from "kwin-api";
import type { Workspace } from "kwin-api/qml";
import type { Direction } from "../engine/index.js";
import { gridEdge, gridGrowth, gridShrink } from "./directions.js";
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

    /**
     * `name(n)`: the name KWin gives the nth desktop by default, translated:
     * main.qml's i18nd("kwin", "Desktop %1", n) (KWIN-NOTES.md 218).
     */
    constructor(private readonly workspace: Workspace, private readonly name: (n: number) => string) {}

    /**
     * Adds a column (left, right) or row (up, down) of desktops on that side
     * of a full grid; whether it did. Nothing past KWin's most desktops.
     * Each desktop is created in its place, in ascending order: one created
     * elsewhere and moved there in the same turn is in the wrong place in
     * Plasma's pager until KWin next ends a batch of desktop changes, such
     * as at the next desktop switch (KWIN-NOTES.md 209).
     */
    grow(dir: Direction): boolean {
        const ws = this.workspace;
        const plan = gridGrowth(ws.desktops.length, ws.desktopGridSize, dir, MAX_DESKTOPS);
        if (!plan) return false;
        let last: { desktop: VirtualDesktop; name: string } | null = null;
        for (let i = 0; i < plan.positions.length; i++) {
            // KWin saves the grid's rows when a desktop is created or renamed, but not when a script
            // sets them (KWIN-NOTES.md 210), so they are set as soon as there are enough desktops
            // for them, before a creation that saves them.
            if (ws.desktopGridSize.height !== plan.rows && ws.desktops.length >= plan.rows) ws.desktopGridHeight = plan.rows;
            const name = this.freeName();
            // The last one, if the rows can only be set after it (one column given a row), is
            // created under another name and given its own after the rows, which saves them (217).
            const later = i === plan.positions.length - 1 && ws.desktopGridSize.height !== plan.rows;
            const before = new Set(ws.desktops.map((d) => d.id));
            ws.createDesktop(plan.positions[i]!, later ? `${name} (new)` : name);
            const desktop = ws.desktops.find((d) => !before.has(d.id));
            if (!desktop) break;
            this.added.add(desktop.id);
            last = { desktop, name };
        }
        if (!last) return false;
        if (ws.desktopGridSize.height !== plan.rows) ws.desktopGridHeight = plan.rows;
        if (last.desktop.name !== last.name) last.desktop.name = last.name;
        return true;
    }

    /** Whether a window is on a desktop of the column (left, right) or row (up, down) at that edge of the grid. */
    edgeOccupied(dir: Direction): boolean {
        const { desktops, desktopGridSize } = this.workspace;
        const occupied = this.occupied();
        return gridEdge(desktops.length, desktopGridSize, dir).some((i) => occupied.has(desktops[i]!.id));
    }

    /**
     * Swap Desktop: a and b trade places in the desktop list, and so in
     * Plasma's grid. Each keeps its id, and with it its windows, tiles and
     * everything Tessellate keeps for it; the current desktop stays current,
     * and Plasma's pager has the new order at once (KWIN-NOTES.md 209, 219).
     * Moving a to b's place shifts the desktops between them by one, b
     * included, and moving b to a's old place shifts them back. If both
     * have KWin's default name for their place, each takes the default name
     * of its new place, so the pager still reads Desktop 1, 2, 3… in order;
     * else both keep their names (216, 218).
     */
    swap(a: VirtualDesktop, b: VirtualDesktop): void {
        const ws = this.workspace;
        const [i, j] = [ws.desktops.indexOf(a), ws.desktops.indexOf(b)];
        if (i < 0 || j < 0 || i === j) return;
        const defaults = a.name === this.name(i + 1) && b.name === this.name(j + 1);
        ws.moveDesktop(a, j);
        ws.moveDesktop(b, i);
        if (!defaults) return;
        a.name = this.name(j + 1);
        b.name = this.name(i + 1);
    }

    /**
     * The name KWin's own Add Desktop gives a new desktop, "Desktop <count +
     * 1>" (KWIN-NOTES.md 209, 218), or, if a desktop has that name already, the
     * first of "Desktop <count + 2>", … that none has (docs/questions.md Q41).
     */
    private freeName(): string {
        const taken = new Set(this.workspace.desktops.map((d) => d.name));
        let n = this.workspace.desktops.length + 1;
        while (taken.has(this.name(n))) n++;
        return this.name(n);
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
        const occupied = this.occupied();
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

    /**
     * The ids of the desktops that hold a window. A window on every desktop
     * holds none of them, nor does one of KWin's own (an outline,
     * Tessellate's frames and tab bars, KWIN-NOTES.md 212); minimised,
     * floating and other activities' windows do.
     */
    private occupied(): Set<string> {
        const occupied = new Set<string>();
        for (const w of this.workspace.windows) {
            if (w.deleted || w.onAllDesktops || w.outline || isInternal(w)) continue;
            for (const d of w.desktops) occupied.add(d.id);
        }
        return occupied;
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

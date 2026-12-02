// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Floating windows stay above tiled ones (PLAN.md, Visual integration:
// "Floating above tiled", as COSMIC draws its floating layer over its
// tiling layer). On every desktop with tiling on, each floating window is
// constrained (workspace.constrain) above each tiled window of that
// desktop, so raising a tiled window, by a click, an activation or
// anything else, never covers a floating one, in the same restack
// (KWIN-NOTES.md 140). Nothing the user sees or owns changes, unlike Keep
// Above (143). Left out:
//   - a tiled window the user keeps above, and a floating one kept below:
//     a constraint would cross layers and undo their choice (142);
//   - a floating window maximised or fullscreen, which would otherwise hide
//     every tiled window for good: it stacks as KWin stacks it;
//   - a tiled window being dragged, which goes over everything as it moves;
//   - a floating window over the window it is transient for (and an X11
//     group transient over windows of its process): KWin's own constraint
//     of that pair keeps it above, and unconstraining the pair would
//     remove KWin's (141).
// Constraints go with either window (41). Those of a desktop whose tiling
// goes off, and all of them when Tessellate stops, are removed, and their
// floating windows raised, bottom to top, so they stay on screen where
// they were: KWin's own order would drop them under windows raised since (140).

import type { Window } from "kwin-api";
import type { Workspace } from "kwin-api/qml";
import { treeWindows, type Engine, type WinRef } from "../engine/index.js";

/** What the layer needs from the controller. */
export interface LayerHost {
    readonly engine: Engine;
    readonly workspace: Workspace;
    /** The KWin window of a window the controller manages; null if gone. */
    window(ref: WinRef): Window | null;
    /** Whether the user is dragging the window. */
    moving(ref: WinRef): boolean;
}

interface Constraint {
    below: Window;
    above: Window;
    tiled: WinRef;
    floating: WinRef;
    /** wsKey of the workspace that wants it. */
    ws: string;
}

export class FloatingLayer {
    /** The constraints made, by pair key (keyOf). */
    private readonly made = new Map<string, Constraint>();

    constructor(private readonly host: LayerHost) {}

    /** Makes and removes constraints so that they are exactly the ones wanted now. Called at the end of each tick. */
    update(): void {
        const want = this.wanted();
        const released = new Set<Window>();
        this.made.forEach((c, key) => {
            if (want.has(key)) return;
            this.made.delete(key);
            // KWin has made this pair its own since (the window became a transient): leave it to KWin.
            if (keptByKWin(c.below, c.above)) return;
            this.host.workspace.unconstrain(c.below, c.above);
            if (!this.host.engine.state.workspaces.get(c.ws)?.tiling) released.add(c.above);
        });
        want.forEach((c, key) => {
            if (this.made.has(key)) return;
            this.made.set(key, c);
            this.host.workspace.constrain(c.below, c.above);
        });
        this.raise([...released].filter((w) => ![...this.made.values()].some((c) => c.above === w)));
    }

    /** The window is gone: KWin dropped its constraints with it (KWIN-NOTES.md 41). */
    forget(ref: WinRef): void {
        this.made.forEach((c, key) => {
            if (c.tiled === ref || c.floating === ref) this.made.delete(key);
        });
    }

    /** Tessellate stops: every floating window it kept above is raised, then let go of. */
    dispose(): void {
        const made = [...this.made.values()];
        this.made.clear();
        this.raise([...new Set(made.map((c) => c.above))]);
        made.forEach((c) => this.host.workspace.unconstrain(c.below, c.above));
    }

    /**
     * Every pair of a tiled and a floating window on the same workspace
     * with tiling on, but those left out (above). Each window's properties
     * are read once per tick, not once per pair: every read is a call into
     * KWin, and the pairs are floating × tiled.
     */
    private wanted(): Map<string, Constraint> {
        const { engine } = this.host;
        const out = new Map<string, Constraint>();
        engine.state.workspaces.forEach((ws, k) => {
            if (!ws.tiling || ws.floating.size === 0) return;
            const floating: { ref: WinRef; w: Window; owner: Owner }[] = [];
            for (const ref of ws.floating) {
                const w = this.host.window(ref);
                if (w && inFloatingLayer(w) && !w.keepBelow && w.maximizeMode === 0 && !w.fullScreen) floating.push({ ref, w, owner: ownerOf(w) });
            }
            if (floating.length === 0) return;
            const tiled: { ref: WinRef; w: Window; pid: number }[] = [];
            for (const ref of treeWindows(ws.root)) {
                const w = this.host.moving(ref) ? null : this.host.window(ref);
                if (w && !w.keepAbove) tiled.push({ ref, w, pid: w.pid });
            }
            for (const f of floating) {
                for (const t of tiled) {
                    if (!owns(f.owner, t.w, t.pid)) out.set(keyOf(t.ref, f.ref), { below: t.w, above: f.w, tiled: t.ref, floating: f.ref, ws: k });
                }
            }
        });
        return out;
    }

    /** Raises windows, bottom to top in KWin's stacking order, so their order stays. */
    private raise(windows: Window[]): void {
        if (windows.length === 0) return;
        const order = this.host.workspace.stackingOrder;
        windows
            .filter((w) => !w.deleted)
            .sort((a, b) => order.indexOf(a) - order.indexOf(b))
            .forEach((w) => this.host.workspace.raiseWindow(w));
    }
}

/**
 * Whether a floating window is in the floating layer: one the user switches
 * to, a normal window or a dialog, as KWin's own focus switching takes them
 * (`Window::wantsTabFocus`). Plasma's OSD, notifications, popups and other
 * special windows float too, but Meta+arrows never focus them and they are
 * never kept above tiled windows (they have layers of their own).
 */
export function inFloatingLayer(w: Window): boolean {
    return (w.normalWindow || w.dialog) && !w.specialWindow && !w.popupWindow;
}

function keyOf(tiled: WinRef, floating: WinRef): string {
    return `${tiled}\n${floating}`;
}

/** What keptByKWin reads of the window above: the window it is a transient of, or, for an X11 group transient, its process. */
interface Owner {
    transientFor: Window | null;
    group: boolean;
    pid: number;
}

function ownerOf(w: Window): Owner {
    const transientFor = w.transientFor;
    const group = w.transient && !transientFor;
    return { transientFor, group, pid: group ? w.pid : 0 };
}

/** keptByKWin, from what was read of both windows. */
function owns(owner: Owner, below: Window, belowPid: number): boolean {
    return owner.transientFor === below || (owner.group && owner.pid === belowPid);
}

/**
 * Whether KWin keeps above over below itself: above is a transient of
 * below, or an X11 group transient (transient, with no transientFor) of
 * the same process (KWIN-NOTES.md 141).
 */
function keptByKWin(below: Window, above: Window): boolean {
    return owns(ownerOf(above), below, below.pid);
}

// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The move indicator (PLAN.md, Visual integration): after a keyboard move
// of a tiled window or selection within its tree or to another screen (move,
// swap, moveTo; actions.ts), the stack or group it went into, else its new
// parent group, or the whole tiled area at the root (Engine.destination),
// flashes in the selection highlight's look (src/ui Flash), whatever the
// highlight setting: it reports an action, not focus. Not for moves to
// another desktop, whose switch shows the result, nor for drags, whose
// window and layout previewed it.

import type { Window } from "kwin-api";
import type { Workspace } from "kwin-api/qml";
import { wsKey, type Engine, type Rect, type WinRef, type WorkspaceKey } from "../engine/index.js";
import type { Flash } from "../ui/index.js";
import type { Places } from "./places.js";

/** What the indicator needs from the controller. */
export interface IndicatorHost {
    readonly engine: Engine;
    readonly workspace: Workspace;
    readonly places: Places;
    readonly flash: Flash;
    /** The gap in px now (a setting): the padding of the roots the driver takes over. */
    gap(): number;
    /** The KWin window of a window the controller manages; null if gone. */
    window(ref: WinRef): Window | null;
}

export class MoveIndicator {
    /** The last move since the indicator was last shown: where to, and what it carried. */
    private pending: { key: WorkspaceKey; windows: WinRef[] } | null = null;

    constructor(private readonly host: IndicatorHost) {}

    /** windows (Engine.moving's answer) just moved within or onto key's workspace: point out where, at the end of the tick. */
    moved(key: WorkspaceKey, windows: readonly WinRef[]): void {
        this.pending = { key, windows: windows.slice() };
    }

    /**
     * At the end of a tick: flashes the destination of the last move,
     * around its windows' frames as the driver places them, above them, on
     * its desktop, if its workspace is on screen and not in monocle, once
     * every one of them has its new frame (a client takes a new size only
     * with its ack, KWIN-NOTES.md 26), so never apart from them; till then
     * it waits, a tick at a time. A second move retargets it. With an
     * animation effect (Geometry Change, PLAN.md, Animations) the windows
     * are then still gliding there, painted where they were.
     */
    show(): void {
        const moved = this.pending;
        if (!moved) return;
        const { engine, workspace, places } = this.host;
        const ws = engine.state.workspaces.get(wsKey(moved.key));
        const view = ws && ws.area && !ws.monocle && places.visible(ws.key) ? engine.destination(moved.key, moved.windows) : null;
        const desktop = workspace.desktops.find((d) => d.id === moved.key.desktop);
        const above = (view?.windows ?? []).map((ref) => this.host.window(ref)).filter((w): w is Window => !!w && !w.minimized);
        if (!view?.rect || !ws?.area || !desktop || above.length === 0) {
            this.pending = null;
            return;
        }
        const rect = framesIn(view.rect, ws.area, this.host.gap());
        if (!above.every((w) => within(w.frameGeometry, rect))) return;
        this.pending = null;
        this.host.flash.flash(rect, [desktop], above);
    }

    /** Hides it at once (Tessellate stops). */
    hide(): void {
        this.pending = null;
        this.host.flash.hide();
    }
}

/**
 * Where the windows tiled in a node's rectangle r of work area `area`
 * show, with their tab bars: r less the gap, in full at the area's edges
 * and half between tiles, as KWin pads its tiles (the driver's
 * windowGeometry, KWIN-NOTES.md 6).
 */
export function framesIn(r: Rect, area: Rect, gap: number): Rect {
    const inset = (edge: number, at: number): number => (Math.abs(edge - at) < 1 ? gap : gap / 2);
    const x0 = r.x + inset(r.x, area.x);
    const y0 = r.y + inset(r.y, area.y);
    const x1 = r.x + r.width - inset(r.x + r.width, area.x + area.width);
    const y1 = r.y + r.height - inset(r.y + r.height, area.y + area.height);
    return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** Whether inner lies in outer, give or take 2 px of rounding (KWIN-NOTES.md 43). */
function within(inner: Rect, outer: Rect): boolean {
    const d = 2;
    return inner.x >= outer.x - d && inner.y >= outer.y - d && inner.x + inner.width <= outer.x + outer.width + d && inner.y + inner.height <= outer.y + outer.height + d;
}

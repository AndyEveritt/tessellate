// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Dragging a tiled window to rearrange the layout (PLAN.md, Mouse
// interaction; docs/cosmic-tiling-rules.md §10), by its title bar or by its
// tab in a stack's tab bar: one state machine for both (DragSource).
// - A move: one Drag lives from the window's interactiveMoveResizeStarted
//   to its Finished. Its slot stays in the tree meanwhile; KWin untiles the
//   window on the first motion (KWIN-NOTES.md 31), which is part of the
//   drag, not the user floating it. The pointer is KWin's cursor.
//   Escape doesn't reach KWin's move: Tessellate takes it while any drag
//   lasts (CancelKey), so the move goes on until the release (KWIN-NOTES.md
//   178), which then lands the window back in its slot. KWin's own cancel
//   would re-tile the window in whatever tile is under its start frame's
//   centre then (174), and at a screen edge quick-tile it after (177), so
//   it couldn't be told from a release by the window's tile.
// - A tab dragged out of its bar (PLAN.md, Window stacks): from the first
//   motion past the bar's threshold to the release or Escape, which the bar
//   reports (told of Escape by the controller), with the pointer (the bar
//   keeps it, KWIN-NOTES.md 115). The window stays in its tile, shown or
//   hidden, and leaves its stack only if dropped elsewhere (§10 Z19, Z20);
//   KWin moves nothing.
// On each step (a KWin step, or the bar's report) the controller marks the
// drag moved; its next tick asks the engine where the window would land
// (dropTarget, once per tick however many steps came, and without a new
// prediction while the zone stays the same) and shows that with KWin's
// outline, which KWin hides after every step of a move (34). The release
// gives the outcome the controller carries out.

import type { Output } from "kwin-api";
import type { Workspace } from "kwin-api/qml";
import { wsKey, type DropTarget, type DropZone, type Engine, type Point, type Rect, type WinRef, type WorkspaceKey } from "../engine/index.js";
import type { Places } from "./places.js";

/** What the drag needs from the controller. */
export interface DragHost {
    readonly engine: Engine;
    readonly workspace: Workspace;
    readonly places: Places;
    /** The padding the windows of key's root have, or will have once the driver has applied it. */
    padding(key: WorkspaceKey): number;
}

/** What to do with the window when it is released. */
export type DropOutcome =
    /** Back in its slot: dropped over it, Escape, or nowhere to drop it. */
    | { kind: "cancel" }
    /** Floating where it was dropped: Toggle Float was pressed during the drag. */
    | { kind: "float" }
    /** Into the zone on that workspace; the engine checks the zone again. */
    | { kind: "drop"; key: WorkspaceKey; zone: DropZone }
    /**
     * Where KWin left it, as a floating window is: over key, a workspace
     * with tiling off, which COSMIC drops into floating (Z-7).
     */
    | { kind: "loose"; key: WorkspaceKey };

/** What is dragged. */
export type DragSource =
    /** KWin's interactive move of a tiled window. */
    | { kind: "move" }
    /** A stack member's tab, dragged out of the stack's tab bar, which reports the pointer and cancels. */
    | { kind: "tab" };

/** Where the window would land if released now. */
type Landing = { kind: "cancel" } | { kind: "loose"; key: WorkspaceKey } | { kind: "zone"; key: WorkspaceKey; target: DropTarget };

export class Drag {
    /** Toggle Float was pressed (an odd number of times) during the drag: drop it floating, no outline. */
    floating = false;
    /** KWin maximised the window as it was released (the top edge's maximise zone, KWIN-NOTES.md 97). */
    maximised = false;
    private landing: Landing = { kind: "cancel" };
    /** The pointer moved, or a tree changed, since the landing was worked out: work it out and show it again. */
    private moves = true;
    /** The last zone answer, and the workspace it was for, while the trees stay the same. */
    private previous: { key: string; target: DropTarget } | null = null;
    /** Where the tab bar last said the pointer is (a tab); null: KWin's cursor. */
    private point: Point | null = null;
    /** A tab back over its own bar: released there, it cancels. */
    private overBar = false;
    /** Cancelled for good: Escape, or a tab's release over its bar. */
    private cancelled = false;
    /** The pointer when the landing was last worked out. */
    private landedAt: Point | null = null;

    /** ref, tiled on origin, starts being dragged from source. */
    constructor(private readonly host: DragHost, readonly ref: WinRef, readonly origin: WorkspaceKey, readonly source: DragSource) {}

    /** Where the pointer is: as the tab bar reports it, else KWin's cursor. */
    get pointer(): Point {
        const p = this.point ?? this.host.workspace.cursorPos;
        return { x: p.x, y: p.y };
    }

    /**
     * A step: KWin's (it has hidden the outline, and the pointer is
     * somewhere else), or the tab bar's report of the pointer at point,
     * back over the bar it came from if overBar.
     */
    moved(point?: Point, overBar = false): void {
        this.moves = true;
        if (point) this.point = { x: point.x, y: point.y };
        this.overBar = overBar;
    }

    /** Escape, or a tab's release over its own bar: nothing is shown any more, and it lands back where it was. */
    cancel(): void {
        this.cancelled = true;
        this.host.workspace.hideOutline();
    }

    /** The engine's trees changed: the same zone can land elsewhere, or be gone. */
    changed(): void {
        this.moves = true;
        this.previous = null;
    }

    /** Toggle Float during the drag: drop it floating (and hide the outline), or not after all. */
    toggleFloating(): void {
        this.floating = !this.floating;
        this.moves = true;
        if (this.floating) this.host.workspace.hideOutline();
    }

    /**
     * On the controller's tick: if the pointer moved or a tree changed,
     * works out where the window would land and shows it with KWin's
     * outline (the next tick after a step, so KWin doesn't hide it at once:
     * KWIN-NOTES.md 34). Over its own slot there is nothing to show, and
     * the outline KWin may show for an edge snap or Shift is hidden, as the
     * drop will undo those. Dropping floating, or over a workspace with
     * tiling off, KWin's own outlines stand during a move; a tab has none,
     * and KWin hides nothing during it (KWIN-NOTES.md 119), so ours is hidden.
     */
    show(): void {
        if (!this.moves) return;
        const { workspace } = this.host;
        if (this.cancelled) {
            this.moves = false;
            workspace.hideOutline();
            return;
        }
        this.update();
        const landing = this.landing;
        if (this.floating || landing.kind === "loose") {
            if (this.source.kind === "tab") workspace.hideOutline();
            return;
        }
        if (landing.kind === "cancel") workspace.hideOutline();
        else workspace.showOutline(this.outline(landing.key, landing.target.rect));
    }

    /**
     * The release (interactiveMoveResizeFinished): what to do with the
     * window. KWin has already done its own drop-time tiling (KWIN-NOTES.md
     * 32), which the drop undoes: Shift snapping it into the tile it came
     * from needs the pointer over its own slot, which cancels. Escape
     * cancels, and so does a tab released over its own bar.
     */
    finish(): DropOutcome {
        if (this.cancelled || this.overBar) return { kind: "cancel" };
        if (this.floating) return { kind: "float" };
        // Where the pointer is now: KWin can have held a move with no step since (a client that hasn't redrawn, KWIN-NOTES.md 165).
        const p = this.pointer;
        if (!this.landedAt || this.landedAt.x !== p.x || this.landedAt.y !== p.y) this.moves = true;
        if (this.moves) this.update();
        const landing = this.landing;
        return landing.kind === "zone" ? { kind: "drop", key: landing.key, zone: landing.target.zone } : landing;
    }

    /** The landing at the pointer: the workspace on screen under it, and the zone there; over the tab's own bar, none. */
    private update(): void {
        this.moves = false;
        const { engine, workspace, places } = this.host;
        const p = this.pointer;
        this.landedAt = p;
        const output = outputAt(workspace.screens, p);
        if (!output || this.overBar) {
            this.landing = { kind: "cancel" };
            return;
        }
        const key = places.keyOf(output);
        const k = wsKey(key);
        if (engine.state.workspaces.get(k)?.tiling === false) {
            this.landing = { kind: "loose", key };
            return;
        }
        const preview = engine.dragPreview({ win: this.ref, activity: this.origin.activity, closed: false, effect: null });
        const target = engine.dropTarget(key, { x: p.x, y: p.y }, preview, this.previous?.key === k ? this.previous.target : null);
        this.previous = target && { key: k, target };
        this.landing = target ? { kind: "zone", key, target } : { kind: "cancel" };
    }

    /**
     * The frame the window will have in a tile at r (the engine's
     * rectangle): the tile's pixels (KWIN-NOTES.md 43) inside the root's
     * padding, full at the work area's edges and half between tiles (6).
     */
    private outline(key: WorkspaceKey, r: Rect): Rect {
        const area = this.host.engine.state.workspaces.get(wsKey(key))?.area ?? r;
        const padding = this.host.padding(key);
        const [left, top] = [Math.round(r.x), Math.round(r.y)];
        const [right, bottom] = [Math.round(r.x + r.width), Math.round(r.y + r.height)];
        const inset = (edge: number, outer: number) => (Math.abs(edge - Math.round(outer)) < 1 ? padding : padding / 2);
        const x = left + inset(left, area.x);
        const y = top + inset(top, area.y);
        return { x, y, width: right - inset(right, area.x + area.width) - x, height: bottom - inset(bottom, area.y + area.height) - y };
    }
}

/** The output whose geometry holds p; else the nearest one. */
export function outputAt(screens: Output[], p: Point): Output | null {
    let best: Output | null = null;
    let distance = Infinity;
    for (const o of screens) {
        const g = o.geometry;
        const d = Math.max(g.x - p.x, 0, p.x - (g.x + g.width - 1)) + Math.max(g.y - p.y, 0, p.y - (g.y + g.height - 1));
        if (d < distance) [best, distance] = [o, d];
    }
    return best;
}

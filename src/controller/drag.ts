// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Dragging a tiled window to rearrange the layout (PLAN.md, Mouse
// interaction; docs/cosmic-tiling-rules.md §10). One Drag lives from the
// window's interactiveMoveResizeStarted to its Finished. Its slot stays in
// the tree meanwhile; KWin untiles the window on the first motion
// (KWIN-NOTES.md 31), which is part of the drag, not the user floating it.
// On each step the controller marks the drag moved; its next tick asks the
// engine where the window would land (dropTarget, once per tick however
// many steps came, and without a new prediction while the zone stays the
// same) and shows that with KWin's outline, which KWin hides after every
// step (34). The release gives the outcome the controller carries out.

import type { Output, Tile, Window } from "kwin-api";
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

    /**
     * ref (window) starts a move while tiled on origin, in startTile: the
     * tile it had when the move started, which Escape puts it back in.
     */
    constructor(private readonly host: DragHost, readonly ref: WinRef, readonly window: Window, readonly origin: WorkspaceKey, private readonly startTile: Tile | null) {}

    /** A step of the move: KWin has hidden the outline, and the pointer is somewhere else. */
    moved(): void {
        this.moves = true;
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
     * tiling off, KWin's own outlines stand.
     */
    show(): void {
        if (!this.moves) return;
        this.update();
        const { workspace } = this.host;
        const landing = this.landing;
        if (this.floating || landing.kind === "loose") return;
        if (landing.kind === "cancel") workspace.hideOutline();
        else workspace.showOutline(this.outline(landing.key, landing.target.rect));
    }

    /**
     * The release (interactiveMoveResizeFinished): what to do with the
     * window. KWin has already done its own drop-time tiling (KWIN-NOTES.md
     * 32). Escape put the window back in its start tile (35): that cancels,
     * and so does Shift snapping it into the tile it came from, which only
     * the pointer over its own slot can do.
     */
    finish(): DropOutcome {
        if (this.startTile && this.window.tile === this.startTile) return { kind: "cancel" };
        if (this.floating) return { kind: "float" };
        if (this.moves) this.update();
        const landing = this.landing;
        return landing.kind === "zone" ? { kind: "drop", key: landing.key, zone: landing.target.zone } : landing;
    }

    /** The landing at the pointer: the workspace on screen under it, and the zone there. */
    private update(): void {
        this.moves = false;
        const { engine, workspace, places } = this.host;
        const p = workspace.cursorPos;
        const output = outputAt(workspace.screens, p);
        if (!output) {
            this.landing = { kind: "cancel" };
            return;
        }
        const key = places.keyOf(output);
        const k = wsKey(key);
        if (engine.state.workspaces.get(k)?.tiling === false) {
            this.landing = { kind: "loose", key };
            return;
        }
        const target = engine.dropTarget(key, { x: p.x, y: p.y }, this.ref, this.previous?.key === k ? this.previous.target : null);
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
function outputAt(screens: Output[], p: Point): Output | null {
    let best: Output | null = null;
    let distance = Infinity;
    for (const o of screens) {
        const g = o.geometry;
        const d = Math.max(g.x - p.x, 0, p.x - (g.x + g.width - 1)) + Math.max(g.y - p.y, 0, p.y - (g.y + g.height - 1));
        if (d < distance) [best, distance] = [o, d];
    }
    return best;
}

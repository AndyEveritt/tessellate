// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Engine: the pure TypeScript tiling model (PLAN.md, "Tiling engine design").
// It imports nothing outside src/engine (enforced by eslint.config.js), so it
// runs and is tested in Node without KWin. Its invariants are in INVARIANTS.md.

import { applyCommand, type Command } from "./commands.js";
import { movingWindows, viewDestination, type MovingCommand } from "./destination.js";
import { dragPreview, dropTarget, type DragPreview, type DragView, type DropTarget, type Point } from "./drop.js";
import type { FloatingFrames } from "./floating.js";
import { layoutArea, sizesOn, windowRects, windowSizes, type WindowSizes } from "./geometry.js";
import { layoutOf, type LayoutNode } from "./layout.js";
import { moveTarget, type MoveTarget } from "./move.js";
import { cycleTarget, focusTarget, type CycleDirection, type FocusTarget } from "./navigation.js";
import type { Direction } from "./types.js";
import { viewSelection, type SelectionView } from "./selection.js";
import { createState, wsKey, type EngineOptions, type EngineState, type Rect, type WinRef, type Workspace, type WorkspaceKey } from "./types.js";

export * from "./types.js";
export * from "./tree.js";
export type * from "./commands.js";
export { MONOCLE_SLOT, type LayoutNode } from "./layout.js";
export type { CycleDirection, FocusTarget } from "./navigation.js";
export type { FloatingFrames } from "./floating.js";
export type { MoveTarget } from "./move.js";
export type { DragPreview, DragView, DropTarget, DropZone, Point } from "./drop.js";
export { naturalSize, rects, windowSizes, type Cap, type Size, type WindowSizes } from "./geometry.js";
export { checkInvariants, type Violation } from "./invariants.js";
export type { SelectionView } from "./selection.js";
export type { MovingCommand } from "./destination.js";
export { shapeWindows, type Shape } from "./restore.js";

/** Commands in, layouts out (PLAN.md, "Engine interface"). Workspaces are named by WorkspaceKey or its wsKey. */
export class Engine {
    readonly state: EngineState;

    constructor(options: Partial<EngineOptions> = {}) {
        this.state = createState(options);
    }

    /** New options (Tessellate's settings): they apply to the commands that follow; no layout changes. */
    setOptions(options: Partial<EngineOptions>): void {
        this.state.options = { ...this.state.options, ...options };
    }

    /** Applies the commands in order; returns the wsKeys of workspaces whose layout changed. */
    apply(batch: Command[]): Set<string> {
        const changed = new Set<string>();
        for (const cmd of batch) applyCommand(this.state, cmd).forEach((key) => changed.add(key));
        return changed;
    }

    /** A copy of the workspace's layout; null when it tiles nothing. */
    layout(key: WorkspaceKey | string): LayoutNode | null {
        const ws = this.find(key);
        return ws ? layoutOf(ws) : null;
    }

    /**
     * Each tiled window's rectangle in the tree area (stack members share
     * one); empty before setArea. In monocle every tiled window has the
     * one slot's rectangle, where the driver puts it, not its tree rectangle.
     */
    rects(key: WorkspaceKey | string): Map<WinRef, Rect> {
        const ws = this.find(key);
        return ws ? windowRects(ws, sizesOn(this.state.options, ws).max) : new Map();
    }

    /**
     * The window sizes (EngineOptions.minWindowSize, maxWindowSize)
     * resolved on the workspace, over its work area, else its output; with
     * no such workspace, over no area (fractions resolve to 0).
     */
    windowSizes(key: WorkspaceKey | string): WindowSizes {
        const ws = this.find(key);
        return ws ? sizesOn(this.state.options, ws) : windowSizes(this.state.options, null);
    }

    /**
     * The rectangle layout() fills, in the work area's coordinates: with a
     * maxWindowSize, the work area shrunk on each axis to the tree's
     * natural size (each window at most the cap: a row's widths add up, a
     * column's widest counts, and the other way for heights) and centred;
     * in monocle one window's size at the cap, centred. The work area
     * itself with no cap; null before setArea. The driver puts the layout
     * there, leaving the rest of the work area empty.
     */
    layoutArea(key: WorkspaceKey | string): Rect | null {
        const ws = this.find(key);
        return ws ? layoutArea(ws, sizesOn(this.state.options, ws).max) : null;
    }

    /**
     * Where Meta+arrow sends focus from the workspace's selection or focused window (rules
     * doc §4). A query: the controller activates the window, or at the edge
     * focuses the screen in that direction, and reports it with focus.
     * `floating`: the frames of the workspace's floating windows that show,
     * topmost first, which focus then reaches and starts from (PLAN.md D15).
     */
    focusTarget(key: WorkspaceKey | string, dir: Direction, floating?: FloatingFrames): FocusTarget {
        const ws = this.find(key);
        return ws ? focusTarget(this.state, ws, dir, floating) : { kind: "edge", dir };
    }

    /**
     * Which tab Meta+/ (next) or Meta+? (previous) shows in the stack holding
     * the workspace's focused window; null if it is in none. In monocle,
     * which tiled window it shows next, in tree order. A query, like
     * focusTarget: the controller activates the window and reports it with
     * focus, which makes it the active tab. With `from`, the stack holding
     * that window (its tab bar was scrolled) instead of the focused one's.
     */
    cycleTarget(key: WorkspaceKey | string, dir: CycleDirection, from?: WinRef): WinRef | null {
        const ws = this.find(key);
        return ws ? cycleTarget(ws, dir, from) : null;
    }

    /**
     * Whether Meta+Shift+arrow moves the workspace's selection or focused
     * window within its tree (send move) or is past its edge (rules doc §3),
     * where it stays on its screen (PLAN.md D8). A move that undoes the
     * last one (D16, retrace.ts) is within the tree. A query.
     */
    moveTarget(key: WorkspaceKey | string, dir: Direction): MoveTarget {
        const ws = this.find(key);
        return ws ? moveTarget(this.state, ws, dir) : { kind: "edge", dir };
    }

    /**
     * What a drag shows (rules doc §10, Z-4 to Z-6): the zone in effect with
     * the rectangle the window will have there, and the layouts on screen
     * where they differ from layout() (its slot closed up; the drop in the
     * zone in effect, its slot the placeholder), which the driver applies
     * instead. A query on copies, worked out again when the view or a tree
     * changes; the drop of the zone in effect then gives the same tree and ids.
     */
    dragPreview(view: DragView): DragPreview {
        return dragPreview(this.state, view);
    }

    /**
     * Where the dragged window (preview's) lands if the zone under point
     * (global logical px, as the work area) over this workspace takes
     * effect, and the rectangle it will have there, for the preview (rules
     * doc §10), found on the workspace as the preview shows it. Over the
     * placeholder, and nodes only the preview has, the zone in effect holds:
     * it is the answer. null cancels: over its own slot before it closed,
     * with no work area yet, or for a window not tiled on this workspace's
     * activity. A query, like focusTarget, cheap enough for every step of
     * the drag: the controller sends drop with the zone in effect when the
     * drag ends. previous, the answer at an earlier point over this
     * workspace while its tree hasn't changed, comes back as it is if the
     * zone is the same (no prediction is run again).
     */
    dropTarget(key: WorkspaceKey | string, point: Point, preview: DragPreview, previous?: DropTarget | null): DropTarget | null {
        const ws = this.find(key);
        return ws ? dropTarget(this.state, preview, ws, point, previous) : null;
    }

    /**
     * The selection on this workspace, for the UI to highlight; null when
     * none (the focused window is selected). A query, not part of layout():
     * the layout is what the driver turns into KWin tiles, and a change in
     * it means rewriting tiles, which selecting must never do.
     */
    selection(key: WorkspaceKey | string): SelectionView | null {
        const ws = this.find(key);
        return ws ? viewSelection(this.state, ws) : null;
    }

    /**
     * The windows a move (Meta+Shift+arrow), swap or moveTo on this
     * workspace would carry: the selected node's; for a move, a focused
     * stack's active member alone (it moves as a tab). Asked before the
     * command, for destination() after it.
     */
    moving(key: WorkspaceKey | string, command: MovingCommand): WinRef[] {
        const ws = this.find(key);
        return ws ? movingWindows(this.state, ws, command) : [];
    }

    /**
     * Where windows (moving's answer) went on this workspace, for the move
     * indicator: the stack or group they joined, else the moved node's
     * parent group, or at the root the whole tree. Null if they aren't all
     * in its tree. A query, like selection().
     */
    destination(key: WorkspaceKey | string, windows: readonly WinRef[]): SelectionView | null {
        const ws = this.find(key);
        return ws ? viewDestination(ws, windows, sizesOn(this.state.options, ws).max) : null;
    }

    private find(key: WorkspaceKey | string): Workspace | undefined {
        return this.state.workspaces.get(typeof key === "string" ? key : wsKey(key));
    }
}

// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The command API (PLAN.md, "Engine interface"): one variant per user action
// or KWin event. Each kind has its own handler, which changes the state and
// returns the wsKeys of the workspaces whose layout it changed. A new
// command is a new variant plus a new entry in `handlers`.

import { drop, type DropZone } from "./drop.js";
import { focusWindow } from "./focus.js";
import { move, moveTo } from "./move.js";
import { park, unpark } from "./parking.js";
import { addWindow } from "./placement.js";
import { removeWindow } from "./removal.js";
import { resize, resized } from "./resize.js";
import { restoreLayout, type Shape } from "./restore.js";
import { repairSelection, rotate, selectIn, selectOut } from "./selection.js";
import { retracing, stepOf, undo, undoes } from "./retrace.js";
import { reorderTab, toggleStack } from "./stacks.js";
import { swap } from "./swap.js";
import { workspace, wsKey, type Direction, type EngineState, type NodeId, type ParkReason, type Rect, type WinRef, type WorkspaceKey } from "./types.js";

/**
 * The controller's per-output geometry for a workspace: the work area
 * (`workspace.clientArea`, tiles fill it) and the output's full geometry
 * (placement with no focused window splits by its shape, as COSMIC does).
 * Sizes are not part of the layout, so this never reports a change.
 */
export interface SetAreaCommand {
    kind: "setArea";
    ws: WorkspaceKey;
    area: Rect;
    output: Rect;
}

/**
 * A window to manage on ws (or to move there, if it is on another workspace
 * of the same activity). A parked window moved there tiled stays parked,
 * with its reasons, and changes no layout; when restored it is placed as a
 * new window is, since where it was is in the other tree. Moved there
 * floating, it is no longer parked (floating windows never are). The flags
 * are COSMIC's exclusions from joining the active stack (rules doc §1,
 * rule 1); the controller supplies them.
 */
export interface AddCommand {
    kind: "add";
    ws: WorkspaceKey;
    win: WinRef;
    /** Goes to the floating set instead of the tree. */
    floating?: boolean;
    /**
     * Wrap the root, the window on this side of it (dropped on a screen edge,
     * or arriving by a directional move: on the side facing where it came
     * from, so a window moved right arrives on the left).
     */
    side?: Direction;
    dialog?: boolean;
    minimised?: boolean;
    maximised?: boolean;
    /** Matches a floating-window rule (COSMIC's floating exception). */
    floatingException?: boolean;
}

/** The window is no longer managed (closed, or unmanaged): leaves every workspace. */
export interface RemoveCommand {
    kind: "remove";
    win: WinRef;
}

/** KWin activated the window. */
export interface FocusCommand {
    kind: "focus";
    win: WinRef;
}

/**
 * Meta+U / Meta+Shift+U: grow or shrink the selection (rules doc §7). ws is
 * the active workspace, whose most recent focus is the focused window; the
 * engine can't tell which workspace is active.
 */
export interface SelectOutCommand {
    kind: "selectOut";
    ws: WorkspaceKey;
}
export interface SelectInCommand {
    kind: "selectIn";
    ws: WorkspaceKey;
}

/** Esc: the focused window is selected again. */
export interface ClearSelectionCommand {
    kind: "clearSelection";
}

/** Which way a group turns: a row turns into a column, and back, as a picture turns a quarter that way. */
export type Rotation = "clockwise" | "counterclockwise";

/** Meta+O, Meta+Shift+O: turn the parent group of the selected node on the active workspace ws a quarter (rules doc §5; PLAN.md D18). */
export interface RotateCommand {
    kind: "rotate";
    ws: WorkspaceKey;
    dir: Rotation;
}

/**
 * Meta+S on the active workspace ws: stack the selected node, or unstack it
 * if it is a stack (rules doc §8). The new stack is selected (PLAN.md D19).
 * Tab cycling is a query: Engine.cycleTarget.
 */
export interface ToggleStackCommand {
    kind: "toggleStack";
    ws: WorkspaceKey;
}

/**
 * A tab dragged in a stack's tab bar (PLAN.md, "Window stacks"): win's tab
 * goes to position index of its stack (clamped to the tabs), the others
 * keep their order, and the tab shown stays the same window. As with S1's
 * swap (rules doc §3), only the tab list changes, never the tree; unlike
 * it, the dragged tab needn't be the active one. Nothing for a window that
 * isn't a stack member, or an index that isn't a number.
 */
export interface ReorderTabCommand {
    kind: "reorderTab";
    win: WinRef;
    index: number;
}

/**
 * Meta+M: monocle on or off for ws. Monocle is per workspace, so per screen
 * on each desktop and activity; only the flag changes, never the tree
 * (INVARIANTS.md item 8). An empty workspace keeps the flag for the windows
 * that come.
 */
export interface ToggleMonocleCommand {
    kind: "toggleMonocle";
    ws: WorkspaceKey;
}

/**
 * Meta+Y: tiling on or off for ws (PLAN.md, "Per-desktop tiling toggle").
 * Only the flag changes, never the tree: while it is off the layout is
 * null (the driver gives the root back to the user), windows that arrive
 * are still placed in the tree, and turning it on again tiles them all as
 * the tree says. Turning it off ends a selection there. Always reports ws,
 * empty or not: the driver held its root either way.
 */
export interface ToggleTilingCommand {
    kind: "toggleTiling";
    ws: WorkspaceKey;
}

/**
 * KWin maximised, fullscreened or minimised a tiled window: it leaves the
 * tree, remembering where it was (rules doc §9, PLAN.md D5). Reasons add up:
 * a window parked for two is restored when both have ended. The controller
 * must not send the driver's own minimises of stack and monocle members
 * (PLAN.md, "Window stacks": it tells them apart by its applying flag).
 */
export interface ParkCommand {
    kind: "park";
    win: WinRef;
    reason: ParkReason;
}

/** The reason ended (unmaximised, left fullscreen, unminimised); with none left, the window is restored. */
export interface UnparkCommand {
    kind: "unpark";
    win: WinRef;
    reason: ParkReason;
}

/**
 * Meta+Shift+Alt+arrow on the active workspace ws: pushes an edge of the
 * selected node step px (default 48) in dir, growing it if it has a
 * neighbour that way, else shrinking it from the other side (rules doc §6,
 * PLAN.md D6).
 */
export interface ResizeCommand {
    kind: "resize";
    ws: WorkspaceKey;
    dir: Direction;
    step?: number;
}

/**
 * Read back from KWin after the user resized tiles (an edge drag or the
 * Meta+T editor): the geometry of the tiles the driver wrote, keyed by the
 * LayoutNode id it wrote each one for, in any one unit (KWin's relative
 * geometry will do). Slots are enough: a group's extent is its children's
 * bounding box unless it has its own entry. Unknown ids and unusable
 * rectangles are ignored.
 */
export interface ResizedCommand {
    kind: "resized";
    ws: WorkspaceKey;
    geometry: Map<NodeId, Rect>;
}

/**
 * Meta+Shift+arrow: moves the selected node on the active workspace ws
 * within its tree (rules doc §3). At the edge of a root of three or more
 * children it regroups the others (PLAN.md D8); past the edge of the tree
 * it does nothing, and Engine.moveTarget reports the edge.
 */
export interface MoveCommand {
    kind: "move";
    ws: WorkspaceKey;
    dir: Direction;
}

/**
 * Meta+Ctrl+Alt+Shift+arrow: the selected node on the active workspace ws
 * and the window directional focus would go to from it trade places, each
 * slot keeping its size (rules doc §11 W1, PLAN.md D14). Past the edge of
 * the tree, and in monocle, nothing.
 */
export interface SwapCommand {
    kind: "swap";
    ws: WorkspaceKey;
    dir: Direction;
}

/**
 * Moves the selected node of the active workspace from to workspace to,
 * whole (axes and weights kept), wrapping to's root on side 0.5/0.5 (rules
 * doc §3, "Arriving on the other side"). side faces the source, opposite
 * the direction of travel: a move right arrives on the left. One command
 * for these actions:
 * - Meta+Ctrl+Alt+arrow: the screen in that direction, from anywhere
 *   (PLAN.md D3; Meta+Shift+arrow past the edge of the tree only if a
 *   setting asks for it, D8);
 * - Meta+Ctrl+Shift+arrow: the adjacent desktop of the same screen.
 * A focused tab leaves its stack and goes alone, as with move; a selected
 * stack goes whole.
 * from and to are on one activity. The controller then sends the windows
 * there, as expected arrivals that need no placement.
 */
export interface MoveToCommand {
    kind: "moveTo";
    from: WorkspaceKey;
    to: WorkspaceKey;
    side: Direction;
}

/**
 * The end of a drag: drops win, a window tiled on ws's activity, in zone
 * on workspace ws, the zone in effect (rules doc §10). zone comes from
 * Engine.dropTarget, which is null when the drop cancels: then the
 * controller sends nothing.
 */
export interface DropCommand {
    kind: "drop";
    ws: WorkspaceKey;
    win: WinRef;
    zone: DropZone;
}

/**
 * The tree ws had before a logout, now that the same windows are back
 * (restore.ts): rebuilds it as layout, which must hold exactly the windows
 * the tree holds; otherwise nothing changes.
 */
export interface RestoreLayoutCommand {
    kind: "restoreLayout";
    ws: WorkspaceKey;
    layout: Shape;
}

/**
 * ws's desktop is gone (removed in KWin): the engine forgets the workspace,
 * if it holds no window. One that still does stays as it is.
 */
export interface ForgetCommand {
    kind: "forget";
    ws: WorkspaceKey;
}

export type Command =
    | SetAreaCommand
    | AddCommand
    | RemoveCommand
    | FocusCommand
    | SelectOutCommand
    | SelectInCommand
    | ClearSelectionCommand
    | RotateCommand
    | ToggleStackCommand
    | ReorderTabCommand
    | ToggleMonocleCommand
    | ToggleTilingCommand
    | ParkCommand
    | UnparkCommand
    | ResizeCommand
    | ResizedCommand
    | MoveCommand
    | MoveToCommand
    | SwapCommand
    | DropCommand
    | RestoreLayoutCommand
    | ForgetCommand;

type Handlers = { [K in Command["kind"]]: (state: EngineState, cmd: Extract<Command, { kind: K }>) => string[] };

const handlers: Handlers = {
    setArea: (state, cmd) => {
        const ws = workspace(state, cmd.ws);
        ws.area = cmd.area;
        ws.outputGeometry = cmd.output;
        return [];
    },
    add: addWindow,
    remove: removeWindow,
    focus: focusWindow,
    selectOut,
    selectIn,
    clearSelection: (state) => {
        state.selection = null;
        return [];
    },
    rotate,
    toggleStack,
    reorderTab,
    toggleMonocle: (state, cmd) => {
        const ws = workspace(state, cmd.ws);
        ws.monocle = !ws.monocle;
        return ws.root ? [wsKey(cmd.ws)] : [];
    },
    toggleTiling: (state, cmd) => {
        const ws = workspace(state, cmd.ws);
        ws.tiling = !ws.tiling;
        if (!ws.tiling && state.selection?.ws === wsKey(cmd.ws)) state.selection = null;
        return [wsKey(cmd.ws)];
    },
    park,
    unpark,
    resize,
    resized,
    move,
    moveTo,
    swap,
    drop,
    restoreLayout,
    forget: (state, cmd) => {
        const k = wsKey(cmd.ws);
        const ws = state.workspaces.get(k);
        if (!ws || ws.root || ws.floating.size > 0 || ws.parked.size > 0) return [];
        state.workspaces.delete(k);
        if (state.selection?.ws === k) state.selection = null;
        return [];
    },
};

/**
 * Runs one command; returns the wsKeys of workspaces whose layout changed.
 * Any tree change can break the selection's path, so it is repaired after
 * every command (INVARIANTS.md item 7). A move, moveTo, swap or resize
 * that is the opposite of the last one, with nothing changed since, undoes
 * it instead (retrace.ts, PLAN.md D16).
 */
export function applyCommand(state: EngineState, cmd: Command): string[] {
    const pending = stepOf(cmd);
    const last = pending && undoes(state, pending);
    // The selection undo puts back fits the trees it puts back.
    if (last) return undo(state, last);
    return retracing(state, pending, () => {
        const changed = (handlers[cmd.kind] as (state: EngineState, cmd: Command) => string[])(state, cmd);
        repairSelection(state);
        return changed;
    });
}

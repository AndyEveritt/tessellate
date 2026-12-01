// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// What each keyboard action does (shortcuts.ts; PLAN.md, Keyboard
// shortcuts). The engine answers queries (focusTarget, moveTarget,
// cycleTarget, selection) and takes commands; the actions do what the
// engine can't see: activating windows, other screens and desktops, and
// sending windows there. A key taken from Plasma falls back to Plasma's own
// action, through the workspace's slots, whenever Tessellate has nothing to
// do with it (the fallback rule): tiling is off on the active screen's
// desktop, or the active window isn't tiled (KWIN-NOTES.md 84).
//
// Actions run inside the controller's tick, after the commands queued
// before them, so the engine's focus is KWin's; the controller applies the
// workspaces they change at the end of that tick.

import type { Output, Window } from "kwin-api";
import type { Workspace } from "kwin-api/qml";
import { findWindow, treeWindows, wsKey, type Command, type Direction, type Engine, type WinRef, type Workspace as EngineWorkspace, type WorkspaceKey } from "../engine/index.js";
import { outputInDirection } from "./directions.js";
import type { Places } from "./places.js";
import type { Action } from "./shortcuts.js";

/** KWin's own actions a script can call (workspace_wrapper.h slots; src/driver/kwin.ts). */
export type PlasmaAction =
    | "slotWindowQuickTileLeft" | "slotWindowQuickTileRight" | "slotWindowQuickTileTop" | "slotWindowQuickTileBottom"
    | "slotWindowToPrevScreen" | "slotWindowToNextScreen"
    | "slotSwitchToLeftScreen" | "slotSwitchToRightScreen" | "slotSwitchToAboveScreen" | "slotSwitchToBelowScreen";

/** Plasma's action on the key Tessellate's focus takes in the preset: Quick Tile Window (Meta+arrows). */
const QUICK_TILE: Record<Direction, PlasmaAction> = {
    left: "slotWindowQuickTileLeft", right: "slotWindowQuickTileRight", up: "slotWindowQuickTileTop", down: "slotWindowQuickTileBottom",
};
/** On move's keys (Meta+Shift+arrows): Window to Previous/Next Screen; Up and Down are free in Plasma. */
const TO_SCREEN: Partial<Record<Direction, PlasmaAction>> = { left: "slotWindowToPrevScreen", right: "slotWindowToNextScreen" };
/** Focus past the edge onto a screen with no window: KWin's Switch to Screen, which focuses the desktop there. */
const SWITCH_SCREEN: Record<Direction, PlasmaAction> = {
    left: "slotSwitchToLeftScreen", right: "slotSwitchToRightScreen", up: "slotSwitchToAboveScreen", down: "slotSwitchToBelowScreen",
};
const OPPOSITE: Record<Direction, Direction> = { left: "right", right: "left", up: "down", down: "up" };

/** Keyboard resize step in logical px (PLAN.md D6). */
export const RESIZE_STEP = 48;

/** What the actions need from the controller. */
export interface ActionHost {
    readonly engine: Engine;
    readonly workspace: Workspace;
    readonly places: Places;
    /** Runs an engine command now; the controller applies what it changed at the end of the tick. */
    run(cmd: Command): void;
    /** The engine has put win on ws already: KWin's report of it there needs no placement. */
    expectArrival(win: WinRef, ws: WorkspaceKey): void;
    /** The KWin window of a window the controller manages; null if gone. */
    window(ref: WinRef): Window | null;
    /** The WinRef of a window the controller manages; null for any other. */
    ref(w: Window): WinRef | null;
}

/** Where the keys act: the workspace, its engine state, the active window, and whether it (or a selection) is tiled there. */
interface Context {
    key: WorkspaceKey;
    ws: EngineWorkspace | undefined;
    active: Window | null;
    ref: WinRef | null;
    /** Tiling is on there and the active window is in its tree. */
    tiled: boolean;
    /** Tiling is on there and there is a selection or a tiled active window: tree commands have something to act on. */
    acting: boolean;
}

export class Actions {
    constructor(private readonly host: ActionHost) {}

    run(action: Action): void {
        const c = this.context();
        const { engine } = this.host;
        switch (action.kind) {
            case "toggleTiling":
                return this.host.run({ kind: "toggleTiling", ws: c.key });
            case "focus":
                return this.focus(c, action.dir);
            case "cycle": {
                const win = c.ws?.tiling ? engine.cycleTarget(c.key, action.dir) : null;
                if (win !== null) this.activate(win);
                return;
            }
            case "monocle":
                if (c.ws?.tiling ?? true) this.host.run({ kind: "toggleMonocle", ws: c.key });
                return;
            case "move":
                return this.move(c, action.dir);
            case "moveToScreen":
                return this.moveToScreen(c, action.dir);
        }
        if (!c.acting) return;
        switch (action.kind) {
            case "resize":
                return this.host.run({ kind: "resize", ws: c.key, dir: action.dir, step: RESIZE_STEP });
            case "grow":
                return this.host.run({ kind: "selectOut", ws: c.key });
            case "shrink":
                return this.host.run({ kind: "selectIn", ws: c.key });
            case "stack":
                return this.host.run({ kind: "toggleStack", ws: c.key });
            case "flip":
                return this.host.run({ kind: "flip", ws: c.key });
        }
    }

    /**
     * The workspace the keys act on: the active window's (on the current
     * activity), else the current desktop of the active screen.
     */
    activeKey(): WorkspaceKey {
        const { workspace, places } = this.host;
        const active = workspace.activeWindow;
        const key = active && this.host.ref(active) ? places.keysOf(active).find((k) => k.activity === places.currentActivity()) : undefined;
        return key ?? places.keyOf(workspace.activeScreen);
    }

    private context(): Context {
        const key = this.activeKey();
        const ws = this.host.engine.state.workspaces.get(wsKey(key));
        const active = this.host.workspace.activeWindow;
        const ref = active && this.host.ref(active);
        const tiled = !!ws?.tiling && ref !== null && findWindow(ws.root, ref) !== null;
        const acting = tiled || (!!ws?.tiling && this.host.engine.selection(key) !== null);
        return { key, ws, active, ref, tiled, acting };
    }

    /**
     * Meta+arrow: the window the engine's tree walk names; past the edge of
     * the tree, the window last focused on the screen that way (or that
     * screen itself, if it has none); no screen that way, nothing. Plasma's
     * quick tile for a window Tessellate doesn't tile.
     */
    private focus(c: Context, dir: Direction): void {
        if (!c.ws?.tiling || (c.active && !c.acting)) return this.plasma(QUICK_TILE[dir]);
        const target = this.host.engine.focusTarget(c.key, dir);
        if (target.kind === "window") return this.activate(target.win);
        const output = this.outputFrom(c.key, dir);
        if (!output) return;
        const there = this.host.engine.state.workspaces.get(wsKey(this.host.places.keyOf(output)));
        const win = there?.focusHistory.find((ref) => {
            const w = this.host.window(ref);
            return !!w && !w.minimized;
        });
        if (win !== undefined) this.activate(win);
        else this.plasma(SWITCH_SCREEN[dir]);
    }

    /**
     * Meta+Shift+arrow: within the tree, or past its edge to the screen that
     * way. Past every screen, or for a window Tessellate doesn't tile,
     * Plasma's Window to Previous/Next Screen (Left, Right); with a
     * selection, nothing.
     */
    private move(c: Context, dir: Direction): void {
        const fallback = TO_SCREEN[dir];
        if (!c.acting) {
            if (fallback) this.plasma(fallback);
            return;
        }
        if (this.host.engine.moveTarget(c.key, dir).kind === "tree") return this.host.run({ kind: "move", ws: c.key, dir });
        const output = this.outputFrom(c.key, dir);
        if (output) this.moveTo(c.key, this.host.places.keyOf(output), dir, { output });
        else if (fallback && !this.host.engine.selection(c.key)) this.plasma(fallback);
    }

    /** Meta+Ctrl+Alt+arrow: the selection or tiled window to the screen that way; any other window too, where KWin puts it. */
    private moveToScreen(c: Context, dir: Direction): void {
        const output = this.outputFrom(c.key, dir);
        if (!output) return;
        if (c.acting) this.moveTo(c.key, this.host.places.keyOf(output), dir, { output });
        else if (c.active) this.host.workspace.sendClientToScreen(c.active, output);
    }

    /**
     * moveTo: the engine moves the selected node whole, then each of its
     * windows goes there in KWin, as an expected arrival (no placement
     * when KWin reports it there): to the output.
     */
    private moveTo(from: WorkspaceKey, to: WorkspaceKey, dir: Direction, where: { output: Output }): void {
        const { engine, workspace } = this.host;
        const before = treeWindows(engine.state.workspaces.get(wsKey(from))?.root ?? null);
        this.host.run({ kind: "moveTo", from, to, side: OPPOSITE[dir] });
        for (const ref of before) {
            const w = this.host.window(ref);
            if (!w || !engine.state.windows.get(ref)?.some((m) => m.ws === wsKey(to))) continue;
            this.host.expectArrival(ref, to);
            workspace.sendClientToScreen(w, where.output);
        }
    }

    private activate(ref: WinRef): void {
        const w = this.host.window(ref);
        if (w) this.host.workspace.activeWindow = w;
    }

    private outputFrom(key: WorkspaceKey, dir: Direction): Output | null {
        const screens = this.host.workspace.screens;
        const from = screens.find((o) => o.name === key.output);
        return from ? outputInDirection(screens, from, dir) : null;
    }

    private plasma(action: PlasmaAction): void {
        this.host.workspace[action]();
    }
}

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

import type { Output, VirtualDesktop, Window } from "kwin-api";
import type { Workspace } from "kwin-api/qml";
import { findWindow, treeWindows, wsKey, type Command, type Direction, type Engine, type WinRef, type Workspace as EngineWorkspace, type WorkspaceKey } from "../engine/index.js";
import { desktopInDirection, outputInDirection } from "./directions.js";
import type { Places } from "./places.js";
import type { Action } from "./shortcuts.js";

/** KWin's own actions a script can call (workspace_wrapper.h slots; src/driver/kwin.ts). */
export type PlasmaAction =
    | "slotWindowQuickTileLeft" | "slotWindowQuickTileRight" | "slotWindowQuickTileTop" | "slotWindowQuickTileBottom"
    | "slotWindowToPrevScreen" | "slotWindowToNextScreen"
    | "slotWindowToDesktopLeft" | "slotWindowToDesktopRight" | "slotWindowToDesktopUp" | "slotWindowToDesktopDown"
    | "slotSwitchToLeftScreen" | "slotSwitchToRightScreen" | "slotSwitchToAboveScreen" | "slotSwitchToBelowScreen";

/** Plasma's action on the key Tessellate's focus takes in the preset: Quick Tile Window (Meta+arrows). */
const QUICK_TILE: Record<Direction, PlasmaAction> = {
    left: "slotWindowQuickTileLeft", right: "slotWindowQuickTileRight", up: "slotWindowQuickTileTop", down: "slotWindowQuickTileBottom",
};
/** On move's keys (Meta+Shift+arrows): Window to Previous/Next Screen; Up and Down are free in Plasma. */
const TO_SCREEN: Partial<Record<Direction, PlasmaAction>> = { left: "slotWindowToPrevScreen", right: "slotWindowToNextScreen" };
/** On move to desktop's keys (Meta+Ctrl+Shift+arrows): Window One Desktop to the Left and so on. */
const TO_DESKTOP: Record<Direction, PlasmaAction> = {
    left: "slotWindowToDesktopLeft", right: "slotWindowToDesktopRight", up: "slotWindowToDesktopUp", down: "slotWindowToDesktopDown",
};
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
    /** Whether the user floated the window (Meta+G). */
    floated(ref: WinRef): boolean;
    /** The user floats the window, or tiles it again. */
    setFloated(ref: WinRef, floated: boolean): void;
    /** Whether a move to the next desktop past the grid's edge wraps around (KWin's rollOverDesktops). */
    wrapDesktops(): boolean;
    /** Whether Meta+Shift+arrow past the edge of the tree goes on to the screen that way (PLAN.md D8: no, until Phase 6's setting). */
    moveCrossesScreens(): boolean;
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
            case "moveToDesktop":
                return this.moveToDesktop(c, action.dir);
            case "float":
                return this.float(c);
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
     * quick tile for a window Tessellate doesn't tile. A selection ends
     * here rather than on KWin's activation, which never comes when the
     * engine narrows it to the window already focused (PLAN.md D11).
     */
    private focus(c: Context, dir: Direction): void {
        if (!c.ws?.tiling || (c.active && !c.acting)) return this.plasma(QUICK_TILE[dir]);
        const target = this.host.engine.focusTarget(c.key, dir);
        if (target.kind === "window") {
            if (this.host.engine.selection(c.key)) this.host.run({ kind: "clearSelection" });
            return this.activate(target.win);
        }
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
     * Meta+Shift+arrow: within the tree; past its edge, nothing (PLAN.md
     * D8: crossing screens is Meta+Ctrl+Alt+arrow's), unless the host's
     * setting sends it on to the screen that way. For a window Tessellate
     * doesn't tile, Plasma's Window to Previous/Next Screen (Left, Right).
     */
    private move(c: Context, dir: Direction): void {
        if (!c.acting) {
            const fallback = TO_SCREEN[dir];
            if (fallback) this.plasma(fallback);
            return;
        }
        if (this.host.engine.moveTarget(c.key, dir).kind === "tree") return this.host.run({ kind: "move", ws: c.key, dir });
        const output = this.host.moveCrossesScreens() ? this.outputFrom(c.key, dir) : null;
        if (output) this.moveTo(c.key, this.host.places.keyOf(output), dir, { output });
    }

    /** Meta+Ctrl+Alt+arrow: the selection or tiled window to the screen that way; any other window too, where KWin puts it. */
    private moveToScreen(c: Context, dir: Direction): void {
        const output = this.outputFrom(c.key, dir);
        if (!output) return;
        if (c.acting) this.moveTo(c.key, this.host.places.keyOf(output), dir, { output });
        else if (c.active) this.host.workspace.sendClientToScreen(c.active, output);
    }

    /**
     * Meta+Ctrl+Shift+arrow: the selection or tiled window to the desktop
     * that way in Plasma's grid, then that desktop is shown (PLAN.md,
     * Decisions log). Plasma's Window One Desktop for any other window.
     */
    private moveToDesktop(c: Context, dir: Direction): void {
        if (!c.acting) return this.plasma(TO_DESKTOP[dir]);
        const { workspace } = this.host;
        const output = workspace.screens.find((o) => o.name === c.key.output);
        const from = workspace.desktops.find((d) => d.id === c.key.desktop);
        const desktop = from && desktopInDirection(workspace.desktops, workspace.desktopGridSize.width, from, dir, this.host.wrapDesktops());
        if (!output || !desktop) return;
        this.moveTo(c.key, { ...c.key, desktop: desktop.id }, dir, { desktop });
        workspace.setCurrentDesktopForScreen(desktop, output);
    }

    /**
     * Meta+G: floats every window of the selection, or the active tiled
     * window, raised over the tiles (KWin gives each its pre-tile frame back
     * as the driver lets go of it); tiles again a window the user floated.
     * A window the rules float stays floating.
     */
    private float(c: Context): void {
        if (!c.ws?.tiling) return;
        const selected = this.host.engine.selection(c.key)?.windows;
        if (!selected && c.ref !== null && !c.tiled) {
            if (this.host.floated(c.ref)) this.host.setFloated(c.ref, false);
            return;
        }
        for (const ref of selected ?? (c.ref !== null ? [c.ref] : [])) {
            this.host.setFloated(ref, true);
            const w = this.host.window(ref);
            if (w) this.host.workspace.raiseWindow(w);
        }
    }

    /**
     * moveTo: the engine moves the selected node whole, then each of its
     * windows goes there in KWin, as an expected arrival (no placement
     * when KWin reports it there): to the output, or onto the desktop. The
     * active window goes last: each window sent to a desktop goes to the
     * front of its focus chain, and showing that desktop activates the
     * front one (KWIN-NOTES.md 105), so focus, and with it a selection
     * (PLAN.md D9), stays where it was.
     */
    private moveTo(from: WorkspaceKey, to: WorkspaceKey, dir: Direction, where: { output?: Output; desktop?: VirtualDesktop }): void {
        const { engine, workspace } = this.host;
        const active = workspace.activeWindow;
        const last = active ? this.host.ref(active) : null;
        const before = treeWindows(engine.state.workspaces.get(wsKey(from))?.root ?? null).sort((x, y) => Number(x === last) - Number(y === last));
        this.host.run({ kind: "moveTo", from, to, side: OPPOSITE[dir] });
        for (const ref of before) {
            const w = this.host.window(ref);
            if (!w || !engine.state.windows.get(ref)?.some((m) => m.ws === wsKey(to))) continue;
            this.host.expectArrival(ref, to);
            if (where.output) workspace.sendClientToScreen(w, where.output);
            if (where.desktop) w.desktops = [where.desktop];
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

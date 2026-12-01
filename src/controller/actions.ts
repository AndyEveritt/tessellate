// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// What each keyboard action does (shortcuts.ts; PLAN.md, Keyboard
// shortcuts). The engine answers queries (focusTarget, moveTarget,
// cycleTarget, selection) and takes commands; the actions do what the
// engine can't see, such as activating windows.
//
// Actions run inside the controller's tick, after the commands queued
// before them, so the engine's focus is KWin's; the controller applies the
// workspaces they change at the end of that tick.

import type { Window } from "kwin-api";
import type { Workspace } from "kwin-api/qml";
import { findWindow, wsKey, type Command, type Engine, type WinRef, type Workspace as EngineWorkspace, type WorkspaceKey } from "../engine/index.js";
import type { Places } from "./places.js";
import type { Action } from "./shortcuts.js";

/** Keyboard resize step in logical px (PLAN.md D6). */
export const RESIZE_STEP = 48;

/** What the actions need from the controller. */
export interface ActionHost {
    readonly engine: Engine;
    readonly workspace: Workspace;
    readonly places: Places;
    /** Runs an engine command now; the controller applies what it changed at the end of the tick. */
    run(cmd: Command): void;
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
            case "cycle": {
                const win = c.ws?.tiling ? engine.cycleTarget(c.key, action.dir) : null;
                if (win !== null) this.activate(win);
                return;
            }
            case "monocle":
                if (c.ws?.tiling ?? true) this.host.run({ kind: "toggleMonocle", ws: c.key });
                return;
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

    private activate(ref: WinRef): void {
        const w = this.host.window(ref);
        if (w) this.host.workspace.activeWindow = w;
    }
}

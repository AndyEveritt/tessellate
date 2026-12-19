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
// desktop, or the active window isn't tiled (KWIN-NOTES.md 84). The desktop
// or a panel is no active window (139): the keys act on KWin's active screen.
//
// Actions run inside the controller's tick, after the commands queued
// before them, so the engine's focus is KWin's; the controller applies the
// workspaces they change at the end of that tick.

import type { Output, VirtualDesktop, Window } from "kwin-api";
import type { Workspace } from "kwin-api/qml";
import { findWindow, isForward, treeWindows, windowSizes, wsKey, type Command, type Direction, type Engine, type Rect, type WinRef, type Workspace as EngineWorkspace, type WorkspaceKey } from "../engine/index.js";
import type { OsdMessage } from "../ui/index.js";
import { desktopInDirection, outputInDirection } from "./directions.js";
import type { Places } from "./places.js";
import type { Action } from "./shortcuts.js";
import { FocusTrail } from "./trail.js";

/** KWin's own actions a script can call (workspace_wrapper.h slots; src/driver/kwin.ts). */
export type PlasmaAction =
    | "slotWindowQuickTileLeft" | "slotWindowQuickTileRight" | "slotWindowQuickTileTop" | "slotWindowQuickTileBottom"
    | "slotWindowToPrevScreen" | "slotWindowToNextScreen"
    | "slotWindowToDesktopLeft" | "slotWindowToDesktopRight" | "slotWindowToDesktopUp" | "slotWindowToDesktopDown"
    | "slotSwitchDesktopLeft" | "slotSwitchDesktopRight" | "slotSwitchDesktopUp" | "slotSwitchDesktopDown"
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
/** What switch desktop does (Meta+Ctrl+arrows): Switch One Desktop to the Left and so on. */
const SWITCH_DESKTOP: Record<Direction, PlasmaAction> = {
    left: "slotSwitchDesktopLeft", right: "slotSwitchDesktopRight", up: "slotSwitchDesktopUp", down: "slotSwitchDesktopDown",
};
/** Focus past the edge onto a screen with no window: KWin's Switch to Screen, which focuses the desktop there. */
const SWITCH_SCREEN: Record<Direction, PlasmaAction> = {
    left: "slotSwitchToLeftScreen", right: "slotSwitchToRightScreen", up: "slotSwitchToAboveScreen", down: "slotSwitchToBelowScreen",
};
const OPPOSITE: Record<Direction, Direction> = { left: "right", right: "left", up: "down", down: "up" };
const DIRECTIONS: readonly Direction[] = ["left", "right", "up", "down"];

/** ClientAreaOption.MaximizeArea (kwin-api enums.ts, a const enum the bundle can't import): the work area. */
const MAXIMIZE_AREA = 2;

/** What the actions need from the controller. */
export interface ActionHost {
    readonly engine: Engine;
    readonly workspace: Workspace;
    readonly places: Places;
    /** Runs an engine command now; the controller applies what it changed at the end of the tick. Whether it changed anything. */
    run(cmd: Command): boolean;
    /** The engine has put win on ws already: KWin's report of it there needs no placement. */
    expectArrival(win: WinRef, ws: WorkspaceKey): void;
    /**
     * The frames of the floating windows on key's workspace that show (not
     * minimised), topmost first: where Meta+arrows go from and to between
     * floating and tiled windows (PLAN.md D15, Engine.focusTarget).
     */
    floatingFrames(key: WorkspaceKey): Map<WinRef, Rect>;
    /** The KWin window of a window the controller manages; null if gone. */
    window(ref: WinRef): Window | null;
    /** The WinRef of a window the controller manages; null for any other. */
    ref(w: Window): WinRef | null;
    /** Whether Meta+F tiles the floating window: the user floated it, or only its floating class (the setting) floats it. */
    tileable(ref: WinRef): boolean;
    /** The user floats the window, or tiles it again. */
    setFloated(ref: WinRef, floated: boolean): void;
    /** Whether a move to the next desktop past the grid's edge wraps around (KWin's rollOverDesktops). */
    wrapDesktops(): boolean;
    /** Whether Meta+Shift+arrow past the edge of the tree goes on to the screen that way (PLAN.md D8: the moveCrossesScreens setting, off by default). */
    moveCrossesScreens(): boolean;
    /** With the dynamicDesktops setting on, adds a column (left, right) or row (up, down) of desktops on that side of Plasma's grid (desktopgrid.ts); whether it did. */
    growDesktops(dir: Direction): boolean;
    /** Whether a window is on a desktop of the column (left, right) or row (up, down) at that edge of Plasma's grid (desktopgrid.ts). */
    edgeOccupied(dir: Direction): boolean;
    /** Swap Desktop: a and b trade places in Plasma's desktop grid, and their default names with them (desktopgrid.ts). */
    swapDesktops(a: VirtualDesktop, b: VirtualDesktop): void;
    /** The keyboard resize step in logical px (PLAN.md D6), and a floating window's nudge (D12): the keyboardResizeStep setting, 48 by default. */
    resizeStep(): number;
    /** Runs f, after which the window that had focus keeps it if it is shown (KWin activates a window of a desktop it shows). */
    keepingFocus(f: () => void): void;
    /** Shows a message on Plasma's OSD. */
    osd(message: OsdMessage): void;
    /** windows (Engine.moving's answer) moved by keyboard within or onto ws: the move indicator points out where (indicator.ts). */
    moved(ws: WorkspaceKey, windows: readonly WinRef[]): void;
    /** The action focused the active window or moved it: the pointer follows it there if the setting says so (pointer.ts). */
    follow(): void;
    /** The action made another screen active with nothing of ours to focus there: the pointer goes to its centre if the setting says so (pointer.ts). */
    followScreen(): void;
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
    /**
     * The last frame each floating window was given (to), and the frames it
     * may report meanwhile (trail: the one it had, then each asked for
     * since). A resize reaches the frame only once the client acks it, one
     * configure at a time (KWIN-NOTES.md 90), so a step that comes first
     * (a held key) starts from what was last asked for, not from the frame.
     */
    private readonly asked = new Map<WinRef, { trail: Rect[]; to: Rect }>();
    /** Meta+arrow's last jumps, which the opposite arrow retraces (PLAN.md D17); every other action ends them. */
    private readonly trail = new FocusTrail();
    /**
     * A floating window's last nudges and resizes, oldest first, which the
     * opposite arrow undoes (PLAN.md D16): the window, the frame it had and
     * the one it was given. Any action but those on a floating window ends them.
     */
    private frames: { ref: WinRef; kind: "nudge" | "resize"; dir: Direction; from: Rect; to: Rect }[] = [];

    constructor(private readonly host: ActionHost) {}

    run(action: Action): void {
        const c = this.context();
        const { engine } = this.host;
        if (action.kind !== "focus") this.trail.clear();
        if (!((action.kind === "move" || action.kind === "resize") && this.floating(c))) this.frames = [];
        switch (action.kind) {
            case "toggleTiling":
                this.host.run({ kind: "toggleTiling", ws: c.key });
                return this.host.osd({ kind: "tiling", on: !!engine.state.workspaces.get(wsKey(c.key))?.tiling });
            case "focus":
                return this.focus(c, action.dir);
            case "cycle": {
                const win = c.ws?.tiling ? engine.cycleTarget(c.key, action.dir) : null;
                if (win !== null) this.activate(win, c.key);
                return;
            }
            case "monocle":
                if (!(c.ws?.tiling ?? true)) return;
                this.host.run({ kind: "toggleMonocle", ws: c.key });
                return this.host.osd(this.monocle(c.key));
            case "move":
                return this.move(c, action.dir);
            case "resize": {
                const w = this.floating(c);
                if (w) return this.resizeFrame(w, action.dir);
                break;
            }
            case "moveToScreen":
                return this.moveToScreen(c, action.dir);
            case "moveToDesktop":
                return this.moveToDesktop(c, action.dir);
            case "switchDesktop":
                return this.switchDesktop(action.dir);
            case "swapDesktop":
                return this.swapDesktop(c, action.dir);
            case "float":
                return this.float(c);
        }
        if (!c.acting) return;
        switch (action.kind) {
            case "resize":
                this.host.run({ kind: "resize", ws: c.key, dir: action.dir, step: this.host.resizeStep() });
                return;
            case "grow":
            case "shrink":
                this.host.run({ kind: action.kind === "grow" ? "selectOut" : "selectIn", ws: c.key });
                return this.host.osd({ kind: "selected", count: engine.selection(c.key)?.windows.length ?? 1 });
            case "stack":
                this.host.run({ kind: "toggleStack", ws: c.key });
                return;
            case "rotate":
                if (this.host.run({ kind: "rotate", ws: c.key, dir: action.dir })) this.host.follow();
                return;
            case "swap":
                return this.carry(c.key, "swap", { kind: "swap", ws: c.key, dir: action.dir });
        }
    }

    /** KWin activated ref (null: no window of ours, such as a screen's desktop): Meta+arrow retraces only from where the last jump landed (D17). */
    activated(ref: WinRef | null): void {
        this.trail.activated(ref);
        const last = this.frames[this.frames.length - 1];
        if (last && last.ref !== ref) this.frames = [];
    }

    /** The layouts of these workspaces (wsKeys) changed: no going back through them (D17). */
    changed(keys: ReadonlySet<string>): void {
        this.trail.changed(keys);
    }

    /** Whether a floating window's frame has caught up with the last one asked for it (or the client chose another): not still on its way. */
    settled(ref: WinRef): boolean {
        const asked = this.asked.get(ref);
        const w = this.host.window(ref);
        if (!asked || !w) return true;
        const now = rect(w.frameGeometry);
        return sameRect(asked.to, now) || !asked.trail.some((r) => sameRect(r, now));
    }

    /** The window closed (or is no longer managed): forget the frame last asked for it. */
    forget(ref: WinRef): void {
        this.asked.delete(ref);
    }

    /**
     * The workspace the keys act on: the active window's on the current
     * activity, else the current desktop of the active screen. The active
     * window's is where the engine has it: a window just moved to another
     * screen is still on the old one in KWin until its client has redrawn
     * it there (KWIN-NOTES.md 93), and a key pressed meanwhile acts on
     * where it went. KWin's report of a move made outside Tessellate comes
     * as a command queued before the key's action, so the engine has it.
     */
    activeKey(): WorkspaceKey {
        const { engine, workspace, places } = this.host;
        const active = this.activeWindow();
        const ref = active && this.host.ref(active);
        if (ref === null || !active) return places.keyOf(workspace.activeScreen);
        const activity = places.currentActivity();
        const there = (engine.state.windows.get(ref) ?? []).map((m) => engine.state.workspaces.get(m.ws)?.key).find((k) => k?.activity === activity);
        return there ?? places.keysOf(active).find((k) => k.activity === activity) ?? places.keyOf(workspace.activeScreen);
    }

    /**
     * KWin's active window, unless it is the desktop or a panel. Focus onto
     * a screen with no window (Switch to Screen) activates that screen's
     * desktop window, plasmashell's (KWIN-NOTES.md 139): no window the keys
     * act on, so they act on KWin's active screen, as with no active window,
     * and never send the desktop elsewhere.
     */
    private activeWindow(): Window | null {
        const w = this.host.workspace.activeWindow;
        return w && !w.desktopWindow && !w.dock ? w : null;
    }

    private context(): Context {
        const key = this.activeKey();
        const ws = this.host.engine.state.workspaces.get(wsKey(key));
        const active = this.activeWindow();
        const ref = active && this.host.ref(active);
        const tiled = !!ws?.tiling && ref !== null && findWindow(ws.root, ref) !== null;
        const acting = tiled || (!!ws?.tiling && this.host.engine.selection(key) !== null);
        return { key, ws, active, ref, tiled, acting };
    }

    /**
     * Meta+arrow: the window the engine's tree walk names, or a floating
     * window nearer that way, and from a floating window the nearest window
     * that way (D15); past the edge of
     * the tree, the window last focused on the screen that way (or that
     * screen itself, if it has none); no screen that way, nothing. Plasma's
     * quick tile for a window Tessellate doesn't tile or float. A selection ends
     * here rather than on KWin's activation, which never comes when the
     * engine narrows it to the window already focused (PLAN.md D11). Right
     * after a press the opposite way, the window that press came from
     * instead (D17, retrace), within one screen only: going to another
     * screen ends the retrace, so the first arrow there walks that screen's
     * tree (back to the screen left, the edge rule finds the window left).
     */
    private focus(c: Context, dir: Direction): void {
        if (!c.ws?.tiling || (c.active && !c.acting && !this.floating(c))) {
            this.trail.clear();
            return this.plasma(QUICK_TILE[dir]);
        }
        if (this.retrace(c, dir)) return;
        const target = this.host.engine.focusTarget(c.key, dir, this.host.floatingFrames(c.key));
        if (target.kind === "window") {
            const selected = this.host.engine.selection(c.key) !== null;
            if (selected) this.host.run({ kind: "clearSelection" });
            this.jumped(c, target.win, dir, selected);
            return this.activate(target.win, c.key);
        }
        const output = this.outputFrom(c.key, dir);
        if (!output) return;
        this.trail.clear();
        const there = this.host.engine.state.workspaces.get(wsKey(this.host.places.keyOf(output)));
        const win = there?.focusHistory.find((ref) => {
            const w = this.host.window(ref);
            return !!w && !w.minimized;
        });
        if (win !== undefined) this.activate(win);
        else this.switchTo(output, dir);
    }

    /**
     * D17: right after a Meta+arrow the opposite way, with focus where it
     * landed, activates the window it came from, if that is still shown
     * where it was (tiled, or floating (D15), on a workspace on screen in
     * the engine and in KWin, not in monocle, not minimised, not closed);
     * whether it did. Not from a selection, nor in monocle, where the
     * arrows cycle (and cycle back) instead.
     */
    private retrace(c: Context, dir: Direction): boolean {
        const from = this.trail.back(dir, c.ref);
        if (from === null) return false;
        const { engine, places } = this.host;
        const w = this.host.window(from);
        const activity = places.currentActivity();
        const ws = (engine.state.windows.get(from) ?? []).map((m) => engine.state.workspaces.get(m.ws)).find((s) => s?.key.activity === activity);
        // Where the engine has it, and where KWin has it now (a move to another desktop may not have reached the engine yet).
        const there = !!ws && ws.tiling && !ws.monocle && places.visible(ws.key) && (findWindow(ws.root, from) !== null || ws.floating.has(from));
        const shown = !!w && !w.minimized && there && places.keysOf(w).some((k) => places.visible(k));
        if (!shown || c.ws?.monocle || engine.selection(c.key)) {
            this.trail.clear();
            return false;
        }
        this.trail.retraced();
        this.activate(from);
        return true;
    }

    /**
     * D17: a press moved focus from c's window to `to` on c's workspace;
     * recorded unless it started from a selection, in monocle, or from no
     * window.
     */
    private jumped(c: Context, to: WinRef, dir: Direction, selected: boolean): void {
        if (selected || c.ref === null || c.ws?.monocle) this.trail.clear();
        else this.trail.went({ from: c.ref, to, dir, key: wsKey(c.key) });
    }

    /**
     * Focuses a screen with no window of ours: KWin's Switch to Screen,
     * which activates its window there (one Tessellate doesn't manage) or
     * its desktop, and makes it the active screen. Those actions start from
     * KWin's active screen, the one under the pointer once it has moved
     * (KWIN-NOTES.md 94), not the active window's, so this calls whichever
     * of them goes from there to `output`, `dir`'s first; none does, nothing.
     * The pointer follows to that screen's centre.
     */
    private switchTo(output: Output, dir: Direction): void {
        const { workspace } = this.host;
        const from = workspace.activeScreen;
        const way = [dir, ...DIRECTIONS].find((d) => from && outputInDirection(workspace.screens, from, d, true) === output);
        if (!way) return;
        this.plasma(SWITCH_SCREEN[way]);
        this.host.followScreen();
    }

    /**
     * Meta+Shift+arrow: within the tree; past its edge, nothing (PLAN.md
     * D8: crossing screens is Meta+Ctrl+Alt+arrow's), unless the host's
     * setting sends it on to the screen that way. For a window Tessellate
     * doesn't tile, Plasma's Window to Previous/Next Screen (Left, Right),
     * except the active floating window, which is nudged (D12).
     */
    private move(c: Context, dir: Direction): void {
        const floating = this.floating(c);
        if (floating) return this.nudge(floating, dir);
        if (!c.acting) {
            const fallback = TO_SCREEN[dir];
            if (fallback) this.plasma(fallback);
            return;
        }
        if (this.host.engine.moveTarget(c.key, dir).kind === "tree") return this.carry(c.key, "move", { kind: "move", ws: c.key, dir });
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
     * Decisions log). Plasma's Window One Desktop for any other window,
     * which goes from the desktop its screen shows (KWIN-NOTES.md 84). Past
     * the grid's edge, desktopTo may add desktops there first, for either.
     */
    private moveToDesktop(c: Context, dir: Direction): void {
        const { workspace } = this.host;
        if (!c.acting) {
            if (c.active) this.desktopTo(workspace.currentDesktopForScreen(c.active.output), dir);
            return this.plasma(TO_DESKTOP[dir]);
        }
        const output = workspace.screens.find((o) => o.name === c.key.output);
        const from = workspace.desktops.find((d) => d.id === c.key.desktop);
        const desktop = from && this.desktopTo(from, dir);
        if (!output || !desktop) return;
        this.moveTo(c.key, { ...c.key, desktop: desktop.id }, dir, { desktop });
        this.host.keepingFocus(() => workspace.setCurrentDesktopForScreen(desktop, output));
    }

    /**
     * The desktop that way from `from` in Plasma's grid. Past its edge, a
     * column or row of desktops is added there first if the host's setting
     * says so, even where KWin's navigation would wrap around; else the
     * other end with wrapping, or none.
     */
    private desktopTo(from: VirtualDesktop, dir: Direction): VirtualDesktop | null {
        const next = (wrap: boolean) => this.nextDesktop(from, dir, wrap);
        return next(false) ?? (this.host.growDesktops(dir) ? next(false) : next(this.host.wrapDesktops()));
    }

    /** The desktop that way from `from` in Plasma's grid; past its edge, the other end if `wrap`, else none. */
    private nextDesktop(from: VirtualDesktop, dir: Direction, wrap: boolean): VirtualDesktop | null {
        const { workspace } = this.host;
        return desktopInDirection(workspace.desktops, workspace.desktopGridSize.width, from, dir, wrap);
    }

    /**
     * Meta+Ctrl+arrow: Plasma's Switch One Desktop that way, on the active
     * screen, whatever is focused and whether tiling is on or not. Where
     * that would go nowhere, past the grid's edge without KWin's wrapping
     * (KWIN-NOTES.md 221), a column or row of desktops is added there first
     * if the host's setting says so, and Plasma's action then goes to it.
     * Not from an edge that holds no window, such as one just added: a held
     * key would add empty desktops up to KWin's most. Unlike desktopTo,
     * wrapping wins: a switch that has somewhere to go adds nothing.
     */
    private switchDesktop(dir: Direction): void {
        const { workspace } = this.host;
        const from = workspace.currentDesktopForScreen(workspace.activeScreen);
        if (!this.host.wrapDesktops() && !this.nextDesktop(from, dir, false) && this.host.edgeOccupied(dir)) this.host.growDesktops(dir);
        this.plasma(SWITCH_DESKTOP[dir]);
    }

    /**
     * Swap Desktop: the desktop the keys act on trades places in Plasma's
     * grid with the desktop that way, whether tiling is on there or not.
     * Past the grid's edge it swaps with the desktop at the other end of the
     * row or column, whatever KWin's rollOverDesktops says, and it never
     * adds desktops. With no other desktop that way (one desktop, or the
     * only desktop in its column), nothing. The desktop stays
     * shown, now in its new place, and the OSD names the desktop it swapped
     * with, as it was named before. The opposite arrow swaps them back.
     */
    private swapDesktop(c: Context, dir: Direction): void {
        const { workspace } = this.host;
        const from = workspace.desktops.find((d) => d.id === c.key.desktop);
        const to = from && this.nextDesktop(from, dir, true);
        if (!from || !to) return;
        const name = to.name;
        this.host.swapDesktops(from, to);
        this.host.osd({ kind: "desktopSwapped", name });
    }

    /**
     * Meta+F: floats every window of the selection, or the active tiled
     * window, raised over the tiles (KWin gives each its pre-tile frame back
     * as the driver lets go of it, and the controller its own size if KWin
     * kept a tile's); tiles a window the user floated, or one only its
     * floating class floats. A window the other rules float stays floating.
     */
    private float(c: Context): void {
        if (!c.ws?.tiling) return;
        const selected = this.host.engine.selection(c.key)?.windows;
        if (!selected && c.ref !== null && !c.tiled) {
            if (this.host.tileable(c.ref)) this.host.setFloated(c.ref, false);
            return;
        }
        for (const ref of selected ?? (c.ref !== null ? [c.ref] : [])) {
            this.host.setFloated(ref, true);
            const w = this.host.window(ref);
            if (w) this.host.workspace.raiseWindow(w);
        }
    }

    /** A move or swap of key's selected node; if it changed the tree, the move indicator shows where the node went. */
    private carry(key: WorkspaceKey, command: "move" | "swap", cmd: Command): void {
        const windows = this.host.engine.moving(key, command);
        if (!this.host.run(cmd)) return;
        this.host.moved(key, windows);
        this.host.follow();
    }

    /**
     * moveTo: the engine moves the selected node whole (a focused tab
     * alone, out of its stack), then each window it moved goes there in KWin, as an expected arrival (no placement
     * when KWin reports it there): to the output, or onto the desktop. The
     * active window goes last: each window sent to a desktop goes to the
     * front of its focus chain, and showing that desktop activates the
     * front one (KWIN-NOTES.md 88), so focus, and with it a selection
     * (PLAN.md D9), stays where it was. Moved to another screen, the move
     * indicator shows where it went; to another desktop, the switch does.
     */
    private moveTo(from: WorkspaceKey, to: WorkspaceKey, dir: Direction, where: { output?: Output; desktop?: VirtualDesktop }): void {
        const { engine, workspace } = this.host;
        const active = workspace.activeWindow;
        const last = active ? this.host.ref(active) : null;
        const all = treeWindows(engine.state.workspaces.get(wsKey(from))?.root ?? null);
        const before = all.filter((ref) => ref !== last).concat(all.filter((ref) => ref === last));
        const moving = engine.moving(from, "moveTo");
        const changed = this.host.run({ kind: "moveTo", from, to, side: OPPOSITE[dir] });
        if (changed && where.output) this.host.moved(to, moving);
        for (const ref of before) {
            const w = this.host.window(ref);
            if (!w || !engine.state.windows.get(ref)?.some((m) => m.ws === wsKey(to))) continue;
            this.host.expectArrival(ref, to);
            if (where.output) workspace.sendClientToScreen(w, where.output);
            if (where.desktop) w.desktops = [where.desktop];
        }
        if (changed) this.host.follow();
    }

    /**
     * The active window if it floats in Tessellate's care: managed, in the
     * floating set of its workspace, and tiling on there. Move and resize
     * act on its frame (PLAN.md D12).
     */
    private floating(c: Context): Window | null {
        return c.active && c.ref !== null && c.ws?.tiling && c.ws.floating.has(c.ref) ? c.active : null;
    }

    /** Meta+Shift+arrow on a floating window: resizeStep() px that way, never past its work area's edge (nor back from beyond it). */
    private nudge(w: Window, dir: Direction): void {
        const r = this.frame(w);
        if (this.unstep(w, "nudge", dir, r)) return this.host.follow();
        const area = this.workArea(w);
        const to = { ...r };
        const step = this.host.resizeStep();
        if (dir === "right") to.x = Math.max(r.x, Math.min(r.x + step, area.x + area.width - r.width));
        else if (dir === "left") to.x = Math.min(r.x, Math.max(r.x - step, area.x));
        else if (dir === "down") to.y = Math.max(r.y, Math.min(r.y + step, area.y + area.height - r.height));
        else to.y = Math.min(r.y, Math.max(r.y - step, area.y));
        this.stepped(w, "nudge", dir, r, to);
        if (!sameRect(r, to)) this.host.follow();
    }

    /**
     * Meta+Alt+Shift+arrow on a floating window (D12): Left and Up always
     * shrink it, pulling its right or bottom edge in resizeStep() px, never
     * below its minimum size or the engine's (COSMIC's 360×240), whichever is
     * larger; Right and Down always grow it, pushing its right or bottom edge
     * out, or, with that edge at the work area's, its left or top edge, never
     * past the work area. So the arrow's meaning never depends on where the
     * window is (the user's rule).
     */
    private resizeFrame(w: Window, dir: Direction): void {
        const r = this.frame(w);
        if (this.unstep(w, "resize", dir, r)) return;
        const area = this.workArea(w);
        const across = dir === "left" || dir === "right";
        const least = windowSizes(this.host.engine.state.options, area).min;
        const min = across ? Math.max(w.minSize.width, least.width) : Math.max(w.minSize.height, least.height);
        let [start, size] = across ? [r.x, r.width] : [r.y, r.height];
        const [lo, hi] = across ? [area.x, area.x + area.width] : [area.y, area.y + area.height];
        const step = this.host.resizeStep();
        if (isForward(dir)) {
            // Grow: the far edge first, then the near one, up to the work area's edges.
            const far = Math.max(0, Math.min(step, hi - (start + size)));
            const near = Math.max(0, Math.min(step - far, start - lo));
            if (far + near <= 0) return;
            start -= near;
            size += far + near;
        } else {
            // Shrink from the far edge, the near one staying put.
            const cut = Math.min(step, size - min);
            if (cut <= 0) return;
            size -= cut;
        }
        this.stepped(w, "resize", dir, r, across ? { ...r, x: start, width: size } : { ...r, y: start, height: size });
    }

    /**
     * D16: right after a nudge or resize of w the opposite way, with w still
     * at the frame it gave (r), gives back the frame it had: exact even
     * where that step was clamped or grew the other edge. Whether it did.
     */
    private unstep(w: Window, kind: "nudge" | "resize", dir: Direction, r: Rect): boolean {
        const last = this.frames[this.frames.length - 1];
        if (!last || last.ref !== this.host.ref(w) || !sameRect(last.to, r)) {
            this.frames = [];
            return false;
        }
        if (last.kind !== kind || last.dir !== OPPOSITE[dir]) return false;
        this.frames.pop();
        this.setFrame(w, r, last.from);
        return true;
    }

    /** A nudge or resize of w from r to `to`, which the opposite arrow next undoes (D16). */
    private stepped(w: Window, kind: "nudge" | "resize", dir: Direction, r: Rect, to: Rect): void {
        const ref = this.host.ref(w);
        if (ref === null || sameRect(r, to)) return;
        this.frames.push({ ref, kind, dir, from: r, to });
        if (this.frames.length > 64) this.frames.shift();
        this.setFrame(w, r, to);
    }

    /** The frame w was last given, while KWin reports one on the way there; else its frame (the client chose another). */
    private frame(w: Window): Rect {
        const now = rect(w.frameGeometry);
        const ref = this.host.ref(w);
        const asked = ref === null ? undefined : this.asked.get(ref);
        if (asked?.trail.some((r) => sameRect(r, now))) return asked.to;
        if (ref !== null) this.asked.delete(ref);
        return now;
    }

    private setFrame(w: Window, from: Rect, to: Rect): void {
        if (sameRect(from, to)) return;
        const ref = this.host.ref(w);
        const now = rect(w.frameGeometry);
        const asked = ref === null ? undefined : this.asked.get(ref);
        // Still on the way: keep the frames it may yet report. Arrived (or never asked): start again from here.
        const trail = asked && !sameRect(asked.to, now) && asked.trail.some((r) => sameRect(r, now)) ? asked.trail.concat([to]) : [now, to];
        if (ref !== null) this.asked.set(ref, { trail, to });
        w.frameGeometry = to;
    }

    private workArea(w: Window): Rect {
        return rect(this.host.workspace.clientArea(MAXIMIZE_AREA, w.output, this.host.workspace.currentDesktop));
    }

    /** Activates ref; in monocle on key's workspace, where that shows it, says which it is of how many. */
    private activate(ref: WinRef, key?: WorkspaceKey): void {
        const w = this.host.window(ref);
        if (!w) return;
        this.host.workspace.activeWindow = w;
        this.host.follow();
        if (key && this.host.engine.state.workspaces.get(wsKey(key))?.monocle) this.host.osd(this.monocle(key, ref));
    }

    /**
     * Monocle's state on key's workspace for the OSD: off, or the window it
     * shows (shown, else the one it shows now) as its place among the
     * windows it cycles through, in that order (PLAN.md, Visual integration).
     */
    private monocle(key: WorkspaceKey, shown?: WinRef): OsdMessage {
        const { engine } = this.host;
        if (!engine.state.workspaces.get(wsKey(key))?.monocle) return { kind: "monocle", on: false };
        const layout = engine.layout(key);
        const slot = layout?.kind === "slot" ? layout : null;
        const windows = slot?.windows ?? [];
        return { kind: "monocle", on: true, index: windows.indexOf(shown ?? slot?.visible ?? "") + 1, count: windows.length };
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

function rect(r: Rect): Rect {
    return { x: r.x, y: r.y, width: r.width, height: r.height };
}

function sameRect(a: Rect, b: Rect): boolean {
    return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

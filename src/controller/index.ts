// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Controller: turns KWin signals into engine commands, applied in one batch
// per event-loop tick, then asks the driver to reconcile the workspaces on
// screen (PLAN.md, Architecture). It reads KWin but never writes tiles
// (enforced by eslint.config.js).

import type { Window } from "kwin-api";
import type { Workspace } from "kwin-api/qml";
import type { Console } from "kwin-api/qt";
import { Engine, wsKey, type Command, type WinRef, type WorkspaceKey } from "../engine/index.js";
import { Driver } from "../driver/index.js";
import { NO_UI, type Ui } from "../ui/index.js";
import { Connections, Guard } from "./guard.js";
import { Places } from "./places.js";
import { classify, factsOf } from "./rules.js";

// QML's console; src/ is type-checked without Node's or the DOM's types.
declare const console: Console;

// Logged when the controller starts and stops; test/integration/package.itest.ts
// and `make dev` look for these.
const STARTED = "Tessellate started";
const STOPPED = "Tessellate stopped";

export interface ControllerOptions {
    /**
     * Runs f once on a later turn of KWin's event loop, after the signal
     * handlers of this one. main.qml passes Qt.callLater (KWIN-NOTES.md 76).
     */
    callLater(f: () => void): void;
    /** Where errors go; default console.warn. */
    log?(message: string): void;
}

/** A window the controller manages (tiled or floating), and its signal connections. */
interface Tracked {
    window: Window;
    ref: WinRef;
    /** The workspaces and floating flag last sent for it, as a string to compare. */
    place: string;
    activities: string[];
    connections: Connections;
}

export class Controller {
    readonly engine = new Engine();
    readonly driver: Driver;
    private readonly places: Places;
    private readonly guard: Guard;
    private readonly connections = new Connections();
    private readonly tracked = new Map<WinRef, Tracked>();
    /** Commands since the last tick. */
    private queue: Command[] = [];
    /** Workspaces whose layout KWin doesn't have yet: changed while off screen, or not yet applied. */
    private readonly stale = new Set<string>();
    /** Expected arrivals (PLAN.md, Engine interface): windows the engine already moved to this wsKey. */
    private readonly expected = new Map<WinRef, string>();
    private scheduled = false;
    private disposed = false;
    /** Work areas to send again: outputs, desktops or activities changed. */
    private areasDirty = true;
    /** A desktop or activity became current: apply every workspace on screen. */
    private screensDirty = false;

    /** `ui`: what main.qml draws for the controller (src/ui). */
    constructor(readonly workspace: Workspace, readonly ui: Ui = NO_UI, private readonly options: ControllerOptions) {
        this.guard = new Guard(options.log ?? ((m) => console.warn(m)));
        this.places = new Places(workspace);
        this.driver = new Driver(workspace, { window: (ref) => this.tracked.get(ref)?.window ?? null });
        this.wire();
        this.guard.run("adopting windows", () => this.adopt());
        this.request();
        // info, not log: a Plasma session shows only info and above.
        console.info(STARTED);
    }

    /**
     * The shortcuts ticket's hook: the engine has already put win on ws (a
     * moveTo), so when KWin reports it there, it needs no placement.
     */
    expectArrival(win: WinRef, ws: WorkspaceKey): void {
        this.expected.set(win, wsKey(ws));
    }

    /** Called when KWin unloads the script: disconnects everything; later ticks do nothing. */
    dispose(): void {
        this.disposed = true;
        this.connections.disconnectAll();
        this.tracked.forEach((t) => t.connections.disconnectAll());
        this.tracked.clear();
        this.queue = [];
        console.info(STOPPED);
    }

    // ---- Signals ----------------------------------------------------------

    private wire(): void {
        const ws = this.workspace;
        const on = <A extends unknown[]>(signal: { connect(f: (...a: A) => void): void; disconnect(f: (...a: A) => void): void }, context: string, f: (...a: A) => void) =>
            this.connections.connect(signal, this.guard.wrap(context, (...a: A) => {
                f(...a);
                this.request();
            }));
        on(ws.windowAdded, "windowAdded", (w: Window) => this.track(w));
        on(ws.windowRemoved, "windowRemoved", (w: Window) => this.untrack(w));
        on(ws.windowActivated, "windowActivated", (w: Window | null) => {
            const t = w && this.tracked.get(refOf(w));
            if (t) this.queue.push({ kind: "focus", win: t.ref });
        });
        on(ws.currentDesktopChanged, "currentDesktopChanged", () => this.dirty(true, true));
        on(ws.currentActivityChanged, "currentActivityChanged", () => this.dirty(true, true));
        on(ws.desktopsChanged, "desktopsChanged", () => this.dirty(false, true));
        on(ws.activitiesChanged, "activitiesChanged", () => this.dirty(false, true));
        on(ws.screensChanged, "screensChanged", () => this.dirty(false));
        on(ws.virtualScreenGeometryChanged, "virtualScreenGeometryChanged", () => this.dirty(false));
        for (const o of ws.screens) on(o.geometryChanged, "output geometryChanged", () => this.dirty(false));
    }

    /** Areas to resend; with screens, every workspace on screen to apply; with places, every window's workspaces to check. */
    private dirty(screens: boolean, places = false): void {
        this.areasDirty = true;
        if (screens) this.screensDirty = true;
        if (places) this.tracked.forEach((t) => this.place(t));
    }

    // ---- Windows ----------------------------------------------------------

    /** Every window KWin has, as if each had just opened and been focused, then the active one focused. */
    private adopt(): void {
        for (const w of this.workspace.windows) {
            this.track(w);
            const t = this.tracked.get(refOf(w));
            if (t) this.queue.push({ kind: "focus", win: t.ref });
        }
        const active = this.workspace.activeWindow;
        const t = active && this.tracked.get(refOf(active));
        if (t) this.queue.push({ kind: "focus", win: t.ref });
    }

    private track(w: Window): void {
        const ref = refOf(w);
        if (this.tracked.has(ref) || classify(factsOf(w)).kind === "ignore") return;
        const t: Tracked = { window: w, ref, place: "", activities: [], connections: new Connections() };
        this.tracked.set(ref, t);
        const on = (signal: { connect(f: () => void): void; disconnect(f: () => void): void }, context: string, f: () => void) =>
            t.connections.connect(signal, this.guard.wrap(context, () => {
                f();
                this.request();
            }));
        on(w.closed, "closed", () => this.untrack(w));
        on(w.outputChanged, "outputChanged", () => this.place(t));
        on(w.desktopsChanged, "desktopsChanged", () => this.place(t));
        on(w.activitiesChanged, "activitiesChanged", () => this.place(t));
        this.place(t);
        // KWin activates a new window before it announces it (KWIN-NOTES.md 78).
        if (this.workspace.activeWindow === w) this.queue.push({ kind: "focus", win: ref });
    }

    private untrack(w: Window): void {
        const t = this.tracked.get(refOf(w));
        if (!t) return;
        t.connections.disconnectAll();
        this.tracked.delete(t.ref);
        this.expected.delete(t.ref);
        this.queue.push({ kind: "remove", win: t.ref });
    }

    /**
     * Sends the window to its workspaces if they or its floating state
     * changed: KWin or the user moved it to another output, desktop or
     * activity. The engine moves a window when it is added on another
     * workspace of the same activity; one that left an activity is removed
     * and added again, since remove takes it out of every activity.
     */
    private place(t: Tracked): void {
        const floating = classify(factsOf(t.window)).kind !== "tile";
        const keys = this.places.keysOf(t.window);
        const place = JSON.stringify([keys.map(wsKey), floating]);
        if (place === t.place) return;
        const activities = keys.map((k) => k.activity);
        if (t.activities.some((a) => activities.indexOf(a) < 0)) this.queue.push({ kind: "remove", win: t.ref });
        t.place = place;
        t.activities = activities;
        for (const ws of keys) {
            if (this.expected.get(t.ref) === wsKey(ws)) this.expected.delete(t.ref);
            else this.queue.push({ kind: "add", ws, win: t.ref, floating });
        }
    }

    // ---- The tick ---------------------------------------------------------

    /** Applies the queue on the next tick (once, however many signals come first). */
    private request(): void {
        if (this.scheduled || this.disposed) return;
        this.scheduled = true;
        this.options.callLater(() => this.guard.run("tick", () => this.tick()));
    }

    /** One batch: work areas first, then the queued commands, then each changed workspace on screen to KWin. */
    private tick(): void {
        this.scheduled = false;
        if (this.disposed) return;
        const batch: Command[] = this.areasDirty ? this.places.areas() : [];
        this.areasDirty = false;
        const commands = batch.concat(this.queue.splice(0));
        for (const cmd of commands) this.guard.run(`engine ${cmd.kind}`, () => this.engine.apply([cmd]).forEach((k) => this.stale.add(k)));
        if (this.screensDirty) {
            this.screensDirty = false;
            this.engine.state.workspaces.forEach((ws, k) => {
                if (this.places.visible(ws.key)) this.stale.add(k);
            });
        }
        this.stale.forEach((k) => {
            const ws = this.engine.state.workspaces.get(k);
            if (!ws) this.stale.delete(k);
            else if (this.places.visible(ws.key)) {
                this.stale.delete(k);
                this.guard.run(`applying ${k}`, () => this.driver.apply(ws.key, this.engine.layout(k)));
            }
        });
    }
}

/** A window's WinRef: its internal id, a QUuid, as a string. */
function refOf(w: Window): WinRef {
    return String(w.internalId);
}

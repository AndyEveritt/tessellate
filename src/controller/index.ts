// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Controller: turns KWin signals into engine commands, applied in one batch
// per event-loop tick, then asks the driver to reconcile the workspaces on
// screen (PLAN.md, Architecture). It reads KWin but never writes tiles
// (enforced by eslint.config.js).

import type { Output, Tile, VirtualDesktop, Window } from "kwin-api";
import type { Workspace } from "kwin-api/qml";
import type { Console } from "kwin-api/qt";
import { Engine, wsKey, type Command, type EngineOptions, type Extent, type LayoutNode, type NodeId, type ParkReason, type Point, type WinRef, type Workspace as EngineWorkspace, type WorkspaceKey } from "../engine/index.js";
import { DEFAULT_HEADER_HEIGHT, Driver, parseHeld, parseHiders, serialiseHeld, type Hiders } from "../driver/index.js";
import { NO_UI, type Rect, type Ui } from "../ui/index.js";
import { Actions } from "./actions.js";
import { DesktopGrid } from "./desktopgrid.js";
import { Drag, outputAt, type DragHost } from "./drag.js";
import { DimInactive, dimsInactive, showsBorder, type Effects } from "./highlight.js";
import { MoveIndicator } from "./indicator.js";
import { FloatingLayer, inFloatingLayer } from "./layers.js";
import { Connections, Guard } from "./guard.js";
import { HELD_KEY, HIDERS_KEY, Memory, type MemoryFile } from "./memory.js";
import { Places } from "./places.js";
import { PointerFollow, type PointerWarp, type Where } from "./pointer.js";
import { classify, factsOf, FLOATING_CLASS, INVISIBLE, LOCK_SCREEN, type Verdict } from "./rules.js";
import { DEFAULT_SETTINGS, type Settings } from "./settings.js";
import { SHORTCUTS } from "./shortcuts.js";
import { forEachStack, TabBarSync } from "./tabbars.js";

// QML's console; src/ is type-checked without Node's or the DOM's types.
declare const console: Console;

/** ClientAreaOption.MaximizeArea (kwin-api enums.ts, a const enum the bundle can't import). */
const MAXIMIZE_AREA = 2;
/** ClientAreaOption.FullScreenArea. */
const FULL_SCREEN_AREA = 4;
/** How far below a floating window's top a tab dropped floating puts the pointer: on its title bar. */
const TITLE_GRAB = 12;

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
    /** The settings (Config.qml reads them, settings.ts checks them; default DEFAULT_SETTINGS); configure() changes them. */
    settings?: Partial<Settings>;
    /** KWin's effects (main.qml's Effects.qml), through which DimInactive and Both load Dim Inactive; without them nothing is dimmed. */
    effects?: Effects;
    /**
     * Whether moving to the next desktop past the edge of Plasma's desktop
     * grid wraps around: KWin's rollOverDesktops option, which main.qml
     * reads (KWIN-NOTES.md 85). Default false, KWin's default.
     */
    wrapDesktops?(): boolean;
    /**
     * Whether KWin hides the title bars of maximised windows itself: its
     * borderlessMaximizedWindows option, which main.qml reads (KWIN-NOTES.md
     * 194). Default false, KWin's default.
     */
    borderlessMaximized?(): boolean;
    /**
     * Where what Tessellate remembers across logouts is kept (main.qml's
     * StateFile.qml for $XDG_STATE_HOME/tessellate/state.ini; memory.ts).
     * Without it nothing is remembered.
     */
    store?: MemoryFile;
    /** Whether KWin's screen locker has unlocked (main.qml's ScreenLock.qml); without it, the lock screen's greeters going is taken for the unlock. */
    screenLock?: ScreenLock;
    /**
     * The time, and a wait: main.qml's Clock.qml (Date.now and a Timer).
     * Without it, Date.now and no wait: a zone takes effect during a drag
     * only on a step of the pointer after its delay (drag.ts).
     */
    clock?: Clock;
    /**
     * The name KWin gives the nth desktop by default, in the user's language:
     * main.qml passes i18nd("kwin", "Desktop %1", n), which only QML can call
     * (KWIN-NOTES.md 122, 218). Default "Desktop <n>", KWin's untranslated.
     */
    desktopName?(n: number): string;
    /** KWin's MoveMouseToFocus and MoveMouseToCenter (main.qml's Pointer.qml), through which the pointer follows focus (pointer.ts); without them, it never moves. */
    pointer?: PointerWarp;
}

/** The time, and a wait that wakes the controller (a drag's zone delays, drag.ts). */
export interface Clock {
    /** The time in ms. */
    now(): number;
    /** Calls f once in ms, replacing any call still waiting. */
    after(ms: number, f: () => void): void;
}

/**
 * KWin's screen locker, asked once its greeters have gone: done() comes once
 * it has unlocked, when windows are drawn again, which can be after the
 * greeters go (KWIN-NOTES.md 164). A second wait replaces the first.
 */
export interface ScreenLock {
    whenUnlocked(done: () => void): void;
}

/** A window the controller manages (tiled or floating), and its signal connections. */
interface Tracked {
    window: Window;
    ref: WinRef;
    /** The workspaces and floating flag last sent for it, as a string to compare. */
    place: string;
    activities: string[];
    connections: Connections;
    /** Why it is parked, as last sent to the engine (maximised, fullscreen, minimised). */
    parked: ParkReason[];
    /** An interactive move or resize in progress (KWIN-NOTES.md 30). */
    moving: "move" | "resize" | null;
    /**
     * The user floated it (true) or tiled it (false), with Meta+F or a drop:
     * it floats whatever the rules say, or tiles if only its floating class
     * floats it (floats). null: as the rules say.
     */
    floated: boolean | null;
    /** Its own size: its frame while untiled and floating, not maximised or fullscreen. */
    own: { width: number; height: number } | null;
    /** Floated by Meta+F: once the driver has let go of it, it gets its own size back (refit). */
    refit: boolean;
    /** Floating, given a frame by Tessellate (refit, a tab dropped) that KWin hasn't reported yet: the focus frame waits for it. */
    placing: boolean;
}

/** A root tile the controller watches for edits from outside (the Meta+T editor, edge drags). */
interface Watched {
    tile: Tile;
    connections: Connections;
}

export class Controller {
    readonly engine = new Engine();
    readonly driver: Driver;
    private readonly places: Places;
    private readonly guard: Guard;
    private readonly actions: Actions;
    /** The desktops the dynamicDesktops setting added (desktopgrid.ts). */
    private readonly desktopGrid: DesktopGrid;
    private readonly tabBars: TabBarSync;
    private readonly indicator: MoveIndicator;
    private readonly pointer: PointerFollow;
    private readonly layer: FloatingLayer;
    private readonly connections = new Connections();
    private readonly tracked = new Map<WinRef, Tracked>();
    /** The lock screen's greeters (rules.ts LOCK_SCREEN): the screen is locked while there is one. */
    private readonly greeters = new Set<WinRef>();
    /** Windows ignored for being invisible (rules.ts INVISIBLE), watched until they become visible. */
    private readonly invisible = new Map<WinRef, Connections>();
    /** Commands and keyboard actions since the last tick, in order. */
    private queue: (Command | (() => void))[] = [];
    /** Workspaces whose layout KWin doesn't have yet: changed while off screen, or not yet applied. */
    private readonly stale = new Set<string>();
    /** Expected arrivals (PLAN.md, Engine interface): windows the engine already moved to this wsKey. */
    private readonly expected = new Map<WinRef, string>();
    private scheduled = false;
    private disposed = false;
    /** Work areas to send again: outputs, desktops or activities changed. */
    private areasDirty = true;
    /** Areas sent outside a tick, before it (refocusNow): the tick goes on as if it had sent them. */
    private areasSent = false;
    /** A desktop or activity became current: apply every workspace on screen. */
    private screensDirty = false;
    /** A window came, went or moved, or the desktops changed: check for desktops to remove and gone (updateDesktops). */
    private desktopsDirty = true;
    /** Desktops gone whose engine workspaces still hold a window (KWin moves them on). */
    private readonly goneDesktops = new Set<string>();
    /** The outputs' names at the last tick that sent areas: those gone since are unplugged. */
    private outputs: string[] = [];
    /** The windows each unplugged output had, by output name, until it comes back. */
    private readonly unplugged = new Map<string, WinRef[]>();
    /** Root tiles watched for edits, by rootKey (output, desktop). */
    private readonly roots = new Map<string, Watched>();
    /** Roots whose tiles changed from outside: read back on the next tick. */
    private readonly edited = new Set<string>();
    /** Windows whose tile or frame changed: still where the driver put them? */
    private readonly suspects = new Set<WinRef>();
    /** Windows whose frame changed: still at their tile's (Driver.fit)? */
    private reframed = new Set<WinRef>();
    /** Windows opened since the last tick (not adopted or moved): they unmaximise their workspace's windows. */
    private readonly opened = new Set<WinRef>();
    private readonly log: (message: string) => void;
    /** Tessellate's settings (settings.ts), as last configured. */
    private settings: Settings;
    /** KWin's Dim Inactive effect while the highlight setting dims (highlight.ts). */
    private dim: DimInactive | null;
    /** The drag of a tiled window (by its title bar or its tab) in progress, if any (drag.ts). */
    private drag: Drag | null = null;
    /** The time and a wait (ControllerOptions.clock). */
    private readonly clock: Clock;
    /** Whether the UI takes Escape (CancelKey): while a drag lasts, as of the last tick. */
    private escapeHeld = false;
    /**
     * A tab just dropped: activated once the driver has applied the drop
     * and shown it; dropped floating, first moved to `at`, the release.
     */
    private tabDropped: { ref: WinRef; at: Point | null } | null = null;
    /** KWin's active window when the last tick ended: what the user acted on in this turn. */
    private activeAtTick: WinRef | null = null;
    /** Inside keepingFocus: KWin's activations are its own, not the user's. */
    private focusKept = false;
    /**
     * Stack and monocle slots (wsKey, slot id) whose shown window closed or
     * was minimised while it had focus: the window each shows next gets it
     * (PLAN.md, "Window stacks", rules 4 and 5), since KWin never activates
     * a minimised member (KWIN-NOTES.md 50).
     */
    private refocus: { ws: string; slot: NodeId }[] = [];
    /** The window the focus frame is shown around (null: hidden), and whether the selection highlight is shown. */
    private framed: Window | null = null;
    private highlighted = false;
    /** Saved tiling and monocle flags and trees (memory.ts). */
    private readonly memory: Memory;
    /** What the driver keeps in the state file, by key (HELD_KEY, HIDERS_KEY), as last read or written there. */
    private readonly kept = new Map<string, string>();
    /** Who hid each app's title bars last (hiders.ts), kept under HIDERS_KEY. */
    private readonly hiders: Hiders;

    /** `ui`: what main.qml draws for the controller (src/ui). */
    constructor(readonly workspace: Workspace, readonly ui: Ui = NO_UI, private readonly options: ControllerOptions) {
        const log = options.log ?? ((m: string) => console.warn(m));
        this.log = log;
        this.guard = new Guard(log);
        this.settings = { ...DEFAULT_SETTINGS, ...options.settings };
        this.engine.setOptions(engineOptions(this.settings));
        this.dim = this.dimFor(this.settings);
        this.places = new Places(workspace);
        this.desktopGrid = new DesktopGrid(workspace, options.desktopName ?? ((n) => `Desktop ${n}`));
        this.clock = options.clock ?? { now: () => Date.now(), after: () => {} };
        this.memory = new Memory(options.store ?? null, log);
        const read = (key: string, what: string): string => {
            try {
                this.kept.set(key, options.store?.read(key) ?? "");
            } catch (err) {
                log(`Tessellate: ${what}: ${String(err)}`);
            }
            return this.kept.get(key) ?? "";
        };
        const { held, problem } = parseHeld(read(HELD_KEY, "saved layouts"));
        if (problem) log(`Tessellate: saved layouts: ${problem}; what can't be read is forgotten`);
        const hiders = parseHiders(read(HIDERS_KEY, "saved title bars"));
        if (hiders.problem) log(`Tessellate: saved title bars: ${hiders.problem}; what can't be read is forgotten`);
        this.hiders = hiders.hiders;
        this.driver = new Driver(workspace, {
            held,
            // A window being moved is where the pointer is, not in its slot: the driver leaves it out until it lands.
            window: (ref) => {
                const t = this.tracked.get(ref);
                return t && t.moving !== "move" ? t.window : null;
            },
            ref: (w) => (this.tracked.has(refOf(w)) ? refOf(w) : null),
            gap: this.settings.gap,
            // KWin's tiles then stop a user's edge drag at COSMIC's minimum window size (PLAN.md, Sizes).
            minimumSize: (key) => this.engine.windowSizes(key).min,
            hideTitleBars: this.settings.hideTitleBars,
            kwinHidesTitleBar: (ref) => (this.tracked.get(ref)?.parked.indexOf("maximised") ?? -1) >= 0 && !!this.options.borderlessMaximized?.(),
            hiders: this.hiders,
            app: (ref) => this.appOf(ref),
        });
        this.actions = new Actions({
            engine: this.engine,
            workspace,
            places: this.places,
            run: (cmd) => this.run(cmd),
            expectArrival: (win, ws) => this.expectArrival(win, ws),
            floatingFrames: (key) => this.floatingFrames(key),
            window: (ref) => this.tracked.get(ref)?.window ?? null,
            ref: (w) => (this.tracked.has(refOf(w)) ? refOf(w) : null),
            tileable: (ref) => {
                const t = this.tracked.get(ref);
                return !!t && this.floats(t) && (t.floated === true || this.verdict(t) === FLOATING_CLASS);
            },
            setFloated: (ref, floated) => {
                const t = this.tracked.get(ref);
                if (!t) return;
                t.floated = floated;
                t.refit = floated;
                this.place(t);
            },
            wrapDesktops: () => options.wrapDesktops?.() ?? false,
            moveCrossesScreens: () => this.settings.moveCrossesScreens,
            growDesktops: (dir) => this.settings.dynamicDesktops && this.desktopGrid.grow(dir),
            edgeOccupied: (dir) => this.desktopGrid.edgeOccupied(dir),
            swapDesktops: (a, b) => this.desktopGrid.swap(a, b),
            resizeStep: () => this.settings.keyboardResizeStep,
            keepingFocus: (f) => this.keepingFocus(f),
            osd: (message) => this.guard.run("osd", () => ui.osd.show(message)),
            moved: (key, windows) => this.indicator.moved(key, windows),
            follow: () => this.pointer.follow(),
            followScreen: () => this.pointer.screen(),
        });
        this.layer = new FloatingLayer({
            engine: this.engine,
            workspace,
            window: (ref) => this.tracked.get(ref)?.window ?? null,
            moving: (ref) => this.tracked.get(ref)?.moving === "move",
        });
        this.indicator = new MoveIndicator({
            engine: this.engine,
            workspace,
            places: this.places,
            flash: ui.destination,
            gap: () => this.settings.gap,
            window: (ref) => this.tracked.get(ref)?.window ?? null,
        });
        const warp = options.pointer;
        this.pointer = new PointerFollow({
            workspace,
            enabled: () => this.settings.pointerFollowsFocus,
            ref: (w) => (this.tracked.has(refOf(w)) ? refOf(w) : null),
            want: (ref) => this.driver.want(ref),
            placed: (ref, since) => this.placed(ref, since),
            warp: warp ? {
                centre: (done) => warp.centre(this.guard.wrap("moving the pointer", done)),
                screen: (done) => warp.screen(this.guard.wrap("moving the pointer", done)),
            } : null,
            log,
        });
        this.tabBars = new TabBarSync({
            engine: this.engine,
            workspace,
            places: this.places,
            driver: this.driver,
            bars: ui.tabBars,
            layout: (k) => this.layout(k),
            window: (ref) => this.tracked.get(ref)?.window ?? null,
            ref: (w) => (this.tracked.has(refOf(w)) ? refOf(w) : null),
            moving: (ref) => this.tracked.get(ref)?.moving === "move",
            dragged: () => (this.drag?.source.kind === "tab" ? this.drag.ref : null),
            later: (f) => this.guard.run("tab bar input", () => {
                if (this.disposed) return;
                this.queue.push(() => this.guard.run("tab bar input", f));
                this.request();
            }),
            run: (cmd) => this.run(cmd),
            dragTab: (ref, point, overBar) => this.dragTab(ref, point, overBar),
            dropTab: (ref, point, dropped) => this.dropTab(ref, point, dropped),
        });
        this.guard.run("tab bars", () => ui.tabBars.bind(this.tabBars.handlers()));
        this.guard.run("Escape", () => ui.cancelKey.bind(() => this.escape()));
        this.wire();
        this.guard.run("loading Dim Inactive", () => this.dim?.start());
        this.guard.run("adopting windows", () => this.adopt());
        this.request();
        // info, not log: a Plasma session shows only info and above.
        console.info(STARTED);
    }

    /**
     * New settings, from the settings page (Config.qml rereads kwinrc when
     * it changes): each takes effect at once. A new gap, minimum or
     * maximum window size goes on every workspace on screen now and on the
     * others when shown;
     * a new list of floating classes floats or tiles the windows it
     * concerns; the highlight frames, and loads or unloads Dim Inactive.
     * Hidden title bars go on the tiled windows of every workspace on
     * screen now, and the others when shown; shown again, on every window.
     */
    configure(settings: Settings): void {
        this.guard.run("settings", () => {
            if (this.disposed) return;
            const before = this.settings;
            this.settings = settings;
            if (settings.debug) console.info(`Tessellate debug: settings ${JSON.stringify(settings)}`);
            this.engine.setOptions(engineOptions(settings));
            this.driver.configure({ gap: settings.gap, hideTitleBars: settings.hideTitleBars });
            const relaid: (keyof Settings)[] = ["hideTitleBars", "gap", "minimumWindowWidth", "minimumWindowHeight", "maxWindowWidth", "maxWindowHeight"];
            if (relaid.some((key) => JSON.stringify(before[key]) !== JSON.stringify(settings[key]))) this.screensDirty = true;
            if (dimsInactive(before.highlight) !== dimsInactive(settings.highlight)) {
                this.dim?.stop();
                this.dim = this.dimFor(settings);
                this.dim?.start();
            }
            if (JSON.stringify(before.floatingClasses) !== JSON.stringify(settings.floatingClasses)) this.tracked.forEach((t) => this.place(t));
            if (before.dynamicDesktops !== settings.dynamicDesktops) this.desktopsDirty = true;
            this.request();
        });
    }

    /** KWin's Dim Inactive effect, not yet started, if the settings dim and main.qml gave the effects. */
    private dimFor(settings: Settings): DimInactive | null {
        return this.options.effects && dimsInactive(settings.highlight) ? new DimInactive(this.options.effects, this.guard, this.log) : null;
    }

    /**
     * The shortcuts ticket's hook: the engine has already put win on ws (a
     * moveTo), so when KWin reports it there, it needs no placement.
     */
    expectArrival(win: WinRef, ws: WorkspaceKey): void {
        this.expected.set(win, wsKey(ws));
    }

    /**
     * Runs f (an action's desktop switch), after which the window that had
     * focus still has it if it is shown on the current desktop. Showing a
     * desktop, KWin activates the first window of that desktop's focus
     * chain that it reports on the active output (KWIN-NOTES.md 88, 114): a
     * slow client still reported on the screen it left, by a configure it
     * acked late (100), is passed over for another window, which would end
     * a selection moved there (D9). Activations meanwhile aren't the
     * user's: they reach the engine only if focus ends up elsewhere.
     */
    private keepingFocus(f: () => void): void {
        const ws = this.workspace;
        const before = ws.activeWindow;
        this.focusKept = true;
        try {
            f();
            const shown = before && !before.minimized && (before.onAllDesktops || before.desktops.indexOf(ws.currentDesktop) >= 0);
            if (shown && ws.activeWindow !== before) ws.activeWindow = before;
        } finally {
            this.focusKept = false;
        }
        const now = ws.activeWindow;
        const t = now && now !== before ? this.tracked.get(refOf(now)) : undefined;
        if (t) this.queue.push({ kind: "focus", win: t.ref });
    }

    /**
     * Runs the keyboard action registered under name (shortcuts.ts; main.qml
     * calls it when KGlobalAccel triggers the shortcut), on the next tick,
     * after the commands queued before it.
     */
    trigger(name: string): void {
        this.guard.run(`shortcut ${name}`, () => {
            const shortcut = SHORTCUTS.find((s) => s.name === name);
            if (!shortcut || this.disposed) return;
            // Mid-drag (global shortcuts fire then, KWIN-NOTES.md 36), Toggle Float drops the window floating.
            if (shortcut.action.kind === "float" && this.drag) {
                this.drag.toggleFloating();
                this.request();
                return;
            }
            this.queue.push(() => this.guard.run(`shortcut ${name}`, () => {
                this.pointer.lapse();
                this.actions.run(shortcut.action);
            }));
            this.request();
        });
    }

    /**
     * Called when KWin unloads the script: disconnects everything (later
     * ticks do nothing), then puts back the user's own tile layouts, with
     * the user's windows in their tiles, the windows they had snapped
     * snapped again, and every other window Tessellate tiled back at its
     * own size; parked windows stay as they are (PLAN.md, UX principles 4
     * and 5).
     */
    dispose(): void {
        this.disposed = true;
        this.connections.disconnectAll();
        this.tracked.forEach((t) => t.connections.disconnectAll());
        this.invisible.forEach((c) => c.disconnectAll());
        this.invisible.clear();
        this.roots.forEach((r) => r.connections.disconnectAll());
        this.roots.clear();
        this.guard.run("letting go of the floating windows", () => this.layer.dispose());
        this.guard.run("restoring the user's layouts", () => this.driver.restore());
        this.guard.run("saving the user's layouts", () => this.saveKept());
        this.tracked.clear();
        this.guard.run("hiding the focus frame", () => this.ui.focus.hide());
        this.guard.run("hiding the selection", () => this.ui.selection.hide());
        this.guard.run("hiding the move indicator", () => this.indicator.hide());
        this.guard.run("unloading Dim Inactive", () => this.dim?.stop());
        this.guard.run("removing the tab bars", () => this.tabBars.dispose());
        if (this.drag) this.guard.run("hiding the outline", () => this.workspace.hideOutline());
        this.drag = null;
        if (this.escapeHeld) this.guard.run("giving Escape back", () => this.ui.cancelKey.hold(false));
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
        on(ws.windowAdded, "windowAdded", (w: Window) => {
            this.desktopsDirty = true;
            this.track(w);
            if (this.tracked.has(refOf(w))) this.opened.add(refOf(w));
        });
        on(ws.windowRemoved, "windowRemoved", (w: Window) => {
            this.desktopsDirty = true;
            this.untrack(w);
            if (this.greeters.delete(refOf(w)) && this.greeters.size === 0) this.whenUnlocked();
        });
        on(ws.windowActivated, "windowActivated", (w: Window | null) => {
            if (this.focusKept) return;
            this.pointer.activated(w);
            const t = w && this.tracked.get(refOf(w));
            this.actions.activated(t ? t.ref : null);
            // The driver giving focus to a stack's shown member, which the engine has focused: not the user's, so a selection stays.
            if (t && (!this.driver.applying || this.behind(t.ref))) this.queue.push({ kind: "focus", win: t.ref });
        });
        on(ws.currentDesktopChanged, "currentDesktopChanged", (_previous: VirtualDesktop, _current: VirtualDesktop, output: Output | null) => {
            if (!this.focusKept) this.pointer.switched(output);
            this.dirty(true, true);
        });
        on(ws.currentActivityChanged, "currentActivityChanged", () => this.dirty(true, true));
        on(ws.desktopsChanged, "desktopsChanged", () => this.dirty(false, true));
        on(ws.activitiesChanged, "activitiesChanged", () => this.dirty(false, true));
        // An output plugged in later is a new Output: its geometry is watched from then on.
        const watched = new Set<Output>();
        const watchOutputs = () => {
            for (const o of ws.screens) {
                if (watched.has(o)) continue;
                watched.add(o);
                on(o.geometryChanged, "output geometryChanged", () => this.dirty(false));
            }
        };
        on(ws.screensChanged, "screensChanged", () => {
            watchOutputs();
            this.dirty(false);
        });
        on(ws.virtualScreenGeometryChanged, "virtualScreenGeometryChanged", () => this.dirty(false));
        watchOutputs();
    }

    /** Areas to resend; with screens, every workspace on screen to apply; with places, every window's workspaces to check. */
    private dirty(screens: boolean, places = false): void {
        this.areasDirty = true;
        if (screens) this.screensDirty = true;
        if (places) {
            this.desktopsDirty = true;
            this.tracked.forEach((t) => this.place(t));
        }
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
        if (this.tracked.has(ref)) return;
        const verdict = classify(factsOf(w));
        if (verdict === INVISIBLE) this.watchInvisible(w);
        if (verdict === LOCK_SCREEN) this.greeters.add(ref);
        if (verdict.kind === "ignore") return;
        const t: Tracked = { window: w, ref, place: "", activities: [], connections: new Connections(), parked: [], moving: null, floated: null, own: null, refit: false, placing: false };
        this.noteOwnSize(t);
        this.tracked.set(ref, t);
        const on = <A extends unknown[]>(signal: { connect(f: (...a: A) => void): void; disconnect(f: (...a: A) => void): void }, context: string, f: (...a: A) => void) =>
            t.connections.connect(signal, this.guard.wrap(context, (...a: A) => {
                f(...a);
                this.request();
            }));
        on(w.closed, "closed", () => {
            this.desktopsDirty = true;
            this.untrack(w);
            this.refocusNow();
        });
        on(w.outputChanged, "outputChanged", () => this.place(t));
        on(w.desktopsChanged, "desktopsChanged", () => {
            this.desktopsDirty = true;
            this.place(t);
        });
        on(w.activitiesChanged, "activitiesChanged", () => {
            this.desktopsDirty = true;
            this.place(t);
        });
        // Either flag can float or tile it (rules.ts: a shell surface), set by its client after it maps or by the user.
        on(w.skipTaskbarChanged, "skipTaskbarChanged", () => this.place(t));
        on(w.skipSwitcherChanged, "skipSwitcherChanged", () => this.place(t));
        // A tab shows its member's caption (the tick sends it to the bar).
        on(w.captionChanged, "captionChanged", () => {});
        // What keeps floating windows above tiled ones depends on these (layers.ts).
        on(w.keepAboveChanged, "keepAboveChanged", () => {});
        on(w.keepBelowChanged, "keepBelowChanged", () => {});
        on(w.transientChanged, "transientChanged", () => {});
        on(w.maximizedChanged, "maximizedChanged", () => {});
        // Echoes of the driver's own writes come later than its writes
        // (KWIN-NOTES.md 26); the tick compares them with what it assigned.
        // A window's workspace depends on its tile too (keysOf): KWin can tile it on another output with no
        // report of a new one (its put-back when a monitor returns, KWIN-NOTES.md 163).
        on(w.tileChanged, "tileChanged", () => {
            this.suspects.add(ref);
            this.place(t);
        });
        on(w.frameGeometryChanged, "frameGeometryChanged", () => {
            this.suspects.add(ref);
            this.reframed.add(ref);
            t.placing = false;
            if (t.refit) this.refit(t);
            else this.noteOwnSize(t);
            if (this.workspace.activeWindow === w) this.showHighlights();
            // A move that KWin stalled until the client acked its untile catches up on the ack with no step
            // (KWIN-NOTES.md 185, 189): the pointer may be at rest by then, somewhere else. The new frame counts as
            // a step if the pointer has moved since it was last located, so a zone's delay starts; the driver's own
            // fits, with the pointer where it was, locate nothing again (Drag.reframed).
            if (t.moving === "move" && this.drag?.ref === ref && this.drag.source.kind === "move") this.drag.reframed();
        });
        // Parking. Maximising untiles the window at once (exitQuickTileMode), and
        // the driver's manage() would unmaximise it (KWIN-NOTES.md 80), so it
        // parks on maximizedAboutToChange, before any echo; the driver's own
        // changes (its manage() unmaximising, its minimising of stack members)
        // happen while it is applying. A dragged window that KWin maximises
        // on release (dropped at the top edge) is KWin's edge drop, which the
        // drop undoes; it parks only if it is dropped floating.
        on(w.maximizedAboutToChange, "maximizedAboutToChange", (mode: number) => {
            if (this.drag?.ref === t.ref) this.drag.maximised = mode !== 0;
            else if (!this.driver.applying) this.reason(t, "maximised", mode !== 0);
        });
        on(w.fullScreenChanged, "fullScreenChanged", () => this.reason(t, "fullscreen", w.fullScreen));
        on(w.minimizedChanged, "minimizedChanged", () => {
            if (this.driver.applying) return;
            // A member the driver hid, unminimised by KWin (an activation, which
            // selects it: the focus command follows) or anything else: never a
            // park. Its workspace is applied again, hiding it if it isn't shown.
            const hidden = this.driver.hidden(ref);
            this.driver.minimizedElsewhere(ref);
            if (hidden) {
                const ws = this.tiledOn(ref);
                if (ws) this.stale.add(wsKey(ws.key));
                return;
            }
            // The user minimised the shown member: it parks alone and the next one shows (rule 5).
            if (w.minimized) this.leaving(t);
            this.reason(t, "minimised", w.minimized);
        });
        on(w.interactiveMoveResizeStarted, "interactiveMoveResizeStarted", () => {
            t.moving = w.move ? "move" : w.resize ? "resize" : null;
            t.refit = false;
            t.placing = false;
            if (t.moving === "resize") this.driver.resizing(ref, this.workspace.cursorPos);
            if (t.moving !== "move") return;
            // Still tiled here: out of its tile now, at its tile's size, before KWin untiles it to its pre-tile
            // size on the first motion (KWIN-NOTES.md 31, 184). A floating window moves as KWin moves it.
            const ws = this.tiledOn(t.ref);
            if (ws) {
                this.drag = new Drag(this.dragHost(), t.ref, ws.key, { kind: "move" });
                this.driver.lift(w);
            }
            this.showHighlights();
        });
        on(w.interactiveMoveResizeStepped, "interactiveMoveResizeStepped", () => {
            if (this.drag?.ref === t.ref) this.drag.moved();
        });
        on(w.interactiveMoveResizeFinished, "interactiveMoveResizeFinished", () => this.moved(t));
        this.place(t);
        this.reason(t, "maximised", w.maximizeMode !== 0);
        this.reason(t, "fullscreen", w.fullScreen);
        this.reason(t, "minimised", w.minimized);
        this.driver.adopt(ref, w);
        // A title bar hidden or given back by the user is noted as its app's (Driver.titleBarChanged), and saved.
        t.connections.connect(w.decorationPolicyChanged, this.guard.wrap("decorationPolicyChanged", () => {
            if (this.driver.titleBarChanged(ref, w)) this.request();
        }));
        // KWin activates a new window before it announces it (KWIN-NOTES.md 78).
        if (this.workspace.activeWindow === w) this.queue.push({ kind: "focus", win: ref });
    }

    /**
     * An invisible window (opacity 0) is left alone until it becomes
     * visible, as an X11 app fading its window in does (KWin follows
     * _NET_WM_WINDOW_OPACITY, KWIN-NOTES.md 171): then it is tracked, as
     * a window just opened. One tracked already that drops to opacity 0
     * (fading out) stays as it is: no layout change mid-fade (place).
     */
    private watchInvisible(w: Window): void {
        const ref = refOf(w);
        if (this.invisible.has(ref)) return;
        const connections = new Connections();
        this.invisible.set(ref, connections);
        connections.connect(w.opacityChanged, this.guard.wrap("opacityChanged", () => {
            if (w.opacity === 0) return;
            this.forgetInvisible(ref);
            this.track(w);
            if (this.tracked.has(ref)) this.opened.add(ref);
            this.request();
        }));
        connections.connect(w.closed, this.guard.wrap("closed", () => this.forgetInvisible(ref)));
    }

    private forgetInvisible(ref: WinRef): void {
        this.invisible.get(ref)?.disconnectAll();
        this.invisible.delete(ref);
    }

    /** Records the window's frame size as its own while it floats untiled (not maximised or fullscreen, not tiled by Tessellate). */
    private noteOwnSize(t: Tracked): void {
        const w = t.window;
        if (w.tile || w.maximizeMode !== 0 || w.fullScreen || t.moving === "move" || this.tiledOn(t.ref)) return;
        t.own = { width: w.frameGeometry.width, height: w.frameGeometry.height };
    }

    /**
     * A window the user floated (Meta+F) gets the frame KWin keeps from
     * before it was tiled, which a move to another screen while tiled, or a
     * slow client's late acks, can leave at a tile's size (KWIN-NOTES.md 81,
     * 101). When its client has acked the frame KWin gives it as the driver
     * lets go of it, it gets its own size back, centred there and kept in
     * the work area. Called on frameGeometryChanged.
     */
    private refit(t: Tracked): void {
        const w = t.window;
        if (t.moving || !t.floated) t.refit = false;
        if (!t.refit || w.tile || this.tiledOn(t.ref)) return;
        t.refit = false;
        const own = t.own;
        const f = w.frameGeometry;
        if (!own || (own.width === f.width && own.height === f.height)) return;
        const area = this.workspace.clientArea(MAXIMIZE_AREA, w.output, this.workspace.currentDesktop);
        const width = Math.min(own.width, area.width);
        const height = Math.min(own.height, area.height);
        const x = Math.min(Math.max(Math.round(f.x + (f.width - width) / 2), area.x), area.x + area.width - width);
        const y = Math.min(Math.max(Math.round(f.y + (f.height - height) / 2), area.y), area.y + area.height - height);
        this.placeFloating(t, { x, y, width, height });
    }

    /**
     * Gives a floating window a frame: until KWin reports it (a resize waits
     * for the client's ack), the focus frame doesn't start on the window,
     * which would show it where the window was and then jump.
     */
    private placeFloating(t: Tracked, r: Rect): void {
        const f = t.window.frameGeometry;
        if (f.x === r.x && f.y === r.y && f.width === r.width && f.height === r.height) return;
        t.placing = true;
        t.window.frameGeometry = r;
    }

    /** Sends park or unpark when one of the window's reasons to be out of its tree starts or ends. */
    private reason(t: Tracked, reason: ParkReason, on: boolean): void {
        const i = t.parked.indexOf(reason);
        if (on === i >= 0) return;
        if (on) t.parked.push(reason);
        else t.parked.splice(i, 1);
        this.queue.push({ kind: on ? "park" : "unpark", win: t.ref, reason });
    }

    /**
     * The end of an interactive move or resize. A drag of a tiled window
     * lands (dropped). Any other moved window goes to the workspace it is
     * now on, as it is; one the engine has tiled meanwhile (unmaximised by
     * the move) is put back in its slot (checkSuspects). A resize of a tiled
     * window resized its tiles: read them back.
     */
    private moved(t: Tracked): void {
        const was = t.moving;
        t.moving = null;
        const drag = this.drag?.ref === t.ref ? this.drag : null;
        if (drag) {
            this.endDrag();
            this.dropped(t, drag);
            this.driver.lift(null);
        } else if (was === "move") {
            this.place(t);
            this.suspects.add(t.ref);
        } else if (was === "resize") {
            // Read back, then apply even if the engine keeps its weights: that puts the tiles' minimums back (Driver.resizing).
            for (const key of this.keysOf(t)) {
                this.edited.add(rootKey(key));
                this.stale.add(wsKey(key));
            }
        }
    }

    /**
     * A stack's tab dragged out of its bar (TabBarHandlers.dragOut, run on
     * the tick after): its first motion starts the drag, as a move of a
     * tiled window does, and each one moves it. The member stays in its
     * tile, shown or hidden as it was, until it is released.
     */
    private dragTab(ref: WinRef, point: Point, overBar: boolean): void {
        const t = this.tracked.get(ref);
        if (!t || t.moving) return;
        if (!this.drag) {
            const ws = this.tiledOn(ref);
            if (!ws) return;
            this.drag = new Drag(this.dragHost(), ref, ws.key, { kind: "tab" });
        }
        if (this.drag.ref === ref && this.drag.source.kind === "tab") this.drag.moved(point, overBar);
    }

    /**
     * Escape during a drag (CancelKey, held while one lasts): cancels it,
     * hiding the outline. A move goes on until the release, as KWin never
     * sees the key (KWIN-NOTES.md 178), and lands back in its slot then; a
     * tab's bar ends its drag, which lands it at once (dropTab).
     */
    private escape(): void {
        this.guard.run("Escape", () => {
            const drag = this.drag;
            if (this.disposed || !drag) return;
            drag.cancel();
            if (drag.source.kind === "tab") this.ui.tabBars.cancelDrag();
            // The layouts as before the drag, at once.
            this.request();
        });
    }

    /** The tab dragged out is released at point (dropped), or cancelled: it lands as a window dragged by its title bar does. */
    private dropTab(ref: WinRef, point: Point, dropped: boolean): void {
        const t = this.tracked.get(ref);
        const drag = this.drag;
        if (!t || drag?.ref !== ref || drag.source.kind !== "tab") return;
        if (dropped) drag.moved(point);
        else drag.cancel();
        this.endDrag();
        this.dropped(t, drag);
    }

    private dragHost(): DragHost {
        return {
            engine: this.engine,
            workspace: this.workspace,
            places: this.places,
            // A root the controller watches has been applied: its padding stands (the user's, if they changed it).
            padding: (key) => {
                const root = this.roots.get(rootKey(key));
                return root ? root.tile.padding : this.settings.gap;
            },
            header: DEFAULT_HEADER_HEIGHT,
            // Its size from before it was tiled, which KWin can't tell (KWIN-NOTES.md 184): a window tiled since it
            // was tracked has none, and keeps the size it has (PLAN.md decisions log, Q30).
            floatSize: () => (this.drag && this.tracked.get(this.drag.ref)?.own) ?? null,
            now: () => this.clock.now(),
            // A wait outlives no drag: a later one is just located again.
            wake: (ms) => this.clock.after(ms, this.guard.wrap("drag delay", () => {
                if (this.disposed || !this.drag) return;
                this.drag.recheck();
                this.request();
            })),
        };
    }

    /**
     * The drag is over (released, or its window gone): the workspaces its
     * preview changed get the engine's layouts again, and the tab carried
     * out of its stack, if any, is the driver's as any window is.
     */
    private endDrag(): void {
        const drag = this.drag;
        this.drag = null;
        this.workspace.hideOutline();
        drag?.end().forEach((k) => this.stale.add(k));
        this.driver.carry(null);
    }

    /**
     * The layout on screen of workspace k: the engine's, or while a drag
     * shows a preview there (live reflow), the preview's. What the driver
     * applies, and what the tab bars and the lookups of what shows read.
     */
    private layout(k: string): LayoutNode | null {
        const shown = this.drag?.layout(k);
        return shown === undefined ? this.engine.layout(k) : shown;
    }

    /** The rectangle layout(k) fills (Engine.layoutArea): the drag's preview's where it shows one. */
    private layoutArea(k: string): Rect | null {
        const drag = this.drag;
        return drag && drag.layout(k) !== undefined ? drag.area(k) : this.engine.layoutArea(k);
    }

    /**
     * A dragged window is released (PLAN.md, Mouse interaction, step 4).
     * KWin's own drop-time tiling (an edge snap, Shift) happened before
     * this signal; applying the layout undoes it (KWIN-NOTES.md 32), after
     * an Escape too, which KWin never saw (178), at a screen edge included.
     * The window goes into the zone it was dropped in, back into its slot
     * (cancel), or floats where it was dropped. A drop on another output or
     * desktop moves it there as the keyboard moves do: the engine moves it,
     * and KWin's report of it there is an expected arrival. A tab dropped
     * gets focus; dropped floating, it floats under the pointer.
     */
    private dropped(t: Tracked, drag: Drag): void {
        const outcome = drag.finish();
        const tab = drag.source.kind === "tab";
        this.stale.add(wsKey(drag.origin));
        if (outcome.kind === "drop") {
            this.queue.push({ kind: "drop", ws: outcome.key, win: t.ref, zone: outcome.zone });
            if (wsKey(outcome.key) !== wsKey(drag.origin)) this.expectArrival(t.ref, outcome.key);
            this.land(t, outcome.key);
            if (tab) this.tabDropped = { ref: t.ref, at: null };
        } else if (outcome.kind === "cancel") {
            this.land(t, drag.origin);
        } else if (tab) {
            // KWin moved nothing: the member leaves its stack floating, and goes under the pointer once
            // the driver has let go of it (over a workspace with tiling off too: it floats there).
            t.floated = true;
            this.place(t);
            this.tabDropped = { ref: t.ref, at: drag.pointer };
        } else {
            // Floating where it was dropped: the user's choice (as Toggle Float). Over a workspace with
            // tiling off it goes there as KWin left it, floating while tiling is off; if KWin still has
            // it on a tiled output (most of it still over that one), it floats there.
            const on = this.places.keysOf(t.window).some((k) => wsKey(k) === wsKey(outcome.kind === "loose" ? outcome.key : drag.origin));
            if (outcome.kind === "float" || !on) t.floated = true;
            // At its floating size, where it was dropped: the move is over, so the frame lands where written (KWIN-NOTES.md 186).
            if (t.own && !drag.maximised) this.driver.fitLifted(t.own, this.workspace.cursorPos);
            this.place(t);
            if (drag.maximised) this.reason(t, "maximised", true);
        }
    }

    /**
     * Puts the window on key's output and desktop in KWin, if it isn't
     * there: the pointer can drop it on another output while most of it is
     * still over this one. Its outputChanged or desktopsChanged then places
     * it; if it is there already, it is placed now.
     */
    private land(t: Tracked, key: WorkspaceKey): void {
        const w = t.window;
        const output = this.workspace.screens.find((o) => o.name === key.output);
        const desktop = this.workspace.desktops.find((d) => d.id === key.desktop);
        let sent = false;
        if (output && w.output !== output) {
            this.workspace.sendClientToScreen(w, output);
            sent = true;
        }
        if (desktop && (w.desktops.length !== 1 || w.desktops[0] !== desktop)) {
            w.desktops = [desktop];
            sent = true;
        }
        if (!sent) this.place(t);
    }

    private untrack(w: Window): void {
        this.forgetInvisible(refOf(w));
        const t = this.tracked.get(refOf(w));
        if (!t) return;
        if (this.drag?.ref === t.ref) {
            this.endDrag();
            this.driver.lift(null);
        }
        this.leaving(t);
        t.connections.disconnectAll();
        this.tracked.delete(t.ref);
        this.expected.delete(t.ref);
        this.actions.forget(t.ref);
        this.layer.forget(t.ref);
        this.queue.push({ kind: "remove", win: t.ref });
    }

    /**
     * The window closes or the user minimises it. If it is the shown window
     * of a stack or of monocle and had focus, the window shown there next
     * gets focus once the driver has shown it (refocus).
     */
    private leaving(t: Tracked): void {
        const active = this.workspace.activeWindow;
        if (this.activeAtTick !== t.ref && active !== t.window) return;
        const ws = this.tiledOn(t.ref);
        const slot = ws && shownSlot(this.layout(wsKey(ws.key)), t.ref);
        if (ws && slot) this.refocus.push({ ws: wsKey(ws.key), slot });
    }

    /**
     * The workspaces the window is on (Places.keysOf); a window in the tile
     * the driver gave it is on that tile's output, whatever output KWin
     * reports from its frame (Driver.tiledOutput): a stack's hidden member
     * keeping its old size at its tile's new top-left beside another
     * screen, a slow client's late acks (Tessellate chased one back and
     * forth between two screens every frame after a resume, KWIN-NOTES.md
     * 191), a window under the lock screen. It leaves the tile only by a
     * move: KWin's untile it, Tessellate's are its own.
     */
    private keysOf(t: Tracked): WorkspaceKey[] {
        const keys = this.places.keysOf(t.window);
        const output = this.driver.tiledOutput(t.ref);
        return output === null ? keys : keys.map((k) => ({ ...k, output }));
    }

    /** What the rules say of the window. Visible as far as they go: a window faded out keeps floating or tiling as it was (watchInvisible). */
    private verdict(t: Tracked): Verdict {
        return classify({ ...factsOf(t.window), opacity: 1 }, this.settings.floatingClasses);
    }

    /**
     * Whether the window floats: as the rules say, unless the user floated
     * it, or tiled one that only its floating class floats (the setting is
     * a default, PLAN.md, Floating exceptions).
     */
    private floats(t: Tracked): boolean {
        const verdict = this.verdict(t);
        if (t.floated === true) return true;
        if (t.floated === false && verdict === FLOATING_CLASS) return false;
        return verdict.kind !== "tile";
    }

    /**
     * Sends the window to its workspaces if they or its floating state
     * changed: KWin or the user moved it to another output, desktop or
     * activity. The engine moves a window when it is added on another
     * workspace of the same activity; one that left an activity is removed
     * and added again, since remove takes it out of every activity.
     */
    private place(t: Tracked): void {
        const floating = this.floats(t);
        const keys = this.keysOf(t);
        const place = JSON.stringify([keys.map(wsKey), floating]);
        // Moved to another screen by Tessellate, a window gets there in KWin
        // only as its client redraws it, configure by configure: a slow one
        // is reported on the screen it was on, or one it passed through,
        // even after it was reported where it goes, as it acks a configure
        // older than the move (KWIN-NOTES.md 93, 100). Until it has caught up
        // (it fills the tile the driver gave it), a report on that desktop
        // is KWin catching up, not the user moving it: the engine has it
        // where it goes. Dragging it, or another desktop, ends the arrival.
        const pending = this.expected.get(t.ref);
        const to = pending === undefined ? undefined : this.engine.state.workspaces.get(pending)?.key;
        if (to && t.moving !== "move" && keys.every((k) => k.desktop === to.desktop)) {
            if (keys.some((k) => wsKey(k) === pending)) {
                // There, as the engine has it already: nothing to send.
                t.place = place;
                t.activities = keys.map((k) => k.activity);
                if (this.arrived(t)) this.expected.delete(t.ref);
                return;
            }
            if (!this.arrived(t)) return;
        }
        this.expected.delete(t.ref);
        // Not while it is being dragged: it is where the pointer is, not where it will land.
        if (place === t.place || t.moving === "move") return;
        if (this.inTransit(t)) return;
        const activities = keys.map((k) => k.activity);
        if (t.activities.some((a) => activities.indexOf(a) < 0)) this.queue.push({ kind: "remove", win: t.ref });
        t.place = place;
        t.activities = activities;
        for (const ws of keys) {
            // A member the driver hid isn't minimised by the user: it may join a stack.
            const minimised = t.window.minimized && !this.driver.hidden(t.ref);
            this.queue.push({ kind: "add", ws, win: t.ref, floating, minimised, maximised: t.window.maximizeMode !== 0 });
        }
    }

    /**
     * The active window, untiled (or in its tile there), which KWin is moving to its active screen
     * (Window to Screen: sendToOutput makes the window's new screen the
     * active one, KWIN-NOTES.md 167) and the engine already has tiled there,
     * or is about to (a report of it there earlier in this turn, queued),
     * reported back on another screen: a slow client acking a configure
     * from before the move (93, 100). Taken for the user moving it, the
     * report would put it back where it came from.
     */
    private inTransit(t: Tracked): boolean {
        const w = t.window;
        const to = this.workspace.activeScreen?.name;
        // Untiled by KWin's move, or already in the tile the driver gave it there.
        if ((w.tile !== null && w.tile !== this.driver.assignedTile(t.ref)) || this.workspace.activeWindow !== w || !to || w.output?.name === to) return false;
        const tiledThere = (key: string, floating: boolean) => {
            const ws = this.engine.state.workspaces.get(key);
            return !floating && !!ws && ws.tiling && ws.key.output === to;
        };
        // On a loaded host both reports can come before a tick: the one there is still in the queue.
        return (this.engine.state.windows.get(t.ref) ?? []).some((m) => tiledThere(m.ws, m.floating))
            || this.queue.some((c) => typeof c !== "function" && c.kind === "add" && c.win === t.ref && tiledThere(wsKey(c.ws), !!c.floating));
    }

    /**
     * Whether ref shows where the pointer can follow it (pointer.ts), a
     * keyboard action having found it at `since`: not minimised nor being
     * moved; tiled on a workspace on screen, arrived where the driver put
     * it, with its tile's frame (Driver.placed), or with a frame of the
     * client's own size inside its tile (a terminal's cell grid), but, if
     * its tile changed since, only once that frame has left `since`'s: KWin
     * applies a resize only with the client's ack (KWIN-NOTES.md 113), so
     * the frame from before may be about to go; floating on one, no frame
     * Tessellate gave it (Meta+F's, a nudge's) is still on its way.
     */
    private placed(ref: WinRef, since: Where): boolean {
        const t = this.tracked.get(ref);
        if (!t || t.moving || t.window.minimized) return false;
        const tiled = this.tiledOn(ref);
        if (tiled) {
            if (!this.places.visible(tiled.key)) return false;
            if (this.driver.placed(ref)) return true;
            const want = this.driver.want(ref);
            const sameTile = !!want && !!since.want && within(want, since.want) && within(since.want, want);
            return this.arrived(t) && (sameTile || !sameFrame(t.window.frameGeometry, since.frame));
        }
        return !!this.floatingOn(ref) && !t.refit && !t.placing && !this.driver.assignedTile(ref) && this.actions.settled(ref);
    }

    /**
     * Whether a window Tessellate moved has caught up in KWin: it is in the
     * tile the driver gave it and its frame (what the client has acked)
     * lies in that tile. Clients ack configures in order, so no report from
     * before the move can come after that.
     */
    private arrived(t: Tracked): boolean {
        const tile = t.window.tile;
        return !!tile && tile === this.driver.assignedTile(t.ref) && within(t.window.frameGeometry, tile.absoluteGeometry);
    }

    // ---- The tick ---------------------------------------------------------

    /** Applies the queue on the next tick (once, however many signals come first). */
    private request(): void {
        if (this.scheduled || this.disposed) return;
        this.scheduled = true;
        this.options.callLater(() => this.guard.run("tick", () => this.timed()));
    }

    /** A tick, with its time logged (`Tessellate debug: tick <ms> ms`) when the debug setting is on. */
    private timed(): void {
        const start = this.settings.debug ? Date.now() : 0;
        this.tick();
        if (this.settings.debug) console.info(`Tessellate debug: tick ${Date.now() - start} ms`);
    }

    /**
     * One batch: work areas first, then the queued commands and what the
     * user changed in KWin's tiles, then each changed workspace on screen to
     * KWin, and the focus frame.
     */
    private tick(): void {
        this.scheduled = false;
        if (this.disposed) return;
        // Areas sent since the last tick count as this tick's (refocusNow).
        const areas = this.drain() || this.areasSent;
        this.areasSent = false;
        this.readBack();
        if (this.desktopsDirty) {
            this.desktopsDirty = false;
            this.guard.run("dynamic desktops", () => this.updateDesktops());
        }
        this.guard.run("restoring saved trees", () => this.memory.restoreTrees(this.engine, this.appOf).forEach((cmd) => this.run(cmd)));
        this.unmaximise();
        this.checkSuspects();
        if (this.screensDirty) {
            this.screensDirty = false;
            this.engine.state.workspaces.forEach((ws, k) => {
                if (this.places.visible(ws.key)) this.stale.add(k);
            });
        }
        // A stack's header tile keeps its relative height when the area
        // changes (a scale change, a panel), so its pixel height drifts
        // (KWIN-NOTES.md 43): applying the layout again writes it back.
        if (areas) {
            this.engine.state.workspaces.forEach((ws, k) => {
                if (this.places.visible(ws.key)) forEachStack(ws.root, () => this.stale.add(k));
            });
        }
        // A drag's zone and preview, before the workspaces it changes are applied (drag.ts): KWin's move
        // goes on undisturbed while the tiles are rewritten under it (KWIN-NOTES.md 175).
        if (this.drag) this.guard.run("drag", () => this.drag?.update().forEach((k) => this.stale.add(k)));
        this.driver.carry(this.drag?.carried ?? null);
        const resizing = this.resizing();
        this.stale.forEach((k) => {
            const ws = this.engine.state.workspaces.get(k);
            if (!ws) this.stale.delete(k);
            else if (this.places.visible(ws.key) && !resizing.has(k)) {
                this.stale.delete(k);
                this.guard.run(`applying ${k}`, () => this.apply(ws));
            }
        });
        // The moved window takes the size it will land at, in the same turn as the layouts it lands in.
        if (this.drag) this.guard.run("drag size", () => {
            const size = this.drag?.size();
            if (size) this.driver.fitLifted(size, this.workspace.cursorPos);
        });
        this.fit(resizing);
        this.guard.run("showing members that left their stack", () => this.driver.finish());
        this.guard.run("a tab dropped", () => this.tabLanded());
        this.focusShown();
        this.guard.run("tab bars", () => this.tabBars.update());
        this.guard.run("floating windows above tiled ones", () => this.layer.update());
        this.showHighlights();
        this.guard.run("move indicator", () => this.indicator.show());
        this.guard.run("pointer", () => this.pointer.update());
        if (this.drag) this.guard.run("drag outlines", () => this.drag?.show());
        if (this.escapeHeld !== (this.drag !== null)) {
            this.escapeHeld = this.drag !== null;
            this.guard.run("Escape", () => this.ui.cancelKey.hold(this.escapeHeld));
        }
        const active = this.workspace.activeWindow;
        this.activeAtTick = active ? refOf(active) : null;
        this.guard.run("saving state", () => this.memory.save(this.engine, this.appOf));
        this.guard.run("saving the user's layouts", () => this.saveKept());
    }

    /**
     * Removes the empty desktops at the grid's edges (with dynamicDesktops,
     * desktopgrid.ts), then forgets what Tessellate kept for each desktop
     * gone, however it went: the engine's workspaces once they hold no
     * window, the saved state and the driver's roots.
     */
    private updateDesktops(): void {
        const gone = this.desktopGrid.update(this.settings.dynamicDesktops);
        if (gone.length > 0) {
            this.memory.forgetDesktops(gone);
            this.driver.forgetDesktops(gone);
            gone.forEach((id) => this.goneDesktops.add(id));
        }
        const left = new Set<string>();
        Array.from(this.engine.state.workspaces.values()).forEach((ws) => {
            if (!this.goneDesktops.has(ws.key.desktop)) return;
            this.run({ kind: "forget", ws: ws.key });
            if (this.engine.state.workspaces.has(wsKey(ws.key))) left.add(ws.key.desktop);
        });
        this.goneDesktops.forEach((id) => {
            if (!left.has(id)) this.goneDesktops.delete(id);
        });
    }

    /**
     * Keeps the roots the driver has taken over in the state file, when they
     * changed (held.ts): before KWin saves Tessellate's tiles over the
     * user's layout, which it does two seconds after they change, at the
     * earliest (KWIN-NOTES.md 160), as the file is written within one. And
     * who hid each app's title bars last, when that changed (hiders.ts).
     */
    private saveKept(): void {
        const texts: [string, string][] = [[HELD_KEY, serialiseHeld(this.driver.heldRoots())], [HIDERS_KEY, this.hiders.serialise()]];
        for (const [key, text] of texts) {
            if (text === (this.kept.get(key) ?? "") || !this.options.store) continue;
            this.kept.set(key, text);
            this.options.store.save(key, text);
        }
    }

    /**
     * The tick's first step: work areas, then the queued commands and
     * actions, in order, into the engine. Whether the areas were sent.
     */
    private drain(): boolean {
        const areas = this.areasDirty;
        const batch = areas ? this.places.areas() : [];
        this.areasDirty = false;
        batch.forEach((cmd) => this.run(cmd));
        if (areas) this.guard.run("outputs gone and back", () => this.outputsChanged());
        // Saved flags go back on each workspace once it exists (its first setArea).
        if (areas) this.guard.run("restoring saved flags", () => this.memory.restoreFlags(this.engine, batch.map((cmd) => cmd.ws)).forEach((cmd) => this.run(cmd)));
        // Actions can queue commands (a window floated): those run in this tick too.
        for (let next = this.queue.shift(); next !== undefined; next = this.queue.shift()) {
            if (typeof next === "function") next();
            else this.run(next);
        }
        return areas;
    }

    /**
     * Outputs unplugged since the last tick (an output change sets
     * areasDirty): Memory keeps their trees, and the windows the engine had
     * on them are noted. When one comes back, those windows go back to it
     * (KWin's own placement tracking moves back only windows whose state it
     * finds as it left it, KWIN-NOTES.md 163), and their trees come back
     * with them (docs/questions.md Q20). Runs after the areas (an output
     * back has its workspaces) and before the tick's queue: the engine
     * still has the windows where they were.
     */
    private outputsChanged(): void {
        const screens = this.workspace.screens;
        const now = screens.map((o) => o.name);
        const gone = this.outputs.filter((name) => now.indexOf(name) < 0);
        this.outputs = now;
        if (gone.length > 0) this.memory.outputsGone(gone);
        for (const name of gone) {
            const refs: WinRef[] = [];
            this.engine.state.windows.forEach((memberships, ref) => {
                if (memberships.some((m) => this.engine.state.workspaces.get(m.ws)?.key.output === name)) refs.push(ref);
            });
            this.unplugged.set(name, refs);
        }
        for (const output of screens) {
            const refs = this.unplugged.get(output.name);
            if (!refs) continue;
            this.unplugged.delete(output.name);
            for (const ref of refs) this.sendBack(ref, output);
        }
    }

    /**
     * A window of an output that came back goes back to it, as an
     * expected arrival (as a move to another screen does, actions.ts
     * moveTo): the engine adds it there first, so the driver doesn't put it
     * back in the tile it is leaving, and KWin's report of it there places
     * nothing. Not one the engine has there already (KWin's own put-back
     * reaches it through place, before this or after), or one gone since;
     * one KWin has put back already is sent nowhere (sendClientToScreen
     * moves a window from its requested geometry's output, KWIN-NOTES.md 93).
     */
    private sendBack(ref: WinRef, output: Output): void {
        const t = this.tracked.get(ref);
        const w = t?.window;
        const memberships = this.engine.state.windows.get(ref) ?? [];
        const there = (m: { ws: string }) => this.engine.state.workspaces.get(m.ws)?.key.output === output.name;
        // Back already, in the engine: KWin's report of it there (its put-back, or a frame's) can come after this, or never.
        if (!t || !w || memberships.some(there)) return;
        let to: WorkspaceKey | null = null;
        for (const m of memberships) {
            const from = this.engine.state.workspaces.get(m.ws)?.key;
            if (!from) continue;
            to = { activity: from.activity, output: output.name, desktop: from.desktop };
            this.run({ kind: "add", ws: to, win: ref, floating: m.floating });
        }
        if (!to) return;
        this.expectArrival(ref, to);
        this.workspace.sendClientToScreen(w, output);
    }

    /** A window's app id (KWin's resourceClass: the Wayland app id, or X11's WM_CLASS class), or null. */
    private readonly appOf = (ref: WinRef): string | null => {
        const w = this.tracked.get(ref)?.window;
        const app = w ? String(w.resourceClass || "") : "";
        return app || null;
    };

    /** unlocked() once the screen locker has unlocked, unless it has locked again meanwhile. */
    private whenUnlocked(): void {
        const lock = this.options.screenLock;
        if (!lock) {
            this.unlocked();
            return;
        }
        lock.whenUnlocked(this.guard.wrap("unlocked", () => {
            if (this.disposed || this.greeters.size > 0) return;
            this.unlocked();
            this.request();
        }));
    }

    /**
     * The screen is unlocked: clients are drawn again. Under the lock screen
     * a client acks its configures without taking their size, and once shown
     * it stays at the size it has (KWIN-NOTES.md 168), so a window whose tile
     * changed meanwhile (a window closed, a monitor back) is left at another
     * frame, which fit() has already asked about once. Every window is
     * fitted again. The greeters can go before the unlock that shows the
     * windows again (a logind Unlock: KWIN-NOTES.md 164), so this waits for
     * the screen locker (ScreenLock).
     */
    private unlocked(): void {
        this.driver.forgetFits();
        this.tracked.forEach((t) => this.reframed.add(t.ref));
    }

    /**
     * Windows whose frame changed, tiled on a workspace on screen that is
     * applied and not being resized by the user, get their tile's frame
     * again if KWin left them at another (Driver.fit: a slow client's late
     * ack, KWIN-NOTES.md 113).
     */
    private fit(resizing: Set<string>): void {
        const reframed = this.reframed;
        this.reframed = new Set();
        reframed.forEach((ref) => {
            const t = this.tracked.get(ref);
            const ws = t && !t.moving ? this.tiledOn(ref) : null;
            const k = ws && wsKey(ws.key);
            if (ws && k && this.places.visible(ws.key) && !this.stale.has(k) && !resizing.has(k)) this.guard.run("fitting", () => this.driver.fit(ref));
        });
    }

    /**
     * The tab dropped last tick, now that the driver has applied the drop:
     * dropped floating, it goes under the pointer at its own size (centred
     * on it, its top just above, as if carried by the title bar), kept in
     * the work area there, which moves it to that output; then it gets
     * focus, as the window the user went for.
     */
    private tabLanded(): void {
        const dropped = this.tabDropped;
        this.tabDropped = null;
        const t = dropped && this.tracked.get(dropped.ref);
        if (!t) return;
        const w = t.window;
        const output = dropped.at && outputAt(this.workspace.screens, dropped.at);
        if (dropped.at && output && !this.driver.assignedTile(t.ref)) {
            const area = this.workspace.clientArea(MAXIMIZE_AREA, output, this.workspace.currentDesktop);
            const own = t.own ?? w.frameGeometry;
            const width = Math.min(own.width, area.width);
            const height = Math.min(own.height, area.height);
            const x = Math.min(Math.max(Math.round(dropped.at.x - width / 2), area.x), area.x + area.width - width);
            const y = Math.min(Math.max(Math.round(dropped.at.y - TITLE_GRAB), area.y), area.y + area.height - height);
            this.placeFloating(t, { x, y, width, height });
        }
        if (!w.minimized && this.workspace.activeWindow !== w) this.workspace.activeWindow = w;
    }

    /**
     * Activates the window each refocus slot shows now, once the driver has
     * shown it; with `hidden`, before, as KWin unminimises a window it
     * activates (KWIN-NOTES.md 162).
     */
    private focusShown(hidden = false): void {
        const refocus = this.refocus;
        this.refocus = [];
        for (const r of refocus) {
            this.guard.run("focusing the next member", () => {
                const ws = this.engine.state.workspaces.get(r.ws);
                const slot = ws && this.places.visible(ws.key) ? findSlot(this.layout(r.ws), r.slot) : null;
                const w = slot ? this.tracked.get(slot.visible)?.window : undefined;
                if (w && (hidden || !w.minimized) && this.workspace.activeWindow !== w) this.workspace.activeWindow = w;
            });
        }
    }

    /**
     * The shown member of a stack or of monocle closed with focus: the
     * member shown next gets focus now, while KWin still has the closed
     * window active. KWin gives focus to another window as the closed one
     * goes, after its `closed` (KWIN-NOTES.md 162), and can't pick a hidden
     * member: it would pick a window the close doesn't touch, which the
     * tick would then take focus back from, two configures and the focus
     * frame there and back. KWin unminimises the member as it activates
     * it, as when the user activates one; the tick shows it. The queue
     * goes into the engine first, as the tick's first step, so the engine
     * knows which member that is; not if an action waits there, which runs
     * only in a tick.
     */
    private refocusNow(): void {
        if (this.refocus.length === 0 || this.queue.some((next) => typeof next === "function")) return;
        // As the tick would: areas, then the queue. Nothing it does writes to KWin.
        if (this.drain()) this.areasSent = true;
        this.focusShown(true);
    }

    /** Runs an engine command now; whether it changed any workspace's layout. */
    private run(cmd: Command): boolean {
        let any = false;
        this.guard.run(`engine ${cmd.kind}`, () => {
            if (this.settings.debug) console.info(`Tessellate debug: ${JSON.stringify(cmd)}`);
            const changed = this.engine.apply([cmd]);
            this.memory.noted(cmd, changed);
            changed.forEach((k) => this.stale.add(k));
            any = changed.size > 0;
            if (any) this.actions.changed(changed);
            if (any) this.drag?.changed();
        });
        if (cmd.kind === "add" && this.focusArrived(cmd.win)) any = true;
        return any;
    }

    /**
     * KWin's active window, added to a workspace, is the focused window
     * there, as an activation would make it, unless the engine already has
     * it first in the focus history of each workspace it is on (so a
     * selection stays). KWin keeps a window active as it goes to another
     * desktop or screen (KWIN-NOTES.md 88, 167) and as it comes back, and
     * sends no windowActivated for a window that is active already (89).
     * Without this, the engine's focus there stays on the window focused
     * before it, and the keys act on that window. Not while an action's
     * desktop switch runs (keepingFocus), whose activations aren't the
     * user's. Whether a layout changed.
     */
    private focusArrived(ref: WinRef): boolean {
        if (this.focusKept) return false;
        const active = this.behind(ref) ? this.workspace.activeWindow : null;
        return !!active && refOf(active) === ref && this.run({ kind: "focus", win: ref });
    }

    /** Whether the engine's focus on a workspace ref is on is another window. */
    private behind(ref: WinRef): boolean {
        const { state } = this.engine;
        return (state.windows.get(ref) ?? []).some((m) => state.workspaces.get(m.ws)?.focusHistory[0] !== ref);
    }

    /**
     * Applies ws's layout, then watches its root for edits; with tiling off
     * there, gives the root back to the user (Driver.release) and stops
     * watching it. A fullscreen
     * window the driver takes out of its tile is moved back to its pre-tile
     * frame by KWin, fullscreen or not (KWIN-NOTES.md 80), so it is given
     * the fullscreen area again in the same turn, before the client sees it.
     */
    private apply(ws: EngineWorkspace): void {
        if (!ws.tiling) {
            this.driver.release(ws.key);
            const rk = rootKey(ws.key);
            this.roots.get(rk)?.connections.disconnectAll();
            this.roots.delete(rk);
            return;
        }
        // Only the windows in this root's tiles: each read of a window's property is a call into KWin.
        const fullscreen = this.driver.assignedIn(ws.key).map((ref) => this.tracked.get(ref)).filter((t): t is Tracked => !!t && t.window.fullScreen);
        this.driver.apply(ws.key, this.layout(wsKey(ws.key)), this.layoutArea(wsKey(ws.key)));
        for (const t of fullscreen) {
            const w = t.window;
            if (!this.driver.assignedTile(t.ref)) w.frameGeometry = this.workspace.clientArea(FULL_SCREEN_AREA, w.output, this.workspace.currentDesktop);
        }
        this.watch(ws.key);
    }

    /** Watches the root tile of key's output and desktop: tile changes outside the driver's writes are the user's. */
    private watch(key: WorkspaceKey): void {
        const output = this.workspace.screens.find((o) => o.name === key.output);
        const desktop = this.workspace.desktops.find((d) => d.id === key.desktop);
        if (!output || !desktop) return;
        const tile = this.workspace.rootTile(output, desktop);
        const rk = rootKey(key);
        const old = this.roots.get(rk);
        if (old?.tile === tile) return;
        old?.connections.disconnectAll();
        const connections = new Connections();
        connections.connect(tile.layoutModified, this.guard.wrap("layoutModified", () => {
            if (this.driver.applying) return;
            this.edited.add(rk);
            this.request();
        }));
        this.roots.set(rk, { tile, connections });
    }

    /**
     * Sizes the user changed in KWin's tiles (an edge drag, the Meta+T
     * editor) go to the engine as `resized`; if they changed the tiles' shape
     * instead, the workspace is applied again and the driver rebuilds it.
     * Not during an edge drag: once, when it ends.
     */
    private readBack(): void {
        if ([...this.tracked.values()].some((t) => t.moving === "resize")) return;
        this.edited.forEach((rk) => {
            const [output, desktop] = JSON.parse(rk) as [string, string];
            const key = { activity: this.places.currentActivity(), output, desktop };
            const cmd = this.driver.readBack(key);
            if (cmd) this.run(cmd);
            else if (this.engine.state.workspaces.has(wsKey(key))) this.stale.add(wsKey(key));
        });
        this.edited.clear();
    }

    /**
     * A window whose tile isn't the one the driver gave it was moved out by
     * KWin or the user (a drop, a quick tile): unless it is parked, floating
     * or still being dragged, its workspace is applied again, which puts it
     * back. Echoes of the driver's own writes match and change nothing.
     * One that isn't tiled (floating, parked) that KWin put in one of the
     * driver's tiles (a Shift drop, into a spacer too) has the workspace
     * of that tile applied again, which takes it out (Driver.holder).
     */
    private checkSuspects(): void {
        this.suspects.forEach((ref) => {
            const t = this.tracked.get(ref);
            // An arrival is over once the window has caught up (place), also when no output change says so.
            if (t && this.expected.has(ref) && this.arrived(t)) this.place(t);
            const ws = t && !t.moving ? this.tiledOn(ref) : null;
            if (t && !t.moving && !ws) {
                const tile = t.window.tile;
                const holder = tile && tile !== this.driver.assignedTile(ref) ? this.driver.holder(tile) : null;
                if (holder && this.places.visible(holder)) this.stale.add(wsKey(holder));
                return;
            }
            if (!t || !ws || !this.places.visible(ws.key) || t.window.tile === this.driver.assignedTile(ref)) return;
            // The active window untiled by KWin, not into another tile, KWin's active screen another one:
            // Window to Screen (sendToOutput makes the window's new screen the active one, KWIN-NOTES.md
            // 167). The window gets there only as its client acks, the frame it leaves its tile with first
            // (93, 100); putting it back meanwhile would undo the move. Its arrival places it (place).
            const w = t.window;
            if (w.tile === null && this.workspace.activeWindow === w && this.workspace.activeScreen?.name !== w.output?.name) return;
            this.stale.add(wsKey(ws.key));
        });
        this.suspects.clear();
    }

    /** COSMIC: a new tiled window unmaximises every maximised window on its workspace (rules doc §1 rule 2). */
    private unmaximise(): void {
        this.opened.forEach((ref) => {
            const ws = this.tiledOn(ref);
            if (!ws) return;
            this.tracked.forEach((t) => {
                if (t.ref !== ref && t.parked.indexOf("maximised") >= 0 && ws.parked.has(t.ref)) t.window.setMaximize(false, false);
            });
        });
        this.opened.clear();
    }

    /** wsKeys of workspaces with a window being resized: applying one would fight the drag. */
    private resizing(): Set<string> {
        const out = new Set<string>();
        this.tracked.forEach((t) => {
            if (t.moving === "resize") this.engine.state.windows.get(t.ref)?.forEach((m) => out.add(m.ws));
        });
        return out;
    }

    /** The workspace of the current activity where ref is tiled (in the tree, not floating or parked, tiling on); null if none. */
    private tiledOn(ref: WinRef): EngineWorkspace | null {
        for (const m of this.engine.state.windows.get(ref) ?? []) {
            const ws = this.engine.state.workspaces.get(m.ws);
            if (ws && ws.tiling && !m.floating && !ws.parked.has(ref) && ws.key.activity === this.places.currentActivity()) return ws;
        }
        return null;
    }

    /** A workspace on screen with tiling on where ref floats (not parked); null if none. */
    private floatingOn(ref: WinRef): EngineWorkspace | null {
        for (const m of this.engine.state.windows.get(ref) ?? []) {
            const ws = this.engine.state.workspaces.get(m.ws);
            if (ws && ws.tiling && m.floating && !ws.parked.has(ref) && this.places.visible(ws.key)) return ws;
        }
        return null;
    }

    /** The frames of the floating windows on key's workspace that show, topmost first (ActionHost.floatingFrames). */
    private floatingFrames(key: WorkspaceKey): Map<WinRef, Rect> {
        const ws = this.engine.state.workspaces.get(wsKey(key));
        const out = new Map<WinRef, Rect>();
        const order = this.workspace.stackingOrder;
        for (let i = order.length - 1; ws && i >= 0; i--) {
            const w = order[i] as Window;
            const t = this.tracked.get(refOf(w));
            const f = w.frameGeometry;
            if (t && ws.floating.has(t.ref) && !w.minimized && inFloatingLayer(w)) out.set(t.ref, { x: f.x, y: f.y, width: f.width, height: f.height });
        }
        return out;
    }

    /** w's frame, with the tab bar on it if it is the member a stack shows. */
    private withBar(w: Window): Rect {
        const bar = this.tabBars.barOver(w);
        return bar ? union(bar, w.frameGeometry) : w.frameGeometry;
    }

    /**
     * The selection highlight goes around the selected node's windows (the
     * bounding box of their frames, which KWin has put in the node's
     * tiles) while there is a selection on a workspace on screen, not in
     * monocle; the focus frame is hidden meanwhile. Otherwise the focus
     * frame goes around the active window when the highlight setting draws
     * it and the window isn't fullscreen, as focusRect says: tiled, or
     * floating where tiling is on (PLAN.md, Visual integration). The
     * selection highlight shows whatever the setting: it is how a
     * selection is shown. Each is kept above the windows it highlights (src/ui).
     * A stack's member shown is highlighted with its tab bar, as one block.
     */
    private showHighlights(): void {
        this.guard.run("selection highlight", () => {
            const sel = this.engine.state.selection;
            const ws = sel && this.engine.state.workspaces.get(sel.ws);
            const view = sel && ws && !ws.monocle && this.places.visible(ws.key) ? this.engine.selection(sel.ws) : null;
            const windows = (view?.windows ?? []).map((ref) => this.tracked.get(ref)?.window).filter((w): w is Window => !!w && !w.minimized);
            const desktop = ws && this.workspace.desktops.find((d) => d.id === ws.key.desktop);
            const rect = windows.map((w) => this.withBar(w)).reduce<Rect | null>((a, r) => (a ? union(a, r) : r), null);
            if (rect && desktop) {
                this.ui.selection.show(rect, [desktop], windows);
                this.highlighted = true;
            } else if (this.highlighted) {
                this.ui.selection.hide();
                this.highlighted = false;
            }
        });
        this.guard.run("focus frame", () => {
            const w = this.workspace.activeWindow;
            const t = w ? this.tracked.get(refOf(w)) : undefined;
            const rect = t && showsBorder(this.settings.highlight) && !this.highlighted && !t.window.fullScreen ? this.focusRect(t) : null;
            if (w && rect) {
                this.ui.focus.show(rect, w.desktops, [w]);
                this.framed = w;
            } else if (this.framed) {
                this.ui.focus.hide();
                this.framed = null;
            }
        });
    }

    /**
     * Where the focus frame goes round t's window, the active one, if it
     * goes round it at all. Tiled: round it (and its tab bar) once it is in
     * its tile, not where it opened or was dropped (KWIN-NOTES.md 69, 144),
     * in monocle too (with several screens, it shows which one has focus),
     * but not while it is dragged. Floating on a workspace on screen with
     * tiling on (in the floating layer only, layers.ts): round its frame,
     * wherever it is, monocle or not, but not while the user
     * drags or resizes it, nor maximised, as the band would fall outside the
     * work area; not until a frame Tessellate gave it has reached KWin (a
     * window floated by Meta+F, a tab dropped floating), unless it is
     * framed already and so follows it there.
     */
    private focusRect(t: Tracked): Rect | null {
        const w = t.window;
        const tiled = this.tiledOn(t.ref);
        if (tiled) {
            const placed = this.framed === w || (!!w.tile && within(w.frameGeometry, w.tile.absoluteGeometry));
            return t.moving !== "move" && placed ? this.withBar(w) : null;
        }
        if (!this.floatingOn(t.ref) || !inFloatingLayer(w) || t.moving || w.maximizeMode !== 0 || w.minimized) return null;
        const placing = t.refit || t.placing || !!this.driver.assignedTile(t.ref);
        return this.framed === w || !placing ? w.frameGeometry : null;
    }
}

type Slot = Extract<LayoutNode, { kind: "slot" }>;

/**
 * The engine's options from the settings. The maximum window size is in
 * tile px, with KWin's padding (the gap) inside each tile, so the gap is
 * added to a px setting for frames of about its size (PLAN.md, Maximum
 * window size); 0 stays 0, no limit. A percentage is a tile's share of the
 * work area already, gap included, so it goes as it is; so does the
 * minimum, which is a tile's extent in either unit.
 */
function engineOptions(s: Settings): Partial<EngineOptions> {
    const tile = (frame: Extent): Extent => (typeof frame !== "number" ? frame : frame === 0 ? 0 : frame + s.gap);
    return {
        joinActiveStack: s.joinActiveStack,
        minWindowSize: { width: s.minimumWindowWidth, height: s.minimumWindowHeight },
        maxWindowSize: { width: tile(s.maxWindowWidth), height: tile(s.maxWindowHeight) },
    };
}

/** The slot in layout with that id, if any. */
function findSlot(layout: LayoutNode | null, id: NodeId): Slot | null {
    if (!layout) return null;
    if (layout.kind === "slot") return layout.id === id ? layout : null;
    for (const c of layout.children) {
        const found = findSlot(c, id);
        if (found) return found;
    }
    return null;
}

/** The id of the slot in layout that shows win among other windows (a stack, monocle); null if none. */
function shownSlot(layout: LayoutNode | null, win: WinRef): NodeId | null {
    if (!layout) return null;
    if (layout.kind === "slot") return layout.visible === win && layout.windows.length > 1 ? layout.id : null;
    for (const c of layout.children) {
        const found = shownSlot(c, win);
        if (found) return found;
    }
    return null;
}

/** Whether inner lies in outer, give or take a pixel of rounding (KWIN-NOTES.md 43). */
function within(inner: Rect, outer: Rect): boolean {
    return inner.x >= outer.x - 1 && inner.y >= outer.y - 1 && inner.x + inner.width <= outer.x + outer.width + 1 && inner.y + inner.height <= outer.y + outer.height + 1;
}

/** The same frame, exactly: KWin reports a frame again unchanged until the client takes another. */
function sameFrame(a: Rect, b: Rect): boolean {
    return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

/** The smallest rectangle holding a and b. */
function union(a: Rect, b: Rect): Rect {
    const x = Math.min(a.x, b.x);
    const y = Math.min(a.y, b.y);
    return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
}

/** The driver's key for a root tile: output and desktop (activities share roots, KWIN-NOTES.md 27). */
function rootKey(key: WorkspaceKey): string {
    return JSON.stringify([key.output, key.desktop]);
}

/** A window's WinRef: its internal id, a QUuid, as a string. */
function refOf(w: Window): WinRef {
    return String(w.internalId);
}

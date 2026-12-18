// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The probe is a tiny KWin script (test/fixtures/probe-script) that reports
// KWin's view of the world - outputs, desktops, windows, tile trees - as one
// JSON line on stderr whenever something changes, and on request. It is the
// ground truth for integration tests: assertions are about what KWin did,
// not about what our code believes.
//
// A KWin script can't host a D-Bus service, so stderr is the return channel
// and global shortcuts (invoked over D-Bus) are the request channel. Command
// arguments go through an INI file the probe reads with QSettings when its
// "Run" shortcut fires ("Commands" in the probe says why). test/hw-check
// drives the probe the same way from Python (probe.py).

import { renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { KWinSession } from "./session.js";

export interface Rect { x: number; y: number; width: number; height: number; }

export interface ProbeTile {
    /**
     * Layout direction: h = children side by side, v = stacked, f = floating.
     * Leaves have one too: split() sets it on the tile it splits.
     */
    dir: "h" | "v" | "f";
    rel: Rect;
    abs: Rect;
    padding: number;
    /** Minimum size, relative to the output. Children copy it from their parent when created. */
    min: { width: number; height: number };
    /** Ids of windows KWin has assigned to this tile. */
    windows: string[];
    children: ProbeTile[];
}

export interface ProbeWindow {
    id: string;
    caption: string;
    resourceClass: string;
    normal: boolean;
    dialog: boolean;
    transient: boolean;
    managed: boolean;
    minimized: boolean;
    fullScreen: boolean;
    /** KWin::MaximizeMode: 0 none, 1 vertical, 2 horizontal, 3 both. */
    maximizeMode: number;
    output: string | null;
    desktops: string[];
    activities: string[];
    frame: Rect;
    /** Where the client's buffer is: bigger than the frame when it draws its own shadows (client-side decorations). */
    buffer: Rect;
    /** The client area: the frame less the title bar and borders KWin draws, the frame itself for a window that draws its own. */
    client: Rect;
    /** Window.noBorder: KWin draws no decoration for it (decoration policy None). */
    noBorder: boolean;
    tiled: boolean;
    /** Window.tile as a child-index path from its root tile; null if untiled. */
    tile: number[] | null;
    /** The relative geometry of the quick tile (KWin's edge or corner snap) Window.tile is; null if it is none. */
    quickTile: Rect | null;
    keepAbove: boolean;
    /** KWin::Layer: Normal 2, Overlay 9 (src/effect/globals.h). */
    layer: number;
    // Spike S3 (hiding stack members).
    opacity: number;
    skipTaskbar: boolean;
    skipSwitcher: boolean;
    skipPager: boolean;
}

export interface ProbeState {
    seq: number;
    reason: string;
    screens: { name: string; geometry: Rect; scale: number }[];
    activeScreen: string | null;
    currentDesktop: string | null;
    /** In order: Plasma's desktop grid fills its rows with them, row by row. */
    desktops: { id: string; name: string }[];
    /** Plasma's desktop grid (workspace.desktopGridSize). */
    desktopGrid: { columns: number; rows: number };
    currentActivity: string;
    activities: string[];
    activeWindow: string | null;
    /** Pointer position, global logical coordinates (watched: a report follows each move, debounced as the others are). */
    cursor: { x: number; y: number };
    windows: ProbeWindow[];
    /** Window ids, bottom to top. */
    stackingOrder: string[];
    /** Root tile of the current desktop, per output name. */
    tiles: Record<string, ProbeTile | null>;
    /** Signal counts since the last clearEvents, keyed "sync:<signal>" or "async:<signal>". */
    events: Record<string, number>;
    /** interactiveMoveResize* signals since the last clearEvents (at most 40), oldest first. */
    moves: ProbeMove[];
    /** Hiding-related signals since the last clearEvents (at most 40), oldest first (spike S3). */
    hiding: ProbeHidingEvent[];
    /** Each frame of the windows watchFrames watches, as KWin added, moved and removed them (at most 200), oldest first. */
    frames: { sig: "added" | "geometry" | "removed"; caption: string; frame: Rect }[];
    /** Frame of KWin's outline (an internal window) while it is shown. */
    outline: Rect | null;
    /** Overlays the probe created (createOverlay), by id. */
    overlays: Record<string, ProbeOverlay>;
    /** Pointer events that reached an overlay (at most 40), oldest first. */
    overlayInput: ProbeOverlayInput[];
    /** Only on reason "result": the outcome of a command. */
    result?: { id: number; ok: true; value: unknown } | { id: number | null; ok: false; error: string };
}

/** A tile path, or "quick" for a quick tile (screen-edge snap), which is outside the custom-tile tree. */
export type TileRefPath = number[] | "quick";

/** One interactiveMoveResize* signal, as its handler saw it (spike S2). */
export interface ProbeMove {
    /** Running count over the session. */
    n: number;
    /**
     * "drop" is logged after a setMoveHooks manage has run, "reflow" after its reflow batch has run (with
     * `results`), "hook" after a batch of its `run` has run (with `hook` and `results`), "escape" when the
     * setEscapeShortcut shortcut fires during a move.
     */
    ev: "start" | "step" | "finish" | "drop" | "reflow" | "hook" | "escape";
    /** Only on "hook": the event whose batch ran. */
    hook?: MoveHookEvent;
    id: string;
    move: boolean;
    resize: boolean;
    /** workspace.cursorPos. */
    cursor: { x: number; y: number };
    frame: Rect;
    /** window.tile. */
    tile: TileRefPath | null;
    /** RootTile.pick(cursorPos) on the output under the cursor. */
    pick: TileRefPath | null;
    /** The window's frameGeometryAboutToChange signals since its previous entry (KWin calls moveResize: spike S10). */
    about: number;
    /** Only on "reflow" and "hook": each command's outcome. */
    results?: ({ ok: true; value: unknown } | { ok: false; error: string })[];
}

/**
 * The events setMoveHooks' `run` acts on: the move's start, step and finish signals, and "untile", the moved
 * window's requestedTileChanged to no tile (KWin's untile on the first motion, KWIN-NOTES.md 31).
 */
export type MoveHookEvent = "start" | "untile" | "step" | "finish";

/** A probe command, as setMoveHooks' reflow batches hold them. */
export type ProbeCommand = { [A in keyof ProbeActions]: { action: A; args: ProbeActions[A] } }[keyof ProbeActions];

/**
 * One signal as its handler saw it (spikes S3, S7); "shown" is logged after the stack hooks showed a member,
 * "switcherOn"/"switcherOff" when the S7 effect's bridge reports a switcher or full-screen effect.
 */
export interface ProbeHidingEvent {
    n: number;
    sig: "windowActivated" | "stackingOrderChanged" | "opacityChanged" | "minimizedChanged" | "activeChanged"
        | "skipSwitcherChanged" | "skipTaskbarChanged" | "shown" | "windowAdded" | "windowRemoved" | "switcherOn" | "switcherOff";
    /** The window the signal is about. */
    caption: string | null;
    /** workspace.activeWindow's caption when the handler ran. */
    active: string | null;
    minimized: boolean | null;
    opacity: number | null;
}

/**
 * How hidden stack members are hidden: A (opacity 0), B (minimise), C (A plus skip flags), D ("raise": not at
 * all, only kept below the visible member), E ("paint": D, hidden at paint level by the S7 effect) or A'
 * ("lift": A, with opacity 1 while the S7 effect reports a switcher or full-screen effect).
 */
export type HideMode = "opacity" | "minimize" | "skip" | "raise" | "paint" | "lift";

export type When = "now" | "later";

// ---- Overlays (spike S4) ----

/** An internal QML window created by the probe; its KWin caption is OVERLAY_PREFIX + id. */
export interface ProbeOverlay {
    /** QWindow geometry: global logical coordinates. */
    rect: Rect;
    /** QWindow.active: whether Qt thinks it has keyboard focus. */
    active: boolean;
    /** Screen.devicePixelRatio of the window. */
    dpr: number;
    /** KWin's Window for it (null until mapped). Frame and stacking are in `windows` and `stackingOrder`. */
    kwin: {
        id: string;
        /** KWin::Layer: Normal 2, Overlay 9 (src/effect/globals.h). */
        layer: number;
        normal: boolean;
        special: boolean;
        popup: boolean;
        outline: boolean;
        wantsInput: boolean;
        skipSwitcher: boolean;
        skipTaskbar: boolean;
        onAllDesktops: boolean;
    } | null;
    /** Only for a bridge overlay (spike S7): its shared properties with test/fixtures/s7-effect. */
    bridge: { attached: boolean; switcherActive: boolean; paintHidden: string[] } | null;
    /** Id of the window it follows (createOverlay's `follow`), until that window closes; else null. */
    follows: string | null;
}

export interface ProbeOverlayInput {
    /** Running count over the session. */
    n: number;
    id: string;
    ev: "press" | "release" | "wheel";
    /** Qt.MouseButton value: left 1, right 2, middle 4; 0 for wheel. */
    button: number;
    /** Position inside the overlay, logical pixels. */
    x: number;
    y: number;
    /** Wheel angleDelta.y (120 per notch); 0 otherwise. */
    angle: number;
}

export const OVERLAY_PREFIX = "tessellate-overlay-";

/** Names of Qt.WindowType flags, OR'ed onto Qt.Window. */
export type OverlayFlag = "FramelessWindowHint" | "WindowTransparentForInput" | "BypassWindowManagerHint"
    | "WindowDoesNotAcceptFocus" | "ToolTip" | "Popup" | "Tool" | "WindowStaysOnTopHint";

/**
 * Keeps an overlay on a window's top edge, as the driver keeps a tab bar (PLAN.md, Tab-bar window): its
 * top `height` px, `offset` px lower (default 0), moved on every frame geometry or output change.
 */
export interface OverlayFollow { caption: string; height: number; offset?: number; }

export interface OverlayActions {
    /**
     * At `rect`, or following a window (caption or id): give one of the two. `bridge`: the overlay is the
     * S7 effect's bridge (tessellateBridge). `tabs`: accessible tabs (a PageTabList of PageTabs, the first
     * selected), as a screen reader would see a tab bar. Or `qml`: an instance of that component (a file
     * path) with properties `props`, which owns its window, such as Tessellate's FocusFrame.qml; its title
     * is set to OVERLAY_PREFIX + id. Drive it with showFrame, flashFrame and hideFrame.
     */
    createOverlay: { id: string; flags?: OverlayFlag[]; normalLayer?: boolean; bridge?: boolean; tabs?: string[] }
        & ({ rect: Rect; follow?: never } | { follow: OverlayFollow; rect?: never } | { qml: string; props?: Record<string, unknown> });
    /** Also stops it following its window. */
    moveOverlay: { id: string; rect: Rect };
    destroyOverlay: { id: string };
    /** A `qml` overlay's show(rect, desktops, above): desktops by id ([] = all), `above` windows by caption. */
    showFrame: { id: string; rect: Rect; desktops?: string[]; above?: string[] };
    hideFrame: { id: string };
    /** Its flash(rect, desktops, above), as showFrame: shown for a moment, then faded out (the move indicator). */
    flashFrame: { id: string; rect: Rect; desktops?: string[]; above?: string[] };
    /** workspace.constrain(below, above): keep `above` stacked over `below` (windows by caption). */
    constrain: { below: string; above: string };
    unconstrain: { below: string; above: string };
    setFrame: { caption: string; rect: Rect };
    /** Set the bridge overlay's paintHidden to these windows (by caption). */
    setPaintHidden: { captions: string[] };
    /** Instantiate a QML snippet (a QtObject with a `value` property) inside KWin; returns String(value). */
    evalQml: { qml: string };
}

/** Addresses a tile: child-index path from the root of (output, desktop); defaults are the active ones. */
export interface TileRef { output?: string; desktop?: string; at?: number[]; }
export type Dir = "h" | "v" | "f";

/** Probe commands and their arguments; keep in sync with `actions` in main.qml. */
export interface ProbeActions extends OverlayActions {
    tree: { output?: string; desktop?: string };
    split: TileRef & { dir: Dir };
    remove: TileRef;
    reset: { output?: string; desktop?: string };
    setGeometry: TileRef & { rel: Rect };
    resizeByPixels: TileRef & { delta: number; edge: "left" | "top" | "right" | "bottom" };
    setDirection: TileRef & { dir: Dir };
    setPadding: TileRef & { padding: number };
    setMinimumSize: TileRef & { width: number; height: number };
    manage: TileRef & { caption: string };
    unmanage: TileRef & { caption: string };
    /** Unmanages each window of the tile in a forEach over Tile.windows, or over a copy of it; returns the captions visited (KWIN-NOTES.md 153). */
    unmanageEach: TileRef & { copy: boolean };
    activate: { caption: string };
    raise: { caption: string };
    /** workspace.sendClientToScreen: Window to Screen, as Plasma does it. */
    sendToScreen: { caption: string; screen: string };
    /** Returns the new desktop's id. Default position: the end. */
    createDesktop: { position?: number; name: string };
    removeDesktop: { desktop: string };
    /** workspace.desktopGridHeight: the desktop grid's rows. */
    setDesktopRows: { rows: number };
    setDesktop: { desktop: string };
    /** workspace.setCurrentDesktopForScreen: with per-output desktops, that screen's only. */
    setDesktopForScreen: { desktop: string; screen: string };
    /** Put a window on these desktops (ids) only; [] = all desktops. */
    setWindowDesktops: { caption: string; desktops: string[] };
    setActivity: { activity: string };
    clearEvents: Record<never, never>;
    /** Log each frame of the windows whose caption starts with prefix ("": stop) in `frames`, from now on. */
    watchFrames: { prefix: string };
    hideOutline: Record<never, never>;
    /** What the interactiveMoveResize* handlers do: replaces the previous hooks; {} for none. */
    setMoveHooks: {
        /** On each step, show the outline of the tile under the cursor. */
        outline?: When;
        /** On finish, manage the window into the tile under the cursor or the one it started in. */
        manage?: { target: "pick" | "origin"; when: When };
        /**
         * On the tick after each step, run the next batch of commands (a live reflow's tile writes, spike S10),
         * then show the outline if `outline` is set (on that tick, whatever its When).
         */
        reflow?: ProbeCommand[][];
        /** On each such event of the moved window, run the next batch of commands, in the handler or on the next tick (spike S11). */
        run?: Partial<Record<MoveHookEvent, { when?: When; batches: ProbeCommand[][] }>>;
    };
    /**
     * Gives the window this size, placed so the pointer is at the same fraction of its frame as now ("fraction", the
     * default), at the same offset from its top-left kept 20 px inside the new size ("pixels"), or at {fx, fy}.
     * Returns the frame written.
     */
    resizeMoved: { caption: string; width: number; height: number; keep?: "fraction" | "pixels" | { fx: number; fy: number } };
    /** While active, a session shortcut on Escape that logs an "escape" move entry (as the tab drag-out's, KWIN-NOTES.md 117). */
    setEscapeShortcut: { active: boolean };
    // Hiding stack members (spike S3).
    setMinimized: { caption: string; minimized: boolean };
    /** Window.setMaximize(vertical, horizontal). */
    setMaximize: { caption: string; vertical: boolean; horizontal: boolean };
    setSkip: { caption: string; skip: { skipTaskbar?: boolean; skipSwitcher?: boolean; skipPager?: boolean } };
    /** Act like the controller: when a member (caption or window id) is activated, show it and hide the others; {} for none. */
    setStackHooks: { members?: string[]; mode?: HideMode };
    /** Show a member as the hooks do when it is activated. */
    showMember: { caption: string };
    // Queries for drivers that can't read the reports (test/hw-check); `caption` may also be a window id.
    window: { caption: string };
    /** Unmanage the window from its tile, if it has one. */
    untile: { caption: string };
    currentDesktop: Record<never, never>;
    /** Ids of all desktops, in order. */
    desktops: Record<never, never>;
    /** Ids of the normal windows on `desktop` only. */
    desktopWindows: { desktop: string };
    screens: Record<never, never>;
    /** Name of the active output (it follows the pointer by default), or null. */
    activeScreen: Record<never, never>;
    overlayInput: Record<never, never>;
    /** {id, caption, keepAbove, onAllDesktops} of the active window, or null. */
    activeWindow: Record<never, never>;
    /** Assign window properties, e.g. {keepAbove: true}. */
    setProps: { caption: string; props: Record<string, unknown> };
}

export const PROBE_MARKER = "TESSELLATE_PROBE ";

/** Action names registered by the probe; keep in sync with main.qml. */
export const PROBE_SHORTCUTS = {
    dump: "TessellateProbe Dump",
    run: "TessellateProbe Run",
    /** Bound to Meta+Ctrl+Alt+K; reports with reason "keyCheck". */
    keyCheck: "TessellateProbe Key Check",
} as const;

/** Where the probe reads its pending command, inside the session's XDG_RUNTIME_DIR. */
export const PROBE_COMMAND_FILE = "tessellate-probe-command.ini";
/** Where the probe also writes each command's result (the "result" of a ProbeState), as JSON under key "result". */
export const PROBE_RESULT_FILE = "tessellate-probe-result.ini";

/**
 * The command file's text: QSettings INI with the command's JSON as one
 * quoted value. QSettings re-reads a file only when its size or millisecond
 * mtime changed, so if the text is as long as the previous one
 * (`previousLength`, in bytes) it gets one more newline.
 */
export function probeCommandFile(command: { id: number; action: string; args: object }, previousLength = -1): string {
    const quoted = JSON.stringify(command).replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    const text = `[General]\ncommand="${quoted}"\n`;
    return Buffer.byteLength(text) === previousLength ? text + "\n" : text;
}

export const PROBE_MAIN_QML = fileURLToPath(new URL("../fixtures/probe-script/contents/ui/main.qml", import.meta.url));

export function parseProbeLine(line: string): ProbeState | null {
    const i = line.indexOf(PROBE_MARKER);
    if (i < 0) return null;
    try {
        return JSON.parse(line.slice(i + PROBE_MARKER.length)) as ProbeState;
    } catch {
        return null;
    }
}

export interface WaitOptions {
    timeoutMs?: number;
    description?: string;
    /**
     * A mark() taken before the action whose report is awaited. States pushed
     * since then are checked too, oldest first, not only the latest and later
     * ones: a report such as "keyCheck" can arrive while the action is still
     * being acked and at once be followed by another (a debounced one), so by
     * the time the wait starts it is no longer the latest.
     */
    since?: number;
    /** Cancels the wait: it rejects with the signal's reason and stops its timer. */
    signal?: AbortSignal;
}

type Waiter = { pred: (s: ProbeState) => boolean; settle: (s: ProbeState) => void; error?: unknown };

/**
 * Whether `state` satisfies the waiter's predicate. A predicate that throws
 * (say, on a window that hasn't mapped yet) doesn't match; its error is kept
 * for the timeout message.
 */
function matches(waiter: Waiter, state: ProbeState): boolean {
    try {
        return waiter.pred(state);
    } catch (err) {
        waiter.error = err;
        return false;
    }
}

/** Ordered stream of probe states with predicate-based waiting. */
export class StateStream {
    private readonly states: ProbeState[] = [];
    private readonly waiters = new Set<Waiter>();
    /** States pushed so far, including those trimmed from `states`. */
    private pushed = 0;

    push(state: ProbeState): void {
        this.states.push(state);
        this.pushed += 1;
        if (this.states.length > 1_000) this.states.splice(0, 500);
        for (const w of [...this.waiters]) {
            if (matches(w, state)) w.settle(state);
        }
    }

    latest(): ProbeState | undefined {
        return this.states.at(-1);
    }

    /** A position in the stream, for waitFor's `since`. */
    mark(): number {
        return this.pushed;
    }

    /**
     * Resolve with the first state that satisfies `pred`: one pushed since
     * `opts.since`, else the latest one, else a future one. On timeout the
     * error includes the last state seen, which is usually enough to see
     * what went wrong.
     */
    waitFor(pred: (s: ProbeState) => boolean, opts: WaitOptions = {}): Promise<ProbeState> {
        const waiter: Waiter = { pred, settle: () => {} };
        const first = this.pushed - this.states.length;
        if (opts.since !== undefined && opts.since < first) {
            return Promise.reject(new Error(`waitFor: mark ${opts.since} is older than the ${this.states.length} states kept`));
        }
        const seen = opts.since === undefined ? this.states.slice(-1) : this.states.slice(opts.since - first);
        const found = seen.find((s) => matches(waiter, s));
        if (found) return Promise.resolve(found);
        const { signal } = opts;
        if (signal?.aborted) return Promise.reject(signal.reason as Error);
        const timeoutMs = opts.timeoutMs ?? 10_000;
        return new Promise((resolve, reject) => {
            const done = () => {
                clearTimeout(timer);
                this.waiters.delete(waiter);
                signal?.removeEventListener("abort", abort);
            };
            const abort = () => { done(); reject(signal!.reason as Error); };
            waiter.settle = (s) => { done(); resolve(s); };
            const timer = setTimeout(() => {
                done();
                const last = this.latest();
                const error = waiter.error === undefined ? "" : `\nLast predicate error: ${String(waiter.error)}`;
                reject(new Error(
                    `Timed out after ${timeoutMs} ms waiting for ${opts.description ?? "probe state"}.${error}\n` +
                    `Last state: ${last ? `${summarize(last)}\n${JSON.stringify(last).slice(0, 4_000)}` : "(none)"}`,
                ));
            }, timeoutMs);
            signal?.addEventListener("abort", abort, { once: true });
            this.waiters.add(waiter);
        });
    }
}

export class Probe {
    private commandId = 0;
    /** Commands share one file, so they run one at a time. */
    private commands: Promise<unknown> = Promise.resolve();

    private constructor(readonly session: KWinSession, readonly stream: StateStream) {}

    static readonly pluginName = "tessellate-probe";

    /** Load the probe script into `session` and wait for its first report. */
    static async load(session: KWinSession, opts: WaitOptions = {}): Promise<Probe> {
        const probe = Probe.attach(session);
        await session.loadScript(PROBE_MAIN_QML, Probe.pluginName);
        // Since 0: other reports can follow "start" before loadScript returns.
        await probe.waitFor((s) => s.reason === "start", { since: 0, timeoutMs: opts.timeoutMs ?? 15_000, description: "probe start" })
            .catch((err: Error) => { throw new Error(`${err.message}\n--- kwin output ---\n${session.tail()}`); });
        return probe;
    }

    /**
     * Drive a probe that something else loads into `session`, as test/hw-check's run.py loads its own
     * copy: its reports and the command files are the same. Reports count from now on.
     */
    static attach(session: KWinSession): Probe {
        const stream = new StateStream();
        session.onLine((line) => {
            const state = parseProbeLine(line);
            if (state) stream.push(state);
        });
        return new Probe(session, stream);
    }

    latest(): ProbeState {
        const s = this.stream.latest();
        if (!s) throw new Error("probe has not reported yet");
        return s;
    }

    waitFor(pred: (s: ProbeState) => boolean, opts?: WaitOptions): Promise<ProbeState> {
        return this.stream.waitFor(pred, opts);
    }

    /**
     * Take before an action, then pass as waitFor's `since` to wait for a
     * report the action causes, e.g. a shortcut's: `const m = probe.mark();
     * await input.keyPress(...); await probe.waitFor(pred, { since: m })`.
     */
    mark(): number {
        return this.stream.mark();
    }

    /** Ask for a fresh report and return it. */
    async dump(): Promise<ProbeState> {
        const before = this.stream.latest()?.seq ?? -1;
        return this.request(PROBE_SHORTCUTS.dump, (s) => s.reason === "request" && s.seq > before, "requested dump");
    }

    /**
     * Run a probe command inside KWin and return its value. Throws if the
     * command failed. Its effects may still be settling (window configures
     * are asynchronous), so wait for them with waitFor().
     */
    invoke<A extends keyof ProbeActions>(
        action: A,
        ...args: Partial<ProbeActions[A]> extends ProbeActions[A] ? [ProbeActions[A]?] : [ProbeActions[A]]
    ): Promise<unknown> {
        const run = this.commands.then(() => this.runCommand(action, args[0] ?? {}));
        this.commands = run.catch(() => { /* reported to this caller; the next command still runs */ });
        return run;
    }

    private async runCommand(action: string, args: object): Promise<unknown> {
        const id = ++this.commandId;
        const file = path.join(this.session.dirs.runtime, PROBE_COMMAND_FILE);
        // The file as it is, not as this Probe last wrote it: another driver may share it (attach()).
        const text = probeCommandFile({ id, action, args }, fileSize(file));
        // Renamed into place, so the probe never reads half a file.
        writeFileSync(`${file}.tmp`, text);
        renameSync(`${file}.tmp`, file);
        const state = await this.request(PROBE_SHORTCUTS.run, (s) => s.reason === "result" && s.result?.id === id, `result of ${action}`);
        const result = state.result!;
        if (!result.ok) throw new Error(`probe ${action}(${JSON.stringify(args)}) failed: ${result.error}`);
        return result.value;
    }

    /**
     * Invoke a probe shortcut and wait for the report it causes. The waiter
     * is registered first: the report can arrive, and be followed by another,
     * before the D-Bus call returns. If the call fails, the waiter is
     * cancelled, so its timer doesn't outlive the request.
     */
    private async request(shortcut: string, pred: (s: ProbeState) => boolean, description: string): Promise<ProbeState> {
        const cancel = new AbortController();
        const reply = this.waitFor(pred, { description, signal: cancel.signal });
        reply.catch(() => { /* rethrown below, unless the invocation failed first */ });
        try {
            await this.session.invokeShortcut(shortcut);
        } catch (err) {
            cancel.abort(err);
            throw err;
        }
        return reply;
    }

    get packageDir(): string {
        return path.dirname(path.dirname(path.dirname(PROBE_MAIN_QML)));
    }
}

function fileSize(file: string): number {
    try {
        return statSync(file).size;
    } catch {
        return -1;
    }
}

/**
 * The parts of a state a failed wait usually turns on, one line each: the
 * desktop, the active window, every window (caption, output, frame, tile,
 * flags) and every tile tree with its windows, which the raw JSON cut to
 * length often loses.
 */
export function summarize(s: ProbeState): string {
    const captions = new Map(s.windows.map((w) => [w.id, w.caption]));
    const rect = (r: Rect) => `${r.x},${r.y} ${r.width}x${r.height}`;
    const n = (x: number) => Math.round(x * 1e4) / 1e4;
    const tile = (t: ProbeTile): string => {
        const windows = t.windows.map((id) => captions.get(id) ?? id).join("+");
        const own = `${t.dir} [${n(t.rel.x)},${n(t.rel.y)} ${n(t.rel.width)}x${n(t.rel.height)}] ${rect(t.abs)} min ${n(t.min.width)}x${n(t.min.height)}${windows ? ` {${windows}}` : ""}`;
        return t.children.length === 0 ? own : `${own} (${t.children.map(tile).join(", ")})`;
    };
    const flags = (w: ProbeWindow) => [w.minimized && "minimized", w.maximizeMode !== 0 && `max${w.maximizeMode}`, w.fullScreen && "fullscreen"].filter(Boolean).join(" ");
    return [
        `seq ${s.seq} (${s.reason}), desktop ${s.currentDesktop}, active ${s.activeWindow ? (captions.get(s.activeWindow) ?? s.activeWindow) : "none"}, cursor ${s.cursor.x},${s.cursor.y}`,
        ...s.windows.map((w) => `  window "${w.caption}" on ${w.output} desktops [${w.desktops.join(",")}] frame ${rect(w.frame)} tile ${JSON.stringify(w.tile)} ${flags(w)}`),
        ...Object.entries(s.tiles).map(([output, t]) => `  tiles ${output}: ${t ? tile(t) : "none"}`),
        `  stacking ${s.stackingOrder.map((id) => captions.get(id) ?? id).join(" < ")}`,
    ].join("\n");
}

// ---- Query helpers -------------------------------------------------------

export function windowByCaption(state: ProbeState, caption: string): ProbeWindow | undefined {
    return state.windows.find((w) => w.caption === caption);
}

export function leaves(tile: ProbeTile): ProbeTile[] {
    return tile.children.length === 0 ? [tile] : tile.children.flatMap(leaves);
}

export function contains(outer: Rect, inner: Rect, tolerance = 1): boolean {
    return inner.x >= outer.x - tolerance
        && inner.y >= outer.y - tolerance
        && inner.x + inner.width <= outer.x + outer.width + tolerance
        && inner.y + inner.height <= outer.y + outer.height + tolerance;
}

/**
 * Where KWin puts a window managed by `tile` (Tile::windowGeometry,
 * KWIN-NOTES.md 6): the tile's rectangle within its output, less the
 * padding, full at the output's edges and half between tiles.
 */
export function tileWindowRect(tile: ProbeTile, output: Rect): Rect {
    const r = tile.rel;
    const a = tile.abs;
    const p = tile.padding;
    const x0 = Math.max(a.x, output.x) + (r.x > 1e-9 ? p / 2 : p);
    const y0 = Math.max(a.y, output.y) + (r.y > 1e-9 ? p / 2 : p);
    const x1 = Math.min(a.x + a.width, output.x + output.width) - (r.x + r.width < 1 - 1e-9 ? p / 2 : p);
    const y1 = Math.min(a.y + a.height, output.y + output.height) - (r.y + r.height < 1 - 1e-9 ? p / 2 : p);
    return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/**
 * Whether every window shown in a tile of the current desktop has that
 * tile's window rectangle (give or take a pixel of rounding, KWIN-NOTES.md
 * 43): KWin has applied the layout and each client has acked its size.
 * Containment isn't enough: a window that was floating keeps its own,
 * smaller frame inside its new tile until its client acks the configure
 * (26), and its title bar is elsewhere until then. Minimised windows
 * (hidden stack members) keep their old frame, so they are left out, as
 * are windows of clients that don't take the tile's size (a minimum size):
 * pass `except` for those.
 */
export function tilesFilled(s: ProbeState, except: string[] = []): boolean {
    const near = (a: Rect, b: Rect) => Math.abs(a.x - b.x) <= 1 && Math.abs(a.y - b.y) <= 1
        && Math.abs(a.width - b.width) <= 1 && Math.abs(a.height - b.height) <= 1;
    const byId = new Map(s.windows.map((w) => [w.id, w]));
    return Object.entries(s.tiles).every(([name, root]) => {
        const screen = s.screens.find((o) => o.name === name);
        if (!root || !screen) return true;
        return leaves(root).every((leaf) => leaf.windows.every((id) => {
            const w = byId.get(id);
            return !w || w.minimized || except.indexOf(w.caption) >= 0 || near(w.frame, tileWindowRect(leaf, screen.geometry));
        }));
    });
}

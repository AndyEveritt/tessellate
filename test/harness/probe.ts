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
// and global shortcuts (invoked over D-Bus) are the request channel.

import path from "node:path";
import { fileURLToPath } from "node:url";
import type { KWinSession } from "./session.js";

export interface Rect { x: number; y: number; width: number; height: number; }

export interface ProbeTile {
    /** Layout direction: h = children side by side, v = stacked, f = floating/leaf. */
    dir: "h" | "v" | "f";
    rel: Rect;
    abs: Rect;
    padding: number;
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
    output: string | null;
    desktops: string[];
    frame: Rect;
    tiled: boolean;
}

export interface ProbeState {
    seq: number;
    reason: string;
    screens: { name: string; geometry: Rect; scale: number }[];
    activeScreen: string | null;
    currentDesktop: string | null;
    desktops: { id: string; name: string }[];
    activeWindow: string | null;
    /** Pointer position, global logical coordinates. Only reported, not watched: use dump(). */
    cursor: { x: number; y: number };
    windows: ProbeWindow[];
    /** Root tile of the current desktop, per output name. */
    tiles: Record<string, ProbeTile | null>;
}

export const PROBE_MARKER = "TESSELLATE_PROBE ";

/** Action names registered by the probe; keep in sync with main.qml. */
export const PROBE_SHORTCUTS = {
    dump: "TessellateProbe Dump",
    splitRootHorizontal: "TessellateProbe Split Root Horizontal",
    splitRootVertical: "TessellateProbe Split Root Vertical",
    manageActiveInFirstLeaf: "TessellateProbe Manage Active In First Leaf",
    resetRoot: "TessellateProbe Reset Root",
    /** Bound to Meta+Ctrl+Alt+K; reports with reason "keyCheck". */
    keyCheck: "TessellateProbe Key Check",
} as const;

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

export interface WaitOptions { timeoutMs?: number; description?: string; }

type Waiter = { pred: (s: ProbeState) => boolean; resolve: (s: ProbeState) => void };

/** Ordered stream of probe states with predicate-based waiting. */
export class StateStream {
    private readonly states: ProbeState[] = [];
    private readonly waiters = new Set<Waiter>();

    push(state: ProbeState): void {
        this.states.push(state);
        if (this.states.length > 1_000) this.states.splice(0, 500);
        for (const w of [...this.waiters]) {
            if (w.pred(state)) {
                this.waiters.delete(w);
                w.resolve(state);
            }
        }
    }

    latest(): ProbeState | undefined {
        return this.states.at(-1);
    }

    /**
     * Resolve with the first state (the latest one, or a future one) that
     * satisfies `pred`. On timeout the error includes the last state seen,
     * which is usually enough to see what went wrong.
     */
    waitFor(pred: (s: ProbeState) => boolean, opts: WaitOptions = {}): Promise<ProbeState> {
        const current = this.latest();
        if (current && pred(current)) return Promise.resolve(current);
        const timeoutMs = opts.timeoutMs ?? 10_000;
        return new Promise((resolve, reject) => {
            const waiter: Waiter = {
                pred,
                resolve: (s) => { clearTimeout(timer); resolve(s); },
            };
            const timer = setTimeout(() => {
                this.waiters.delete(waiter);
                const last = this.latest();
                reject(new Error(
                    `Timed out after ${timeoutMs} ms waiting for ${opts.description ?? "probe state"}.\n` +
                    `Last state: ${last ? JSON.stringify(last, null, 2).slice(0, 4_000) : "(none)"}`,
                ));
            }, timeoutMs);
            this.waiters.add(waiter);
        });
    }
}

export class Probe {
    private constructor(readonly session: KWinSession, readonly stream: StateStream) {}

    static readonly pluginName = "tessellate-probe";

    /** Load the probe script into `session` and wait for its first report. */
    static async load(session: KWinSession, opts: WaitOptions = {}): Promise<Probe> {
        const stream = new StateStream();
        session.onLine((line) => {
            const state = parseProbeLine(line);
            if (state) stream.push(state);
        });
        await session.loadScript(PROBE_MAIN_QML, Probe.pluginName);
        await stream.waitFor((s) => s.reason === "start", { timeoutMs: opts.timeoutMs ?? 15_000, description: "probe start" })
            .catch((err: Error) => { throw new Error(`${err.message}\n--- kwin output ---\n${session.tail()}`); });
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

    /** Ask for a fresh report and return it. */
    async dump(): Promise<ProbeState> {
        const before = this.stream.latest()?.seq ?? -1;
        await this.session.invokeShortcut(PROBE_SHORTCUTS.dump);
        return this.waitFor((s) => s.reason === "request" && s.seq > before, { description: "requested dump" });
    }

    async invoke(action: keyof typeof PROBE_SHORTCUTS): Promise<void> {
        await this.session.invokeShortcut(PROBE_SHORTCUTS[action]);
    }

    get packageDir(): string {
        return path.dirname(path.dirname(path.dirname(PROBE_MAIN_QML)));
    }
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

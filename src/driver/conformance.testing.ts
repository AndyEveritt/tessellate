// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Test data (not shipped): KWin tile-API scenarios with the state KWin
// 6.8.3 reaches after each step, as recorded by spike S1 (KWIN-NOTES.md
// 1-6, 21-26). The same table runs against the fake (fake-kwin.test.ts) and
// against a headless KWin (test/integration/tile-conformance.itest.ts), so
// a KWin change or a fake bug fails CI. Output 1600x900, default padding 4.
//
// Tiles are addressed by child-index path from the root ([] is the root,
// [1, 0] the first child of the second child). Windows are named; each
// scenario opens its windows untiled before its first step.

export type Path = number[];
export interface Rect { x: number; y: number; width: number; height: number; }
export type Edge = "left" | "top" | "right" | "bottom";

/** One step. Argument names match the probe's actions (test/harness/probe.ts). */
export type Step =
    | { op: "split"; at: Path; dir: "h" | "v"; returns?: Path[] }
    | { op: "remove"; at: Path }
    | { op: "setGeometry"; at: Path; rel: Rect }
    | { op: "setDirection"; at: Path; dir: "h" | "v" }
    | { op: "setMinimumSize"; at: Path; width: number; height: number }
    | { op: "setPadding"; at: Path; padding: number }
    | { op: "resizeByPixels"; at: Path; delta: number; edge: Edge }
    | { op: "manage" | "unmanage"; at: Path; window: string; returns?: boolean }
    | { op: "setMinimized"; window: string; minimized: boolean }
    | { op: "close"; window: string }
    /** Forget the signals counted so far. */
    | { op: "clearEvents" }
    /** Once everything has settled, the state is `state` (showState) and, if given, the signals since clearEvents are `events` (showEvents). */
    | { op: "expect"; state: string[]; events?: string[] };

export interface Scenario {
    name: string;
    /** KWIN-NOTES.md rows it checks. */
    notes: number[];
    windows?: string[];
    steps: Step[];
}

// ---- Normalised state ----------------------------------------------------

export interface TileState {
    /** h = children side by side, v = stacked, f = floating. */
    dir: "h" | "v" | "f";
    rel: Rect;
    min: { width: number; height: number };
    padding: number;
    /** Names of the windows the tile manages, in order. */
    windows: string[];
    children: TileState[];
}

export interface WindowState {
    name: string;
    /** Window.tile; null if untiled. */
    tile: Path | null;
    frame: Rect;
    /** The frame it opened with. */
    initial: Rect;
    minimized: boolean;
}

export interface State {
    root: TileState;
    windows: WindowState[];
    /** Signal counts by "sync:<signal>" (inside a write) or "async:<signal>" (later), as the probe counts them. */
    events: Record<string, number>;
}

const num = (x: number): string => String(Math.round(x * 1e4) / 1e4);
const rect = (r: Rect): string => `${num(r.x)},${num(r.y)} ${num(r.width)}x${num(r.height)}`;
const size = (s: { width: number; height: number }): string => `${num(s.width)}x${num(s.height)}`;

/**
 * One line per tile, indented by depth: direction, relative geometry, then
 * minimum size and padding where they differ from the parent's (always on
 * the root), then its windows. Then one line per window: Window.tile, and
 * its frame if tiled, or if untiled and not where it opened.
 */
export function showState(s: State): string[] {
    const lines: string[] = [];
    const tile = (t: TileState, depth: number, parent?: TileState): void => {
        let line = `${"  ".repeat(depth)}${t.dir} ${rect(t.rel)}`;
        if (!parent || size(t.min) !== size(parent.min)) line += ` min ${size(t.min)}`;
        if (!parent || t.padding !== parent.padding) line += ` pad ${num(t.padding)}`;
        if (t.windows.length > 0) line += ` [${t.windows.join(", ")}]`;
        lines.push(line);
        t.children.forEach((c) => tile(c, depth + 1, t));
    };
    tile(s.root, 0);
    for (const w of s.windows.slice().sort((a, b) => (a.name < b.name ? -1 : 1))) {
        let line = `${w.name} ${w.tile ? `[${w.tile.join(",")}]` : "-"}`;
        if (w.tile || rect(w.frame) !== rect(w.initial)) line += ` ${rect(w.frame)}`;
        lines.push(line + (w.minimized ? " minimized" : ""));
    }
    return lines;
}

/** Tile and window-tiling signals, sorted: sync ones with their count, async ones without (KWin may send several). */
export function showEvents(events: Record<string, number>): string[] {
    return Object.keys(events)
        .filter((k) => /^(sync|async):(tile\.|window\.(tileChanged|frameGeometryChanged)$)/.test(k))
        .sort()
        .map((k) => (k.startsWith("sync:") ? `${k} ${events[k]}` : k));
}

// ---- Scenarios -----------------------------------------------------------

const col = (x: number, width: number): Rect => ({ x, y: 0, width, height: 1 });
const row = (y: number, height: number): Rect => ({ x: 0, y, width: 1, height });
const ROOT = "h 0,0 1x1 min 0.15x0.15 pad 4";

export const SCENARIOS: Scenario[] = [
    {
        name: "split() on an empty root gives two equal children in that direction",
        notes: [2, 3],
        steps: [
            { op: "split", at: [], dir: "v", returns: [[0], [1]] },
            { op: "expect", state: ["v 0,0 1x1 min 0.15x0.15 pad 4", "  v 0,0 1x0.5", "  v 0,0.5 1x0.5"] },
        ],
    },
    {
        name: "split() on a non-empty root appends two children over the others",
        notes: [2],
        steps: [
            { op: "split", at: [], dir: "h" },
            { op: "split", at: [], dir: "h", returns: [[2], [3]] },
            { op: "expect", state: [ROOT, "  h 0,0 0.5x1", "  h 0.5,0 0.5x1", "  h 0,0 0.5x1", "  h 0.5,0 0.5x1"] },
        ],
    },
    {
        name: "split() along the parent's direction halves the tile and adds a sibling right after it",
        notes: [2],
        steps: [
            { op: "split", at: [], dir: "h" },
            { op: "split", at: [0], dir: "h", returns: [[0], [1]] },
            { op: "expect", state: [ROOT, "  h 0,0 0.25x1", "  h 0.25,0 0.25x1", "  h 0.5,0 0.5x1"] },
        ],
    },
    {
        name: "the default minimum size breaks repeated splits: the last new tile is left 0x0",
        notes: [22],
        steps: [
            { op: "split", at: [], dir: "h" },
            { op: "split", at: [1], dir: "h" },
            { op: "split", at: [2], dir: "h" },
            { op: "expect", state: [ROOT, "  h 0,0 0.5x1", "  h 0.5,0 0.25x1", "  h 0.75,0 0.15x1", "  h 0,0 0x0"] },
        ],
    },
    {
        name: "children copy the minimum size when created, so lower the root's first",
        notes: [22],
        steps: [
            { op: "setMinimumSize", at: [], width: 0.01, height: 0.01 },
            { op: "split", at: [], dir: "h" },
            { op: "split", at: [1], dir: "h" },
            { op: "split", at: [2], dir: "h" },
            { op: "split", at: [3], dir: "h" },
            { op: "setMinimumSize", at: [], width: 0.2, height: 0.2 },
            { op: "expect", state: [
                "h 0,0 1x1 min 0.2x0.2 pad 4",
                "  h 0,0 0.5x1 min 0.01x0.01",
                "  h 0.5,0 0.25x1 min 0.01x0.01",
                "  h 0.75,0 0.125x1 min 0.01x0.01",
                "  h 0.875,0 0.0625x1 min 0.01x0.01",
                "  h 0.9375,0 0.0625x1 min 0.01x0.01",
            ] },
        ],
    },
    {
        name: "relativeGeometry writes move only the shared edges, and KWin never renormalises",
        notes: [24],
        steps: [
            { op: "split", at: [], dir: "h" },
            { op: "split", at: [1], dir: "h" },
            { op: "setGeometry", at: [0], rel: col(0, 0.2) },
            { op: "expect", state: [ROOT, "  h 0,0 0.2x1", "  h 0.2,0 0.55x1", "  h 0.75,0 0.25x1"] },
            { op: "setGeometry", at: [1], rel: col(0.2, 0.3) },
            { op: "expect", state: [ROOT, "  h 0,0 0.2x1", "  h 0.2,0 0.3x1", "  h 0.5,0 0.5x1"] },
        ],
    },
    {
        name: "an edge with no sibling stays at the group's edge; a write that would shrink a neighbour below its minimum is ignored",
        notes: [24],
        steps: [
            { op: "split", at: [], dir: "h" },
            { op: "setGeometry", at: [1], rel: col(0.5, 0.3) },
            { op: "setGeometry", at: [0], rel: col(0, 0.9) },
            { op: "expect", state: [ROOT, "  h 0,0 0.5x1", "  h 0.5,0 0.5x1"] },
        ],
    },
    {
        name: "in a nested group, moving an outer edge moves the parent's neighbour, which moves the parent",
        notes: [24],
        steps: [
            { op: "split", at: [], dir: "h" },
            { op: "split", at: [1], dir: "v" },
            { op: "setGeometry", at: [1, 0], rel: { x: 0.4, y: 0, width: 0.6, height: 0.5 } },
            { op: "expect", state: [ROOT, "  h 0,0 0.4x1", "  v 0.4,0 0.6x1", "    v 0.4,0 0.6x0.5", "    v 0.4,0.5 0.6x0.5"] },
        ],
    },
    {
        name: "resizeByPixels(delta, edge) moves one edge by output pixels, and the neighbour follows",
        notes: [24],
        steps: [
            { op: "split", at: [], dir: "v" },
            { op: "resizeByPixels", at: [0], delta: 90, edge: "bottom" },
            { op: "expect", state: ["v 0,0 1x1 min 0.15x0.15 pad 4", "  v 0,0 1x0.6", "  v 0,0.6 1x0.4"] },
        ],
    },
    {
        name: "changing layoutDirection with children leaves their rectangles, and the next resize goes wrong",
        notes: [4],
        steps: [
            { op: "split", at: [], dir: "h" },
            { op: "setDirection", at: [], dir: "v" },
            { op: "expect", state: ["v 0,0 1x1 min 0.15x0.15 pad 4", "  h 0,0 0.5x1", "  h 0.5,0 0.5x1"] },
            { op: "resizeByPixels", at: [0], delta: 160, edge: "right" },
            { op: "expect", state: ["v 0,0 1x1 min 0.15x0.15 pad 4", "  h 0,0 1x1", "  h 0.5,0 0.5x1"] },
        ],
    },
    {
        name: "flipping a populated group: set the direction, then each child's geometry, first to last",
        notes: [4],
        steps: [
            { op: "split", at: [], dir: "h" },
            { op: "split", at: [1], dir: "h" },
            { op: "setDirection", at: [], dir: "v" },
            { op: "setGeometry", at: [0], rel: row(0, 0.3) },
            { op: "setGeometry", at: [1], rel: row(0.3, 0.3) },
            { op: "setGeometry", at: [2], rel: row(0.6, 0.4) },
            { op: "expect", state: ["v 0,0 1x1 min 0.15x0.15 pad 4", "  h 0,0 1x0.3", "  h 0,0.3 1x0.3", "  h 0,0.6 1x0.4"] },
        ],
    },
];

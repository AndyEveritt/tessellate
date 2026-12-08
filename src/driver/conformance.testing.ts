// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Test data (not shipped): KWin tile-API scenarios with the state KWin
// 6.8.3 reaches after each step, as recorded by spikes S1 and S8
// (KWIN-NOTES.md 1-6, 21-26, 51, 66-70), by the controller ticket (80), the resize ticket (102-104), the spacer wrapper (206) and the stack-resize fix (168). The same table runs against the
// fake (fake-kwin.test.ts) and against a headless KWin
// (test/integration/tile-conformance.itest.ts), so a KWin change or a fake
// bug fails CI. Output 1600x900, default padding 4.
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
    /** Unmanages each window of the tile in a forEach over its `windows` (or over a copy of it); returns the windows the loop visited. */
    | { op: "unmanageEach"; at: Path; copy?: boolean; returns: string[] }
    | { op: "setMinimized"; window: string; minimized: boolean }
    | { op: "setMaximized"; window: string; maximized: boolean }
    | { op: "setFullScreen"; window: string; fullScreen: boolean }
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
    /** The first KWin, [major, minor, patch], that behaves so; tile-conformance.itest.ts skips it on older ones. Default: all. */
    since?: [number, number, number];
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
    /** Fully maximised (KWin's maximizeMode 3). */
    maximized: boolean;
    fullScreen: boolean;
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
        lines.push(line + (w.minimized ? " minimized" : "") + (w.maximized ? " maximized" : "") + (w.fullScreen ? " fullscreen" : ""));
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
/** The root after setMinimumSize 0 and a horizontal split. */
const MIN0 = "h 0,0 1x1 min 0x0 pad 4";

/** row[a, row[b, c]] at 0.5/0.25/0.25, as the driver builds it (KWIN-NOTES.md 66), on a root with minimum size 0.01. */
const MIRROR: Step[] = [
    { op: "setMinimumSize", at: [], width: 0.01, height: 0.01 },
    { op: "split", at: [], dir: "h" },
    { op: "split", at: [1], dir: "v" },
    { op: "setDirection", at: [1], dir: "h" },
    { op: "setGeometry", at: [1, 0], rel: col(0.5, 0.25) },
    { op: "setGeometry", at: [1, 1], rel: col(0.75, 0.25) },
];

/**
 * row[spacer, row[a, b], spacer] at 0.25/0.25/0.25/0.25, as the driver wraps
 * a layout narrower than the work area (shape.ts), with the minimums it
 * gives them between writes (minimums.ts): each spacer and the group their
 * own width, a 0 (its left edge dragged: Driver.resizing), b 0.1.
 */
const WRAPPED: Step[] = [
    { op: "setMinimumSize", at: [], width: 0, height: 0 },
    { op: "split", at: [], dir: "h" },
    { op: "split", at: [1], dir: "h" },
    { op: "setGeometry", at: [0], rel: col(0, 0.25) },
    { op: "setGeometry", at: [1], rel: col(0.25, 0.5) },
    { op: "split", at: [1], dir: "v" },
    { op: "setDirection", at: [1], dir: "h" },
    { op: "setGeometry", at: [1, 0], rel: col(0.25, 0.25) },
    { op: "setGeometry", at: [1, 1], rel: col(0.5, 0.25) },
    { op: "manage", at: [1, 0], window: "a", returns: true },
    { op: "manage", at: [1, 1], window: "b", returns: true },
    { op: "setMinimumSize", at: [0], width: 0.25, height: 0 },
    { op: "setMinimumSize", at: [1], width: 0.5, height: 0 },
    { op: "setMinimumSize", at: [2], width: 0.25, height: 0 },
    { op: "setMinimumSize", at: [1, 1], width: 0.1, height: 0 },
];
const WRAPPED_STATE = [
    MIN0,
    "  h 0,0 0.25x1 min 0.25x0",
    "  h 0.25,0 0.5x1 min 0.5x0",
    "    v 0.25,0 0.25x1 min 0x0 [a]",
    "    v 0.5,0 0.25x1 min 0.1x0 [b]",
    "  h 0.75,0 0.25x1 min 0.25x0",
    "a [1,0] 402,4 396x892",
    "b [1,1] 802,4 396x892",
];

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
        name: "split() on the root's only child adds a sibling in any direction and turns the root",
        notes: [2, 23],
        since: [6, 7, 5],
        steps: [
            { op: "split", at: [], dir: "h" },
            { op: "remove", at: [1] },
            { op: "split", at: [0], dir: "v", returns: [[0], [1]] },
            { op: "expect", state: ["v 0,0 1x1 min 0.15x0.15 pad 4", "  v 0,0 1x0.5", "  v 0,0.5 1x0.5"] },
        ],
    },
    {
        name: "a minimum size of 0 is kept and copied, so tiles of any size split and nest cleanly",
        notes: [2, 22],
        steps: [
            { op: "setMinimumSize", at: [], width: 0, height: 0 },
            { op: "split", at: [], dir: "h" },
            { op: "setGeometry", at: [0], rel: col(0, 0.001) },
            { op: "split", at: [0], dir: "v" },
            { op: "split", at: [0, 1], dir: "v" },
            { op: "expect", state: [
                "h 0,0 1x1 min 0x0 pad 4",
                "  v 0,0 0.001x1",
                "    v 0,0 0.001x0.5",
                "    v 0,0.5 0.001x0.25",
                "    v 0,0.75 0.001x0.25",
                "  h 0.001,0 0.999x1",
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
    {
        name: "split() across the parent's direction nests; the tile's windows go to the new child under their centre",
        notes: [2, 21],
        windows: ["a"],
        steps: [
            { op: "split", at: [], dir: "h" },
            { op: "manage", at: [1], window: "a", returns: true },
            { op: "split", at: [1], dir: "v", returns: [[1, 0], [1, 1]] },
            { op: "expect", state: [
                ROOT,
                "  h 0,0 0.5x1",
                "  v 0.5,0 0.5x1",
                "    v 0.5,0 0.5x0.5 [a]",
                "    v 0.5,0.5 0.5x0.5",
                "a [1,0] 802,4 794x444",
            ] },
        ],
    },
    {
        name: "Tile.windows is live: a forEach over it that unmanages each window skips every other one; over a copy it reaches them all",
        notes: [153],
        windows: ["a", "b", "c", "d"],
        steps: [
            { op: "split", at: [], dir: "h" },
            { op: "manage", at: [0], window: "a" },
            { op: "manage", at: [0], window: "b" },
            { op: "manage", at: [0], window: "c" },
            { op: "manage", at: [0], window: "d" },
            { op: "unmanageEach", at: [0], returns: ["a", "c"] },
            { op: "expect", state: [ROOT, "  h 0,0 0.5x1 [b, d]", "  h 0.5,0 0.5x1", "a -", "b [0] 4,4 794x892", "c -", "d [0] 4,4 794x892"] },
            { op: "unmanageEach", at: [0], copy: true, returns: ["b", "d"] },
            { op: "expect", state: [ROOT, "  h 0,0 0.5x1", "  h 0.5,0 0.5x1", "a -", "b -", "c -", "d -"] },
        ],
    },
    {
        name: "a split shifts later siblings' indices; tiles keep their windows, which can then be reassigned",
        notes: [21],
        windows: ["a", "b"],
        steps: [
            { op: "split", at: [], dir: "h" },
            { op: "manage", at: [0], window: "a" },
            { op: "manage", at: [1], window: "b" },
            { op: "split", at: [0], dir: "h" },
            { op: "expect", state: [
                ROOT,
                "  h 0,0 0.25x1 [a]",
                "  h 0.25,0 0.25x1",
                "  h 0.5,0 0.5x1 [b]",
                "a [0] 4,4 394x892",
                "b [2] 802,4 794x892",
            ] },
            { op: "manage", at: [1], window: "a", returns: true },
            { op: "expect", state: [
                ROOT,
                "  h 0,0 0.25x1",
                "  h 0.25,0 0.25x1 [a]",
                "  h 0.5,0 0.5x1 [b]",
                "a [1] 402,4 396x892",
                "b [2] 802,4 794x892",
            ] },
        ],
    },
    {
        name: "remove() on a middle child splits its space at its centre; its windows go to the tile under their centre",
        notes: [23],
        windows: ["a"],
        steps: [
            { op: "split", at: [], dir: "h" },
            { op: "split", at: [1], dir: "h" },
            { op: "setGeometry", at: [0], rel: col(0, 0.2) },
            { op: "setGeometry", at: [1], rel: col(0.2, 0.3) },
            { op: "manage", at: [1], window: "a" },
            { op: "expect", state: [
                ROOT,
                "  h 0,0 0.2x1",
                "  h 0.2,0 0.3x1 [a]",
                "  h 0.5,0 0.5x1",
                "a [1] 322,4 476x892",
            ] },
            { op: "remove", at: [1] },
            { op: "expect", state: [
                ROOT,
                "  h 0,0 0.35x1",
                "  h 0.35,0 0.65x1 [a]",
                "a [1] 562,4 1034x892",
            ] },
        ],
    },
    {
        name: "a non-root group left with one leaf collapses: the group becomes a leaf and takes its windows",
        notes: [23],
        windows: ["a"],
        steps: [
            { op: "split", at: [], dir: "h" },
            { op: "split", at: [1], dir: "v" },
            { op: "manage", at: [1, 1], window: "a" },
            { op: "remove", at: [1, 0] },
            { op: "expect", state: [
                ROOT,
                "  h 0,0 0.5x1",
                "  v 0.5,0 0.5x1 [a]",
                "a [1] 802,4 794x892",
            ] },
        ],
    },
    {
        name: "the root never collapses; with no tile left, a removed tile's windows stay where they are, untiled; taking out its last tile modifies no layout",
        notes: [23, 70, 170],
        windows: ["a"],
        steps: [
            { op: "split", at: [], dir: "h" },
            { op: "manage", at: [0], window: "a" },
            { op: "remove", at: [1] },
            { op: "expect", state: [
                ROOT,
                "  h 0,0 1x1 [a]",
                "a [0] 4,4 1592x892",
            ] },
            { op: "clearEvents" },
            { op: "remove", at: [0] },
            // Only childTilesChanged, no layoutModified: KWin doesn't save the empty root.
            { op: "expect", state: [
                ROOT,
                "a - 4,4 1592x892",
            ], events: ["sync:tile.childTilesChanged 1"] },
        ],
    },
    {
        name: "removing a group: once KWin deletes it, windows in its tiles go to the tile under their centre, else back to their pre-tile frame",
        notes: [23, 70],
        windows: ["a"],
        steps: [
            { op: "split", at: [], dir: "h" },
            { op: "split", at: [1], dir: "v" },
            { op: "manage", at: [1, 0], window: "a" },
            { op: "remove", at: [1] },
            { op: "expect", state: [
                ROOT,
                "  h 0,0 1x1 [a]",
                "a [0] 4,4 1592x892",
            ] },
            // A group as the root's only child, then removed.
            { op: "split", at: [0], dir: "h" },
            { op: "split", at: [0], dir: "v" },
            { op: "remove", at: [1] },
            { op: "remove", at: [0] },
            { op: "expect", state: [
                ROOT,
                "a -",
            ] },
        ],
    },
    {
        name: "a tile holds several windows at its geometry; manage() moves a window between tiles; unmanage() restores its frame",
        notes: [1, 25],
        windows: ["a", "b"],
        steps: [
            { op: "split", at: [], dir: "h" },
            { op: "manage", at: [1], window: "a" },
            { op: "manage", at: [1], window: "b" },
            { op: "expect", state: [
                ROOT,
                "  h 0,0 0.5x1",
                "  h 0.5,0 0.5x1 [a, b]",
                "a [1] 802,4 794x892",
                "b [1] 802,4 794x892",
            ] },
            { op: "manage", at: [0], window: "a", returns: true },
            { op: "manage", at: [0], window: "a", returns: true },
            { op: "unmanage", at: [1], window: "a", returns: false },
            { op: "expect", state: [
                ROOT,
                "  h 0,0 0.5x1 [a]",
                "  h 0.5,0 0.5x1 [b]",
                "a [0] 4,4 794x892",
                "b [1] 802,4 794x892",
            ] },
            { op: "unmanage", at: [0], window: "a", returns: true },
            { op: "close", window: "b" },
            { op: "expect", state: [
                ROOT,
                "  h 0,0 0.5x1",
                "  h 0.5,0 0.5x1",
                "a -",
            ] },
        ],
    },
    {
        name: "padding is full at the output's edges and half between tiles; the root's reaches every tile",
        notes: [6],
        windows: ["a", "b", "c"],
        steps: [
            { op: "split", at: [], dir: "h" },
            { op: "manage", at: [0], window: "a" },
            { op: "manage", at: [1], window: "b" },
            { op: "split", at: [1], dir: "h" },
            { op: "manage", at: [2], window: "c" },
            { op: "expect", state: [
                ROOT,
                "  h 0,0 0.5x1 [a]",
                "  h 0.5,0 0.25x1 [b]",
                "  h 0.75,0 0.25x1 [c]",
                "a [0] 4,4 794x892",
                "b [1] 802,4 396x892",
                "c [2] 1202,4 394x892",
            ] },
            { op: "setPadding", at: [], padding: 10 },
            { op: "expect", state: [
                "h 0,0 1x1 min 0.15x0.15 pad 10",
                "  h 0,0 0.5x1 [a]",
                "  h 0.5,0 0.25x1 [b]",
                "  h 0.75,0 0.25x1 [c]",
                "a [0] 10,10 785x880",
                "b [1] 805,10 390x880",
                "c [2] 1205,10 385x880",
            ] },
        ],
    },
    {
        name: "tiles split from a padded root copy its padding: 8 px gives 8 px gaps at the edges and between tiles",
        notes: [6],
        windows: ["a", "b", "c"],
        steps: [
            { op: "setPadding", at: [], padding: 8 },
            { op: "split", at: [], dir: "h" },
            { op: "split", at: [1], dir: "v" },
            { op: "manage", at: [0], window: "a" },
            { op: "manage", at: [1, 0], window: "b" },
            { op: "manage", at: [1, 1], window: "c" },
            { op: "expect", state: [
                "h 0,0 1x1 min 0.15x0.15 pad 8",
                "  h 0,0 0.5x1 [a]",
                "  v 0.5,0 0.5x1",
                "    v 0.5,0 0.5x0.5 [b]",
                "    v 0.5,0.5 0.5x0.5 [c]",
                "a [0] 8,8 788x884",
                "b [1,0] 804,8 788x438",
                "c [1,1] 804,454 788x438",
            ] },
        ],
    },
    {
        // 0.5228436911487758 + 0.47715630885122406 is 0.9999999999999999.
        name: "a write whose bottom edge is a rounding error short of the output's is put back on it: the window keeps the full padding there",
        notes: [6, 24],
        windows: ["a"],
        steps: [
            { op: "split", at: [], dir: "v" },
            { op: "manage", at: [1], window: "a" },
            { op: "setGeometry", at: [1], rel: row(0.5228436911487758, 0.47715630885122406) },
            { op: "expect", state: ["v 0,0 1x1 min 0.15x0.15 pad 4", "  v 0,0 1x0.5228", "  v 0,0.5228 1x0.4772 [a]", "a [1] 4,473 1592x423"] },
        ],
    },
    {
        name: "a minimised window stays in its tile but misses its changes until unmanaged and managed again",
        notes: [51],
        since: [6, 8, 0],
        windows: ["a", "b"],
        steps: [
            { op: "split", at: [], dir: "h" },
            { op: "manage", at: [0], window: "a" },
            { op: "manage", at: [0], window: "b" },
            { op: "expect", state: [
                ROOT,
                "  h 0,0 0.5x1 [a, b]",
                "  h 0.5,0 0.5x1",
                "a [0] 4,4 794x892",
                "b [0] 4,4 794x892",
            ] },
            { op: "setMinimized", window: "a", minimized: true },
            { op: "setGeometry", at: [0], rel: col(0, 0.4) },
            // b is resized, a is not.
            { op: "expect", state: [
                ROOT,
                "  h 0,0 0.4x1 [a, b]",
                "  h 0.4,0 0.6x1",
                "a [0] 4,4 794x892 minimized",
                "b [0] 4,4 634x892",
            ] },
            // Shown again, a keeps its old size; managing it into its own tile does nothing.
            { op: "setMinimized", window: "a", minimized: false },
            { op: "manage", at: [0], window: "a", returns: true },
            { op: "expect", state: [
                ROOT,
                "  h 0,0 0.4x1 [a, b]",
                "  h 0.4,0 0.6x1",
                "a [0] 4,4 794x892",
                "b [0] 4,4 634x892",
            ] },
            { op: "unmanage", at: [0], window: "a" },
            { op: "manage", at: [0], window: "a" },
            { op: "expect", state: [
                ROOT,
                "  h 0,0 0.4x1 [b, a]",
                "  h 0.4,0 0.6x1",
                "a [0] 4,4 634x892",
                "b [0] 4,4 634x892",
            ] },
        ],
    },
    {
        name: "a minimised window acks its tile's changes without resizing: it keeps its size, at the tile's new top-left, past the tile",
        notes: [51, 163],
        since: [6, 8, 0],
        windows: ["a", "b"],
        steps: [
            { op: "split", at: [], dir: "h" },
            { op: "manage", at: [1], window: "a" },
            { op: "manage", at: [1], window: "b" },
            { op: "expect", state: [
                ROOT,
                "  h 0,0 0.5x1",
                "  h 0.5,0 0.5x1 [a, b]",
                "a [1] 802,4 794x892",
                "b [1] 802,4 794x892",
            ] },
            // The tile's left edge moves right: a's frame goes with it at its old width, its right edge past the output's.
            { op: "setMinimized", window: "a", minimized: true },
            { op: "setGeometry", at: [0], rel: col(0, 0.75) },
            { op: "expect", state: [
                ROOT,
                "  h 0,0 0.75x1",
                "  h 0.75,0 0.25x1 [a, b]",
                "a [1] 1202,4 794x892 minimized",
                "b [1] 1202,4 394x892",
            ] },
            // Shown again, it stays so until unmanaged and managed again.
            { op: "setMinimized", window: "a", minimized: false },
            { op: "expect", state: [
                ROOT,
                "  h 0,0 0.75x1",
                "  h 0.75,0 0.25x1 [a, b]",
                "a [1] 1202,4 794x892",
                "b [1] 1202,4 394x892",
            ] },
            { op: "unmanage", at: [1], window: "a" },
            { op: "manage", at: [1], window: "a" },
            { op: "expect", state: [
                ROOT,
                "  h 0,0 0.75x1",
                "  h 0.75,0 0.25x1 [b, a]",
                "a [1] 1202,4 394x892",
                "b [1] 1202,4 394x892",
            ] },
        ],
    },
    {
        name: "tile signals fire inside the write; Window.tileChanged and frameGeometryChanged come afterwards",
        notes: [26],
        windows: ["a"],
        steps: [
            { op: "split", at: [], dir: "h" },
            { op: "clearEvents" },
            { op: "manage", at: [0], window: "a" },
            { op: "expect", state: [
                ROOT,
                "  h 0,0 0.5x1 [a]",
                "  h 0.5,0 0.5x1",
                "a [0] 4,4 794x892",
            ], events: [
                "async:window.frameGeometryChanged",
                "async:window.tileChanged",
                "sync:tile.windowsChanged 1",
            ] },
            { op: "clearEvents" },
            { op: "setGeometry", at: [0], rel: col(0, 0.4) },
            { op: "expect", state: [
                ROOT,
                "  h 0,0 0.4x1 [a]",
                "  h 0.4,0 0.6x1",
                "a [0] 4,4 634x892",
            ], events: [
                "async:window.frameGeometryChanged",
                "sync:tile.layoutModified 3",
                "sync:tile.relativeGeometryChanged 2",
            ] },
            { op: "clearEvents" },
            { op: "split", at: [0], dir: "v" },
            { op: "expect", state: [
                ROOT,
                "  v 0,0 0.4x1",
                "    v 0,0 0.4x0.5 [a]",
                "    v 0,0.5 0.4x0.5",
                "  h 0.4,0 0.6x1",
                "a [0,0] 4,4 634x444",
            ], events: [
                "async:window.frameGeometryChanged",
                "async:window.tileChanged",
                "sync:tile.childTilesChanged 2",
                "sync:tile.layoutDirectionChanged 1",
                "sync:tile.layoutModified 4",
                "sync:tile.windowsChanged 1",
            ] },
        ],
    },
    // Spike S8: same-direction nesting, mirrored (KWIN-NOTES.md 66-68).
    {
        name: "a mirrored row[a, row[b, c]] holds, with the frames and padding of three columns",
        notes: [66],
        windows: ["a", "b", "c"],
        steps: [
            ...MIRROR,
            { op: "manage", at: [0], window: "a" },
            { op: "manage", at: [1, 0], window: "b" },
            { op: "manage", at: [1, 1], window: "c" },
            { op: "expect", state: [
                "h 0,0 1x1 min 0.01x0.01 pad 4",
                "  h 0,0 0.5x1 [a]",
                "  h 0.5,0 0.5x1",
                "    v 0.5,0 0.25x1 [b]",
                "    v 0.75,0 0.25x1 [c]",
                "a [0] 4,4 794x892",
                "b [1,0] 802,4 396x892",
                "c [1,1] 1202,4 394x892",
            ] },
        ],
    },
    {
        name: "splits and removes around and inside a mirrored group keep it nested; it collapses only when one leaf is left",
        notes: [66],
        steps: [
            ...MIRROR,
            { op: "split", at: [0], dir: "h" },
            { op: "remove", at: [1] },
            { op: "expect", state: [
                "h 0,0 1x1 min 0.01x0.01 pad 4",
                "  h 0,0 0.375x1",
                "  h 0.375,0 0.625x1",
                "    v 0.375,0 0.375x1",
                "    v 0.75,0 0.25x1",
            ] },
            { op: "split", at: [1, 1], dir: "v" },
            { op: "remove", at: [1, 1, 1] },
            { op: "split", at: [1, 0], dir: "h" },
            { op: "remove", at: [1, 1] },
            { op: "expect", state: [
                "h 0,0 1x1 min 0.01x0.01 pad 4",
                "  h 0,0 0.375x1",
                "  h 0.375,0 0.625x1",
                "    h 0.375,0 0.2813x1",
                "    v 0.6563,0 0.3438x1",
            ] },
            // The root keeps the nested row as its only child.
            { op: "remove", at: [0] },
            { op: "expect", state: [
                "h 0,0 1x1 min 0.01x0.01 pad 4",
                "  h 0,0 1x1",
                "    h 0,0 0.6563x1",
                "    v 0.6563,0 0.3438x1",
            ] },
            { op: "remove", at: [0, 0] },
            { op: "expect", state: [
                "h 0,0 1x1 min 0.01x0.01 pad 4",
                "  h 0,0 1x1",
            ] },
        ],
    },
    {
        name: "mirrored: writes first to last give exact weights; b's outer edge moves a, the group and b",
        notes: [24, 67],
        steps: [
            ...MIRROR,
            { op: "setGeometry", at: [0], rel: col(0, 0.3) },
            { op: "setGeometry", at: [1], rel: col(0.3, 0.7) },
            { op: "setGeometry", at: [1, 0], rel: col(0.3, 0.2) },
            { op: "setGeometry", at: [1, 1], rel: col(0.5, 0.5) },
            { op: "expect", state: [
                "h 0,0 1x1 min 0.01x0.01 pad 4",
                "  h 0,0 0.3x1",
                "  h 0.3,0 0.7x1",
                "    v 0.3,0 0.2x1",
                "    v 0.5,0 0.5x1",
            ] },
            { op: "setGeometry", at: [1, 0], rel: col(0.2, 0.3) },
            { op: "expect", state: [
                "h 0,0 1x1 min 0.01x0.01 pad 4",
                "  h 0,0 0.2x1",
                "  h 0.2,0 0.8x1",
                "    v 0.2,0 0.3x1",
                "    v 0.5,0 0.5x1",
            ] },
        ],
    },
    {
        name: "mirrored: the a|b edge, from either side, is absorbed by b; the b|c edge moves only b and c",
        notes: [67],
        steps: [
            ...MIRROR,
            { op: "resizeByPixels", at: [0], delta: 80, edge: "right" },
            { op: "expect", state: [
                "h 0,0 1x1 min 0.01x0.01 pad 4",
                "  h 0,0 0.55x1",
                "  h 0.55,0 0.45x1",
                "    v 0.55,0 0.2x1",
                "    v 0.75,0 0.25x1",
            ] },
            { op: "resizeByPixels", at: [1, 0], delta: -160, edge: "left" },
            { op: "expect", state: [
                "h 0,0 1x1 min 0.01x0.01 pad 4",
                "  h 0,0 0.45x1",
                "  h 0.45,0 0.55x1",
                "    v 0.45,0 0.3x1",
                "    v 0.75,0 0.25x1",
            ] },
            { op: "resizeByPixels", at: [1, 0], delta: 80, edge: "right" },
            { op: "expect", state: [
                "h 0,0 1x1 min 0.01x0.01 pad 4",
                "  h 0,0 0.45x1",
                "  h 0.45,0 0.55x1",
                "    v 0.45,0 0.35x1",
                "    v 0.8,0 0.2x1",
            ] },
        ],
    },
    {
        name: "mirrored: removing b collapses the group into c's place, and b's window joins c",
        notes: [23, 68],
        windows: ["a", "b", "c"],
        steps: [
            ...MIRROR,
            { op: "manage", at: [0], window: "a" },
            { op: "manage", at: [1, 0], window: "b" },
            { op: "manage", at: [1, 1], window: "c" },
            { op: "remove", at: [1, 0] },
            { op: "expect", state: [
                "h 0,0 1x1 min 0.01x0.01 pad 4",
                "  h 0,0 0.5x1 [a]",
                "  h 0.5,0 0.5x1 [c, b]",
                "a [0] 4,4 794x892",
                "b [1] 802,4 794x892",
                "c [1] 802,4 794x892",
            ] },
        ],
    },
    {
        name: "maximising a tiled window takes it out of its tile; managing it again unmaximises it",
        notes: [80],
        windows: ["a"],
        steps: [
            { op: "split", at: [], dir: "h" },
            { op: "manage", at: [0], window: "a" },
            { op: "clearEvents" },
            { op: "setMaximized", window: "a", maximized: true },
            { op: "expect", state: [ROOT, "  h 0,0 0.5x1", "  h 0.5,0 0.5x1", "a - 0,0 1600x900 maximized"] },
            { op: "manage", at: [1], window: "a" },
            { op: "expect", state: [ROOT, "  h 0,0 0.5x1", "  h 0.5,0 0.5x1 [a]", "a [1] 802,4 794x892"] },
        ],
    },
    {
        name: "a fullscreen window stays in its tile; manage() refuses it, and unmanaging it gives it its pre-tile frame",
        notes: [80],
        windows: ["a"],
        steps: [
            { op: "split", at: [], dir: "h" },
            { op: "manage", at: [0], window: "a" },
            { op: "setFullScreen", window: "a", fullScreen: true },
            { op: "expect", state: [ROOT, "  h 0,0 0.5x1 [a]", "  h 0.5,0 0.5x1", "a [0] 0,0 1600x900 fullscreen"] },
            { op: "manage", at: [1], window: "a", returns: false },
            { op: "unmanage", at: [0], window: "a" },
            // Back to the frame it opened with, though still fullscreen.
            { op: "expect", state: [ROOT, "  h 0,0 0.5x1", "  h 0.5,0 0.5x1", "a - fullscreen"] },
            { op: "setFullScreen", window: "a", fullScreen: false },
            { op: "expect", state: [ROOT, "  h 0,0 0.5x1", "  h 0.5,0 0.5x1", "a - 4,4 794x892"] },
        ],
    },
    {
        name: "minimum sizes: a move that takes a neighbour to its minimum or below is refused whole",
        notes: [102],
        steps: [
            { op: "setMinimumSize", at: [], width: 0, height: 0 },
            { op: "split", at: [], dir: "h" },
            { op: "setMinimumSize", at: [1], width: 0.4, height: 0 },
            { op: "resizeByPixels", at: [0], delta: 160, edge: "right" },
            { op: "expect", state: [MIN0, "  h 0,0 0.5x1", "  h 0.5,0 0.5x1 min 0.4x0"] },
            { op: "resizeByPixels", at: [0], delta: 80, edge: "right" },
            { op: "expect", state: [MIN0, "  h 0,0 0.55x1", "  h 0.55,0 0.45x1 min 0.4x0"] },
        ],
    },
    {
        name: "minimum sizes: so is one that takes the moved tile there by its right edge (its neighbour checks it on the way back)",
        notes: [102],
        steps: [
            { op: "setMinimumSize", at: [], width: 0, height: 0 },
            { op: "split", at: [], dir: "h" },
            { op: "setMinimumSize", at: [0], width: 0.4, height: 0 },
            { op: "resizeByPixels", at: [0], delta: -160, edge: "right" },
            { op: "expect", state: [MIN0, "  h 0,0 0.5x1 min 0.4x0", "  h 0.5,0 0.5x1"] },
            { op: "resizeByPixels", at: [0], delta: -120, edge: "right" },
            { op: "expect", state: [MIN0, "  h 0,0 0.425x1 min 0.4x0", "  h 0.425,0 0.575x1"] },
        ],
    },
    {
        name: "minimum sizes: shrinking a tile by its left edge past its own minimum moves its right edge out instead",
        notes: [102],
        steps: [
            { op: "setMinimumSize", at: [], width: 0, height: 0 },
            { op: "split", at: [], dir: "h" },
            { op: "split", at: [1], dir: "h" },
            { op: "setMinimumSize", at: [1], width: 0.2, height: 0 },
            { op: "resizeByPixels", at: [1], delta: 160, edge: "left" },
            // The left neighbour refuses (the tile would be below its minimum), but the tile, widened to its minimum, keeps its new right edge.
            { op: "expect", state: [MIN0, "  h 0,0 0.5x1", "  h 0.5,0 0.3x1 min 0.2x0", "  h 0.8,0 0.2x1"] },
        ],
    },
    {
        name: "minimum sizes: with its own minimum 0, the tile shrinks freely by either edge",
        notes: [102],
        steps: [
            { op: "setMinimumSize", at: [], width: 0, height: 0 },
            { op: "split", at: [], dir: "h" },
            { op: "split", at: [1], dir: "h" },
            { op: "setMinimumSize", at: [0], width: 0.2, height: 0 },
            { op: "setMinimumSize", at: [2], width: 0.2, height: 0 },
            { op: "resizeByPixels", at: [1], delta: 160, edge: "left" },
            { op: "resizeByPixels", at: [1], delta: -80, edge: "right" },
            { op: "expect", state: [MIN0, "  h 0,0 0.6x1 min 0.2x0", "  h 0.6,0 0.1x1", "  h 0.7,0 0.3x1 min 0.2x0"] },
        ],
    },
    {
        name: "minimum sizes: a minimum above the tile's size moves nothing, but then refuses it any change",
        notes: [102],
        steps: [
            { op: "setMinimumSize", at: [], width: 0, height: 0 },
            { op: "split", at: [], dir: "h" },
            { op: "setMinimumSize", at: [1], width: 0.6, height: 0 },
            { op: "expect", state: [MIN0, "  h 0,0 0.5x1", "  h 0.5,0 0.5x1 min 0.6x0"] },
            { op: "resizeByPixels", at: [0], delta: -80, edge: "right" },
            { op: "expect", state: [MIN0, "  h 0,0 0.5x1", "  h 0.5,0 0.5x1 min 0.6x0"] },
        ],
    },
    {
        name: "minimum sizes: a group's minimum stops its neighbour; inside it, the child at its minimum pushes the next split",
        notes: [102, 103],
        steps: [
            ...MIRROR,
            { op: "setMinimumSize", at: [1], width: 0.4, height: 0 },
            { op: "setMinimumSize", at: [1, 0], width: 0.2, height: 0 },
            { op: "resizeByPixels", at: [0], delta: 160, edge: "right" },
            { op: "expect", state: [
                "h 0,0 1x1 min 0.01x0.01 pad 4",
                "  h 0,0 0.5x1",
                "  h 0.5,0 0.5x1 min 0.4x0",
                "    v 0.5,0 0.25x1 min 0.2x0",
                "    v 0.75,0 0.25x1 min 0.01x0.01",
            ] },
            { op: "resizeByPixels", at: [0], delta: 120, edge: "right" },
            { op: "expect", state: [
                "h 0,0 1x1 min 0.01x0.01 pad 4",
                "  h 0,0 0.575x1",
                "  h 0.575,0 0.425x1 min 0.4x0",
                "    v 0.575,0 0.2x1 min 0.2x0",
                "    v 0.775,0 0.225x1 min 0.01x0.01",
            ] },
        ],
    },
    {
        name: "minimum sizes: a stack's column holds its minimum against a drag of its body's edge",
        notes: [102],
        steps: [
            { op: "setMinimumSize", at: [], width: 0, height: 0 },
            { op: "split", at: [], dir: "h" },
            { op: "split", at: [1], dir: "v" },
            { op: "setMinimumSize", at: [1], width: 0.4, height: 0 },
            { op: "setMinimumSize", at: [1, 0], width: 0, height: 0 },
            { op: "setMinimumSize", at: [1, 1], width: 0, height: 0 },
            { op: "resizeByPixels", at: [1, 1], delta: 160, edge: "left" },
            { op: "expect", state: [MIN0, "  h 0,0 0.5x1", "  v 0.5,0 0.5x1 min 0.4x0", "    v 0.5,0 0.5x0.5 min 0x0", "    v 0.5,0.5 0.5x0.5 min 0x0"] },
            { op: "resizeByPixels", at: [1, 1], delta: 80, edge: "left" },
            { op: "expect", state: [MIN0, "  h 0,0 0.55x1", "  v 0.55,0 0.45x1 min 0.4x0", "    v 0.55,0 0.45x0.5 min 0x0", "    v 0.55,0.5 0.45x0.5 min 0x0"] },
        ],
    },
    {
        name: "minimum sizes: row[spacer, row[a, b], spacer] with each spacer and the group at their own width hold the group's outer edges against drags from inside, by either edge, while the a|b split moves",
        notes: [102, 206],
        windows: ["a", "b"],
        steps: [
            ...WRAPPED,
            // a's left edge is the group's, and a's own minimum is 0 (the driver drops it as a drag of that edge starts).
            { op: "resizeByPixels", at: [1, 0], delta: 80, edge: "left" },
            { op: "resizeByPixels", at: [1, 0], delta: -80, edge: "left" },
            { op: "resizeByPixels", at: [1, 1], delta: 80, edge: "right" },
            { op: "resizeByPixels", at: [1, 1], delta: -80, edge: "right" },
            { op: "expect", state: WRAPPED_STATE },
            { op: "resizeByPixels", at: [1, 0], delta: 80, edge: "right" },
            { op: "expect", state: [
                MIN0,
                "  h 0,0 0.25x1 min 0.25x0",
                "  h 0.25,0 0.5x1 min 0.5x0",
                "    v 0.25,0 0.3x1 min 0x0 [a]",
                "    v 0.55,0 0.2x1 min 0.1x0 [b]",
                "  h 0.75,0 0.25x1 min 0.25x0",
                "a [1,0] 402,4 476x892",
                "b [1,1] 882,4 316x892",
            ] },
        ],
    },
    {
        name: "minimum sizes: row[spacer, a, spacer] with each spacer and a at their own width hold a's edges, with a's own minimum along the row kept",
        notes: [102, 206],
        windows: ["a"],
        steps: [
            { op: "setMinimumSize", at: [], width: 0, height: 0 },
            { op: "split", at: [], dir: "h" },
            { op: "split", at: [1], dir: "h" },
            { op: "setGeometry", at: [0], rel: col(0, 0.25) },
            { op: "setGeometry", at: [1], rel: col(0.25, 0.5) },
            { op: "manage", at: [1], window: "a", returns: true },
            { op: "setMinimumSize", at: [0], width: 0.25, height: 0 },
            { op: "setMinimumSize", at: [1], width: 0.5, height: 0 },
            { op: "setMinimumSize", at: [2], width: 0.25, height: 0 },
            { op: "resizeByPixels", at: [1], delta: 80, edge: "left" },
            { op: "resizeByPixels", at: [1], delta: -80, edge: "left" },
            { op: "resizeByPixels", at: [1], delta: 80, edge: "right" },
            { op: "resizeByPixels", at: [1], delta: -80, edge: "right" },
            { op: "expect", state: [MIN0, "  h 0,0 0.25x1 min 0.25x0", "  h 0.25,0 0.5x1 min 0.5x0 [a]", "  h 0.75,0 0.25x1 min 0.25x0", "a [1] 402,4 796x892"] },
        ],
    },
    {
        name: "Rd3: b's right edge in row[a, column[b, c]] has no neighbour on any level: nothing moves",
        notes: [104],
        steps: [
            { op: "setMinimumSize", at: [], width: 0, height: 0 },
            { op: "split", at: [], dir: "h" },
            { op: "split", at: [1], dir: "v" },
            { op: "resizeByPixels", at: [1, 0], delta: -80, edge: "right" },
            { op: "expect", state: [MIN0, "  h 0,0 0.5x1", "  v 0.5,0 0.5x1", "    v 0.5,0 0.5x0.5", "    v 0.5,0.5 0.5x0.5"] },
        ],
    },
];

// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Driver: reconciles engine layouts into KWin's tile trees (PLAN.md,
// "Architecture"). The only code that writes KWin tiles (enforced by
// eslint.config.js). shape.ts says which tiles a layout needs, reconcile.ts
// writes them; this file keeps track of what it built per root tile,
// assigns windows, and reads sizes back.

import type { Tile, Window } from "kwin-api";
import type { Workspace } from "kwin-api/qml";
import type { LayoutNode, NodeId, Rect, ResizedCommand, WinRef, WorkspaceKey } from "../engine/index.js";
import type {} from "./kwin.js";
import { lower, tighten } from "./minimums.js";
import { forEachMirror, forEachTile, fresh, matches, MINIMUM_SIZE, Reconciler, removeTile, type Mirror } from "./reconcile.js";
import { rootShape, type Slot } from "./shape.js";
import { minimumsOf, takeSnapshot, type Snapshot } from "./snapshot.js";

/** Tessellate's gap in logical px when no other is given (PLAN.md, Visual integration). */
export const DEFAULT_GAP = 8;

export interface DriverOptions {
    /** The KWin window a WinRef names, or null if it has gone. The controller decides what a WinRef is. */
    window(ref: WinRef): Window | null;
    /**
     * The gap between windows and at the output's edges, in logical px
     * (default DEFAULT_GAP): the padding of every root the driver takes
     * over, which KWin gives in full at the output's edges and halves
     * between tiles (KWIN-NOTES.md 6). The controller enforces its minimum.
     */
    gap?: number;
    /** A stack's tab-bar height in logical px (default 32, spike S4). */
    headerHeight?: number;
    /**
     * The least size of a window, in logical px, that KWin's tiles keep
     * between the driver's writes, so a user's edge drag stops there
     * (minimums.ts; the engine's minWindowSize). Default: none (0).
     */
    minimumSize?: { width: number; height: number };
    /** The WinRef of a KWin window, or null if it isn't one of the controller's (default: none is). */
    ref?(window: Window): WinRef | null;
}

/** What the driver built in one root tile. */
interface Built {
    root: Tile;
    /** The activity whose layout it holds: all activities share the root (KWIN-NOTES.md 27). */
    activity: string;
    tree: Mirror;
}

/**
 * Applies layouts to root tiles: a WorkspaceKey names the root of the
 * output with that name and the virtual desktop with that id.
 *
 * Echoes: tile signals fire inside the driver's writes (KWIN-NOTES.md 26),
 * while `applying` is true. Window.tileChanged and frameGeometryChanged
 * come later, so compare them with assignedTile() instead.
 */
export class Driver {
    private applyingNow = false;
    /** Keyed by rootKey. */
    private readonly built = new Map<string, Built>();
    /** Where the driver last put each window, and the rootKey of that tile. */
    private readonly assigned = new Map<WinRef, { tile: Tile; root: string }>();
    /** The user's layout of each root the driver has written, as it was before (snapshot.ts), by rootKey. */
    private readonly snapshots = new Map<string, { ws: WorkspaceKey; snapshot: Snapshot }>();

    constructor(
        readonly workspace: Workspace,
        private readonly options: DriverOptions,
    ) {}

    /** True while the driver writes; tile signals emitted meanwhile are its own. */
    get applying(): boolean {
        return this.applyingNow;
    }

    /**
     * Makes ws's root tile match layout (null: no tiles) and puts each slot's
     * windows in its tile, with as few writes as it can (reconcile.ts):
     * applying the same layout again writes nothing. Windows in the root's
     * tiles that the layout doesn't hold are unmanaged. The root is rebuilt
     * from scratch the first time, when it holds another activity's layout,
     * and when its tiles changed behind the driver (the Meta+T editor).
     * Does nothing for an output or desktop KWin doesn't have.
     */
    apply(ws: WorkspaceKey, layout: LayoutNode | null): void {
        this.write(ws, layout, true);
    }

    /** apply(), giving the tiles their minimum sizes afterwards if tight (not when putting back the user's layout). */
    private write(ws: WorkspaceKey, layout: LayoutNode | null, tight: boolean): void {
        const root = this.rootTile(ws);
        if (!root) return;
        if (this.applyingNow) throw new Error("Driver.apply: called while applying (from a tile signal?)");
        this.applyingNow = true;
        try {
            const built = this.prepare(ws, root);
            const area = root.absoluteGeometry;
            // The tiles' minimums come off before the first change and go back on after (minimums.ts).
            new Reconciler(area.height > 0 ? (this.options.headerHeight ?? 32) / area.height : 0, () => lower(root)).root(built.tree, rootShape(layout));
            this.assign(rootKey(ws), built);
            const min = this.options.minimumSize;
            if (tight && min && area.width > 0 && area.height > 0) tighten(built.tree, { width: min.width / area.width, height: min.height / area.height });
        } finally {
            this.applyingNow = false;
        }
    }

    /**
     * An interactive resize of win's window starts, the pointer at `at`
     * (global logical px). KWin's tile minimums stop the edge, except that
     * a tile shrunk by its left or top edge past its own minimum moves its
     * other edge out instead (KWIN-NOTES.md 102). So win's tile drops its own
     * minimum along each axis where the pointer is nearer that edge than the
     * other (it stays 0 till the next apply): then nothing stops the window
     * shrinking, and the engine's read-back gives it its minimum back on
     * release (Engine resized). Neighbours keep theirs.
     */
    resizing(win: WinRef, at: { x: number; y: number }): void {
        const tile = this.assigned.get(win)?.tile;
        const frame = this.options.window(win)?.frameGeometry;
        if (!tile || !frame || this.applyingNow) return;
        const min = tile.minimumSize;
        const size = {
            width: at.x < frame.x + frame.width / 2 ? 0 : min.width,
            height: at.y < frame.y + frame.height / 2 ? 0 : min.height,
        };
        if (size.width === min.width && size.height === min.height) return;
        this.applyingNow = true;
        try {
            tile.minimumSize = size;
        } finally {
            this.applyingNow = false;
        }
    }

    /** The tile the driver last managed the window into; null if none (or it has since been unmanaged by the driver). */
    assignedTile(win: WinRef): Tile | null {
        return this.assigned.get(win)?.tile ?? null;
    }

    /**
     * The engine's read-back command for ws: each tile's relative geometry,
     * keyed by the LayoutNode id the driver built it for (a stack's is its
     * whole column, header included). Send it after the user resized tiles.
     * Null if the driver holds no layout of ws there, or the tiles changed
     * shape behind it (apply then rebuilds).
     */
    readBack(ws: WorkspaceKey): ResizedCommand | null {
        const root = this.rootTile(ws);
        const built = root && this.intact(ws, root);
        if (!built) return null;
        const geometry = new Map<NodeId, Rect>();
        forEachMirror(built.tree, (m) => {
            const id = m.shape?.id;
            if (!id) return;
            const r = m.tile.relativeGeometry;
            geometry.set(id, { x: r.x, y: r.y, width: r.width, height: r.height });
        });
        return { kind: "resized", ws, geometry };
    }

    /**
     * Puts back the user's own layout (snapshot.ts) in every root the
     * driver has written, with the user's windows in their tiles; every
     * other window it had tiled goes back to its pre-tile frame. A
     * maximised, fullscreen or minimised window is left as it is. The root
     * gets the user's padding back. Then the driver forgets everything, as
     * if it had never applied a layout. A root holding a floating layout
     * before can't be rebuilt: its windows are only untiled. Errors don't
     * stop the other roots; the first one is thrown at the end.
     */
    restore(): void {
        let error: unknown = null;
        this.snapshots.forEach(({ ws, snapshot }) => {
            try {
                this.restoreRoot(ws, snapshot);
            } catch (err) {
                error = error ?? err;
            }
        });
        this.snapshots.clear();
        this.built.clear();
        this.assigned.clear();
        if (error) throw error;
    }

    /**
     * Gives one root back to the user, as restore() does every root: tiling
     * was turned off on ws. The driver then forgets that root, so the next
     * apply there (tiling on again) takes a new snapshot: the layout put
     * back now, with any edits the user makes meanwhile. Does nothing for a
     * root the driver hasn't written.
     */
    release(ws: WorkspaceKey): void {
        const key = rootKey(ws);
        const saved = this.snapshots.get(key);
        if (!saved) return;
        try {
            this.restoreRoot(ws, saved.snapshot);
        } finally {
            this.snapshots.delete(key);
            this.built.delete(key);
            this.assigned.forEach((a, ref) => {
                if (a.root === key) this.assigned.delete(ref);
            });
        }
    }

    private restoreRoot(ws: WorkspaceKey, snapshot: Snapshot): void {
        const root = this.rootTile(ws);
        if (!root) return;
        const free = (ref: WinRef) => {
            const w = this.options.window(ref);
            return !!w && !w.minimized && !w.fullScreen && w.maximizeMode === 0;
        };
        const keep = (node: LayoutNode): LayoutNode => node.kind === "split"
            ? { ...node, children: node.children.map(keep) }
            : { ...node, windows: node.windows.filter(free) };
        this.applyingNow = true;
        try {
            // Tessellate's minimums off every tile; the user's go back on below.
            lower(root);
        } finally {
            this.applyingNow = false;
        }
        if (snapshot.layout !== undefined) this.write(ws, snapshot.layout && keep(snapshot.layout), false);
        this.applyingNow = true;
        try {
            if (snapshot.layout === undefined) {
                forEachTile(root, (t) => t.windows.forEach((w) => t.unmanage(w)));
            } else {
                for (const { tile, size, direction } of minimumsOf(root, snapshot.minimums)) {
                    const min = tile.minimumSize;
                    if (min.width !== size.width || min.height !== size.height) tile.minimumSize = size;
                    // Only a leaf's: a group's is its layout, which apply just wrote (KWIN-NOTES.md 4).
                    if (tile.tiles.length === 0 && tile.layoutDirection !== direction) tile.layoutDirection = direction;
                }
            }
            // Reaches every tile (KWIN-NOTES.md 6); KWin saves it to kwinrc with the layout (28).
            if (root.padding !== snapshot.padding) root.padding = snapshot.padding;
        } finally {
            this.applyingNow = false;
        }
    }

    /**
     * Hook for showing one member of a slot with several windows (a stack or
     * monocle) and hiding the others, called once every window of the root
     * is in its tile. Does nothing yet: the stack ticket minimises hidden
     * members here (PLAN.md, "Window stacks", rules 1-3).
     */
    protected showMembers(_slot: Slot, _body: Tile): void {}

    private rootTile(ws: WorkspaceKey): Tile | null {
        const output = this.workspace.screens.find((o) => o.name === ws.output);
        const desktop = this.workspace.desktops.find((d) => d.id === ws.desktop);
        return output && desktop ? this.workspace.rootTile(output, desktop) : null;
    }

    /** What the driver built in root for ws's activity, if KWin's tiles are still as it left them. */
    private intact(ws: WorkspaceKey, root: Tile): Built | null {
        const built = this.built.get(rootKey(ws));
        return built && built.root === root && built.activity === ws.activity && matches(built.tree) ? built : null;
    }

    /** What the driver built in ws's root, after clearing the root if that can't be reused. */
    private prepare(ws: WorkspaceKey, root: Tile): Built {
        let built = this.intact(ws, root);
        const key = rootKey(ws);
        const first = !built && !this.built.has(key) && !this.snapshots.has(key);
        if (first) this.snapshots.set(key, { ws, snapshot: takeSnapshot(root, (w) => this.options.ref?.(w) ?? null) });
        if (!built) {
            const tiles = root.tiles;
            if (tiles.length > 0) lower(root);
            for (let i = tiles.length - 1; i >= 0; i--) removeTile(tiles[i] as Tile);
            built = { root, activity: ws.activity, tree: fresh(root) };
            this.built.set(rootKey(ws), built);
        }
        // Before any split: new tiles copy the root's minimum size (KWIN-NOTES.md 22).
        const min = root.minimumSize;
        if (min.width !== MINIMUM_SIZE.width || min.height !== MINIMUM_SIZE.height) root.minimumSize = MINIMUM_SIZE;
        // Once, on the empty root, so no window moves for it: new tiles copy it
        // (KWIN-NOTES.md 6). Later the user's padding (the Meta+T editor's) stands.
        const gap = this.options.gap ?? DEFAULT_GAP;
        if (first && root.padding !== gap) root.padding = gap;
        return built;
    }

    /** Manages each slot's windows into its tile, then unmanages any other window in the root's tiles. */
    private assign(key: string, built: Built): void {
        const wanted = new Map<Window, Tile>();
        const slots: { slot: Slot; tile: Tile }[] = [];
        this.assigned.forEach((a, ref) => {
            if (a.root === key) this.assigned.delete(ref);
        });
        forEachMirror(built.tree, (m) => {
            const slot = m.shape?.kind === "leaf" ? m.shape.slot : null;
            if (!slot) return;
            slots.push({ slot, tile: m.tile });
            for (const ref of slot.windows) {
                const win = this.options.window(ref);
                // manage() refuses a window that isn't on the tile's desktop (KWIN-NOTES.md 1).
                if (!win || (m.tile.windows.indexOf(win) < 0 && !m.tile.manage(win))) continue;
                wanted.set(win, m.tile);
                this.assigned.set(ref, { tile: m.tile, root: key });
            }
        });
        forEachTile(built.root, (t) => t.windows.forEach((w) => {
            if (wanted.get(w) !== t) t.unmanage(w);
        }));
        slots.forEach((s) => this.showMembers(s.slot, s.tile));
    }
}

function rootKey(ws: WorkspaceKey): string {
    return JSON.stringify([ws.output, ws.desktop]);
}

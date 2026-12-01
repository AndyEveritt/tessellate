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
import { forEachMirror, forEachTile, fresh, matches, MINIMUM_SIZE, Reconciler, removeTile, type Mirror } from "./reconcile.js";
import { rootShape, type Slot } from "./shape.js";

export interface DriverOptions {
    /** The KWin window a WinRef names, or null if it has gone. The controller decides what a WinRef is. */
    window(ref: WinRef): Window | null;
    /** A stack's tab-bar height in logical px (default 32, spike S4). */
    headerHeight?: number;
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
        const root = this.rootTile(ws);
        if (!root) return;
        if (this.applyingNow) throw new Error("Driver.apply: called while applying (from a tile signal?)");
        this.applyingNow = true;
        try {
            const built = this.prepare(ws, root);
            const height = root.absoluteGeometry.height;
            new Reconciler(height > 0 ? (this.options.headerHeight ?? 32) / height : 0).root(built.tree, rootShape(layout));
            this.assign(rootKey(ws), built);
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
        if (!built) {
            const tiles = root.tiles;
            for (let i = tiles.length - 1; i >= 0; i--) removeTile(tiles[i] as Tile);
            built = { root, activity: ws.activity, tree: fresh(root) };
            this.built.set(rootKey(ws), built);
        }
        // Before any split: new tiles copy the root's minimum size (KWIN-NOTES.md 22).
        const min = root.minimumSize;
        if (min.width !== MINIMUM_SIZE.width || min.height !== MINIMUM_SIZE.height) root.minimumSize = MINIMUM_SIZE;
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

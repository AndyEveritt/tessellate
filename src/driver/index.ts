// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Driver: reconciles engine layouts into KWin's tile trees (PLAN.md,
// "Architecture"). The only code that writes KWin tiles (enforced by
// eslint.config.js). shape.ts says which tiles a layout needs, reconcile.ts
// writes them; this file keeps track of what it built per root tile,
// assigns windows, and reads sizes back.

import type { Tile, Window } from "kwin-api";
import type { QRect } from "kwin-api/qt";
import type { Workspace } from "kwin-api/qml";
import type { Axis, LayoutNode, NodeId, Rect, ResizedCommand, WinRef, WorkspaceKey } from "../engine/index.js";
import type {} from "./kwin.js";
import { lower, tighten } from "./minimums.js";
import { divide, forEachMirror, forEachTile, fresh, matches, MINIMUM_SIZE, Reconciler, removeTile, unmanageWindows, type Mirror } from "./reconcile.js";
import { rootShape, type Margins, type Slot } from "./shape.js";
import { BUILT_KEPT, builtFrom, builtOf, sameBuilt, type Held } from "./held.js";
import { minimumsOf, takeSnapshot, type Snapshot } from "./snapshot.js";
import type { Hider, Hiders } from "./hiders.js";

export { parseHeld, serialiseHeld, type Held } from "./held.js";
export { Hiders, parseHiders } from "./hiders.js";

/** Tessellate's gap in logical px when no other is given (PLAN.md, Visual integration). */
export const DEFAULT_GAP = 8;
/** A stack's tab-bar height in logical px when no other is given (spike S4). */
export const DEFAULT_HEADER_HEIGHT = 32;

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
    /** A stack's tab-bar height in logical px (default DEFAULT_HEADER_HEIGHT). */
    headerHeight?: number;
    /**
     * The least size of a window on a workspace, in logical px, that KWin's
     * tiles keep between the driver's writes, so a user's edge drag stops
     * there (minimums.ts; the engine's minWindowSize, resolved on that
     * workspace: Engine.windowSizes). Asked at each apply. Default: none (0).
     */
    minimumSize?(ws: WorkspaceKey): { width: number; height: number };
    /** The WinRef of a KWin window, or null if it isn't one of the controller's (default: none is). */
    ref?(window: Window): WinRef | null;
    /**
     * The roots an earlier run took over, as the state file kept them
     * (held.ts). Each whose root holds a tree built there is the user's
     * layout to put back; the others are dropped.
     */
    held?: Held[];
    /** Every window in the layouts loses its title bar (hideTitleBar): the hideTitleBars setting. Default false. */
    hideTitleBars?: boolean;
    /**
     * Whether KWin hides win's title bar itself: it is maximised and KWin's
     * "borderless maximised windows" option is on (KWIN-NOTES.md 194), so
     * KWin gives it back as it unmaximises. Default: never.
     */
    kwinHidesTitleBar?(win: WinRef): boolean;
    /** Who hid each app's title bars last (hiders.ts), which the driver notes as title bars go; kept by the controller. */
    hiders?: Hiders;
    /** win's app id (KWin's resourceClass), or null if it has none: nothing is noted or adopted for it. */
    app?(win: WinRef): string | null;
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
 * come later, so compare them with assignedTile() instead. So do
 * minimizedChanged and windowActivated of the members it shows and hides
 * (KWIN-NOTES.md 47): inside the write, while `applying` is true.
 */
export class Driver {
    private applyingNow = false;
    /** Keyed by rootKey. */
    private readonly built = new Map<string, Built>();
    /** Where the driver last put each window, and the rootKey of that tile. */
    private readonly assigned = new Map<WinRef, { tile: Tile; root: string }>();
    /** The user's layout of each root the driver has written, as it was before (snapshot.ts), by rootKey. */
    private readonly snapshots = new Map<string, { ws: WorkspaceKey; snapshot: Snapshot }>();
    /**
     * Members the driver has hidden and not shown since, whose frame may be
     * stale (KWIN-NOTES.md 51): the rootKey of their slot's tile, whether
     * they are minimised by the driver, not since (un)minimised by KWin or
     * the user, and whether they have left that root's layout since.
     */
    private readonly hiddenMembers = new Map<WinRef, { root: string; minimised: boolean; left: boolean }>();
    /**
     * The quick tile (KWin's edge or corner snap) each window in a root's
     * layout for an activity was in when that layout first held it, with
     * the tile's relative geometry then; null if it wasn't snapped. Giving
     * the root back snaps it there again (resnap, KWIN-NOTES.md 154).
     */
    private readonly snaps = new Map<WinRef, { root: string; activity: string; tile: Tile | null; rel: QRect | null }>();
    /** The frame fit() last found each window at, and the one it asked for then. */
    private readonly fitted = new Map<WinRef, { frame: Rect; want: Rect }>();
    /**
     * Each root the driver has taken over, by rootKey, this run or an
     * earlier one, to keep in the state file (held.ts): kept after the
     * user's layout is put back, as KWin may not have saved that yet.
     */
    private readonly held = new Map<string, Held>();
    /** Roots already built whose padding the next write sets to a new gap (configure). */
    private readonly regap = new Set<string>();
    /** The stack member dragged out by its tab, kept hidden out of the layouts (carry). */
    private carried: WinRef | null = null;
    /** The window KWin moves for a drag, out of its tile (lift), and the size last asked of it. */
    private lifted: { window: Window; asked: Size } | null = null;
    /** The windows whose title bar the driver has hidden (hideTitleBar), to give back as they leave the layouts. */
    private readonly borderless = new Map<WinRef, Window>();
    /** Windows given their title bar back by someone else while in the layouts (the window menu, a rule): theirs till they leave. */
    private readonly keptTitleBar = new Set<WinRef>();
    /**
     * Windows the driver has hidden the title bar of, so KWin decorates
     * them: given back just now, one has no title bar until its client acks
     * (KWIN-NOTES.md 193), which mustn't pass for one drawing its own.
     */
    private readonly decorated = new Set<WinRef>();
    private readonly options: DriverOptions;

    constructor(
        readonly workspace: Workspace,
        options: DriverOptions,
    ) {
        this.options = { ...options };
        for (const h of options.held ?? []) {
            const ws = { activity: workspace.currentActivity, output: h.output, desktop: h.desktop };
            const root = this.rootTile(ws);
            // A desktop that has gone never comes back (its id is new); an output may.
            if (!workspace.desktops.some((d) => d.id === h.desktop) || (root && !h.built.some((b) => builtFrom(b, root)))) continue;
            this.held.set(rootKey(ws), h);
        }
    }

    /** These desktops are gone (removed): their roots are forgotten, as their ids never come back. */
    forgetDesktops(ids: readonly string[]): void {
        const gone = (key: string) => ids.indexOf((JSON.parse(key) as string[])[1]!) >= 0;
        for (const map of [this.built, this.snapshots, this.held]) {
            map.forEach((_, key) => {
                if (gone(key)) map.delete(key);
            });
        }
        this.regap.forEach((key) => {
            if (gone(key)) this.regap.delete(key);
        });
    }

    /** The roots to keep in the state file (held.ts). */
    heldRoots(): Held[] {
        return [...this.held.values()];
    }

    /**
     * New settings (Tessellate's settings page): the gap goes on every root
     * the driver has built the next time it writes it, over the padding the
     * user may have set in the Meta+T editor, as the gap was set
     * meanwhile (the minimum size is asked at each write). Title bars
     * hidden go on each window applied from now on, and come back on every
     * window at the end of the batch (finish) when they no longer are.
     */
    configure(settings: { gap: number; hideTitleBars?: boolean }): void {
        if (settings.gap !== (this.options.gap ?? DEFAULT_GAP)) this.built.forEach((_, key) => this.regap.add(key));
        this.options.gap = settings.gap;
        this.options.hideTitleBars = settings.hideTitleBars ?? false;
    }

    /**
     * A stack member dragged out by its tab, which the layouts applied
     * from now on take out of its stack (a drag's preview): unlike a window
     * KWin moves, it isn't under the pointer (the tab bar's ghost stands
     * for it there), so it stays in the tile it is in, hidden as a member
     * its slot doesn't show (minimised, the slot's shown member activated
     * first if it had focus), and isn't managed into any other tile (the
     * placeholder the preview has for it stays empty). null: the drag is
     * over, and the next layout applied places it as any window. Call it
     * before applying.
     */
    carry(win: WinRef | null): void {
        this.carried = win;
    }

    /**
     * KWin starts moving window, tiled here, for a drag (call it in
     * the interactiveMoveResizeStarted handler): it leaves its tile now,
     * and keeps the frame it had there. KWin would untile it on the first
     * motion and give it its pre-tile size, which can cover most of the
     * screen; out of its tile in the same turn, with that frame written
     * over the pre-tile one, its client gets one configure, at its tile's
     * size, and never sees the pre-tile size (KWIN-NOTES.md 31, 184).
     * Escape is still KWin's to cancel into the start tile. Given the
     * window itself: the controller's window() leaves a moved one out of
     * the layouts. null: the drag is over.
     */
    lift(window: Window | null): void {
        this.lifted = null;
        if (!window || this.applyingNow) return;
        const f = rectOf(window.frameGeometry);
        this.lifted = { window, asked: { width: f.width, height: f.height } };
        const tile = window.tile;
        if (!tile) return;
        this.applyingNow = true;
        try {
            tile.unmanage(window);
            window.frameGeometry = f;
        } finally {
            this.applyingNow = false;
        }
        const ref = this.options.ref?.(window);
        if (ref) this.assigned.delete(ref);
    }

    /**
     * Gives the lifted window (lift) size, where the pointer is at: KWin
     * keeps the pointer at the same fraction of the frame whatever position
     * is written, and places the frame from it (KWIN-NOTES.md 182, 183), so
     * the frame is written round the pointer at that fraction. Only when
     * the size changes, and never the size the client still has while it
     * hasn't acked the one asked for last: KWin would apply that with no
     * configure, and the ack give the window the other (113, 184); it is
     * asked for once the client has acked (frameGeometryChanged). After the
     * release, a floating drop's frame lands where written (186).
     */
    fitLifted(size: Size, at: { x: number; y: number }): void {
        const lifted = this.lifted;
        const w = lifted?.window;
        if (!lifted || !w || this.applyingNow || nearSize(size, lifted.asked)) return;
        const f = w.frameGeometry;
        if (nearSize(size, f) && !nearSize(lifted.asked, f)) return;
        const fx = f.width > 0 ? (at.x - f.x) / f.width : 0.5;
        const fy = f.height > 0 ? (at.y - f.y) / f.height : 0.5;
        lifted.asked = { width: size.width, height: size.height };
        w.frameGeometry = { x: Math.round(at.x - fx * size.width), y: Math.round(at.y - fy * size.height), width: size.width, height: size.height };
    }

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
     * Does nothing for an output or desktop KWin doesn't have. area is
     * the rectangle the layout fills (the engine's layoutArea, in global
     * logical px): smaller than the work area, the layout goes there,
     * wrapped in spacer tiles (shape.ts); null or the work area: none.
     */
    apply(ws: WorkspaceKey, layout: LayoutNode | null, area: Rect | null = null): void {
        this.write(ws, layout, true, area);
    }

    /** apply(), giving the tiles their minimum sizes afterwards if tight (not when putting back the user's layout). */
    private write(ws: WorkspaceKey, layout: LayoutNode | null, tight: boolean, fills: Rect | null = null): void {
        const root = this.rootTile(ws);
        if (!root) return;
        if (this.applyingNow) throw new Error("Driver.apply: called while applying (from a tile signal?)");
        this.applyingNow = true;
        try {
            const built = this.prepare(ws, root);
            const area = root.absoluteGeometry;
            // The tiles' minimums come off before the first change and go back on after (minimums.ts).
            new Reconciler(area.height > 0 ? (this.options.headerHeight ?? DEFAULT_HEADER_HEIGHT) / area.height : 0, () => lower(root)).root(built.tree, rootShape(layout, fills && marginsOf(fills, area)));
            const output = this.workspace.screens.find((o) => o.name === ws.output)?.geometry ?? area;
            // The user's own layout put back (tight false) keeps its windows' title bars.
            this.assign(ws, rootKey(ws), built, output, tight);
            const min = this.options.minimumSize?.(ws);
            if (tight && min && area.width > 0 && area.height > 0) tighten(built.tree, { width: min.width / area.width, height: min.height / area.height });
        } finally {
            this.applyingNow = false;
        }
        if (tight) this.keepBuilt(ws, root);
    }

    /**
     * Keeps the tree just built in ws's root, as KWin will save it, as the
     * newest kept, once: a drag's preview builds a tree for each zone that
     * takes effect, any of which KWin may save (KWIN-NOTES.md 160, 175), and
     * often the same ones again, which then don't push older ones out.
     */
    private keepBuilt(ws: WorkspaceKey, root: Tile): void {
        const h = this.held.get(rootKey(ws));
        if (!h) return;
        const built = builtOf(root);
        const i = h.built.findIndex((b) => sameBuilt(b, built));
        if (i >= 0 && i === h.built.length - 1) return;
        if (i >= 0) h.built.splice(i, 1);
        h.built.push(built);
        if (h.built.length > BUILT_KEPT) h.built.shift();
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
        // Not along the spacer wrapper's axis for a tile of its own (a lone window's): that edge is the layout's.
        const held = this.wrapperAxis(win, tile);
        const size = {
            width: at.x < frame.x + frame.width / 2 && held !== "row" ? 0 : min.width,
            height: at.y < frame.y + frame.height / 2 && held !== "column" ? 0 : min.height,
        };
        if (size.width === min.width && size.height === min.height) return;
        this.applyingNow = true;
        try {
            tile.minimumSize = size;
        } finally {
            this.applyingNow = false;
        }
    }

    /** The axis of the spacer wrapper's group the tile is a child of (shape.ts), if it is. */
    private wrapperAxis(win: WinRef, tile: Tile): Axis | null {
        const root = this.assigned.get(win)?.root;
        const built = root === undefined ? undefined : this.built.get(root);
        let axis: Axis | null = null;
        if (built) forEachMirror(built.tree, (m) => {
            if (m.shape?.kind === "group" && m.shape.fixed && m.children.some((c) => c.tile === tile)) axis = m.shape.axis;
        });
        return axis;
    }

    /**
     * Gives win's window its tile's frame again if KWin has left it at
     * another. A slow client that acks a configure after its tile went
     * back to the size the client still had gets that configure's size:
     * KWin applied the tile's size at once, sending nothing, so nothing
     * else comes (KWIN-NOTES.md 113). Writing the frame sends a configure.
     * Once per frame the window is left at, so a client that won't take
     * its tile's size (its own minimum) isn't asked again and again. Call
     * it for a window in its tile, shown, and not moved or resized by the
     * user, once its workspace is applied.
     */
    fit(win: WinRef): void {
        const assigned = this.assigned.get(win);
        const w = this.options.window(win);
        if (!assigned || !w || w.minimized || w.fullScreen || w.tile !== assigned.tile || this.applyingNow) return;
        const [name] = JSON.parse(assigned.root) as [string, string];
        const output = this.workspace.screens.find((o) => o.name === name);
        if (!output) return;
        const want = windowGeometry(assigned.tile, output.geometry);
        const f = w.frameGeometry;
        const frame = { x: f.x, y: f.y, width: f.width, height: f.height };
        const last = this.fitted.get(win);
        if (sameRect(frame, want)) this.fitted.delete(win);
        else if (!last || !sameRect(last.frame, frame) || !sameRect(last.want, want)) {
            this.fitted.set(win, { frame, want });
            w.frameGeometry = want;
        }
    }

    /**
     * Forgets the frames fit() has asked about, so it asks again: their
     * clients may not have been able to take a size (under the lock
     * screen, KWIN-NOTES.md 168).
     */
    forgetFits(): void {
        this.fitted.clear();
    }

    /**
     * The workspace whose tiles, as the driver built them, hold tile (a
     * window's Window.tile); null for any other tile. A window there that
     * isn't the driver's to put there (KWin's own tiling of a floating
     * window: a Shift drop, a spacer included) goes when that workspace is
     * applied again, which unmanages every window its layout doesn't hold.
     */
    holder(tile: Tile | null): WorkspaceKey | null {
        let top = tile;
        while (top?.parent) top = top.parent;
        let key: WorkspaceKey | null = null;
        this.built.forEach((b, rk) => {
            if (!top || b.root !== top) return;
            const [output, desktop] = JSON.parse(rk) as [string, string];
            key = { activity: b.activity, output, desktop };
        });
        return key;
    }

    /** The windows the driver last managed into ws's tiles. */
    assignedIn(ws: WorkspaceKey): WinRef[] {
        const key = rootKey(ws);
        const out: WinRef[] = [];
        this.assigned.forEach((a, ref) => {
            if (a.root === key) out.push(ref);
        });
        return out;
    }

    /** The tile the driver last managed the window into; null if none (or it has since been unmanaged by the driver). */
    assignedTile(win: WinRef): Tile | null {
        return this.assigned.get(win)?.tile ?? null;
    }

    /** The frame win's window has in the tile the driver last managed it into (what fit() asks for); null for a window in no tile of the driver's. */
    want(win: WinRef): Rect | null {
        const assigned = this.assigned.get(win);
        if (!assigned) return null;
        const [name] = JSON.parse(assigned.root) as [string, string];
        const output = this.workspace.screens.find((o) => o.name === name);
        return output ? windowGeometry(assigned.tile, output.geometry) : null;
    }

    /**
     * Whether win's window is in the tile the driver managed it into with
     * that tile's frame: what fit() asks for, at the size the window's
     * limits allow (KWin keeps the frame's top-left, KWIN-NOTES.md 168).
     * The limits are the client's (Window.minSize and maxSize leave out
     * the title bar KWin draws, 197). A frame merely inside the tile can be
     * the one from before a move (a move is applied at once, a resize only
     * with the client's ack, 113).
     */
    placed(win: WinRef): boolean {
        const w = this.options.window(win);
        const want = this.want(win);
        if (!w || !want || w.tile !== this.assignedTile(win)) return false;
        const f = w.frameGeometry;
        const c = w.clientGeometry;
        const clamp = (v: number, lo: number, hi: number, border: number) => Math.min(Math.max(v, lo + border), hi + border);
        const width = clamp(want.width, w.minSize.width, w.maxSize.width, f.width - c.width);
        return sameRect(f, { ...want, width, height: clamp(want.height, w.minSize.height, w.maxSize.height, f.height - c.height) });
    }

    /**
     * For a window still in the tile the driver managed it into
     * (Window.tile is the tile asked for, KWIN-NOTES.md 93): the name of
     * that tile's output; null for any other window. KWin reports a window
     * on the output nearest its frame's centre, and a frame can be on
     * another output with no move at all: a slow client's late ack of a
     * configure from before (100; after unlocking, one from before a
     * resume's outputs came back, 191), a client that keeps its old size
     * at its tile's new top-left (hidden, or under the lock screen, 168),
     * every window's output set again from its frame after an output
     * change (168). KWin's own moves to another output untile the window
     * (sendToOutput, a drag, its output gone, 163, 167), and Tessellate's
     * are its own; so does a monitor's return (Controller.sendBack).
     */
    tiledOutput(win: WinRef): string | null {
        const assigned = this.assigned.get(win);
        const w = this.options.window(win);
        if (!assigned || !w || w.tile !== assigned.tile) return null;
        const [name] = JSON.parse(assigned.root) as [string, string];
        return name;
    }

    /**
     * The engine's read-back command for ws: each tile's relative geometry,
     * keyed by the LayoutNode id the driver built it for (a stack's is its
     * whole column, header included). Send it after the user resized tiles.
     * Null if the driver holds no layout of ws there, or the tiles changed
     * shape behind it (apply then rebuilds), or an edge of the spacer
     * wrapper (shape.ts) moved, which nothing should move (its minimums,
     * minimums.ts): the layout's outer edges are fixed, as the screen's
     * are, so apply puts them back, with the weights the engine has. The
     * wrapper's tiles are no engine node's: the layout's top node is
     * reported at its own tile's geometry, inside them.
     */
    readBack(ws: WorkspaceKey): ResizedCommand | null {
        const root = this.rootTile(ws);
        const built = root && this.intact(ws, root);
        if (!built || wrapperMoved(built.tree)) return null;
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
     * Where stack id's tab bar goes on ws, in global logical px: across its
     * header tile's window area (the tile less its padding: full at the
     * output's edges, half between tiles, KWIN-NOTES.md 6), from the top of
     * that area down to the top of the body's, so the bar sits right on its
     * members' frames, as one block with them. Null if the driver holds no
     * such stack there, or KWin's tiles changed behind it.
     */
    tabBarRect(ws: WorkspaceKey, id: NodeId): Rect | null {
        const root = this.rootTile(ws);
        const built = root && this.intact(ws, root);
        const stacks: Mirror[] = [];
        if (built) forEachMirror(built.tree, (m) => {
            if (m.shape?.kind === "group" && m.shape.sizes.kind === "header" && m.shape.id === id) stacks.push(m);
        });
        const [header, body] = stacks[0]?.children ?? [];
        if (!root || !header || !body) return null;
        const output = this.workspace.screens.find((o) => o.name === ws.output)?.geometry ?? root.absoluteGeometry;
        const top = windowGeometry(header.tile, output);
        const below = windowGeometry(body.tile, output);
        return { x: top.x, y: top.y, width: top.width, height: below.y - top.y };
    }

    /**
     * Puts back the user's own layout (snapshot.ts) in every root the
     * driver has written, with the user's windows in their tiles, after
     * unminimising every member it hid, so no window is lost; a window
     * that was snapped (in one of KWin's quick tiles) when the driver first
     * tiled it is snapped there again (resnap), and every other window it
     * had tiled goes back to its pre-tile frame. A
     * maximised, fullscreen or minimised window is left as it is. The root
     * gets the user's padding back. Then the driver forgets everything, as
     * if it had never applied a layout. A root holding a floating layout
     * before can't be rebuilt: its windows are only untiled. A root an
     * earlier run took over that still holds a tree built there gets the
     * user's layout kept from then (held.ts). Errors don't stop the other
     * roots; the first one is thrown at the end.
     */
    restore(): void {
        let error: unknown = null;
        try {
            this.giveBackTitleBars(() => true, true);
            this.unhide(() => true);
            this.held.forEach((h) => this.reclaim({ activity: this.workspace.currentActivity, output: h.output, desktop: h.desktop }));
        } catch (err) {
            error = err;
        }
        this.snapshots.forEach(({ ws, snapshot }) => {
            try {
                this.restoreRoot(ws, snapshot);
            } catch (err) {
                error = error ?? err;
            }
        });
        this.snapshots.clear();
        this.built.clear();
        this.regap.clear();
        this.assigned.clear();
        this.hiddenMembers.clear();
        this.snaps.clear();
        this.keptTitleBar.clear();
        this.decorated.clear();
        if (error) throw error;
    }

    /**
     * Gives one root back to the user, as restore() does every root: tiling
     * was turned off on ws. The driver then forgets that root, so the next
     * apply there (tiling on again) takes a new snapshot: the layout put
     * back now, with any edits the user makes meanwhile. Does nothing for a
     * root the driver hasn't written, unless an earlier run took it over
     * and it still holds a tree built there (held.ts).
     */
    release(ws: WorkspaceKey): void {
        const key = rootKey(ws);
        const saved = this.snapshots.get(key) ?? (this.reclaim(ws) ? this.snapshots.get(key) : undefined);
        if (!saved) return;
        try {
            this.giveBackTitleBars((ref) => this.assigned.get(ref)?.root === key, false);
            this.unhide((h) => h.root === key);
            this.restoreRoot(ws, saved.snapshot);
        } finally {
            this.snapshots.delete(key);
            this.built.delete(key);
            this.regap.delete(key);
            this.assigned.forEach((a, ref) => {
                if (a.root === key) this.assigned.delete(ref);
            });
            this.snaps.forEach((snap, ref) => {
                if (snap.root === key) this.snaps.delete(ref);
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
        this.resnap(rootKey(ws), free);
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
                forEachTile(root, (t) => unmanageWindows(t));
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
     * Snaps each window of the root, on any activity (the root is theirs
     * too, KWIN-NOTES.md 27), that was in a quick tile when the driver
     * first tiled it back into that tile, unless the user has since
     * minimised, maximised or made it fullscreen (not `free`): managed by
     * the quick tile, it leaves the driver's tiles with its quick-tile
     * frame, and KWin keeps its size from before the snap for when it is
     * dragged out (KWIN-NOTES.md 154). The quick tiles' split goes back to
     * where it was if no window of that desktop is snapped meanwhile
     * (KWin put it back to the middle as the last one left).
     */
    private resnap(key: string, free: (ref: WinRef) => boolean): void {
        this.applyingNow = true;
        try {
            this.snaps.forEach((snap, ref) => {
                const w = snap.root === key && free(ref) ? this.options.window(ref) : null;
                if (!w || !snap.tile || !snap.rel) return;
                const quick = snap.tile.parent?.tiles ?? [];
                if (quick.every((t) => t.windows.length === 0) && !sameRelative(snap.tile.relativeGeometry, snap.rel)) snap.tile.relativeGeometry = snap.rel;
                snap.tile.manage(w);
            });
        } finally {
            this.applyingNow = false;
        }
    }

    /**
     * The quick tile a window is in (`Window.tile`, KWin's request, which
     * a quick tile is too: KWIN-NOTES.md 33) if it is one on the output of
     * ws: a tile under none of the custom-tile roots of ws's desktop.
     */
    private quickTile(w: Window | null, ws: WorkspaceKey): Tile | null {
        const tile = w?.tile;
        const desktop = this.workspace.desktops.find((d) => d.id === ws.desktop);
        const output = this.workspace.screens.find((o) => o.name === ws.output);
        if (!tile || !desktop || !output) return null;
        let top = tile;
        while (top.parent) top = top.parent;
        if (this.workspace.screens.some((o) => this.workspace.rootTile(o, desktop) === top)) return null;
        const a = tile.absoluteGeometry;
        const g = output.geometry;
        const [x, y] = [a.x + a.width / 2, a.y + a.height / 2];
        return x >= g.x && x < g.x + g.width && y >= g.y && y < g.y + g.height ? tile : null;
    }

    /**
     * Whether the driver minimised the window to hide it (a stack or
     * monocle member that isn't shown), and nobody has (un)minimised it
     * since: its minimised state is the driver's, not the user's.
     */
    hidden(win: WinRef): boolean {
        return this.hiddenMembers.get(win)?.minimised ?? false;
    }

    /**
     * KWin or the user minimised or unminimised the window (not the
     * driver): its state is theirs now. A member KWin unminimised (an
     * activation) stays unfit, so it is re-fitted when it is shown.
     */
    minimizedElsewhere(win: WinRef): void {
        const h = this.hiddenMembers.get(win);
        if (h) h.minimised = false;
    }

    /**
     * Shows the slot's visible window and hides the others, by minimising
     * them (PLAN.md, "Window stacks", approach B), once every window of the
     * root is in its tile. Rule 1, show before hide: the visible member is
     * unminimised and raised first, and if KWin's active window is a member
     * about to be hidden, the visible one is activated, so KWin never picks
     * another window to focus (KWIN-NOTES.md 50). Rule 3: a member shown
     * after being hidden whose frame isn't its tile's is unmanaged and
     * managed again (51). A single-window slot shows its window too.
     */
    private showMembers(key: string, slot: Slot, body: Tile, output: Rect, carried: WinRef | null): void {
        const shown = this.options.window(slot.visible);
        // Not in its tile (being dragged, or not on the tile's desktop): the members stay as they are.
        if (!shown || body.windows.indexOf(shown) < 0) return;
        const hide = slot.windows.concat(carried === null ? [] : [carried]).filter((ref) => ref !== slot.visible)
            .map((ref) => ({ ref, w: this.options.window(ref) }))
            .filter((m): m is { ref: WinRef; w: Window } => !!m.w && body.windows.indexOf(m.w) >= 0);
        const minimised = shown.minimized;
        const was = this.hiddenMembers.has(slot.visible) || minimised;
        if (minimised) shown.minimized = false;
        this.hiddenMembers.delete(slot.visible);
        if (was) {
            this.workspace.raiseWindow(shown);
            if (!sameRect(shown.frameGeometry, windowGeometry(body, output))) {
                body.unmanage(shown);
                body.manage(shown);
            }
        }
        // A lone window's slot hides nothing: no need to ask KWin which window is active.
        if (hide.length === 0) return;
        const active = this.workspace.activeWindow;
        if (hide.some((m) => m.w === active)) this.workspace.activeWindow = shown;
        for (const { ref, w } of hide) {
            const h = this.hiddenMembers.get(ref);
            // Minimised already, and not by the driver: the user's (parked, so this is a moment's race); left as it is.
            if (w.minimized && !h?.minimised) continue;
            w.minimized = true;
            this.hiddenMembers.set(ref, { root: key, minimised: true, left: false });
        }
    }

    /**
     * Ends a batch of applies (the controller's tick): a member hidden
     * before that has left its root's layout (closed, floated, parked,
     * moved to a root that doesn't hide it) is unminimised. Waiting till
     * the batch ends lets a stack moved to another output stay hidden: the
     * root it goes to may be applied after the one it left.
     */
    finish(): void {
        this.unhide((h) => h.left);
        const on = this.options.hideTitleBars ?? false;
        this.keptTitleBar.forEach((ref) => {
            if (!on || !this.assigned.has(ref)) this.keptTitleBar.delete(ref);
        });
        this.giveBackTitleBars((ref) => !on || !this.assigned.has(ref), false);
    }

    /**
     * Hides the title bar of win's window, in the layouts, if the setting
     * says so (Window.noBorder, KWIN-NOTES.md 193): only a window KWin
     * decorates (not one that draws its own title bar) whose title bar
     * nobody else has hidden, and not again once someone else gave it back
     * (the window menu's No Titlebar and Frame, a window rule forcing it).
     * Called before the window is managed into its tile, so the new tile
     * and the title bar go out in one configure (KWIN-NOTES.md 161), and
     * an X11 window, which keeps its client's size as its decoration goes,
     * is then given its tile's frame.
     */
    private hideTitleBar(ref: WinRef, w: Window): void {
        if (!this.options.hideTitleBars || this.keptTitleBar.has(ref)) return;
        if (this.borderless.has(ref)) {
            if (w.noBorder) return;
            this.borderless.delete(ref);
            this.keptTitleBar.add(ref);
            this.note(ref, "user");
            return;
        }
        if (w.noBorder) return;
        const f = w.frameGeometry;
        const c = w.clientGeometry;
        if (f.width === c.width && f.height === c.height && !this.decorated.has(ref)) return;
        this.decorated.add(ref);
        // In borderless before the write, so its decorationPolicyChanged isn't someone else's (titleBarChanged).
        this.borderless.set(ref, w);
        w.noBorder = true;
        // A rule that forces the decoration leaves it as it was (Window::setDecorationPolicy).
        if (w.noBorder) {
            this.note(ref, "tessellate");
            return;
        }
        this.borderless.delete(ref);
        this.keptTitleBar.add(ref);
    }

    /**
     * A window the controller has just started watching (new, or there as
     * Tessellate starts) that has no title bar (Window.noBorder: decoration
     * policy None, KWIN-NOTES.md 196) while Tessellate hid its app's last
     * (hiders.ts): KWin kept it hidden from an earlier session (195), so the
     * driver takes it as one it hid itself, and gives it back as it leaves
     * the layouts, as the setting goes off and as Tessellate stops; tiled
     * with the setting on, it stays hidden. Not while KWin hides it itself
     * (kwinHidesTitleBar). Whatever the setting says now.
     */
    adopt(ref: WinRef, w: Window): void {
        const app = this.options.app?.(ref);
        if (!w.noBorder || this.borderless.has(ref) || !app || this.options.hiders?.of(app) !== "tessellate") return;
        if (!this.options.kwinHidesTitleBar?.(ref)) this.borderless.set(ref, w);
    }

    /**
     * win's title bar was hidden or given back (decorationPolicyChanged):
     * if not by the driver, nor by KWin for a maximised window
     * (kwinHidesTitleBar), the user (the window menu) or a rule did, and
     * is noted as its app's last hider. Whether it was noted.
     */
    titleBarChanged(ref: WinRef, w: Window): boolean {
        if (w.noBorder === this.borderless.has(ref) || this.options.kwinHidesTitleBar?.(ref)) return false;
        return this.note(ref, "user");
    }

    /** Notes by as the last hider of win's app; false if it has no app id. */
    private note(ref: WinRef, by: Hider): boolean {
        const app = this.options.app?.(ref);
        if (!app || !this.options.hiders) return false;
        this.options.hiders.note(app, by);
        return true;
    }

    /**
     * Gives the title bar back to each window the driver hid it of that
     * passes the test: never to a window KWin is moving (its drag lands
     * first, unless `moving` too), nor to one that has closed, nor to one
     * KWin hides it of itself (maximised, kwinHidesTitleBar), which KWin
     * gives back as it unmaximises.
     */
    private giveBackTitleBars(test: (ref: WinRef) => boolean, moving: boolean): void {
        this.borderless.forEach((w, ref) => {
            if (!test(ref)) return;
            const live = this.options.window(ref);
            // Not in the layouts' view, but still a window: moved by KWin.
            if (!live && !moving && this.options.ref?.(w) === ref) return;
            this.borderless.delete(ref);
            const open = live ?? (this.options.ref?.(w) === ref ? w : null);
            if (!open) this.decorated.delete(ref);
            else if (!this.options.kwinHidesTitleBar?.(ref) && w.noBorder) w.noBorder = false;
        });
    }

    /** Forgets every hidden member that passes the test, unminimising those the driver minimised. */
    private unhide(test: (h: { root: string; left: boolean }) => boolean): void {
        const was = this.applyingNow;
        this.applyingNow = true;
        try {
            this.hiddenMembers.forEach((h, ref) => {
                if (!test(h)) return;
                this.hiddenMembers.delete(ref);
                const w = h.minimised ? this.options.window(ref) : null;
                if (w?.minimized) w.minimized = false;
            });
        } finally {
            this.applyingNow = was;
        }
    }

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
        if (first) this.hold(ws, root);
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
        // (KWIN-NOTES.md 6). Later the user's padding (the Meta+T editor's)
        // stands, until the gap setting changes: setting the root's padding
        // sets every tile's, moving their windows.
        const gap = this.options.gap ?? DEFAULT_GAP;
        if ((first || this.regap.delete(key)) && root.padding !== gap) root.padding = gap;
        return built;
    }

    /**
     * Before the driver's first write to ws's root: the user's layout to put
     * back is the one an earlier run kept, if the root holds a tree built
     * there (reclaim), else the root's now (takeSnapshot). It is kept for
     * the state file (held.ts), with the trees built there before, unless
     * it can't be rebuilt (a floating layout).
     */
    private hold(ws: WorkspaceKey, root: Tile): void {
        const key = rootKey(ws);
        // KWin may not have saved the layout it holds now yet: the trees built before stay recognised.
        const built = this.held.get(key)?.built ?? [];
        if (this.reclaim(ws)) return;
        const snapshot = takeSnapshot(root, (w) => this.options.ref?.(w) ?? null);
        this.snapshots.set(key, { ws, snapshot });
        const layout = snapshot.layout;
        const bare = (n: LayoutNode): LayoutNode => n.kind === "split" ? { ...n, children: n.children.map(bare) } : { ...n, windows: [], visible: "" };
        if (layout === undefined) this.held.delete(key);
        else this.held.set(key, { output: ws.output, desktop: ws.desktop, snapshot: { ...snapshot, layout: layout && bare(layout) }, built });
    }

    /**
     * Whether ws's root, not written this run, holds a tree an earlier run
     * built there (held.ts): then the user's layout from then is the one to
     * put back. A root that holds anything else holds the user's layout,
     * and what was kept of it is dropped.
     */
    private reclaim(ws: WorkspaceKey): boolean {
        const key = rootKey(ws);
        const h = this.held.get(key);
        const root = this.rootTile(ws);
        if (!h || !root || this.snapshots.has(key)) return false;
        if (!h.built.some((b) => builtFrom(b, root))) {
            this.held.delete(key);
            return false;
        }
        this.snapshots.set(key, { ws, snapshot: h.snapshot });
        return true;
    }

    /** Manages each slot's windows into its tile, then unmanages any other window in the root's tiles. */
    private assign(ws: WorkspaceKey, key: string, built: Built, output: Rect, hide: boolean): void {
        const wanted = new Map<Window, Tile>();
        const slots: { slot: Slot; tile: Tile; carried: WinRef | null }[] = [];
        // The member carried out of its stack (carry), if this root has it: in one of its tiles, or hidden from one.
        const carried = this.carried;
        const carriedWindow = carried === null ? null : this.options.window(carried);
        const carriedHere = carried !== null && (this.assigned.get(carried)?.root === key || this.hiddenMembers.get(carried)?.root === key);
        this.assigned.forEach((a, ref) => {
            if (a.root === key) this.assigned.delete(ref);
        });
        let kept: WinRef | null = null;
        forEachMirror(built.tree, (m) => {
            const slot = m.shape?.kind === "leaf" ? m.shape.slot : null;
            if (!slot) return;
            // It stays in the slot's tile it is in, hidden as a member the slot doesn't show.
            const keep = carriedHere && carriedWindow && slot.windows.indexOf(carried) < 0 && m.tile.windows.indexOf(carriedWindow) >= 0;
            slots.push({ slot, tile: m.tile, carried: keep ? carried : null });
            if (keep && carriedWindow) {
                kept = carried;
                wanted.set(carriedWindow, m.tile);
                this.assigned.set(carried, { tile: m.tile, root: key });
            }
            for (const ref of slot.windows) {
                // Never into another tile, the placeholder included.
                if (ref === carried) continue;
                const win = this.options.window(ref);
                // New in this layout: before the driver tiles it, it may be in a quick tile (resnap).
                const snap = this.snaps.get(ref);
                if (snap?.root !== key || snap.activity !== ws.activity) {
                    const tile = this.quickTile(win, ws);
                    this.snaps.set(ref, { root: key, activity: ws.activity, tile, rel: tile && rectOf(tile.relativeGeometry) });
                }
                if (win && hide) this.hideTitleBar(ref, win);
                // manage() refuses a window that isn't on the tile's desktop (KWIN-NOTES.md 1).
                if (!win || (m.tile.windows.indexOf(win) < 0 && !m.tile.manage(win))) continue;
                wanted.set(win, m.tile);
                this.assigned.set(ref, { tile: m.tile, root: key });
            }
        });
        // Its slot's tile gone (a stack of one closed up): hidden out of every tile.
        if (carriedHere && kept === null && carriedWindow) {
            kept = carried;
            if (!carriedWindow.minimized) carriedWindow.minimized = true;
            this.hiddenMembers.set(carried, { root: key, minimised: true, left: false });
        }
        forEachTile(built.root, (t) => unmanageWindows(t, (w) => wanted.get(w) === t));
        slots.forEach((s) => this.showMembers(key, s.slot, s.tile, output, s.carried));
        // A member hidden here that left the root's layout is shown again when the batch ends (finish).
        const inLayout = new Set<WinRef>(kept === null ? [] : [kept]);
        slots.forEach((s) => s.slot.windows.forEach((ref) => inLayout.add(ref)));
        this.hiddenMembers.forEach((h, ref) => {
            if (h.root === key && !inLayout.has(ref)) h.left = true;
        });
        // Not another activity's windows: they are in its layout, not this one, while this activity is shown.
        this.snaps.forEach((snap, ref) => {
            if (snap.root === key && snap.activity === ws.activity && !inLayout.has(ref)) this.snaps.delete(ref);
        });
    }
}

/**
 * The spacers round a layout filling `fills` of the work area `area` (the
 * root's absolute geometry): each side's empty space relative to the
 * area, 0 under half a pixel; null if there is none.
 */
function marginsOf(fills: Rect, area: QRect): Margins | null {
    const px = (n: number) => (n >= 0.5 ? n : 0);
    const left = px(fills.x - area.x);
    const right = px(area.x + area.width - (fills.x + fills.width));
    const top = px(fills.y - area.y);
    const bottom = px(area.y + area.height - (fills.y + fills.height));
    if (left + right >= area.width || top + bottom >= area.height || left + right + top + bottom === 0) return null;
    return { left: left / area.width, right: right / area.width, top: top / area.height, bottom: bottom / area.height };
}

/** Whether a tile of the spacer wrapper isn't where the driver put it: its edges are the layout's, which nothing should move. */
function wrapperMoved(tree: Mirror): boolean {
    let moved = false;
    forEachMirror(tree, (m) => {
        const shape = m.shape;
        if (moved || shape?.kind !== "group" || !shape.fixed || shape.sizes.kind !== "weights") return;
        const want = divide(m.tile.relativeGeometry, shape.axis, shape.sizes.weights);
        moved = m.children.some((c, i) => !sameRelative(c.tile.relativeGeometry, want[i] as QRect));
    });
    return moved;
}

/** Tile::windowGeometry, which scripts can't read: the tile in the output, less the padding, full at the output's edges and half between tiles (KWIN-NOTES.md 6). */
function windowGeometry(tile: Tile, output: Rect): Rect {
    const r = tile.relativeGeometry;
    const a = tile.absoluteGeometry;
    const p = tile.padding;
    const x0 = Math.max(a.x, output.x) + (r.x > 0 ? p / 2 : p);
    const y0 = Math.max(a.y, output.y) + (r.y > 0 ? p / 2 : p);
    const x1 = Math.min(a.x + a.width, output.x + output.width) - (r.x + r.width < 1 ? p / 2 : p);
    const y1 = Math.min(a.y + a.height, output.y + output.height) - (r.y + r.height < 1 ? p / 2 : p);
    return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** Equal relative geometries, far below a pixel apart. */
function sameRelative(a: QRect, b: QRect): boolean {
    return Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6 && Math.abs(a.width - b.width) < 1e-6 && Math.abs(a.height - b.height) < 1e-6;
}

/** A copy of a rectangle KWin gave. */
function rectOf(r: QRect): QRect {
    return { x: r.x, y: r.y, width: r.width, height: r.height };
}

interface Size {
    width: number;
    height: number;
}

/** The same size, give or take a pixel of rounding (KWIN-NOTES.md 43). */
function nearSize(a: Size, b: Size): boolean {
    return Math.abs(a.width - b.width) <= 1 && Math.abs(a.height - b.height) <= 1;
}

/** Equal, give or take a pixel of rounding (KWIN-NOTES.md 43). */
function sameRect(a: Rect, b: Rect): boolean {
    return Math.abs(a.x - b.x) <= 1 && Math.abs(a.y - b.y) <= 1 && Math.abs(a.width - b.width) <= 1 && Math.abs(a.height - b.height) <= 1;
}

function rootKey(ws: WorkspaceKey): string {
    return JSON.stringify([ws.output, ws.desktop]);
}

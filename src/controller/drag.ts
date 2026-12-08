// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Dragging a tiled window to rearrange the layout (PLAN.md, Mouse
// interaction; docs/cosmic-tiling-rules.md §10), by its title bar or by its
// tab in a stack's tab bar: one state machine for both (DragSource).
// - A move: one Drag lives from the window's interactiveMoveResizeStarted
//   to its Finished. The driver takes the window out of its tile in the
//   Started handler, at its tile's size (Driver.lift, KWIN-NOTES.md 184),
//   which is part of the drag, not the user floating it, and leaves it out
//   of every tile until it lands (176). The pointer is KWin's cursor. The
//   window itself shows where it will land: on each tick it is given the
//   size it will have there (size(); Driver.fitLifted, 182, 183), in place
//   of an outline.
//   Escape doesn't reach KWin's move: Tessellate takes it while any drag
//   lasts (CancelKey), so the move goes on until the release (KWIN-NOTES.md
//   178), which then lands the window back in its slot. KWin's own cancel
//   would re-tile the window in whatever tile is under its start frame's
//   centre then (174), and at a screen edge quick-tile it after (177), so
//   it couldn't be told from a release by the window's tile.
// - A tab dragged out of its bar (PLAN.md, Window stacks): from the first
//   motion past the bar's threshold to the release or Escape, which the bar
//   reports (told of Escape by the controller), with the pointer (the bar
//   keeps it, KWIN-NOTES.md 115). It has no slot of its own (§10 Z19, Z20):
//   it stays in its stack until a zone elsewhere takes effect, and then,
//   out of its stack, the driver keeps it hidden (carried) until it lands.
//   KWin moves nothing.
// Live reflow (§10 Z-4 to Z-6; rules doc differences 19-21): the drag is a
// view for the engine (DragView), whose preview the controller applies in
// place of the engine's layouts. The window's slot stays until a zone other
// than it takes effect, or the pointer goes to another workspace; a new
// zone takes effect once the pointer has been out of the zone in effect for
// 150 ms (500 ms when leaving its own slot: Z-5), on a step or, with
// the pointer still, when the host wakes the drag. On each step the
// controller marks the drag moved; its next tick works out the zone under
// the pointer (dropTarget, once per tick however many steps came, with no
// new prediction while the zone stays the same) before it applies the
// workspaces; then the moved window gets the size it will land at, and a
// tab's zone in effect shows with KWin's outline, after the writes
// (KWIN-NOTES.md 34, 175).
// The release gives the outcome the controller carries out: the zone under
// the pointer, at once if its delay hasn't passed (unlike COSMIC's Z22), so
// the delays only keep the layout still while the pointer moves.

import type { Output } from "kwin-api";
import type { Workspace } from "kwin-api/qml";
import { wsKey, type DragPreview, type DragView, type DropTarget, type DropZone, type Engine, type LayoutNode, type Point, type Rect, type WinRef, type WorkspaceKey } from "../engine/index.js";
import type { Places } from "./places.js";

/** How long the pointer must be out of the zone in effect before another takes effect, in ms (COSMIC's, §10 Z-5). */
export const ZONE_DELAY = 150;
/** The same, while nothing has taken effect and the window's slot is still there (leaving its own slot). */
export const SLOT_DELAY = 500;

/** What the drag needs from the controller. */
export interface DragHost {
    readonly engine: Engine;
    readonly workspace: Workspace;
    readonly places: Places;
    /** The padding the windows of key's root have, or will have once the driver has applied it. */
    padding(key: WorkspaceKey): number;
    /** A stack's tab-bar height in logical px, above its members' frames. */
    readonly header: number;
    /** The moved window's size floating (from before it was tiled); null: none known, it keeps the size it has. */
    floatSize(): Size | null;
    /** The time in ms (the controller's clock). */
    now(): number;
    /** Calls recheck() in ms, and its tick after, replacing any earlier wait: the pointer may not move again. */
    wake(ms: number): void;
}

/** What to do with the window when it is released. */
export type DropOutcome =
    /** Back in its slot: dropped over it, Escape, or nowhere to drop it. */
    | { kind: "cancel" }
    /** Floating where it was dropped: Toggle Float was pressed during the drag. */
    | { kind: "float" }
    /** Into the zone on that workspace; the engine checks the zone again. */
    | { kind: "drop"; key: WorkspaceKey; zone: DropZone }
    /**
     * Where KWin left it, as a floating window is: over key, a workspace
     * with tiling off, which COSMIC drops into floating (Z-7).
     */
    | { kind: "loose"; key: WorkspaceKey };

/** What is dragged. */
export type DragSource =
    /** KWin's interactive move of a tiled window. */
    | { kind: "move" }
    /** A stack member's tab, dragged out of the stack's tab bar, which reports the pointer and cancels. */
    | { kind: "tab" };

/**
 * What the layouts show the window landing in: its slot, or nothing;
 * floating over a workspace with tiling off; or the zone in effect.
 */
type Landing =
    | { kind: "cancel" }
    | { kind: "loose"; key: WorkspaceKey }
    | { kind: "zone"; key: WorkspaceKey; target: DropTarget };

export class Drag {
    /** Toggle Float was pressed (an odd number of times) during the drag: drop it floating, at its floating size. */
    floating = false;
    /** KWin maximised the window as it was released (the top edge's maximise zone, KWIN-NOTES.md 97). */
    maximised = false;
    /** The drag as the engine previews it: whether the slot has closed, and the zone in effect. */
    private view: DragView;
    /** The engine's preview of view; null: work it out again (the view or a tree changed). */
    private preview: DragPreview | null = null;
    /** The preview last applied (update): what is on screen. */
    private applied: DragPreview | null = null;
    /** The wsKey of the workspace under the pointer when last located: another one closes the slot, with no zone in effect there. */
    private over: string;
    /** When the pointer left the zone in effect, by the host's clock; null if it hasn't since one took effect. A hold resets nothing. */
    private left: number | null = null;
    private landing: Landing = { kind: "cancel" };
    /**
     * Where a release now goes instead, while a zone under the pointer
     * waits for its delay (or the pointer is back over its own open slot):
     * the release takes it at once (PLAN.md decisions log, Q27).
     */
    private pending: DropOutcome | null = null;
    /** The pointer moved, the delay passed or a tree changed since the landing was worked out: work it out again. */
    private moves = true;
    /** Something shown changed (or KWin hid the outline): show it again on the next tick. */
    private showing = true;
    /** The last zone answer, and the workspace it was for, while the trees stay the same. */
    private previous: { key: string; target: DropTarget } | null = null;
    /** Where the tab bar last said the pointer is (a tab); null: KWin's cursor. */
    private point: Point | null = null;
    /**
     * A stack zone in effect, and the area that gave it (the middle third
     * of its target on the layout shown when it was found, on workspace
     * ws): while the pointer is in it the zone holds, though the target has
     * grown over the closed slot and the same point is over another of its
     * zones now. It goes with the zone: another zone in effect, none
     * (Escape, Meta+F, another workspace), or a tree changed.
     */
    private held: { ws: string; area: Rect } | null = null;
    /** Where the pointer was when last located; null: not yet. */
    private located: Point | null = null;
    /** A tab back over its own bar: released there, it cancels. */
    private overBar = false;
    /** Cancelled for good: Escape, or a tab's release over its bar. */
    private cancelled = false;

    /** ref, tiled on origin, starts being dragged from source. */
    constructor(private readonly host: DragHost, readonly ref: WinRef, readonly origin: WorkspaceKey, readonly source: DragSource) {
        this.view = { win: ref, activity: origin.activity, closed: false, effect: null };
        this.over = wsKey(origin);
    }

    /** Where the pointer is: as the tab bar reports it, else KWin's cursor. */
    get pointer(): Point {
        const p = this.point ?? this.host.workspace.cursorPos;
        return { x: p.x, y: p.y };
    }

    /**
     * The tab dragged out, once its stack shows it no more (its view has
     * closed): the driver keeps it hidden in its tile, out of the others,
     * until it lands (Driver.carry). null for a move: KWin has the window.
     */
    get carried(): WinRef | null {
        return this.source.kind === "tab" && this.view.closed ? this.ref : null;
    }

    /**
     * A step: KWin's (it has hidden the outline, and the pointer is
     * somewhere else), or the tab bar's report of the pointer at point,
     * back over the bar it came from if overBar.
     */
    moved(point?: Point, overBar = false): void {
        this.moves = true;
        this.showing = true;
        if (point) this.point = { x: point.x, y: point.y };
        this.overBar = overBar;
    }

    /**
     * The moved window's frame changed with no step: a step if the pointer
     * is elsewhere than when last located. A move KWin stalled until its
     * client acked catches up with no step, the pointer maybe at rest by
     * then (KWIN-NOTES.md 185, 189). With the pointer where it was located
     * (the window fitted to its place, or a client's late ack), the zone is
     * left as it is: located again on a layout that has made room, the same
     * point can be over another zone.
     */
    reframed(): void {
        const p = this.pointer;
        if (!this.located || p.x !== this.located.x || p.y !== this.located.y) this.moved();
    }

    /** The host's wake: the delay of a zone waiting to take effect has passed. */
    recheck(): void {
        this.moves = true;
    }

    /**
     * Escape, or a tab's release over its own bar: the outline goes, the
     * layouts are as before the drag again (the slot open, no zone in
     * effect), and it lands back in its slot.
     */
    cancel(): void {
        this.cancelled = true;
        this.left = null;
        this.landing = { kind: "cancel" };
        this.see({ ...this.view, closed: false, effect: null });
        this.host.workspace.hideOutline();
    }

    /** The engine's trees changed: the same zone can land elsewhere, or be gone, and the preview changes. */
    changed(): void {
        this.moves = true;
        this.showing = true;
        this.preview = null;
        this.previous = null;
        this.held = null;
    }

    /**
     * Toggle Float during the drag: drop it floating (the window takes
     * its floating size), or not after all. Floating, the slot closes and the zone in
     * effect goes, so the layouts show what the drop will leave; tiling
     * again, zones take effect from none (PLAN.md decisions log, Q26).
     */
    toggleFloating(): void {
        this.floating = !this.floating;
        this.moves = true;
        this.showing = true;
        if (!this.floating || this.cancelled) return;
        this.left = null;
        this.see({ ...this.view, closed: true, effect: null });
        this.host.workspace.hideOutline();
    }

    /**
     * On the controller's tick, before it applies the workspaces: works out
     * the zone under the pointer if it moved, a delay passed or a tree
     * changed, lets a new zone take effect once the pointer has been out
     * of the one in effect long enough, and the preview. The wsKeys of the
     * workspaces whose layout on screen changed, to apply with layout().
     */
    update(): string[] {
        if (this.moves && !this.cancelled) this.locate();
        const before = this.applied;
        const now = this.current();
        if (now === before) return [];
        this.applied = now;
        const keys = new Set([...(before?.layouts.keys() ?? []), ...now.layouts.keys()]);
        return [...keys].filter((k) => JSON.stringify(before?.layouts.get(k)) !== JSON.stringify(now.layouts.get(k)));
    }

    /**
     * The layout on screen of workspace k while the preview last applied
     * changes it (null: nothing tiled shown there); undefined where it
     * shows the engine's layout.
     */
    layout(k: string): LayoutNode | null | undefined {
        return this.applied?.layouts.get(k);
    }

    /** The rectangle the layout the preview last applied fills on workspace k (DragPreview.areas), where layout(k) gives one. */
    area(k: string): Rect | null {
        return this.applied?.areas.get(k) ?? null;
    }

    /** The drag is over: the wsKeys of the workspaces its preview changed, which get the engine's layouts again. */
    end(): string[] {
        const keys = [...(this.applied?.layouts.keys() ?? [])];
        this.applied = null;
        return keys;
    }

    /**
     * On the controller's tick, after it has applied the workspaces. A
     * moved window shows where it lands itself (size), so KWin's outline is
     * hidden, the one it may show for an edge snap or Shift included, as
     * the drop will undo those (on the tick after a step: KWIN-NOTES.md
     * 34); dropping floating, or over a workspace with tiling off, KWin's
     * own outlines stand. A tab dragged out has no window under the
     * pointer (the bar's ghost stands for it), so its zone in effect shows
     * with KWin's outline, which KWin never hides during it (119): the
     * stack's rectangle for a stack zone, else the placeholder's
     * (PLAN.md decisions log, Q29).
     */
    show(): void {
        if (!this.showing) return;
        this.showing = false;
        const { workspace } = this.host;
        const landing = this.landing;
        if (this.source.kind === "move") {
            if (this.cancelled || !(this.floating || landing.kind === "loose")) workspace.hideOutline();
        } else if (!this.cancelled && !this.floating && landing.kind === "zone") workspace.showOutline(this.frameAt(landing.key, landing.target.rect));
        else workspace.hideOutline();
    }

    /**
     * The size a moved window is given now, to show where it lands (null:
     * as it is; a tab's window is hidden): its frame in the zone in effect
     * (the placeholder's, or a stack member's below the tab bar for a
     * stack zone); in its own slot while that is open with nothing in
     * effect, and after Escape; its floating size when it will drop
     * floating (Toggle Float, or over a workspace with tiling off). With
     * the slot closed and nothing in effect yet, it keeps its size.
     */
    size(): Size | null {
        if (this.source.kind !== "move") return null;
        const landing = this.landing;
        if (this.cancelled) return this.ownFrame();
        if (this.floating || landing.kind === "loose") return this.host.floatSize();
        if (landing.kind === "zone") return this.frameIn(landing.key, landing.target.rect, landing.target.zone.kind === "stack");
        return this.view.closed ? null : this.ownFrame();
    }

    /** The window's frame in its own slot, as the engine has it (a stack's member's, below the tab bar); null if it isn't tiled there. */
    private ownFrame(): Size | null {
        const { engine } = this.host;
        const r = engine.rects(this.origin).get(this.ref);
        return r ? this.frameIn(this.origin, r, slotOf(engine.layout(this.origin), this.ref)?.header ?? false) : null;
    }

    /** The size of a window's frame in a slot at r (the engine's rectangle) on key: below the tab bar if it is a stack's. */
    private frameIn(key: WorkspaceKey, r: Rect, stacked: boolean): Size {
        const h = stacked ? Math.min(this.host.header, r.height / 2) : 0;
        const f = this.frameAt(key, { x: r.x, y: r.y + h, width: r.width, height: r.height - h });
        return { width: f.width, height: f.height };
    }

    /**
     * The release (interactiveMoveResizeFinished): what to do with the
     * window. KWin has already done its own drop-time tiling (KWIN-NOTES.md
     * 32), which the drop undoes: Shift snapping it into the tile it came
     * from needs the pointer over its own slot, which cancels. Escape
     * cancels, and so does a tab released over its own bar. The zone under
     * the pointer counts, whether its delay has passed or not, so a quick
     * drag lands where it is released (unlike COSMIC's Z22: PLAN.md
     * decisions log, Q27). But a release inside the zone in effect lands
     * there, as the window shows it: with the pointer inside its rectangle
     * (the placeholder's, or the stack's for a stack zone; the engine's,
     * so the gaps round it count too), the zone in effect wins over one
     * still waiting. A stack zone shows the stack's window larger, so the
     * pointer, still or nudged, is then over another of its zones.
     */
    finish(): DropOutcome {
        if (this.cancelled || this.overBar) return { kind: "cancel" };
        if (this.floating) return { kind: "float" };
        // Where the pointer is now: KWin can have held a move with no step since (a client that hasn't redrawn, KWIN-NOTES.md 165).
        this.locate();
        const landing = this.landing;
        if (landing.kind !== "zone") return this.pending ?? landing;
        return this.pending && !inside(this.pointer, landing.target.rect) ? this.pending : { kind: "drop", key: landing.key, zone: landing.target.zone };
    }

    /** The preview of the view, worked out again if it or a tree changed. */
    private current(): DragPreview {
        if (!this.preview) this.preview = this.host.engine.dragPreview(this.view);
        return this.preview;
    }

    /** A new view: worked out again on the next tick, and shown. */
    private see(view: DragView): void {
        this.view = view;
        this.preview = null;
        this.showing = true;
        // An answer found on the layout shown before: its stack area is that layout's.
        this.previous = null;
        if (!view.effect) this.held = null;
    }

    /**
     * The landing at the pointer: the workspace on screen under it, the
     * zone there, and whether it takes effect now (Z-5). Over another
     * workspace than last time, the slot closes and nothing is in effect
     * there; over the tab's own bar, it is back in its stack.
     */
    private locate(): void {
        this.moves = false;
        this.pending = null;
        const { engine, workspace, places } = this.host;
        const p = this.pointer;
        this.located = { x: p.x, y: p.y };
        if (this.overBar) {
            this.left = null;
            this.over = wsKey(this.origin);
            if (this.view.closed || this.view.effect) this.see({ ...this.view, closed: false, effect: null });
            this.landing = { kind: "cancel" };
            return;
        }
        const output = outputAt(workspace.screens, p);
        if (!output) {
            this.landing = { kind: "cancel" };
            return;
        }
        const key = places.keyOf(output);
        const k = wsKey(key);
        if (k !== this.over) {
            this.over = k;
            this.left = null;
            this.see({ ...this.view, closed: true, effect: null });
        }
        if (engine.state.workspaces.get(k)?.tiling === false) {
            this.landing = { kind: "loose", key };
            return;
        }
        const preview = this.current();
        // Inside the area that gave the stack zone in effect, it holds, whatever the layout that made room says there.
        const hold = this.held?.ws === k && inside(p, this.held.area) ? preview.target : null;
        const target = hold ?? engine.dropTarget(key, { x: p.x, y: p.y }, preview, this.previous?.key === k ? this.previous.target : null);
        if (!hold) this.previous = target && { key: k, target };
        const effect = this.view.effect;
        // The zone in effect (held, or the same zone found again), or none as before: nothing changes.
        const same = target === preview.target || (!!target && !!effect && JSON.stringify(target.zone) === JSON.stringify(effect.zone));
        if (!same && !this.floating && !this.wait(key, target)) this.pending = target ? { kind: "drop", key, zone: target.zone } : { kind: "cancel" };
        const shown = this.current();
        this.landing = this.view.effect && shown.target ? { kind: "zone", key: this.view.effect.ws, target: shown.target } : { kind: "cancel" };
    }

    /**
     * The pointer is over another zone than the one in effect (target;
     * null: none, its own slot): it takes effect once the pointer has been
     * out of the zone in effect for the delay, else the host wakes the
     * drag when it has. Whether it took effect.
     */
    private wait(key: WorkspaceKey, target: DropTarget | null): boolean {
        const delay = !this.view.closed && !this.view.effect ? SLOT_DELAY : ZONE_DELAY;
        const now = this.host.now();
        if (this.left === null) this.left = now;
        if (now - this.left < delay) {
            this.host.wake(this.left + delay - now);
            return false;
        }
        this.left = null;
        // A zone in effect closes the slot (Z-5).
        this.see({ ...this.view, closed: this.view.closed || !!target, effect: target && { ws: key, zone: target.zone } });
        this.held = target?.zone.kind === "stack" && target.area ? { ws: wsKey(key), area: { ...target.area } } : null;
        return true;
    }

    /**
     * The frame the window will have in a tile at r (the engine's
     * rectangle): the tile's pixels (KWIN-NOTES.md 43) inside the root's
     * padding, full at the work area's edges and half between tiles (6).
     */
    private frameAt(key: WorkspaceKey, r: Rect): Rect {
        const area = this.host.engine.state.workspaces.get(wsKey(key))?.area ?? r;
        const padding = this.host.padding(key);
        const [left, top] = [Math.round(r.x), Math.round(r.y)];
        const [right, bottom] = [Math.round(r.x + r.width), Math.round(r.y + r.height)];
        const inset = (edge: number, outer: number) => (Math.abs(edge - Math.round(outer)) < 1 ? padding : padding / 2);
        const x = left + inset(left, area.x);
        const y = top + inset(top, area.y);
        return { x, y, width: right - inset(right, area.x + area.width) - x, height: bottom - inset(bottom, area.y + area.height) - y };
    }
}

/** A window's size. */
export interface Size {
    width: number;
    height: number;
}

/** The slot of layout holding win; null if none does. */
function slotOf(layout: LayoutNode | null, win: WinRef): Extract<LayoutNode, { kind: "slot" }> | null {
    if (!layout) return null;
    if (layout.kind === "slot") return layout.windows.indexOf(win) >= 0 ? layout : null;
    for (const child of layout.children) {
        const found = slotOf(child, win);
        if (found) return found;
    }
    return null;
}

/** Whether r holds p. */
function inside(p: Point, r: Rect): boolean {
    return p.x >= r.x && p.x < r.x + r.width && p.y >= r.y && p.y < r.y + r.height;
}

/** The output whose geometry holds p; else the nearest one. */
export function outputAt(screens: Output[], p: Point): Output | null {
    let best: Output | null = null;
    let distance = Infinity;
    for (const o of screens) {
        const g = o.geometry;
        const d = Math.max(g.x - p.x, 0, p.x - (g.x + g.width - 1)) + Math.max(g.y - p.y, 0, p.y - (g.y + g.height - 1));
        if (d < distance) [best, distance] = [o, d];
    }
    return best;
}

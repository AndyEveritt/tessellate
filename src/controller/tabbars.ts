// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The stacks' tab bars (PLAN.md, "Window stacks"): after each tick, which
// stacks show a bar, where and with which tabs, sent to the UI (src/ui
// TabBars) only when it changed; and the user's input on a bar, turned into
// what the keys already do: activating a member (which makes it the tab
// shown), closing it, tab cycling (Engine.cycleTarget) and reorderTab; and a
// tab dragged out of its bar, which the controller drags as it drags a
// window by its title bar (drag.ts).

import type { Window } from "kwin-api";
import type { Workspace } from "kwin-api/qml";
import type { Command, CycleDirection, Engine, LayoutNode, Node, NodeId, Point, WinRef, WorkspaceKey } from "../engine/index.js";
import type { Driver } from "../driver/index.js";
import type { Rect, TabBarHandlers, TabBars, TabBarView } from "../ui/index.js";
import type { Places } from "./places.js";

/** What the tab bars need from the controller. */
export interface TabBarHost {
    readonly engine: Engine;
    readonly workspace: Workspace;
    readonly places: Places;
    readonly driver: Driver;
    readonly bars: TabBars;
    /** The layout on screen of a workspace (by wsKey): the engine's, or a drag's preview of it. */
    layout(k: string): LayoutNode | null;
    /** The KWin window of a window the controller manages; null if gone. */
    window(ref: WinRef): Window | null;
    /** The WinRef of a window the controller manages; null for any other. */
    ref(w: Window): WinRef | null;
    /** Whether the window is being dragged (out of its tile, under the pointer). */
    moving(ref: WinRef): boolean;
    /** The member whose tab is dragged out of its bar, while that drag lasts; else null. */
    dragged(): WinRef | null;
    /** Runs f on the next tick, under the controller's guard. */
    later(f: () => void): void;
    /** Runs an engine command now (inside a tick). */
    run(cmd: Command): void;
    /** ref's tab is dragged out of its bar, the pointer at point (back over the bar if overBar): starts or moves the drag. */
    dragTab(ref: WinRef, point: Point, overBar: boolean): void;
    /** ref's tab dragged out is released at point: dropped there, or cancelled. */
    dropTab(ref: WinRef, point: Point, dropped: boolean): void;
}

/** Calls f with the id of every stack in the tree. */
export function forEachStack(node: Node | null, f: (id: NodeId) => void): void {
    if (node?.kind === "stack") f(node.id);
    else if (node?.kind === "group") node.children.forEach((c) => forEachStack(c, f));
}

/** The slots of a layout that draw a tab bar (stacks). */
function headerSlots(node: LayoutNode | null, out: Extract<LayoutNode, { kind: "slot" }>[] = []): Extract<LayoutNode, { kind: "slot" }>[] {
    if (node?.kind === "split") node.children.forEach((c) => headerSlots(c, out));
    else if (node?.header) out.push(node);
    return out;
}

export class TabBarSync {
    /** What each bar there is was last sent, as a string to compare ("" while hidden), by stack id. */
    private readonly sent = new Map<NodeId, string>();
    /** Each bar shown, by the member it is above. */
    private readonly over = new Map<Window, Rect>();
    /** What each bar shown was last sent, by stack id. */
    private readonly views = new Map<NodeId, TabBarView>();

    constructor(private readonly host: TabBarHost) {}

    /** What the bars call on the user's input: each acts on the next tick. */
    handlers(): TabBarHandlers {
        const { host } = this;
        return {
            select: (w) => host.later(() => this.select(w)),
            close: (w) => host.later(() => {
                if (host.ref(w) !== null) w.closeWindow();
            }),
            cycle: (w, dir) => host.later(() => this.cycle(w, dir)),
            reorder: (w, index) => host.later(() => {
                const ref = host.ref(w);
                if (ref !== null) host.run({ kind: "reorderTab", win: ref, index });
            }),
            dragOut: (w, x, y, overBar) => host.later(() => {
                const ref = host.ref(w);
                if (ref !== null) host.dragTab(ref, { x, y }, overBar);
            }),
            dragEnd: (w, x, y, dropped) => host.later(() => {
                const ref = host.ref(w);
                if (ref !== null) host.dropTab(ref, { x, y }, dropped);
            }),
        };
    }

    /**
     * Shows the bar of every stack on a workspace on screen with tiling on
     * and not in monocle, as its layout on screen has it (a drag's preview
     * too), once the driver has its tiles, and none while one of its
     * members is being dragged by its title bar; hides the bars of the other stacks
     * and removes those of stacks that are gone. The bar a tab is dragged
     * out of holds the pointer (TabStrip.qml), which a new list of tabs or
     * hiding it would end: it keeps its tabs, and stays, till the drag ends
     * (where its stack shows without the tab, it shows the tab dimmed).
     */
    update(): void {
        const { engine, places } = this.host;
        const views = new Map<NodeId, TabBarView>();
        const stacks = new Set<NodeId>();
        engine.state.workspaces.forEach((ws, k) => {
            forEachStack(ws.root, (id) => stacks.add(id));
            if (!ws.tiling || ws.monocle || !places.visible(ws.key)) return;
            for (const slot of headerSlots(this.host.layout(k))) {
                const view = this.view(ws.key, slot.id, slot.windows, slot.visible);
                if (view) views.set(slot.id, view);
            }
        });
        const dragged = this.host.dragged();
        if (dragged !== null) this.views.forEach((last, id) => {
            if (!last.tabs.some((t) => this.host.ref(t.window) === dragged)) return;
            const now = views.get(id);
            const tabs = last.tabs.map((t) => now?.tabs.find((n) => n.window === t.window) ?? t);
            views.set(id, now ? { ...now, tabs, active: tabs.findIndex((t) => t.window === now.above) } : last);
        });
        this.over.clear();
        views.forEach((view) => this.over.set(view.above, view.rect));
        const scale = Math.max(1, ...this.host.workspace.screens.map((o) => o.devicePixelRatio));
        views.forEach((view, id) => {
            const key = JSON.stringify([view.rect, view.desktops.map((d) => d.id), view.tabs.map((t) => [this.host.ref(t.window), t.title]), view.active, scale]);
            if (this.sent.get(id) === key) return;
            this.sent.set(id, key);
            this.views.set(id, view);
            this.host.bars.show(id, view);
        });
        this.sent.forEach((key, id) => {
            if (views.has(id)) return;
            this.views.delete(id);
            if (!stacks.has(id)) {
                this.sent.delete(id);
                this.host.bars.remove(id);
            } else if (key !== "") {
                this.sent.set(id, "");
                this.host.bars.hide(id);
            }
        });
    }

    /** The rectangle of the bar shown above w (the stack's member shown), as last updated; null if none. */
    barOver(w: Window): Rect | null {
        return this.over.get(w) ?? null;
    }

    /** Removes every bar: the controller stops. */
    dispose(): void {
        const ids = [...this.sent.keys()];
        this.sent.clear();
        this.over.clear();
        this.views.clear();
        ids.forEach((id) => this.host.bars.remove(id));
    }

    private view(key: WorkspaceKey, id: NodeId, members: WinRef[], visible: WinRef): TabBarView | null {
        const { host } = this;
        const rect = host.driver.tabBarRect(key, id);
        const above = host.window(visible);
        const desktop = host.workspace.desktops.find((d) => d.id === key.desktop);
        if (!rect || rect.width <= 0 || rect.height <= 0 || !above || !desktop || members.some((ref) => host.moving(ref))) return null;
        const tabs = members.map((ref) => host.window(ref)).filter((w): w is Window => !!w).map((window) => ({ window, title: window.caption }));
        return { rect, desktops: [desktop], above, tabs, active: tabs.findIndex((t) => t.window === above) };
    }

    /**
     * Activates the member, as a click on a task would: the focus command
     * KWin's activation sends makes it the tab shown. KWin reports no
     * activation of the active window (KWIN-NOTES.md 89), so for that one
     * the focus command is sent here.
     */
    private select(w: Window): void {
        const ref = this.host.ref(w);
        if (ref === null) return;
        if (this.host.workspace.activeWindow === w) this.host.run({ kind: "focus", win: ref });
        else this.host.workspace.activeWindow = w;
    }

    /** The next or previous tab of the stack holding w, on the workspace where that stack is on screen. */
    private cycle(w: Window, dir: CycleDirection): void {
        const { engine, places } = this.host;
        const ref = this.host.ref(w);
        const key = ref === null ? undefined : (engine.state.windows.get(ref) ?? [])
            .map((m) => engine.state.workspaces.get(m.ws)?.key)
            .find((k) => !!k && places.visible(k));
        const target = key && ref !== null ? engine.cycleTarget(key, dir, ref) : null;
        const next = target === null ? null : this.host.window(target);
        if (next) this.select(next);
    }
}

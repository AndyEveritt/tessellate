// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Where KWin's windows and workspaces are, as engine WorkspaceKeys: output
// by Output.name and desktop by VirtualDesktop.id (the driver's
// convention), activity by id.

import type { Output, VirtualDesktop, Window } from "kwin-api";
import type { Workspace } from "kwin-api/qml";
import type { Rect, SetAreaCommand, WorkspaceKey } from "../engine/index.js";

/** ClientAreaOption.MaximizeArea (kwin-api enums.ts, a const enum the bundle can't import): the area tiles fill (tile.cpp absoluteGeometry). */
const MAXIMIZE_AREA = 2;

export class Places {
    constructor(private readonly workspace: Workspace) {}

    /**
     * The current activity. Without kactivitymanagerd KWin reports "" here
     * while listing one null activity, so then every window counts as on ""
     * and there is one activity.
     */
    currentActivity(): string {
        return this.workspace.currentActivity;
    }

    /**
     * The workspaces a window is on: one per activity (a window on several
     * activities, or on all, is in each one's tree: PLAN.md, Activities), on
     * its output, and on its desktop. A window on several desktops floats
     * (rules.ts); it is kept on the current desktop if it is on it, else on
     * its first one.
     */
    keysOf(w: Window): WorkspaceKey[] {
        const output = w.output ? w.output.name : "";
        const desktop = this.desktopOf(w);
        return this.activitiesOf(w).map((activity) => ({ activity, output, desktop }));
    }

    /** The workspace on screen on output: the current activity and the output's current desktop. */
    keyOf(output: Output): WorkspaceKey {
        return { activity: this.currentActivity(), output: output.name, desktop: this.currentDesktopOf(output).id };
    }

    /** Whether the workspace is on screen: its activity is current and its desktop is its output's current one. */
    visible(key: WorkspaceKey): boolean {
        if (key.activity !== this.currentActivity()) return false;
        const output = this.output(key.output);
        return !!output && this.currentDesktopOf(output).id === key.desktop;
    }

    /** setArea for every workspace there can be: each activity, output and desktop (PLAN.md, Engine interface). */
    areas(): SetAreaCommand[] {
        const out: SetAreaCommand[] = [];
        for (const o of this.workspace.screens) {
            const area = rect(this.workspace.clientArea(MAXIMIZE_AREA, o, this.workspace.currentDesktop));
            const output = rect(o.geometry);
            for (const activity of this.activities()) {
                for (const d of this.workspace.desktops) out.push({ kind: "setArea", ws: { activity, output: o.name, desktop: d.id }, area, output });
            }
        }
        return out;
    }

    private activities(): string[] {
        const all = this.workspace.activities;
        return all.indexOf(this.currentActivity()) < 0 ? [this.currentActivity()] : all.slice();
    }

    private activitiesOf(w: Window): string[] {
        const all = this.activities();
        if (all.length === 1) return all;
        const on = w.activities.filter((a) => all.indexOf(a) >= 0);
        return on.length > 0 ? on : all;
    }

    private desktopOf(w: Window): string {
        const desktops: VirtualDesktop[] = w.desktops;
        const current = w.output ? this.currentDesktopOf(w.output) : this.workspace.currentDesktop;
        if (desktops.length === 0 || desktops.indexOf(current) >= 0) return current.id;
        return (desktops[0] as VirtualDesktop).id;
    }

    /** The desktop output shows: KWin 6.6 and older have one for every output, and no currentDesktopForScreen (KWIN-NOTES.md 201). */
    currentDesktopOf(output: Output): VirtualDesktop {
        const perOutput = this.perOutputDesktops() ? this.workspace.currentDesktopForScreen(output) : null;
        return perOutput ?? this.workspace.currentDesktop;
    }

    /** Shows desktop on output: on every output in KWin 6.6 and older (KWIN-NOTES.md 201). */
    showDesktop(desktop: VirtualDesktop, output: Output): void {
        if (this.perOutputDesktops()) this.workspace.setCurrentDesktopForScreen(desktop, output);
        else this.workspace.currentDesktop = desktop;
    }

    private perOutputDesktops(): boolean {
        // Typed as always there, by kwin-api's 6.8 declarations.
        return typeof (this.workspace.currentDesktopForScreen as unknown) === "function";
    }

    private output(name: string): Output | undefined {
        return this.workspace.screens.find((o) => o.name === name);
    }
}

function rect(r: Rect): Rect {
    return { x: r.x, y: r.y, width: r.width, height: r.height };
}

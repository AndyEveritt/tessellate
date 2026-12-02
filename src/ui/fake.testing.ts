// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// A Ui for unit tests: it records what the controller last asked each
// highlight and tab bar to show and the move indicator to flash, as
// FocusFrame.qml and TabBar.qml would draw them, and the OSD messages, and
// plays the user's input on a bar.

import type { VirtualDesktop, Window } from "kwin-api";
import type { Flash, Highlight, Osd, OsdMessage, Rect, TabBarHandlers, TabBars, TabBarView, Ui } from "./index.js";

export interface Shown {
    rect: Rect;
    desktops: readonly VirtualDesktop[];
    above: readonly Window[];
}

export class FakeHighlight implements Highlight {
    /** What it shows now; null while hidden. */
    shown: Shown | null = null;
    /** Calls so far, oldest first. */
    readonly calls: ("show" | "hide")[] = [];

    /** borderWidth: as main.qml sets FocusFrame.qml's (3 by default). */
    constructor(readonly borderWidth = 3) {}

    show(rect: Rect, desktops: readonly VirtualDesktop[], above: readonly Window[]): void {
        this.shown = { rect: { ...rect }, desktops: [...desktops], above: [...above] };
        this.calls.push("show");
    }

    hide(): void {
        this.shown = null;
        this.calls.push("hide");
    }
}

export class FakeFlash implements Flash {
    /** What it was last flashed around; null once hidden (by the controller: the QML hides it itself, later). */
    shown: Shown | null = null;
    /** Every flash so far, oldest first. */
    readonly flashes: Shown[] = [];

    flash(rect: Rect, desktops: readonly VirtualDesktop[], above: readonly Window[]): void {
        this.shown = { rect: { ...rect }, desktops: [...desktops], above: [...above] };
        this.flashes.push(this.shown);
    }

    hide(): void {
        this.shown = null;
    }
}

export class FakeTabBars implements TabBars {
    /** Each bar there is, by stack id: what it shows, or null while hidden. */
    readonly bars = new Map<string, TabBarView | null>();
    /** Calls so far, oldest first, as "show <id>" and so on. */
    readonly calls: string[] = [];
    /** What the bars send the user's input to. */
    handlers: TabBarHandlers | null = null;

    bind(handlers: TabBarHandlers): void {
        this.handlers = handlers;
    }

    show(id: string, view: TabBarView): void {
        this.bars.set(id, { ...view, desktops: [...view.desktops], tabs: view.tabs.map((t) => ({ ...t })) });
        this.calls.push(`show ${id}`);
    }

    hide(id: string): void {
        if (this.bars.has(id)) this.bars.set(id, null);
        this.calls.push(`hide ${id}`);
    }

    remove(id: string): void {
        this.bars.delete(id);
        this.calls.push(`remove ${id}`);
    }

    /** The bars shown now. */
    shown(): TabBarView[] {
        return [...this.bars.values()].filter((v): v is TabBarView => v !== null);
    }
}

export class FakeOsd implements Osd {
    /** Every message shown, oldest first. */
    readonly shown: OsdMessage[] = [];

    show(message: OsdMessage): void {
        this.shown.push({ ...message });
    }
}

export class FakeUi implements Ui {
    readonly focus: FakeHighlight;
    readonly selection: FakeHighlight;
    readonly destination = new FakeFlash();
    readonly tabBars = new FakeTabBars();
    readonly osd = new FakeOsd();

    constructor(borderWidth = 3) {
        this.focus = new FakeHighlight(borderWidth);
        this.selection = new FakeHighlight(borderWidth);
    }
}

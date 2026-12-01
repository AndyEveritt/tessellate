// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// A Ui for unit tests: it records what the controller last asked each
// highlight to show, as FocusFrame.qml would draw it.

import type { VirtualDesktop, Window } from "kwin-api";
import type { Highlight, Rect, Ui } from "./index.js";

export interface Shown {
    rect: Rect;
    desktops: readonly VirtualDesktop[];
    above: readonly Window[];
}

export class FakeHighlight implements Highlight {
    readonly borderWidth = 3;
    /** What it shows now; null while hidden. */
    shown: Shown | null = null;
    /** Calls so far, oldest first. */
    readonly calls: ("show" | "hide")[] = [];

    show(rect: Rect, desktops: readonly VirtualDesktop[], above: readonly Window[]): void {
        this.shown = { rect: { ...rect }, desktops: [...desktops], above: [...above] };
        this.calls.push("show");
    }

    hide(): void {
        this.shown = null;
        this.calls.push("hide");
    }
}

export class FakeUi implements Ui {
    readonly focus = new FakeHighlight();
    readonly selection = new FakeHighlight();
}

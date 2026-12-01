// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The UI the controller drives. The QML side (package/contents/ui) owns the
// internal windows; package/contents/ui/main.qml passes its objects to the
// Controller's constructor as a Ui, so src/ never touches QML.

import type { VirtualDesktop, Window } from "kwin-api";

/** A rectangle in global logical pixels (a KWin QRect or QRectF, or a plain object). */
export interface Rect {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
}

/**
 * An accent border around a rectangle (FocusFrame.qml). Input-transparent,
 * never activated, not in Alt+Tab, Overview or the task manager.
 */
export interface Highlight {
    /** The border's width in logical px (FocusFrame.qml, default 3); the selection's outer half is as wide. */
    readonly borderWidth?: number;
    /**
     * Shows it around `rect` (for focus, a window's frame geometry: the border
     * goes outside it, into the gap), on `desktops` ([] = all; for focus, the
     * window's desktops), kept directly above each of `above` (the highlighted
     * windows), so windows raised over those cover it too. Call it again on
     * every change of any of them; it moves at once and fades only in and
     * out. Hide it for fullscreen windows and in monocle (PLAN.md, Visual
     * integration).
     */
    show(rect: Rect, desktops: readonly VirtualDesktop[], above: readonly Window[]): void;
    /** Hides it (fading out at the global animation speed). */
    hide(): void;
}

export interface Ui {
    /** The active-window highlight: a border in the gap around the window. */
    readonly focus: Highlight;
    /** The selection highlight: a thicker border and a translucent accent fill. */
    readonly selection: Highlight;
}

function noHighlight(): Highlight {
    return { show() {}, hide() {} };
}

/** A UI that draws nothing, for a controller constructed without one. */
export const NO_UI: Ui = { focus: noHighlight(), selection: noHighlight() };

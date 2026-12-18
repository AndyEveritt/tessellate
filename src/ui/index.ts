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
     * out. Hide it for fullscreen windows (PLAN.md, Visual integration).
     */
    show(rect: Rect, desktops: readonly VirtualDesktop[], above: readonly Window[]): void;
    /** Hides it (fading out at the global animation speed). */
    hide(): void;
}

/**
 * The move indicator: FocusFrame.qml's selection look, around where a
 * keyboard move put a node, shown for a moment and then faded out on its
 * own (PLAN.md, Visual integration).
 */
export interface Flash {
    /**
     * Shows it around `rect` on `desktops`, kept directly above each of
     * `above`, as Highlight.show does, for FocusFrame.qml's flashTime (it
     * follows the animation speed), then fades it out. Called again
     * meanwhile, it moves there at once and starts its time again.
     */
    flash(rect: Rect, desktops: readonly VirtualDesktop[], above: readonly Window[]): void;
    /** Hides it now (fading out at the global animation speed). */
    hide(): void;
}

/** One tab of a stack's tab bar: a member and the title it shows (its icon is the window's). */
export interface Tab {
    readonly window: Window;
    /** The window's caption when the controller last looked. */
    readonly title: string;
}

/** What a stack's tab bar shows (TabBar.qml; PLAN.md, "Window stacks"). */
export interface TabBarView {
    /** Where it goes, in global logical px: over the stack's header tile (Driver.tabBarRect). */
    readonly rect: Rect;
    /** The stack's desktop: KWin draws the bar and gives it input there only (KWIN-NOTES.md 65). */
    readonly desktops: readonly VirtualDesktop[];
    /** The member shown: the bar is kept directly above it, so a window raised over the stack covers both. */
    readonly above: Window;
    /** The members, in tab order. */
    readonly tabs: readonly Tab[];
    /** Index in tabs of the member shown (the engine's active member): the selected tab. */
    readonly active: number;
}

/** What a tab bar asks for on the user's input; the controller acts on it on its next tick. */
export interface TabBarHandlers {
    /** A click on a tab: activate that member, which makes it the tab shown. */
    select(window: Window): void;
    /** A middle click on a tab, or its close button: close that member. */
    close(window: Window): void;
    /** The wheel over the bar of the stack holding window: the next or previous tab, wrapping. */
    cycle(window: Window, dir: "next" | "previous"): void;
    /** A tab dragged within its bar and dropped so that it ends up at index, in tab order. */
    reorder(window: Window, index: number): void;
    /**
     * window's tab is dragged out of its bar: the pointer is at (x, y),
     * global logical px, back over its own bar if overBar. Called on each
     * motion from the first one past the bar's threshold, until dragEnd.
     */
    dragOut(window: Window, x: number, y: number, overBar: boolean): void;
    /**
     * The tab dragged out is released at (x, y): dropped there if dropped,
     * else cancelled (released over its own bar, which reorders it as
     * reorder says, or TabBars.cancelDrag).
     */
    dragEnd(window: Window, x: number, y: number, dropped: boolean): void;
}

/** One tab bar per stack (TabBars.qml), by the stack's node id. */
export interface TabBars {
    /** Where the bars send the user's input; the controller calls it once, when it starts. */
    bind(handlers: TabBarHandlers): void;
    /** Shows stack id's bar as view says, making it the first time. Call it again on any change. */
    show(id: string, view: TabBarView): void;
    /** Hides it (its stack is off screen, in monocle or not tiled now), keeping it for later. */
    hide(id: string): void;
    /** Destroys it: its stack is gone. */
    remove(id: string): void;
    /**
     * Escape (CancelKey): the bar whose tab is dragged out, if any, ends
     * that drag, reported as cancelled (dragEnd), and the rest of the press
     * does nothing.
     */
    cancelDrag(): void;
}

/**
 * Escape while a drag lasts (CancelKey.qml): a global shortcut, so it would
 * take every Escape press from every application (KWIN-NOTES.md 86), there
 * only while held (117). During KWin's move of a window it takes the key
 * from the move, which KWin then never cancels: it goes on until the
 * release (178).
 */
export interface CancelKey {
    /**
     * What a press of Escape calls, at once (not on the next tick, so as
     * little later input as can be comes first); it must not make the UI
     * give the key back then. The controller calls it once, when it starts.
     */
    bind(cancel: () => void): void;
    /** Takes Escape (true), or gives it back to KWin and the applications (false). */
    hold(on: boolean): void;
}

/**
 * A short message on Plasma's on-screen display, the one volume and
 * brightness use (PLAN.md, Visual integration). Osd.qml picks the icon and
 * the translated text: "Tiling on", "Monocle 2 of 5", "3 windows selected".
 */
export type OsdMessage =
    | { readonly kind: "tiling"; readonly on: boolean }
    /** Monocle on, showing window index (1-based) of count, in the order it cycles; count 0: no window yet. */
    | { readonly kind: "monocle"; readonly on: true; readonly index: number; readonly count: number }
    | { readonly kind: "monocle"; readonly on: false }
    /** The selection holds count windows (1: back to the focused window alone). */
    | { readonly kind: "selected"; readonly count: number }
    /** The current desktop swapped places with another, named `name` before the swap (Swap Desktop). */
    | { readonly kind: "desktopSwapped"; readonly name: string }
    /** How applying or restoring the key preset went (KeyPreset.qml shows these itself; "busy" shows nothing). */
    | { readonly kind: "keyPreset"; readonly result: "applied" | "already" | "restored" | "nothing" | "failed" | "busy" }
    /** Why Tessellate doesn't start here (src/controller/support.ts), shown as it is: main.qml sends it, not the controller. */
    | { readonly kind: "unsupported"; readonly reason: string };

/** Plasma's OSD (Osd.qml). Without plasmashell (a headless session) nothing shows and nothing fails. */
export interface Osd {
    show(message: OsdMessage): void;
}

export interface Ui {
    /** The active-window highlight: a border in the gap around the window. */
    readonly focus: Highlight;
    /** The selection highlight: a thicker border and a translucent accent fill. */
    readonly selection: Highlight;
    /** The move indicator: where a keyboard move put a node, for a moment. */
    readonly destination: Flash;
    /** The stacks' tab bars. */
    readonly tabBars: TabBars;
    /** On-screen messages for the keyboard actions whose result isn't plain to see. */
    readonly osd: Osd;
    /** Escape, taken while a drag lasts. */
    readonly cancelKey: CancelKey;
}

function noHighlight(): Highlight {
    return { show() {}, hide() {} };
}

/** A UI that draws nothing, for a controller constructed without one. */
export const NO_UI: Ui = {
    focus: noHighlight(),
    selection: noHighlight(),
    destination: { flash() {}, hide() {} },
    tabBars: { bind() {}, show() {}, hide() {}, remove() {}, cancelDrag() {} },
    osd: { show() {} },
    cancelKey: { bind() {}, hold() {} },
};

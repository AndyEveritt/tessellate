// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Test helpers (not shipped): a Controller on a fake KWin, with its ticks
// run by hand, and KWin's tile trees in a short notation.

import { LayoutDirection, type Tile, type Window } from "kwin-api";
import { vi } from "vitest";
import { FakeKWin, type FakeKWinOptions, type FakeWindowOptions } from "../driver/fake-kwin.testing.js";
import { FakeUi } from "../ui/fake.testing.js";
import { Controller, type ControllerOptions } from "./index.js";

/**
 * A tile tree as text: a group is row[...] (Horizontal) or column[...]
 * (Vertical), a leaf the captions of its windows joined by "+", or "_" if
 * it has none; a root with one leaf child is that leaf, and an empty root
 * is "empty".
 */
export function treeOf(root: Tile): string {
    const show = (t: Tile): string => {
        if (t.tiles.length === 0) return t.windows.length > 0 ? t.windows.map((w) => w.caption).join("+") : "_";
        return `${t.layoutDirection === LayoutDirection.Vertical ? "column" : "row"}[${t.tiles.map(show).join(", ")}]`;
    };
    if (root.tiles.length === 0) return "empty";
    if (root.tiles.length === 1 && root.tiles[0]!.tiles.length === 0) return show(root.tiles[0]!);
    return show(root);
}

/**
 * A fake KWin (made and filled by `before`, so the controller adopts its
 * windows), then a controller on it, with a clock of its own that stands
 * still until advanced (`advance`), as main.qml's Clock.qml would run.
 */
export function setup(opts: FakeKWinOptions = {}, before: (kwin: FakeKWin) => void = () => {}, options: Partial<ControllerOptions> = {}) {
    const kwin = new FakeKWin(opts);
    before(kwin);
    // "Tessellate started" and "stopped".
    vi.spyOn(console, "info").mockImplementation(() => {});
    const ticks: (() => void)[] = [];
    const log: string[] = [];
    const ui = new FakeUi();
    let time = 0;
    let wait: { at: number; f: () => void } | null = null;
    const clock = {
        now: () => time,
        after: (ms: number, f: () => void) => {
            wait = { at: time + ms, f };
        },
    };
    const controller = new Controller(kwin.workspace, ui, { callLater: (f) => ticks.push(f), log: (m) => log.push(m), clock, ...options });
    /** Lets clients ack, and runs the pending ticks, until none is left. */
    const settle = (): void => {
        kwin.flush();
        for (let i = 0; ticks.length > 0; i++) {
            if (i > 20) throw new Error("the controller keeps scheduling ticks");
            ticks.splice(0).forEach((f) => f());
            kwin.flush();
        }
    };
    /** Lets ms pass: the clock's wait is called if it is due by then, and the ticks run. */
    const advance = (ms: number): void => {
        time += ms;
        const due = wait && wait.at <= time ? wait : null;
        if (due) wait = null;
        due?.f();
        settle();
    };
    /** The tile tree of output o's root on desktop d (default: the first output, the current desktop). */
    const tree = (o = 0, d = kwin.currentDesktop): string => treeOf(kwin.rootTile(kwin.outputs[o]!, d));
    /** Opens a window, as a client would; KWin activates it first, as it does every new window by default. */
    const open = (caption: string, opts: Partial<FakeWindowOptions> = {}): Window =>
        kwin.addWindow({ caption, desktops: [kwin.currentDesktop], active: true, ...opts });
    settle();
    return { kwin, controller, ui, ticks, log, settle, advance, tree, open };
}

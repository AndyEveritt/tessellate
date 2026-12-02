// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The controller against the fake KWin: telling its own writes from the
// user's, reading sizes back, parking maximised, fullscreen and minimised
// windows, drops, and the focus frame.

import { LayoutDirection } from "kwin-api";
import { describe, expect, it, vi } from "vitest";
import { wsKey } from "../engine/index.js";
import { setup } from "./setup.testing.js";

const KEY = { activity: "activity-1", output: "Virtual-0", desktop: "desktop-1" };
const FULL = { x: 0, y: 0, width: 1600, height: 900 };

function two() {
    const t = setup({ outputs: [{ name: "Virtual-0", geometry: FULL }, { name: "Virtual-1", geometry: { x: 1600, y: 0, width: 1600, height: 900 } }] });
    const a = t.open("a");
    const b = t.open("b");
    t.settle();
    const root = t.kwin.rootTile(t.kwin.outputs[0]!, t.kwin.currentDesktop);
    const weights = () => {
        const layout = t.controller.engine.layout(KEY);
        return layout?.kind === "split" ? layout.weights : null;
    };
    return { ...t, a, b, root, weights };
}

describe("Controller: echoes and read-back", () => {
    it("takes the echoes of its own writes for what they are: nothing is applied again", () => {
        const t = setup();
        t.open("a");
        const apply = vi.spyOn(t.controller.driver, "apply");
        t.open("b");
        t.settle();
        expect(apply).toHaveBeenCalledTimes(1);
        expect(t.kwin.writes.length).toBeGreaterThan(0);
        t.kwin.writes.length = 0;
        t.settle();
        expect(t.kwin.writes).toEqual([]);
    });

    it("reads back sizes the user changed in KWin's tiles, and writes nothing in return", () => {
        const t = two();
        t.kwin.editGeometry(t.root.tiles[0]!, { x: 0, y: 0, width: 0.3, height: 1 });
        t.kwin.writes.length = 0;
        t.settle();
        expect(t.weights()).toEqual([expect.closeTo(0.3, 9), expect.closeTo(0.7, 9)]);
        expect(t.kwin.writes).toEqual([]);
    });

    it("rebuilds the layout when the user changed the tiles' shape", () => {
        const t = two();
        t.kwin.editSplit(t.root.tiles[1]!, LayoutDirection.Vertical);
        t.settle();
        expect(t.tree()).toBe("row[a, b]");
    });

    it("reads an edge drag back once, when it ends", () => {
        const t = two();
        t.kwin.startResize(t.a);
        t.kwin.editGeometry(t.root.tiles[0]!, { x: 0, y: 0, width: 0.4, height: 1 });
        t.settle();
        expect(t.weights()).toEqual([0.5, 0.5]);
        t.kwin.finishResize(t.a);
        t.settle();
        expect(t.weights()).toEqual([expect.closeTo(0.4, 9), expect.closeTo(0.6, 9)]);
    });

    it("puts a dropped window back in its slot, and leaves the layout alone while it is dragged", () => {
        const t = two();
        const slot = t.b.tile;
        t.kwin.startMove(t.b);
        t.open("c");
        t.settle();
        expect(t.b.tile).toBe(null);
        expect(t.tree()).toBe("row[a, _]");
        t.kwin.finishMove(t.b);
        t.settle();
        expect(t.tree()).toBe("row[a, column[b, c]]");
        expect(t.b.tile).not.toBe(slot);
        expect(t.b.tile).toBe(t.root.tiles[1]!.tiles[0]);
    });

    it("moves a window dropped on another output there", () => {
        const t = two();
        t.kwin.startMove(t.b);
        // Dragged there: its output follows its frame (KWIN-NOTES.md 93).
        t.b.frameGeometry = { x: 1700, y: 100, width: 400, height: 300 };
        t.settle();
        expect(t.b.output).toBe(t.kwin.outputs[1]);
        t.kwin.finishMove(t.b);
        t.settle();
        expect([t.tree(0), t.tree(1)]).toEqual(["a", "b"]);
    });
});

describe("Controller: parking", () => {
    it("parks a maximised window and puts it back in its slot when unmaximised", () => {
        const t = two();
        t.a.setMaximize(true, true);
        t.settle();
        expect(t.tree()).toBe("b");
        expect([t.a.tile, t.a.frameGeometry, t.a.maximizeMode]).toEqual([null, FULL, 3]);
        t.a.setMaximize(false, false);
        t.settle();
        expect(t.tree()).toBe("row[a, b]");
    });

    it("parks a minimised window and puts it back when KWin shows it again", () => {
        const t = two();
        t.a.minimized = true;
        t.settle();
        expect(t.tree()).toBe("b");
        t.kwin.activate(t.a);
        t.settle();
        expect(t.tree()).toBe("row[a, b]");
        expect(t.a.frameGeometry).toEqual({ x: 8, y: 8, width: 788, height: 884 });
    });

    it("parks a fullscreen window, which keeps the whole output when the driver lets go of it", () => {
        const t = two();
        t.b.fullScreen = true;
        t.settle();
        expect(t.tree()).toBe("a");
        expect([t.b.tile, t.b.frameGeometry, t.b.fullScreen]).toEqual([null, FULL, true]);
        t.b.fullScreen = false;
        t.settle();
        expect(t.tree()).toBe("row[a, b]");
        expect(t.b.frameGeometry).toEqual({ x: 804, y: 8, width: 788, height: 884 });
    });

    it("unmaximises a workspace's maximised windows when a window opens there (COSMIC)", () => {
        const t = two();
        t.a.setMaximize(true, true);
        t.settle();
        t.open("c");
        t.settle();
        expect(t.a.maximizeMode).toBe(0);
        expect(t.controller.engine.state.workspaces.get(wsKey(KEY))?.parked.size).toBe(0);
        // a comes back beside b, its sibling when it left; c had wrapped b.
        expect(t.tree()).toBe("row[row[a, b], c]");
    });
});

describe("Controller: the focus frame", () => {
    it("goes around the active tiled window, above it, and follows it", () => {
        const t = two();
        expect(t.ui.focus.shown).toEqual({ rect: t.b.frameGeometry, desktops: t.b.desktops, above: [t.b] });
        t.kwin.activate(t.a);
        t.settle();
        expect(t.ui.focus.shown?.above).toEqual([t.a]);
        t.kwin.editGeometry(t.root.tiles[0]!, { x: 0, y: 0, width: 0.25, height: 1 });
        t.kwin.flush();
        expect(t.ui.focus.shown?.rect).toEqual({ x: 8, y: 8, width: 388, height: 884 });
        expect(t.ui.selection.calls).toEqual([]);
    });

    it("is hidden for a floating, fullscreen or dragged window, and when nothing is focused", () => {
        const t = two();
        const dialog = t.open("dialog", { type: { transient: true } });
        t.settle();
        expect(t.ui.focus.shown).toBe(null);
        t.kwin.closeWindow(dialog);
        t.kwin.activate(t.b);
        t.settle();
        expect(t.ui.focus.shown).not.toBe(null);
        t.b.fullScreen = true;
        t.settle();
        expect(t.ui.focus.shown).toBe(null);
        t.b.fullScreen = false;
        t.settle();
        t.kwin.startMove(t.b);
        expect(t.ui.focus.shown).toBe(null);
        t.kwin.finishMove(t.b);
        t.settle();
        expect(t.ui.focus.shown).not.toBe(null);
        t.kwin.activate(null);
        t.settle();
        expect(t.ui.focus.shown).toBe(null);
    });

    it("is hidden in monocle", () => {
        const t = two();
        t.controller.engine.apply([{ kind: "toggleMonocle", ws: KEY }]);
        t.kwin.activate(t.a);
        t.settle();
        expect(t.ui.focus.shown).toBe(null);
    });
});

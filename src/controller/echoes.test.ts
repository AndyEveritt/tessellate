// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The controller against the fake KWin: telling its own writes from the
// user's, reading sizes back, parking maximised, fullscreen and minimised
// windows, and the focus frame. Drags and drops: drag.test.ts.

import { Edge, LayoutDirection } from "kwin-api";
import { describe, expect, it, vi } from "vitest";
import { wsKey } from "../engine/index.js";
import { DEFAULT_SETTINGS } from "./settings.js";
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

    it("stops edge drags at COSMIC's minimum window size: KWin's tiles refuse them, and a window shrunk by its left edge gets it back on release", () => {
        const t = two();
        // a's right edge, the pointer near it: a keeps its minimum (360 px of 1600).
        t.kwin.startResize(t.a, { x: 797, y: 450 });
        t.kwin.dragEdge(t.root.tiles[0]!, Edge.RightEdge, -500);
        expect(t.root.tiles[0]!.relativeGeometry.width).toBe(0.5);
        t.kwin.finishResize(t.a);
        t.settle();
        expect(t.weights()).toEqual([0.5, 0.5]);
        // b's left edge: KWin would grow b's right edge instead (KWIN-NOTES.md 102), so b drops its minimum while dragged.
        t.kwin.startResize(t.b, { x: 803, y: 450 });
        t.kwin.dragEdge(t.root.tiles[1]!, Edge.LeftEdge, 700);
        expect(t.root.tiles[1]!.relativeGeometry.width).toBeCloseTo(0.0625, 9);
        // Nothing is applied during the drag, even with the workspace stale.
        const apply = vi.spyOn(t.controller.driver, "apply");
        t.controller.trigger("Tessellate Resize Left");
        t.settle();
        expect(apply).not.toHaveBeenCalled();
        t.kwin.finishResize(t.b);
        t.settle();
        expect(t.weights()).toEqual([expect.closeTo(1240 / 1600, 9), expect.closeTo(360 / 1600, 9)]);
        expect(t.root.tiles[1]!.minimumSize.width).toBeCloseTo(360 / 1600, 9);
    });

    it("gives a window its tile's size again when its slow client acks a size the tile has since given up (KWIN-NOTES.md 113)", () => {
        const t = two();
        const [a, b] = [t.a.frameGeometry, t.b.frameGeometry];
        t.kwin.activate(t.a);
        t.settle();
        const tick = () => t.ticks.splice(0).forEach((f) => f());
        t.controller.trigger("Tessellate Resize Right");
        tick();
        // KWin sends the configures for a 48 px wider and b 48 px narrower; both clients are busy.
        t.kwin.send();
        t.controller.trigger("Tessellate Resize Left");
        tick();
        // Back at the sizes the clients have: KWin applies them at once and sends nothing.
        expect([t.a.frameGeometry, t.b.frameGeometry]).toEqual([a, b]);
        // The clients ack the configures they have, which give the windows those sizes; then they fill their tiles again.
        t.settle();
        expect([t.a.frameGeometry, t.b.frameGeometry]).toEqual([a, b]);
        expect(t.weights()).toEqual([0.5, 0.5]);
    });
});

describe("Controller: a layout smaller than the work area (PLAN.md, Maximum window size)", () => {
    // Two windows at a cap of 392 px, 400 px tiles with the gap: 800 px in the middle of 1600.
    const CAP = { maxWindowWidth: 392 };
    function capped() {
        const t = setup({}, undefined, { settings: CAP });
        const a = t.open("a");
        const b = t.open("b");
        t.settle();
        const root = t.kwin.rootTile(t.kwin.outputs[0]!, t.kwin.currentDesktop);
        const widths = () => root.tiles.map((x) => x.relativeGeometry.width);
        return { ...t, a, b, root, widths };
    }

    it("puts it in spacer tiles, reads a drag between its windows back through them, and puts back an outer edge KWin moved anyway", () => {
        const t = capped();
        expect([t.tree(), t.widths()]).toEqual(["row[_, row[a, b], _]", [0.25, 0.5, 0.25]]);
        t.kwin.editGeometry(t.root.tiles[1]!.tiles[0]!, { x: 0.25, y: 0, width: 0.27, height: 1 });
        t.settle();
        const weights = () => {
            const layout = t.controller.engine.layout(KEY);
            return layout?.kind === "split" ? layout.weights : null;
        };
        expect(weights()).toEqual([expect.closeTo(0.54, 9), expect.closeTo(0.46, 9)]);
        // As if KWin's minimums hadn't held: the spacer's edge goes back, and the weights stay.
        t.root.tiles.forEach((x) => t.kwin.editMinimumSize(x, { width: 0, height: 0 }));
        t.kwin.editGeometry(t.root.tiles[0]!, { x: 0, y: 0, width: 0.3, height: 1 });
        t.settle();
        expect([t.tree(), t.widths()]).toEqual(["row[_, row[a, b], _]", [0.25, 0.5, 0.25]]);
        expect(weights()).toEqual([expect.closeTo(0.54, 9), expect.closeTo(0.46, 9)]);
    });

    it("takes a floating window KWin tiles into one of its tiles out again, a spacer or a window's", () => {
        const t = capped();
        const f = t.open("f", { type: { resourceClass: "float-me" }, frame: { x: 200, y: 100, width: 300, height: 300 } });
        t.controller.configure({ ...DEFAULT_SETTINGS, ...CAP, floatingClasses: ["float-me"] });
        t.settle();
        for (const tile of [t.root.tiles[0]!, t.root.tiles[1]!.tiles[1]!]) {
            t.kwin.dropInTile(tile, f);
            t.settle();
            expect([t.tree(), f.tile]).toEqual(["row[_, row[a, b], _]", null]);
        }
    });
});

describe("Controller: parking", () => {
    it("waits for a window KWin untiled for another screen to get there, instead of putting it back (KWIN-NOTES.md 167)", () => {
        const t = two();
        const tick = () => t.ticks.splice(0).forEach((f) => f());
        // Untiled in place, the screen it is on active: back in its tile at once.
        t.kwin.untile(t.b);
        t.settle();
        expect(t.tree()).toBe("row[a, b]");
        // KWin's Window to Next Screen: the other screen active, b untiled, its client yet to ack the move.
        t.kwin.movePointer(t.kwin.outputs[1]!);
        t.kwin.untile(t.b);
        t.kwin.flush();
        tick();
        expect(t.b.tile).toBeNull();
        // The client acks: b is on the other screen, and tiled there.
        t.kwin.sendToOutput(t.b, t.kwin.outputs[1]!);
        t.settle();
        expect([t.tree(0), t.tree(1)]).toEqual(["a", "b"]);
    });

    it("doesn't take a slow client's late ack from before KWin's Window to Screen for the user moving it back (KWIN-NOTES.md 100)", () => {
        const t = two();
        const tick = () => t.ticks.splice(0).forEach((f) => f());
        t.kwin.movePointer(t.kwin.outputs[1]!);
        t.kwin.untile(t.b);
        t.kwin.flush();
        tick();
        // Reported on the screen it went to, then, acking an older configure, on the one it left.
        t.kwin.setOutput(t.b, t.kwin.outputs[1]!);
        tick();
        t.kwin.setOutput(t.b, t.kwin.outputs[0]!);
        tick();
        expect([t.tree(0), t.tree(1)]).toEqual(["a", "b"]);
    });

    it("doesn't take a late ack for the user moving it back either when both acks come before a tick (KWIN-NOTES.md 100, 167)", () => {
        const t = two();
        const tick = () => t.ticks.splice(0).forEach((f) => f());
        t.kwin.movePointer(t.kwin.outputs[1]!);
        t.kwin.untile(t.b);
        t.kwin.flush();
        tick();
        // On a loaded host both reports come in one turn of KWin's event loop: the engine has b on neither screen yet.
        t.kwin.setOutput(t.b, t.kwin.outputs[1]!);
        t.kwin.setOutput(t.b, t.kwin.outputs[0]!);
        tick();
        expect([t.tree(0), t.tree(1)]).toEqual(["a", "b"]);
    });

    it("keeps a window in the tile it was given on that tile's screen, whatever screen KWin reports it on from its frame (KWIN-NOTES.md 100, 168, 191)", () => {
        const t = two();
        const tick = () => t.ticks.splice(0).forEach((f) => f());
        // Not the active window, which KWin's own moves take to the active screen (inTransit).
        t.kwin.activate(t.a);
        t.settle();
        // A late ack (after unlocking, of a configure from before the lock) or an old-size frame: b, still in its tile, is reported on the other screen, and back.
        t.kwin.setOutput(t.b, t.kwin.outputs[1]!);
        tick();
        expect([t.tree(0), t.tree(1)]).toEqual(["row[a, b]", "empty"]);
        t.kwin.setOutput(t.b, t.kwin.outputs[0]!);
        t.kwin.setOutput(t.b, t.kwin.outputs[1]!);
        t.settle();
        expect([t.tree(0), t.tree(1)]).toEqual(["row[a, b]", "empty"]);
        // Its client catches up, at its tile.
        t.kwin.setOutput(t.b, t.kwin.outputs[0]!);
        t.settle();
        // KWin's own Window to Screen untiles it: that is a move, followed.
        t.kwin.sendToOutput(t.b, t.kwin.outputs[1]!);
        t.settle();
        expect([t.tree(0), t.tree(1)]).toEqual(["a", "b"]);
    });

    it("sends a monitor's windows back when it comes back, also those KWin already reports there from their frames (docs/questions.md Q20, KWIN-NOTES.md 168)", () => {
        const t = two();
        const tick = () => t.ticks.splice(0).forEach((f) => f());
        const right = t.kwin.outputs[1]!;
        const c = t.open("c", { output: right });
        t.kwin.activate(t.a);
        t.settle();
        expect([t.tree(0), t.tree(1)]).toEqual(["row[a, b]", "c"]);
        t.kwin.lock();
        t.kwin.unplug(right);
        t.settle();
        expect(t.tree(0)).toBe("row[column[a, c], b]");
        // It comes back while locked; c's frame isn't drawn at its tile there, and KWin reports it on the returning monitor from it.
        t.kwin.plug(right);
        t.kwin.setOutput(c, right);
        tick();
        t.settle();
        expect([t.tree(0), t.tree(1)]).toEqual(["row[a, b]", "c"]);
        // Again, KWin putting c back in a tile there itself, its client not acking it (no tileChanged): it is sent back all the same.
        t.kwin.unplug(right);
        t.settle();
        t.kwin.stall(c, true);
        t.kwin.plug(right);
        t.kwin.setOutput(c, right);
        const root = t.kwin.rootTile(right, t.kwin.currentDesktop) as unknown as { tiles: { take(w: unknown): void }[] };
        root.tiles[0]!.take(t.kwin.impl(c));
        tick();
        t.kwin.stall(c, false);
        t.settle();
        expect([t.tree(0), t.tree(1)]).toEqual(["row[a, b]", "c"]);
    });

    it("follows a window KWin tiles on another screen that it already reported there, with no output change (its put-back, KWIN-NOTES.md 163)", () => {
        const t = two();
        const right = t.kwin.outputs[1]!;
        t.open("c", { output: right });
        t.kwin.activate(t.a);
        t.settle();
        expect([t.tree(0), t.tree(1)]).toEqual(["row[a, b]", "c"]);
        // Reported there from its frame first, which moves nothing; then KWin tiles it there itself.
        t.kwin.setOutput(t.b, right);
        t.settle();
        expect([t.tree(0), t.tree(1)]).toEqual(["row[a, b]", "c"]);
        const root = t.kwin.rootTile(right, t.kwin.currentDesktop) as unknown as { tiles: { take(w: unknown): void }[] };
        root.tiles[0]!.take(t.kwin.impl(t.b));
        t.settle();
        expect([t.tree(0), t.tree(1)]).toEqual(["a", "row[c, b]"]);
    });

    it("fits every window to its tile again once the screen unlocks: a client under the lock screen doesn't take a new size (KWIN-NOTES.md 164, 168)", () => {
        const t = two();
        const half = t.a.frameGeometry;
        t.kwin.lock();
        t.settle();
        expect(t.tree()).toBe("row[a, b]");
        // b closes while locked: a's tile is the whole screen, but a isn't drawn, so it acks at its old size, asked once more.
        t.kwin.closeWindow(t.b);
        t.settle();
        expect([t.tree(), t.a.frameGeometry]).toEqual(["a", half]);
        t.kwin.unlock();
        t.settle();
        expect(t.a.frameGeometry).toEqual({ x: 8, y: 8, width: 1584, height: 884 });
    });

    it("fits them once the screen locker has unlocked, which can come after the greeters go (a logind Unlock, KWIN-NOTES.md 164)", () => {
        const waits: (() => void)[] = [];
        const t = setup({ outputs: [{ name: "Virtual-0", geometry: FULL }] }, () => {}, { screenLock: { whenUnlocked: (done) => waits.push(done) } });
        const a = t.open("a");
        const b = t.open("b");
        t.settle();
        const half = a.frameGeometry;
        t.kwin.lock();
        t.kwin.closeWindow(b);
        t.settle();
        // The greeters go while the locker is still locked: windows aren't drawn yet, and nothing is asked of them.
        t.kwin.unlock();
        t.kwin.locked = true;
        t.settle();
        expect([waits.length, a.frameGeometry]).toEqual([1, half]);
        t.kwin.locked = false;
        waits.shift()!();
        t.settle();
        expect(a.frameGeometry).toEqual({ x: 8, y: 8, width: 1584, height: 884 });
    });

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

    it("is hidden for a floating window outside the floating layer, a fullscreen or dragged window, and when nothing is focused (floating windows: frame.test.ts)", () => {
        const t = two();
        const osd = t.open("osd", { type: { specialWindow: true } });
        t.settle();
        expect(t.ui.focus.shown).toBe(null);
        t.kwin.closeWindow(osd);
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

    it("starts on a window only once it is in its tile, not where it opened, and then follows it (KWIN-NOTES.md 144)", () => {
        const t = two();
        const c = t.open("c", { frame: { x: 500, y: 300, width: 400, height: 300 } });
        // The controller tiles c, whose client hasn't acked yet: c is still where it opened.
        t.ticks.splice(0).forEach((f) => f());
        t.kwin.send();
        expect(c.tile).not.toBe(null);
        expect(c.frameGeometry).toMatchObject({ x: 500, y: 300 });
        expect(t.ui.focus.shown).toBe(null);
        t.settle();
        expect(t.ui.focus.shown).toEqual({ rect: c.frameGeometry, desktops: c.desktops, above: [c] });
    });

    it("goes round the monocle window too, once it fills the one tile (with several screens, it shows which has focus)", () => {
        const t = two();
        t.controller.engine.apply([{ kind: "toggleMonocle", ws: KEY }]);
        t.kwin.activate(t.a);
        t.settle();
        expect(t.a.frameGeometry).toEqual({ x: 8, y: 8, width: 1584, height: 884 });
        expect(t.ui.focus.shown).toEqual({ rect: t.a.frameGeometry, desktops: t.a.desktops, above: [t.a] });
    });
});

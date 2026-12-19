// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Stacks and monocle against the fake KWin: one member shown, the others
// minimised by the driver, activation as tab selection, and the next
// member shown when the shown one closes or the user minimises it (PLAN.md,
// "Window stacks", rules 1-5).

import { describe, expect, it, vi } from "vitest";
import { wsKey } from "../engine/index.js";
import { setup } from "./setup.testing.js";

const KEY = wsKey({ activity: "activity-1", output: "Virtual-0", desktop: "desktop-1" });

const TWO_OUTPUTS = [
    { name: "Virtual-0", geometry: { x: 0, y: 0, width: 1600, height: 900 } },
    { name: "Virtual-1", geometry: { x: 1600, y: 0, width: 1600, height: 900 } },
];

function harness(outputs = TWO_OUTPUTS.slice(0, 1), desktops = 1) {
    const t = setup({ outputs, desktops });
    const press = (name: string): void => {
        t.controller.trigger(name);
        t.settle();
    };
    /** Captions of the windows not minimised. */
    const shown = () => t.kwin.windows.filter((w) => !w.minimized).map((w) => w.caption).sort();
    const active = () => t.kwin.workspace.activeWindow?.caption ?? null;
    /** Captions of the windows the engine has parked. */
    const parked = () => [...(t.controller.engine.state.workspaces.get(KEY)?.parked.keys() ?? [])]
        .map((ref) => t.kwin.windows.find((w) => String(w.internalId) === ref)?.caption);
    const win = (caption: string) => t.kwin.windows.find((w) => w.caption === caption)!;
    return { ...t, press, shown, active, parked, win };
}

/** stack[a, b, +c]: a stacked with Meta+S, then b and c join it as they open (PLAN.md D4). */
function stacked(outputs = TWO_OUTPUTS.slice(0, 1), desktops = 1) {
    const t = harness(outputs, desktops);
    t.open("a");
    t.settle();
    t.press("Tessellate Toggle Stack");
    t.open("b");
    t.settle();
    t.open("c");
    t.settle();
    return t;
}

describe("stacks: one member shown", () => {
    it("shows only the active member; the driver's minimises are no park, and their echoes apply nothing", () => {
        const t = stacked();
        expect(t.tree()).toBe("column[_, a+b+c]");
        expect([t.shown(), t.active(), t.parked()]).toEqual([["c"], "c", []]);
        const apply = vi.spyOn(t.controller.driver, "apply");
        t.settle();
        expect(apply).not.toHaveBeenCalled();
    });

    it("Next and Previous select the tab, as an activation from outside does (the task manager, Alt+Tab)", () => {
        const t = stacked();
        t.press("Tessellate Next");
        expect([t.shown(), t.active()]).toEqual([["a"], "a"]);
        t.press("Tessellate Previous");
        expect([t.shown(), t.active()]).toEqual([["c"], "c"]);
        t.kwin.activate(t.win("b"));
        t.settle();
        expect([t.shown(), t.active(), t.parked()]).toEqual([["b"], "b", []]);
    });

    it("a closed shown member: the next one shows and gets the focus it had (rule 4); a hidden one closing changes nothing", () => {
        const t = stacked();
        t.kwin.closeWindow(t.win("c"));
        t.settle();
        expect([t.shown(), t.active()]).toEqual([["b"], "b"]);
        t.kwin.closeWindow(t.win("a"));
        t.settle();
        expect([t.shown(), t.active()]).toEqual([["b"], "b"]);
    });

    it("a closed shown member with focus: the next one gets it at once, before KWin can give it to a window beside the stack", () => {
        const t = harness();
        t.open("x");
        t.settle();
        t.open("a");
        t.settle();
        t.press("Tessellate Toggle Stack");
        t.open("b");
        t.settle();
        expect([t.tree(), t.shown(), t.active()]).toEqual(["row[x, column[_, a+b]]", ["b", "x"], "b"]);
        const activated: (string | null)[] = [];
        t.kwin.workspace.windowActivated.connect((w) => activated.push(w?.caption ?? null));
        // KWin would pick x, focused before the stack's hidden a (KWIN-NOTES.md 162).
        t.kwin.closeWindow(t.win("b"));
        t.settle();
        expect([t.shown(), t.active(), activated]).toEqual([["a", "x"], "a", ["a"]]);
    });

    it("a shown member closed while another window has focus: the next one shows, and focus stays", () => {
        const t = stacked();
        t.open("dialog", { type: { transient: true } });
        t.settle();
        t.kwin.closeWindow(t.win("c"));
        t.settle();
        expect([t.shown(), t.active()]).toEqual([["b", "dialog"], "dialog"]);
    });

    it("the user minimising the shown member parks it alone and shows the next, with focus (rule 5); restoring it makes it the active tab", () => {
        const t = stacked();
        // KWin activates the next window it can (none here: the others are minimised) before minimizedChanged (KWIN-NOTES.md 50).
        t.kwin.activate(null);
        t.win("c").minimized = true;
        t.settle();
        expect([t.shown(), t.active(), t.parked()]).toEqual([["b"], "b", ["c"]]);
        expect(t.tree()).toBe("column[_, a+b]");
        // The task manager restores it: KWin unminimises and activates it.
        t.kwin.activate(t.win("c"));
        t.settle();
        expect([t.shown(), t.active(), t.parked()]).toEqual([["c"], "c", []]);
        expect(t.tree()).toBe("column[_, a+b+c]");
    });

    it("a new window joins the stack shown; a hidden member unminimised without an activation is hidden again, never parked", () => {
        const t = stacked();
        t.open("d");
        t.settle();
        expect([t.shown(), t.active()]).toEqual([["d"], "d"]);
        t.win("a").minimized = false;
        t.settle();
        expect([t.shown(), t.active(), t.parked()]).toEqual([["d"], "d", []]);
    });

    it("a stack moved to another screen keeps its hidden members hidden on the way", () => {
        const t = stacked(TWO_OUTPUTS);
        const shownOnce: string[] = [];
        for (const c of ["a", "b"]) t.win(c).minimizedChanged.connect(() => {
            if (!t.win(c).minimized) shownOnce.push(c);
        });
        t.press("Tessellate Grow Selection");
        t.press("Tessellate Move to Screen Right");
        expect([t.tree(0), t.tree(1), t.shown(), shownOnce]).toEqual(["empty", "column[_, a+b+c]", ["c"], []]);
    });

    it("the shown tab moved to another desktop goes alone, and back in as the shown tab; the stack it leaves shows its next tab", () => {
        const t = stacked(undefined, 2);
        const [one, two] = t.kwin.desktops;
        const where = () => ["a", "b", "c"].map((c) => t.win(c).desktops.map((d) => d.id).join());
        t.press("Tessellate Move to Desktop Right");
        expect([t.kwin.currentDesktop.id, t.tree(0, two), where(), t.active()]).toEqual([two!.id, "c", [one!.id, one!.id, two!.id], "c"]);
        t.press("Tessellate Move to Desktop Left");
        expect([t.kwin.currentDesktop.id, t.tree(0, one), where()]).toEqual([one!.id, "column[_, a+b+c]", [one!.id, one!.id, one!.id]]);
        expect([t.shown(), t.active()]).toEqual([["c"], "c"]);
        // The desktop left is laid out once it is shown again (KWIN-NOTES.md 215).
        t.press("Tessellate Move to Desktop Right");
        t.kwin.setCurrentDesktop(one!);
        t.settle();
        expect([t.tree(0, one), t.tree(0, two), t.shown()]).toEqual(["column[_, a+b]", "c", ["b", "c"]]);
    });

    it("a new stack is selected (D19), also when its first window takes focus from a window it hides, so it moves whole", () => {
        const t = harness(undefined, 2);
        const [, two] = t.kwin.desktops;
        for (const c of ["a", "b", "c"]) {
            t.open(c);
            t.settle();
        }
        t.press("Tessellate Grow Selection");
        t.press("Tessellate Toggle Stack");
        // c had focus: the driver gives it to b, the first window, before it hides c.
        expect([t.tree().replace("c+b", "b+c"), t.active(), t.shown()]).toEqual(["row[a, column[_, b+c]]", "b", ["a", "b"]]);
        expect(t.ui.selection.shown?.above.map((w) => w.caption)).toEqual(["b"]);
        t.press("Tessellate Move to Desktop Right");
        expect(["a", "b", "c"].map((c) => t.win(c).desktops[0] === two)).toEqual([false, true, true]);
        // The user's own activation ends the selection.
        t.kwin.activate(t.win("c"));
        t.settle();
        expect([t.active(), t.ui.selection.shown]).toEqual(["c", null]);
    });

    it("a stack narrowed from its left edge keeps its hidden members, whose old-size frames KWin reports on the next screen", () => {
        const t = harness(TWO_OUTPUTS);
        t.open("x");
        t.settle();
        t.open("a");
        t.settle();
        t.press("Tessellate Toggle Stack");
        t.open("b");
        t.settle();
        t.open("c");
        t.settle();
        expect([t.tree(0), t.shown()]).toEqual(["row[x, column[_, a+b+c]]", ["c", "x"]]);
        // Each key moves the x|stack edge 48 px right, to the minimum width. Hidden, a and b keep their
        // 794 px at the body's new left edge (KWIN-NOTES.md 168), so KWin soon has them on Virtual-1.
        for (let i = 0; i < 12; i++) t.press("Tessellate Resize Right");
        expect(t.win("c").frameGeometry.width).toBeLessThan(400);
        expect(["a", "b"].map((c) => t.win(c).output.name)).toEqual(["Virtual-1", "Virtual-1"]);
        expect([t.tree(0), t.tree(1), t.shown(), t.parked()]).toEqual(["row[x, column[_, a+b+c]]", "empty", ["c", "x"], []]);
        // Shown, a fills the stack's tile on Virtual-0 (re-fit) and stays in the stack; so does b, back again.
        // (The re-fit manages a shown member again, which puts it last in the tile's windows.)
        const members = (o: number) => t.tree(o).replace(/\w(\+\w)+/g, (m) => m.split("+").sort().join("+"));
        t.press("Tessellate Next");
        t.press("Tessellate Next");
        expect([members(0), t.tree(1), t.shown(), t.active()]).toEqual(["row[x, column[_, a+b+c]]", "empty", ["b", "x"], "b"]);
        expect([t.win("b").output.name, t.win("b").frameGeometry]).toEqual(["Virtual-0", t.win("c").frameGeometry]);
        t.press("Tessellate Resize Left");
        expect([members(0), t.tree(1)]).toEqual(["row[x, column[_, a+b+c]]", "empty"]);
    });

    it("a window KWin reports on another screen while still in its tile stays put, a hidden member or a shown window", () => {
        const t = harness(TWO_OUTPUTS);
        for (const c of ["x", "a", "b", "c"]) {
            t.open(c);
            t.settle();
            if (c === "a") t.press("Tessellate Toggle Stack");
        }
        expect([t.tree(0), t.shown()]).toEqual(["row[x, column[_, a+b+c]]", ["c", "x"]]);
        // As after an output comes back: KWin re-reads each window's output from its frame, which a client on a
        // locked screen hasn't redrawn in its tile (KWIN-NOTES.md 168). Neither moves: KWin's own moves untile.
        t.kwin.setOutput(t.win("a"), t.kwin.outputs[1]!);
        t.kwin.setOutput(t.win("x"), t.kwin.outputs[1]!);
        t.settle();
        expect([t.tree(0), t.tree(1)]).toEqual(["row[x, column[_, a+b+c]]", "empty"]);
    });
});

describe("monocle: one window shown", () => {
    it("shows the focused window, cycles with Next and Previous, and shows every window again when it ends", () => {
        const t = harness();
        for (const c of ["a", "b", "c"]) {
            t.open(c);
            t.settle();
        }
        t.press("Tessellate Toggle Monocle");
        expect([t.shown(), t.active()]).toEqual([["c"], "c"]);
        t.press("Tessellate Next");
        expect([t.shown(), t.active()]).toEqual([["a"], "a"]);
        t.press("Tessellate Previous");
        expect([t.shown(), t.active()]).toEqual([["c"], "c"]);
        // A new window shows; closed, the one focused before it shows again, with focus.
        t.open("d");
        t.settle();
        expect([t.shown(), t.active()]).toEqual([["d"], "d"]);
        t.kwin.closeWindow(t.win("d"));
        t.settle();
        expect([t.shown(), t.active()]).toEqual([["c"], "c"]);
        t.press("Tessellate Toggle Monocle");
        expect([t.shown(), t.parked()]).toEqual([["a", "b", "c"], []]);
    });
});

describe("giving windows back", () => {
    it("Meta+Y off and unloading unminimise every member the driver hid, and only those", () => {
        const t = stacked();
        t.open("x");
        t.settle();
        t.kwin.activate(null);
        t.win("x").minimized = true;
        t.kwin.activate(t.win("c"));
        t.settle();
        expect(t.shown()).toEqual(["c"]);
        t.press("Tessellate Toggle Tiling");
        expect(t.shown()).toEqual(["a", "b", "c"]);
        t.press("Tessellate Toggle Tiling");
        expect(t.shown()).toEqual(["c"]);
        t.controller.dispose();
        expect(t.shown()).toEqual(["a", "b", "c"]);
    });
});

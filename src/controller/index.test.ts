// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The controller against the fake KWin: windows coming and going, batching,
// focus, workspaces on and off screen. What counts is the tile tree KWin
// ends up with.

import { LayoutDirection } from "kwin-api";
import { describe, expect, it, vi } from "vitest";
import { wsKey } from "../engine/index.js";
import { setup, treeOf } from "./setup.testing.js";

const DESKTOP = { activity: "activity-1", output: "Virtual-0", desktop: "desktop-1" };

describe("Controller: windows", () => {
    it("adopts KWin's windows at start, as if each had opened in turn, and gives each workspace its area", () => {
        const t = setup({}, (kwin) => {
            for (const c of ["a", "b", "c"]) kwin.addWindow({ caption: c, desktops: [kwin.currentDesktop] });
        });
        expect(t.tree()).toBe("row[a, column[b, c]]");
        expect(t.controller.engine.state.workspaces.get(wsKey(DESKTOP))?.area).toEqual({ x: 0, y: 0, width: 1600, height: 900 });
    });

    it("tiles new windows COSMIC-style: the second splits the first along its longer side, the third the focused one; closing collapses", () => {
        const t = setup();
        const a = t.open("a");
        t.settle();
        expect(t.tree()).toBe("a");
        expect(a.frameGeometry).toEqual({ x: 8, y: 8, width: 1584, height: 884 });
        t.open("b");
        t.settle();
        expect(t.tree()).toBe("row[a, b]");
        const c = t.open("c");
        t.settle();
        expect(t.tree()).toBe("row[a, column[b, c]]");
        t.kwin.activate(a);
        t.open("d");
        t.settle();
        expect(t.tree()).toBe("row[column[a, d], column[b, c]]");
        t.kwin.closeWindow(c);
        t.settle();
        expect(t.tree()).toBe("row[column[a, d], b]");
    });

    it("floats dialogs, transients and fixed-size windows, and ignores panels", () => {
        const t = setup();
        t.open("a");
        const dialog = t.open("dialog", { type: { transient: true } });
        const fixed = t.open("fixed", { type: { minSize: { width: 300, height: 200 }, maxSize: { width: 300, height: 200 } } });
        t.open("panel", { type: { dock: true, normalWindow: false } });
        t.settle();
        expect(t.tree()).toBe("a");
        expect([dialog.tile, fixed.tile]).toEqual([null, null]);
        expect(t.controller.engine.state.windows.get(String(dialog.internalId))).toEqual([{ ws: wsKey(DESKTOP), floating: true }]);
        expect(t.controller.engine.state.windows.has("{fake-window-4}")).toBe(false);
    });

    it("floats a window put on all desktops, and tiles it again when it is back on one", () => {
        const t = setup({ desktops: 2 });
        const [one] = t.kwin.desktops;
        t.open("a");
        const b = t.open("b");
        t.settle();
        b.desktops = [];
        t.settle();
        expect(t.tree()).toBe("a");
        b.desktops = [one!];
        t.settle();
        expect(t.tree()).toBe("row[a, b]");
    });

    it("floats a shell surface where it was put, and re-places a window as its client or the user changes both skip flags", () => {
        const t = setup();
        t.open("a");
        const settings = t.open("panel settings", { frame: { x: 500, y: 600, width: 400, height: 250 }, type: { skipTaskbar: true, skipSwitcher: true } });
        t.settle();
        expect(t.tree()).toBe("a");
        expect(settings.tile).toBeNull();
        expect(settings.frameGeometry).toEqual({ x: 500, y: 600, width: 400, height: 250 });
        // Set after it maps: it floats once both are set, and tiles again once one is cleared.
        const b = t.open("b");
        t.settle();
        expect(t.tree()).toBe("row[a, b]");
        b.skipTaskbar = true;
        t.settle();
        expect(t.tree()).toBe("row[a, b]");
        b.skipSwitcher = true;
        t.settle();
        expect(t.tree()).toBe("a");
        b.skipTaskbar = false;
        t.settle();
        expect(t.tree()).toBe("row[a, b]");
    });

    it("leaves an invisible window alone until it becomes visible, then tiles it as a window just opened; one fading out stays", () => {
        const t = setup({}, (kwin) => {
            kwin.addWindow({ caption: "adopted", desktops: [kwin.currentDesktop], opacity: 0 });
        });
        t.open("a");
        const bridge = t.open("bridge", { opacity: 0 });
        t.settle();
        expect(t.tree()).toBe("a");
        expect(t.controller.engine.state.windows.has(String(bridge.internalId))).toBe(false);
        expect(t.kwin.windowConnections(bridge)).toBe(2);
        // Still nearly invisible is visible: it opens now (focus goes to the active window, a).
        bridge.opacity = 0.05;
        t.settle();
        expect(t.tree()).toBe("row[a, bridge]");
        // Faded out, it stays tiled, even when it is placed again.
        bridge.opacity = 0;
        bridge.desktops = [t.kwin.currentDesktop];
        t.settle();
        expect(t.tree()).toBe("row[a, bridge]");
        // An invisible window watched since the start closes: its watch goes with it.
        const adopted = t.kwin.windows.find((w) => w.caption === "adopted")!;
        expect(t.kwin.windowConnections(adopted)).toBe(2);
        t.kwin.closeWindow(adopted);
        expect(t.kwin.windowConnections(adopted)).toBe(0);
        const late = t.open("late", { opacity: 0 });
        t.settle();
        t.controller.dispose();
        expect(t.kwin.windowConnections(late)).toBe(0);
        late.opacity = 1;
        expect(t.ticks).toEqual([]);
    });

    it("moves a window KWin or the user sent to another output or desktop into that workspace's tree", () => {
        const t = setup({
            desktops: 2,
            outputs: [{ name: "Virtual-0", geometry: { x: 0, y: 0, width: 1600, height: 900 } }, { name: "Virtual-1", geometry: { x: 1600, y: 0, width: 900, height: 1600 } }],
        });
        const [one, two] = t.kwin.desktops;
        t.open("a");
        const b = t.open("b");
        const c = t.open("c");
        t.settle();
        t.kwin.sendToOutput(b, t.kwin.outputs[1]!);
        t.settle();
        expect([t.tree(0), t.tree(1)]).toEqual(["row[a, c]", "b"]);
        c.desktops = [two!];
        t.settle();
        expect(t.tree(0)).toBe("a");
        t.kwin.setCurrentDesktop(two!);
        t.settle();
        expect([t.tree(0), t.tree(0, one)]).toEqual(["c", "a"]);
    });
});

describe("Controller: batching and workspaces on screen", () => {
    it("applies every signal of one tick in one batch, with one driver apply per changed workspace", () => {
        const t = setup();
        const apply = vi.spyOn(t.controller.driver, "apply");
        for (const c of ["a", "b", "c"]) t.open(c);
        expect(t.ticks).toHaveLength(1);
        expect(t.tree()).toBe("empty");
        t.settle();
        expect(apply).toHaveBeenCalledTimes(1);
        expect(t.tree()).toBe("row[a, column[b, c]]");
    });

    it("applies a workspace off screen once its desktop becomes current", () => {
        const t = setup({ desktops: 2 });
        const [one, two] = t.kwin.desktops;
        t.open("a");
        t.kwin.addWindow({ caption: "b", desktops: [two!] });
        t.kwin.addWindow({ caption: "c", desktops: [two!] });
        t.settle();
        expect([t.tree(0, one), t.tree(0, two)]).toEqual(["a", "empty"]);
        t.kwin.setCurrentDesktop(two!);
        t.settle();
        expect(t.tree(0, two)).toBe("row[b, c]");
    });

    it("keeps a tree per activity: a window on all activities is in each, and switching activity rebuilds the shared root", () => {
        const t = setup({ activities: ["A", "B"] });
        t.open("a");
        t.open("b", { activities: ["A"] });
        t.open("c", { activities: ["B"] });
        t.settle();
        expect(t.tree()).toBe("row[a, b]");
        t.kwin.setCurrentActivity("B");
        t.settle();
        expect(t.tree()).toBe("row[a, c]");
        t.kwin.setCurrentActivity("A");
        t.settle();
        expect(t.tree()).toBe("row[a, b]");
    });

    it("skips placement for an expected arrival (the engine already moved it there)", () => {
        const t = setup({ outputs: [{ name: "Virtual-0", geometry: { x: 0, y: 0, width: 1600, height: 900 } }, { name: "Virtual-1", geometry: { x: 1600, y: 0, width: 1600, height: 900 } }] });
        t.open("a");
        const b = t.open("b");
        t.settle();
        const apply = vi.spyOn(t.controller.engine, "apply");
        t.controller.expectArrival(String(b.internalId), { ...DESKTOP, output: "Virtual-1" });
        t.kwin.sendToOutput(b, t.kwin.outputs[1]!);
        t.settle();
        expect(apply.mock.calls.flat(2).filter((c) => c.kind === "add")).toEqual([]);
    });
});

describe("Controller: stopping", () => {
    it("puts back the user's own layout on dispose, with every window visible: the user's in their tiles, the rest at their own size", () => {
        let userTiles = "";
        const t = setup({}, (kwin) => {
            const root = kwin.rootTile(kwin.outputs[0]!, kwin.currentDesktop);
            kwin.editSplit(root, LayoutDirection.Horizontal);
            const a = kwin.addWindow({ caption: "a", desktops: [kwin.currentDesktop] });
            kwin.dropInTile(root.tiles[1]!, a);
            kwin.flush();
            userTiles = treeOf(root);
        });
        const b = t.open("b");
        const c = t.open("c");
        c.minimized = true;
        t.settle();
        expect(t.tree()).toBe("row[a, b]");
        t.controller.dispose();
        t.kwin.flush();
        expect(userTiles).toBe("row[_, a]");
        expect(t.tree()).toBe(userTiles);
        expect([b.tile, b.frameGeometry, c.minimized]).toEqual([null, { x: 100, y: 100, width: 300, height: 200 }, true]);
        expect(t.ui.focus.shown).toBe(null);
    });
});

describe("Controller: robustness", () => {
    it("catches a failing handler, logs it once with its context, and carries on", () => {
        const t = setup({ desktops: 2 });
        const [, two] = t.kwin.desktops;
        vi.spyOn(t.controller.driver, "apply").mockImplementationOnce(() => { throw new Error("boom"); }).mockImplementationOnce(() => { throw new Error("boom"); });
        t.open("a");
        t.settle();
        t.open("b");
        t.settle();
        expect(t.log).toHaveLength(1);
        expect(t.log[0]).toMatch(/^Tessellate: applying .*desktop-1.* failed \(logged once\): boom/);
        vi.mocked(t.controller.driver.apply).mockRestore();
        t.kwin.addWindow({ caption: "c", desktops: [two!] });
        t.kwin.setCurrentDesktop(two!);
        t.settle();
        expect(t.tree(0, two)).toBe("c");
    });

    it("disconnects a window's signals when it closes, and everything on dispose", () => {
        const t = setup();
        const baseline = t.kwin.workspaceConnections();
        expect(baseline).toBeGreaterThan(0);
        const a = t.open("a");
        const b = t.open("b");
        t.settle();
        expect(t.kwin.windowConnections(a)).toBeGreaterThan(0);
        t.kwin.closeWindow(a);
        expect(t.kwin.windowConnections(a)).toBe(0);
        t.settle();
        t.controller.dispose();
        expect([t.kwin.windowConnections(b), t.kwin.workspaceConnections()]).toEqual([0, 0]);
        t.open("c");
        expect(t.ticks).toEqual([]);
    });
});

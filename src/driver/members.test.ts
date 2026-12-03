// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The driver shows one member of each stack and of monocle and minimises
// the others (PLAN.md, "Window stacks", approach B and rules 1-3), against
// the fake KWin.

import type { Window } from "kwin-api";
import { describe, expect, it } from "vitest";
import { findWindow, wsKey, type Command, type LayoutNode, type WorkspaceKey } from "../engine/index.js";
import { scenario } from "../engine/notation.testing.js";
import { FakeKWin } from "./fake-kwin.testing.js";
import { Driver } from "./index.js";

const KEY: WorkspaceKey = { activity: "a", output: "Virtual-0", desktop: "desktop-1" };

function setup(text: string) {
    const s = scenario(text, { key: KEY });
    const kwin = new FakeKWin({ desktops: 2 });
    const windows = new Map<string, Window>();
    const window = (ref: string): Window => {
        let w = windows.get(ref);
        if (!w) windows.set(ref, (w = kwin.addWindow({ caption: ref })));
        return w;
    };
    const driver = new Driver(kwin.workspace, { window });
    /** What happened to the windows' minimised state, in order, and whether the driver was applying then. */
    const events: string[] = [];
    const watch = (...refs: string[]) => refs.forEach((ref) => window(ref).minimizedChanged.connect(() => {
        events.push(`${window(ref).minimized ? "hide" : "show"} ${ref}${driver.applying ? "" : " (outside)"}`);
    }));
    const apply = (layout: LayoutNode | null = s.engine.layout(KEY)) => {
        driver.apply(KEY, layout);
        kwin.flush();
    };
    const run = (...cmds: Command[]) => s.engine.apply(cmds);
    const minimised = () => [...windows.keys()].filter((ref) => window(ref).minimized).sort();
    return { ...s, kwin, driver, window, events, watch, apply, run, minimised };
}

describe("Driver: one member shown", () => {
    it("minimises every member of a stack but the active one, inside its write (rule 2)", () => {
        const t = setup("row[a, stack[b, +c, d]]");
        t.watch("b", "c", "d");
        t.apply();
        expect(t.minimised()).toEqual(["b", "d"]);
        expect(t.events).toEqual(["hide b", "hide d"]);
        expect(["b", "c", "d"].map((r) => t.driver.hidden(r))).toEqual([true, false, true]);
        // Applying again changes nothing.
        t.apply();
        expect(t.events).toHaveLength(2);
    });

    it("shows the new tab before hiding the old one (rule 1), raised; the active member hidden hands focus to it first", () => {
        const t = setup("stack[a, +b]");
        t.apply();
        t.kwin.activate(t.window("b"));
        t.watch("a", "b");
        t.kwin.raised.length = 0;
        t.run({ kind: "focus", win: "a" });
        const activations: string[] = [];
        t.kwin.signals.windowActivated.connect((w) => activations.push(`${w?.caption} ${t.window("b").minimized ? "after" : "before"} b hid`));
        t.apply();
        expect(t.events).toEqual(["show a", "hide b"]);
        expect(t.kwin.raised).toEqual(["a"]);
        expect(activations).toEqual(["a before b hid"]);
        expect(t.kwin.workspace.activeWindow).toBe(t.window("a"));
    });

    it("re-fits a member whose tile changed while it was hidden: unmanaged, then managed again (rule 3, KWIN-NOTES.md 51)", () => {
        const t = setup("stack[a, +b]");
        t.apply();
        const full = t.window("b").frameGeometry;
        // c goes beside the stack: the body tile halves, and only b gets the new size.
        t.run({ kind: "add", ws: KEY, win: "c" });
        t.apply();
        expect(t.window("b").frameGeometry.width).toBeLessThan(full.width);
        // A minimised client acks no configure (the fake's model of 51): a hid before it got its first tile's size.
        expect(t.window("a").frameGeometry).not.toEqual(t.window("b").frameGeometry);
        t.run({ kind: "focus", win: "a" });
        t.kwin.writes.length = 0;
        t.apply();
        expect(t.window("a").frameGeometry).toEqual(t.window("b").frameGeometry);
        expect(t.kwin.writes.map((w) => w.replace(/^\S+ /, ""))).toEqual(["[0,1] unmanage a", "[0,1] manage a"]);
        // A member whose frame fits is shown without it.
        t.run({ kind: "focus", win: "b" });
        t.kwin.writes.length = 0;
        t.apply();
        expect(t.kwin.writes).toEqual([]);
    });

    it("in monocle, shows the focused window only, and cycling shows the next", () => {
        const t = setup("row[a, column[b*, c]]");
        t.run({ kind: "toggleMonocle", ws: KEY });
        t.apply();
        expect(t.minimised()).toEqual(["a", "c"]);
        t.run({ kind: "focus", win: "c" });
        t.apply();
        expect(t.minimised()).toEqual(["a", "b"]);
        // Out of monocle, every window shows in its tile again.
        t.run({ kind: "toggleMonocle", ws: KEY });
        t.apply();
        expect(t.minimised()).toEqual([]);
        expect(["a", "b", "c"].map((r) => t.driver.hidden(r))).toEqual([false, false, false]);
    });

    it("shows a hidden member that leaves the layout (floated, parked, closed) instead of leaving it minimised, once the batch ends", () => {
        const t = setup("stack[a, +b, c]");
        t.apply();
        t.apply({ kind: "slot", id: "x", windows: ["b", "c"], visible: "b", header: true });
        // Once the batch of applies ends: another root's layout could have taken it.
        expect(t.minimised()).toEqual(["a", "c"]);
        t.driver.finish();
        expect(t.minimised()).toEqual(["c"]);
        t.apply(null);
        t.driver.finish();
        expect(t.minimised()).toEqual([]);
    });

    it("leaves alone a window KWin or the user unminimised: hidden again only if it still isn't the one shown", () => {
        const t = setup("stack[a, +b]");
        t.apply();
        t.watch("a");
        t.window("a").minimized = false;
        t.driver.minimizedElsewhere("a");
        expect(t.driver.hidden("a")).toBe(false);
        t.apply();
        expect(t.events).toEqual(["show a (outside)", "hide a"]);
        expect(t.driver.hidden("a")).toBe(true);
    });

    it("never minimises a window it didn't, and restore() and release() unminimise every member it hid", () => {
        const t = setup("row[x, stack[a, +b, c]]");
        t.apply();
        t.window("x").minimized = true;
        t.driver.release(KEY);
        expect(t.minimised()).toEqual(["x"]);
        t.window("x").minimized = false;
        t.apply();
        expect(t.minimised()).toEqual(["a", "c"]);
        t.driver.restore();
        expect(t.minimised()).toEqual([]);
        expect(t.driver.hidden("a")).toBe(false);
    });
});

describe("Driver: a member carried out of its stack by its tab", () => {
    it("stays hidden in its stack's tile, the next member shown and focused first, out of the placeholder, until a layout holds it after the drag (carry)", () => {
        const t = setup("row[a, stack[b, +c]]");
        t.apply();
        t.kwin.activate(t.window("c"));
        const body = t.window("c").tile;
        t.watch("b", "c");
        // The drag's preview once c's zone, a's left side, takes effect: the stack without c, the placeholder c's.
        const zone = { kind: "split" as const, target: findWindow(t.ws.root, "a")!.node.id, dir: "left" as const };
        const preview = t.engine.dragPreview({ win: "c", activity: KEY.activity, closed: true, effect: { ws: KEY, zone } });
        t.driver.carry("c");
        t.apply(preview.layouts.get(wsKey(KEY)) ?? null);
        t.driver.finish();
        const placeholder = t.window("a").tile?.parent?.tiles[0];
        expect([t.events, t.kwin.workspace.activeWindow, t.window("c").tile, placeholder?.windows]).toEqual([["show b", "hide c"], t.window("b"), body, []]);
        expect([t.minimised(), t.driver.hidden("c")]).toEqual([["c"], true]);
        // Applied again, it stays so.
        t.apply(preview.layouts.get(wsKey(KEY)) ?? null);
        t.driver.finish();
        expect([t.events.length, t.minimised()]).toEqual([2, ["c"]]);
        // Dropped: the drag is over, and the layout the drop gives puts it in the placeholder's tile, shown.
        t.run({ kind: "drop", ws: KEY, win: "c", zone });
        t.driver.carry(null);
        t.apply();
        expect([t.window("c").tile, t.minimised(), t.events.at(-1)]).toEqual([placeholder, [], "show c"]);
    });

    it("its stack's tile gone (a stack of one), hidden out of every tile", () => {
        const t = setup("row[a, stack[+c]]");
        t.apply();
        const zone = { kind: "split" as const, target: findWindow(t.ws.root, "a")!.node.id, dir: "left" as const };
        const preview = t.engine.dragPreview({ win: "c", activity: KEY.activity, closed: true, effect: { ws: KEY, zone } });
        t.driver.carry("c");
        t.apply(preview.layouts.get(wsKey(KEY)) ?? null);
        t.driver.finish();
        expect([t.window("c").tile, t.minimised(), t.driver.hidden("c")]).toEqual([null, ["c"], true]);
        t.apply(preview.layouts.get(wsKey(KEY)) ?? null);
        t.driver.finish();
        expect(t.minimised()).toEqual(["c"]);
        // Cancelled: back in its stack, shown.
        t.driver.carry(null);
        t.apply();
        expect([t.window("c").tile?.parent?.tiles.length, t.minimised()]).toEqual([2, []]);
    });
});

describe("Driver: giving a stack back", () => {
    it("release() leaves no member tiled: the body's windows come out before KWin collapses the stack's column (KWIN-NOTES.md 105)", () => {
        const t = setup("row[a, stack[b, +c]]");
        t.apply();
        t.driver.release(KEY);
        t.kwin.flush();
        expect(["a", "b", "c"].map((r) => t.window(r).tile)).toEqual([null, null, null]);
    });
});

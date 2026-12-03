// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The stacks' tab bars as the controller drives them (tabbars.ts) on the
// fake KWin: which bars FakeUi is asked to show, where and with what, and
// what the user's input on a bar does to the windows and the engine.

import type { Window } from "kwin-api";
import { describe, expect, it } from "vitest";
import { findWindow, wsKey } from "../engine/index.js";
import { setup } from "./setup.testing.js";

const KEY = { activity: "activity-1", output: "Virtual-0", desktop: "desktop-1" };

/** A controller with windows a and b side by side; then b is stacked (Meta+S) and c joins the stack. */
function stacked() {
    const t = setup({ desktops: 2 });
    const press = (name: string): void => {
        t.controller.trigger(name);
        t.settle();
    };
    const open = (caption: string): Window => {
        const w = t.open(caption);
        t.settle();
        return w;
    };
    const a = open("a");
    const b = open("b");
    press("Tessellate Toggle Stack");
    const c = open("c");
    const bars = t.ui.tabBars;
    /** The one bar shown, as captions: tabs, the one above, the selected one. */
    const shown = () => bars.shown().map((v) => ({ tabs: v.tabs.map((x) => x.title).join(), above: v.above.caption, active: v.tabs[v.active]?.title }));
    const stackId = () => findWindow(t.controller.engine.state.workspaces.get(wsKey(KEY))!.root, String(b.internalId))!.node.id;
    return { ...t, press, open, a, b, c, bars, shown, stackId };
}

describe("tab bars: what the controller shows", () => {
    it("shows a bar per stack over its header, on its desktop, above the member shown, with a tab per member", () => {
        const t = stacked();
        expect(t.tree()).toBe("row[a, column[_, b+c]]");
        expect(t.shown()).toEqual([{ tabs: "b,c", above: "c", active: "c" }]);
        const view = t.bars.bars.get(t.stackId())!;
        expect(view.rect).toEqual(t.controller.driver.tabBarRect(KEY, t.stackId()));
        // The bar sits right on the members' frames, across their width.
        expect(view.rect).toEqual({ x: 804, y: 8, width: 788, height: 28 });
        expect(t.c.frameGeometry).toMatchObject({ x: 804, y: 36, width: 788 });
        expect(view.desktops).toEqual([t.kwin.currentDesktop]);
        // The focus frame goes round the bar and the window, as one block.
        expect(t.ui.focus.shown?.rect).toEqual({ x: 804, y: 8, width: 788, height: 884 });
        expect(t.bars.handlers).not.toBeNull();
    });

    it("sends a bar again only when what it shows changes: a title, the tab shown, the tabs", () => {
        const t = stacked();
        const calls = t.bars.calls.length;
        t.kwin.activate(t.a);
        t.settle();
        expect(t.bars.calls.length).toBe(calls);
        t.kwin.setCaption(t.b, "b renamed");
        t.settle();
        expect(t.shown()).toEqual([{ tabs: "b renamed,c", above: "c", active: "c" }]);
        t.kwin.activate(t.b);
        t.settle();
        expect(t.shown()).toEqual([{ tabs: "b renamed,c", above: "b renamed", active: "b renamed" }]);
        expect(t.bars.calls.slice(calls)).toEqual([`show ${t.stackId()}`, `show ${t.stackId()}`]);
    });

    it("hides the bar in monocle, on another desktop and with tiling off, and shows it again", () => {
        const t = stacked();
        const id = t.stackId();
        t.press("Tessellate Toggle Monocle");
        expect(t.bars.bars.get(id)).toBeNull();
        t.press("Tessellate Toggle Monocle");
        expect(t.shown()).toHaveLength(1);
        t.kwin.setCurrentDesktop(t.kwin.desktops[1]!);
        t.settle();
        expect(t.bars.bars.get(id)).toBeNull();
        t.kwin.setCurrentDesktop(t.kwin.desktops[0]!);
        t.settle();
        expect(t.shown()).toHaveLength(1);
        t.kwin.activate(t.a);
        t.press("Tessellate Toggle Tiling");
        expect(t.bars.bars.get(id)).toBeNull();
        t.press("Tessellate Toggle Tiling");
        expect(t.shown()).toHaveLength(1);
        expect(t.bars.calls.filter((c) => c.startsWith("remove"))).toEqual([]);
    });

    it("hides it while a member is dragged, and removes it when the stack goes (unstacked, or its last member closed)", () => {
        const t = stacked();
        const id = t.stackId();
        t.kwin.startMove(t.c);
        t.settle();
        expect(t.bars.bars.get(id)).toBeNull();
        // Escape, which Tessellate takes from KWin's move (KWIN-NOTES.md 178), then the release.
        t.ui.cancelKey.press();
        t.kwin.finishMove(t.c);
        t.settle();
        expect(t.shown()).toHaveLength(1);
        t.press("Tessellate Toggle Stack");
        expect(t.tree()).toBe("row[a, column[b, c]]");
        expect([t.bars.bars.has(id), t.bars.calls.at(-1)]).toEqual([false, `remove ${id}`]);
        // Unstacking left the column selected: Meta+S stacks it again, its first window shown.
        t.press("Tessellate Toggle Stack");
        const again = t.stackId();
        expect(t.shown()).toEqual([{ tabs: "b,c", above: "b", active: "b" }]);
        t.kwin.closeWindow(t.c);
        t.settle();
        expect(t.shown()).toEqual([{ tabs: "b", above: "b", active: "b" }]);
        t.kwin.closeWindow(t.b);
        t.settle();
        expect(t.bars.bars.has(again)).toBe(false);
    });

    it("removes every bar when it stops", () => {
        const t = stacked();
        t.controller.dispose();
        expect(t.bars.bars.size).toBe(0);
    });
});

describe("tab bars: the user's input", () => {
    it("a click selects the tab: KWin activates that member, which becomes the tab shown, also when it already has focus", () => {
        const t = stacked();
        t.bars.handlers!.select(t.b);
        t.settle();
        expect([t.kwin.workspace.activeWindow?.caption, t.shown()[0]?.active]).toEqual(["b", "b"]);
        // c joins with focus but b stays the tab shown until the click.
        t.kwin.activate(t.c);
        t.settle();
        t.bars.handlers!.select(t.b);
        t.settle();
        t.bars.handlers!.select(t.c);
        t.settle();
        expect(t.shown()[0]?.active).toBe("c");
    });

    it("a middle click closes the member; the wheel cycles the bar's own stack, focused or not", () => {
        const t = stacked();
        t.kwin.activate(t.a);
        t.settle();
        t.bars.handlers!.cycle(t.b, "next");
        t.settle();
        expect([t.kwin.workspace.activeWindow?.caption, t.shown()[0]?.active]).toEqual(["b", "b"]);
        t.bars.handlers!.cycle(t.b, "previous");
        t.settle();
        expect(t.shown()[0]?.active).toBe("c");
        t.bars.handlers!.close(t.b);
        t.settle();
        expect(t.tree()).toBe("row[a, column[_, c]]");
        expect(t.shown()).toEqual([{ tabs: "c", above: "c", active: "c" }]);
    });

    it("a tab dropped elsewhere in the bar reorders the stack, the tab shown kept; windows that aren't ours do nothing", () => {
        const t = stacked();
        const d = t.open("d");
        expect(t.shown()).toEqual([{ tabs: "b,c,d", above: "d", active: "d" }]);
        t.bars.handlers!.reorder(d, 0);
        t.settle();
        expect(t.shown()).toEqual([{ tabs: "d,b,c", above: "d", active: "d" }]);
        t.bars.handlers!.reorder(t.b, 2);
        t.settle();
        expect(t.shown()).toEqual([{ tabs: "d,c,b", above: "d", active: "d" }]);
        const panel = t.kwin.addWindow({ caption: "panel", type: { dock: true, normalWindow: false } });
        t.settle();
        const calls = t.bars.calls.length;
        for (const f of [() => t.bars.handlers!.select(panel), () => t.bars.handlers!.close(panel), () => t.bars.handlers!.cycle(panel, "next"), () => t.bars.handlers!.reorder(panel, 0)]) f();
        t.settle();
        expect([t.bars.calls.length, t.log]).toEqual([calls, []]);
        expect(t.kwin.windows.map((w) => w.caption)).toContain("panel");
    });
});

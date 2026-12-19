// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Stacks and monocle in a real KWin: the installed package on one output,
// real test windows and real key presses. One member of a stack (and one
// window in monocle) is shown, the others minimised (PLAN.md, "Window
// stacks", approach B); activation from anywhere selects the tab, and the
// next member shows when the shown one closes or is minimised. Every
// assertion is on what the probe reports. The tests share the session and
// run in order; screenshots go to test-artifacts/stacks/.

import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
    contains, inputFor, KWinSession, openTestWindow, Probe, REPO_ROOT, screenshot, windowByCaption,
    type InputClient, type Modifier, type ProbeState, type ProbeTile, type TestWindow,
} from "../harness/index.js";
import { installPackage, messagesFromPackage, STARTED, STOPPED, until } from "../harness/package.js";
import { describeWithKWin } from "../harness/require-kwin.js";

/** Evdev KEY_SLASH: Meta+/ is Next; with Shift it arrives as Meta+? (KWIN-NOTES.md 37). */
const SLASH = 53;

/** A probe tile tree in setup.testing.ts's notation, a leaf's captions sorted. */
function treeOf(s: ProbeState): string {
    const captions = new Map(s.windows.map((w) => [w.id, w.caption]));
    const show = (t: ProbeTile): string => {
        if (t.children.length === 0) return t.windows.length > 0 ? t.windows.map((id) => captions.get(id) ?? id).sort().join("+") : "_";
        return `${t.dir === "v" ? "column" : "row"}[${t.children.map(show).join(", ")}]`;
    };
    const root = s.tiles["Virtual-0"];
    if (!root || root.children.length === 0) return "empty";
    if (root.children.length === 1 && root.children[0]!.children.length === 0) return show(root.children[0]!);
    return show(root);
}

/** The tile a window is in. */
function tileOf(s: ProbeState, caption: string): ProbeTile | null {
    const w = windowByCaption(s, caption);
    if (!w?.tile || !w.output) return null;
    return w.tile.reduce<ProbeTile | null>((t, i) => t?.children[i] ?? null, s.tiles[w.output] ?? null);
}

describeWithKWin("stacks and monocle in a real KWin", () => {
    let session: KWinSession;
    let probe: Probe;
    let input: InputClient;
    const windows = new Map<string, TestWindow>();

    const open = async (title: string) => {
        windows.set(title, await openTestWindow(session, { title, width: 400, height: 300 }, probe));
    };
    const close = async (title: string) => {
        await windows.get(title)?.close();
        windows.delete(title);
    };
    const press = (key: string | number, modifiers: Modifier[]) => input.keyPress(key, modifiers);
    const tree = (want: string) => probe.waitFor((s) => treeOf(s) === want, { description: want });
    const caption = (s: ProbeState) => s.windows.find((w) => w.id === s.activeWindow)?.caption;
    /**
     * Waits until, of `members`, only `want` is shown: it is active, not
     * minimised, and fills its tile (less the padding); every other one is
     * minimised, in the same tile.
     */
    const shown = (want: string, members: string[]) => probe.waitFor((s) => {
        const tile = tileOf(s, want);
        const w = windowByCaption(s, want);
        return caption(s) === want && !!tile && !!w && !w.minimized && contains(tile.abs, w.frame, 0) && w.frame.width >= tile.abs.width - 16
            && members.every((c) => c === want || (windowByCaption(s, c)?.minimized === true && tileOf(s, c) === tile));
    }, { description: `only ${want} of ${members.join(", ")} shown, active, filling its tile` });
    /** Captions of the windows minimised, sorted. */
    const minimised = (s: ProbeState) => s.windows.filter((w) => w.minimized).map((w) => w.caption).sort();

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, "test-artifacts/.build/stacks-data");
        rmSync(data, { recursive: true, force: true });
        const mainQml = await installPackage(data);
        session = await KWinSession.start({ name: "stacks", outputs: 1, width: 1600, height: 900 });
        probe = await Probe.load(session);
        input = await inputFor(session);
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => session.lines.some((l) => l.endsWith(STARTED)));
    });

    afterAll(async () => {
        await session?.stop();
    });

    it("Meta+S makes a stack: windows opened then join it, and only the active member shows, the others minimised but listed", async () => {
        await open("a");
        await open("b");
        await tree("row[a, b]");
        await press("S", ["Meta"]);
        await tree("row[a, column[_, b]]");
        await open("c");
        await open("d");
        await tree("row[a, column[_, b+c+d]]");
        const s = await shown("d", ["b", "c", "d"]);
        expect(minimised(s)).toEqual(["b", "c"]);
        // Minimised, not taken out of the task manager or the switcher.
        expect(["b", "c"].map((c) => windowByCaption(s, c)!.skipTaskbar || windowByCaption(s, c)!.skipSwitcher)).toEqual([false, false]);
        await screenshot(session, "1-stack");
    });

    it("Meta+/ and Meta+? cycle the tabs; a member hidden while its tile changed fills it when shown (re-fit)", async () => {
        // The stack narrows while b and c are hidden: KWin doesn't resize minimised windows (KWIN-NOTES.md 51).
        await probe.invoke("activate", { caption: "a" });
        await press("Right", ["Meta", "Alt", "Shift"]);
        await probe.waitFor((s) => windowByCaption(s, "a")!.frame.width === 788 + 48, { description: "a 48 px wider" });
        await probe.invoke("activate", { caption: "d" });
        await shown("d", ["b", "c", "d"]);
        await press(SLASH, ["Meta"]);
        await shown("b", ["b", "c", "d"]);
        await press(SLASH, ["Meta"]);
        await shown("c", ["b", "c", "d"]);
        await press(SLASH, ["Meta", "Shift"]);
        const s = await shown("b", ["b", "c", "d"]);
        expect(windowByCaption(s, "a")!.minimized).toBe(false);
        await screenshot(session, "2-stack-cycled");
    });

    it("activation from outside selects the tab: the task manager (workspace.activeWindow), then Alt+Tab with real keys", async () => {
        await probe.invoke("activate", { caption: "d" });
        await shown("d", ["b", "c", "d"]);
        // Alt+Tab goes to the window focused before d: b, minimised, which KWin unminimises and activates.
        await input.key("Alt", true);
        await input.keyPress("Tab");
        await input.key("Alt", false);
        await shown("b", ["b", "c", "d"]);
        await screenshot(session, "3-alt-tab");
    });

    it("closing the shown member shows the next, with focus (rule 4)", async () => {
        await close("b");
        await tree("row[a, column[_, c+d]]");
        await shown("c", ["c", "d"]);
    });

    it("the user minimising the shown member parks it alone and shows the next (rule 5); restoring it makes it the active tab again", async () => {
        await session.invokeShortcut("Window Minimize");
        await tree("row[a, column[_, d]]");
        let s = await shown("d", ["d"]);
        expect(minimised(s)).toEqual(["c"]);
        await screenshot(session, "4-minimised-next");
        // The task manager restores it: KWin unminimises and activates it.
        await probe.invoke("activate", { caption: "c" });
        await tree("row[a, column[_, c+d]]");
        s = await shown("c", ["c", "d"]);
        expect(minimised(s)).toEqual(["d"]);
    });

    it("a member raised without activation stays hidden", async () => {
        await probe.invoke("raise", { caption: "d" });
        const s = await probe.dump();
        expect([caption(s), minimised(s)]).toEqual(["c", ["d"]]);
    });

    it("monocle shows exactly one window, the focused one, and Meta+/, Meta+? and the arrows cycle it", async () => {
        await press("M", ["Meta"]);
        // Tree order: a, then the stack's c and d.
        await tree("a+c+d");
        await shown("c", ["a", "c", "d"]);
        await screenshot(session, "5-monocle");
        await press(SLASH, ["Meta"]);
        await shown("d", ["a", "c", "d"]);
        await press(SLASH, ["Meta"]);
        await shown("a", ["a", "c", "d"]);
        await press(SLASH, ["Meta", "Shift"]);
        await shown("d", ["a", "c", "d"]);
        await session.invokeShortcut("Tessellate Focus Left");
        await shown("c", ["a", "c", "d"]);
        // Out of monocle, every window is back in its tile, and the stack shows c.
        await press("M", ["Meta"]);
        await tree("row[a, column[_, c+d]]");
        await shown("c", ["c", "d"]);
        await probe.waitFor((s) => minimised(s).join() === "d" && windowByCaption(s, "a")!.frame.width === 788 + 48, { description: "a back in its tile" });
    });

    it("the shown tab moved to another desktop goes alone, and back into its stack; Meta+U first takes the whole stack", async () => {
        const one = probe.latest().currentDesktop!;
        const two = (await probe.invoke("createDesktop", { name: "Two" })) as string;
        const on = (s: ProbeState, c: string) => windowByCaption(s, c)?.desktops.join();
        const move = (dir: string) => session.invokeShortcut(`Tessellate Move to Desktop ${dir}`);
        const at = (desktop: string, want: string) => probe.waitFor((s) => s.currentDesktop === desktop && treeOf(s) === want, { description: `${want} on ${desktop === one ? "desktop one" : "desktop Two"}, shown` });
        await move("Right");
        await at(two, "c");
        await probe.waitFor((s) => on(s, "c") === two && on(s, "d") === one && caption(s) === "c", { description: "c moved alone, with focus" });
        await move("Left");
        await at(one, "row[a, column[_, c+d]]");
        await shown("c", ["c", "d"]);
        // The whole stack, selected.
        await press("U", ["Meta"]);
        await probe.waitFor((s) => !!windowByCaption(s, "Tessellate selection"), { description: "the stack selected" });
        await move("Right");
        await at(two, "column[_, c+d]");
        await move("Left");
        await at(one, "row[a, column[_, c+d]]");
        await press("U", ["Meta", "Shift"]);
        await shown("c", ["c", "d"]);
        // The stack a tab leaves shows its next tab, once its desktop is shown again (KWIN-NOTES.md 215).
        await open("y");
        await shown("y", ["c", "d", "y"]);
        await move("Right");
        await at(two, "y");
        await probe.invoke("setDesktop", { desktop: one });
        await at(one, "row[a, column[_, c+d]]");
        await probe.waitFor((s) => minimised(s).join() === "c", { description: "d shown in the stack y left" });
        await close("y");
        await probe.invoke("activate", { caption: "c" });
        await shown("c", ["c", "d"]);
    });

    it("Meta+Y and unloading leave nothing minimised that the user didn't minimise", async () => {
        await open("x");
        await tree("row[a, column[_, c+d+x]]");
        await session.invokeShortcut("Window Minimize");
        await tree("row[a, column[_, c+d]]");
        // x was the last member: d, the one before it, shows.
        await shown("d", ["c", "d"]);
        await probe.waitFor((s) => minimised(s).join() === "c,x", { description: "x parked, c hidden" });
        await press("Y", ["Meta"]);
        await probe.waitFor((s) => s.windows.every((w) => !w.tile) && minimised(s).join() === "x", { description: "tiling off: only x minimised" });
        await press("Y", ["Meta"]);
        await tree("row[a, column[_, c+d]]");
        await probe.waitFor((s) => minimised(s).length === 2, { description: "a member hidden again" });
        await session.unloadScript("tessellate");
        await until(session, STOPPED, () => session.lines.some((l) => l.endsWith(STOPPED)));
        const s = await probe.waitFor((x) => minimised(x).join() === "x" && x.windows.every((w) => !w.tile), { description: "only x minimised, nothing tiled" });
        expect(minimised(s)).toEqual(["x"]);
        await screenshot(session, "6-after-unload");
        expect(messagesFromPackage(session)).toEqual([]);
        expect(session.lines.filter((l) => l.includes("Tessellate:") && l.includes("failed"))).toEqual([]);
    });
});

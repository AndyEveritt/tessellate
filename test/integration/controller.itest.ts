// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Tessellate in a real KWin: the installed package (as `make package` builds
// it) loaded into a headless session with two outputs, real test windows,
// and every assertion on what the probe reports of KWin's tiles and windows.
// The tests share the session and run in order; screenshots go to
// test-artifacts/controller/.

import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
    contains, KWinSession, openTestWindow, pointerDrag, Probe, REPO_ROOT, screenshot, windowByCaption,
    type ProbeState, type ProbeTile, type TestWindow, type TestWindowOptions,
} from "../harness/index.js";
import { installPackage, messagesFromPackage, run, scripting, STARTED, STOPPED, until } from "../harness/package.js";
import { describeWithKWin } from "../harness/require-kwin.js";

const FOCUS_FRAME = "Tessellate focus frame";

/** A probe tile tree in setup.testing.ts's notation: row[...], column[...], a leaf's captions joined by "+" or "_". */
function treeOf(s: ProbeState, output: string): string {
    const captions = new Map(s.windows.map((w) => [w.id, w.caption]));
    const show = (t: ProbeTile): string => {
        if (t.children.length === 0) return t.windows.length > 0 ? t.windows.map((id) => captions.get(id) ?? id).join("+") : "_";
        return `${t.dir === "v" ? "column" : "row"}[${t.children.map(show).join(", ")}]`;
    };
    const root = s.tiles[output];
    if (!root || root.children.length === 0) return "empty";
    if (root.children.length === 1 && root.children[0]!.children.length === 0) return show(root.children[0]!);
    return show(root);
}

/** A root's tiles without windows or pixels: what the user's layout is. */
function shapeOf(t: ProbeTile | null | undefined): unknown {
    const n = (x: number) => Math.round(x * 1e6) / 1e6;
    return t && { dir: t.dir, rel: [t.rel.x, t.rel.y, t.rel.width, t.rel.height].map(n), min: t.min, padding: t.padding, children: t.children.map(shapeOf) };
}

/** The tile a window is in, by its path, on the output it is on. */
function tileOf(s: ProbeState, caption: string): ProbeTile | null {
    const w = windowByCaption(s, caption);
    if (!w?.tile || !w.output) return null;
    return w.tile.reduce<ProbeTile | null>((t, i) => t?.children[i] ?? null, s.tiles[w.output] ?? null);
}

describeWithKWin("Tessellate in a real KWin", () => {
    let session: KWinSession;
    let probe: Probe;
    const windows = new Map<string, TestWindow>();
    /** Each output's root as the user had it before Tessellate started (KWin's default three columns). */
    let userLayout: Record<string, unknown>;
    let secondDesktop = "";
    let mainQml = "";

    const open = async (title: string, opts: Partial<TestWindowOptions> = {}): Promise<TestWindow> => {
        const w = await openTestWindow(session, { title, width: 400, height: 300, ...opts }, probe);
        windows.set(title, w);
        return w;
    };
    const close = async (...titles: string[]): Promise<void> => {
        for (const title of titles) {
            await windows.get(title)?.close();
            windows.delete(title);
        }
    };
    const tree = (want: string, output = "Virtual-0") =>
        probe.waitFor((s) => treeOf(s, output) === want, { description: `${output}: ${want}` });
    /** Every tiled window fills its tile (less the padding), so KWin has applied the layout. */
    const settled = (s: ProbeState) => s.windows.every((w) => !w.tile || contains(tileOf(s, w.caption)?.abs ?? w.frame, w.frame, 0));
    /** Waits until each window's frame is [x, y, width, height]. */
    const frames = (want: Record<string, number[]>) => probe.waitFor((s) => Object.entries(want).every(([caption, f]) => {
        const g = windowByCaption(s, caption)?.frame;
        return !!g && [g.x, g.y, g.width, g.height].join() === f.join();
    }), { description: `frames ${JSON.stringify(want)}` });
    const shortcut = async (caption: string, name: string) => {
        await probe.invoke("activate", { caption });
        await probe.waitFor((s) => windowByCaption(s, caption)?.id === s.activeWindow, { description: `${caption} active` });
        await session.invokeShortcut(name);
    };

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, "test-artifacts/.build/controller-data");
        rmSync(data, { recursive: true, force: true });
        mainQml = await installPackage(data);
        session = await KWinSession.start({ name: "controller", outputs: 2, width: 1600, height: 900 });
        probe = await Probe.load(session);
        const s = await probe.dump();
        userLayout = { "Virtual-0": shapeOf(s.tiles["Virtual-0"]), "Virtual-1": shapeOf(s.tiles["Virtual-1"]) };
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => session.lines.some((l) => l.endsWith(STARTED)));
    });

    afterAll(async () => {
        await session?.stop();
    });

    it("tiles new windows COSMIC-style with 8 px gaps, draws the focus frame around the active one, and collapses when one closes", async () => {
        await open("a");
        await tree("a");
        await open("b");
        await tree("row[a, b]");
        // KWin's padding: 8 px at the output's edges, 4 + 4 between tiles.
        await frames({ a: [8, 8, 788, 884], b: [804, 8, 788, 884] });
        // b is taller than wide, so c splits it into a column.
        await open("c");
        await tree("row[a, column[b, c]]");
        const s = await frames({ a: [8, 8, 788, 884], b: [804, 8, 788, 438], c: [804, 454, 788, 438] });
        expect(s.tiles["Virtual-0"]!.padding).toBe(8);
        const framed = await probe.waitFor((x) => settled(x) && contains(windowByCaption(x, FOCUS_FRAME)?.frame ?? { x: 0, y: 0, width: 0, height: 0 }, windowByCaption(x, "c")!.frame, 0), {
            description: "the focus frame around c",
        });
        expect(windowByCaption(framed, FOCUS_FRAME)?.frame).not.toEqual(windowByCaption(framed, "c")?.frame);
        await screenshot(session, "1-cosmic-tiling");
        await close("c");
        await tree("row[a, b]");
    });

    it("reads back a tile size the user changed and keeps it", async () => {
        await probe.invoke("setGeometry", { output: "Virtual-0", at: [0], rel: { x: 0, y: 0, width: 0.3, height: 1 } });
        await probe.waitFor((s) => Math.abs(s.tiles["Virtual-0"]!.children[0]!.rel.width - 0.3) < 1e-6, { description: "a at 0.3" });
        // b is now wider than tall, so d splits it into a row.
        await open("d");
        const s = await tree("row[a, row[b, d]]");
        expect(s.tiles["Virtual-0"]!.children[0]!.rel.width).toBeCloseTo(0.3, 6);
        await close("d");
        await tree("row[a, b]");
        await probe.invoke("setGeometry", { output: "Virtual-0", at: [0], rel: { x: 0, y: 0, width: 0.5, height: 1 } });
        await probe.waitFor((x) => Math.abs(x.tiles["Virtual-0"]!.children[0]!.rel.width - 0.5) < 1e-6 && settled(x), { description: "a at 0.5 again" });
    });

    it("floats dialogs and fixed-size windows", async () => {
        await open("e", { dialog: true });
        await tree("row[a, column[b, e]]");
        await open("fixed", { fixed: true });
        const s = await probe.waitFor((x) => !!windowByCaption(x, "fixed") && settled(x), { description: "fixed mapped" });
        expect(treeOf(s, "Virtual-0")).toBe("row[a, column[b, e]]");
        expect([windowByCaption(s, "e (dialog)")?.tile, windowByCaption(s, "fixed")?.tile]).toEqual([null, null]);
        await screenshot(session, "2-dialogs-float");
        await close("fixed", "e");
        await tree("row[a, b]");
    });

    it("parks maximised, fullscreen and minimised windows, and puts them back in their slot", async () => {
        await shortcut("a", "Window Maximize");
        let s = await tree("b");
        s = await probe.waitFor((x) => windowByCaption(x, "a")?.maximizeMode === 3, { description: "a maximised" });
        expect(windowByCaption(s, "a")?.frame).toEqual({ x: 0, y: 0, width: 1600, height: 900 });
        await screenshot(session, "3-maximised");
        await shortcut("a", "Window Maximize");
        await tree("row[a, b]");

        await shortcut("b", "Window Fullscreen");
        await tree("a");
        s = await probe.waitFor((x) => windowByCaption(x, "b")?.fullScreen === true && windowByCaption(x, "a")?.frame.width === 1584, { description: "b fullscreen" });
        // The driver let go of b; it keeps the whole output.
        s = await probe.dump();
        expect(windowByCaption(s, "b")?.frame).toEqual({ x: 0, y: 0, width: 1600, height: 900 });
        await shortcut("b", "Window Fullscreen");
        await tree("row[a, b]");

        await shortcut("b", "Window Minimize");
        await tree("a");
        await probe.invoke("activate", { caption: "b" });
        s = await tree("row[a, b]");
        await probe.waitFor(settled, { description: "b back in its tile" });
    });

    it("puts a window dragged and dropped on the same output back in its slot", async () => {
        const b = windowByCaption(probe.latest(), "b")!;
        const mark = probe.mark();
        await pointerDrag(session, { x: b.frame.x + 100, y: b.frame.y + 12 }, { x: b.frame.x + 300, y: b.frame.y + 200 }, { steps: 10 });
        // KWin untiled it on the first motion (KWIN-NOTES.md 31) and dropped it.
        await probe.waitFor((s) => s.moves.some((m) => m.id === b.id && m.ev === "start" && m.tile !== null) && s.moves.some((m) => m.id === b.id && m.ev === "finish"), {
            description: "b dragged", since: mark,
        });
        await tree("row[a, b]");
        await probe.waitFor(settled, { description: "b back in its tile" });
    });

    it("keeps an independent tree per output and per desktop", async () => {
        await shortcut("b", "Window to Next Screen");
        await tree("a");
        await tree("b", "Virtual-1");
        await open("f");
        await probe.waitFor((s) => treeOf(s, "Virtual-0") === "row[a, f]" || treeOf(s, "Virtual-1") === "row[b, f]", { description: "f tiled" });
        await screenshot(session, "4-two-outputs");
        await close("f");

        const desktop = (await probe.invoke("createDesktop", { name: "Two" })) as string;
        secondDesktop = desktop;
        const first = probe.latest().currentDesktop!;
        await probe.invoke("setDesktop", { desktop });
        await probe.waitFor((s) => s.currentDesktop === desktop, { description: "desktop Two" });
        await open("g");
        await open("h");
        const s = await probe.waitFor((x) => treeOf(x, "Virtual-0") === "row[g, h]" || treeOf(x, "Virtual-1") === "row[g, h]", { description: "g and h tiled on desktop Two" });
        expect(s.windows.filter((w) => ["a", "b"].includes(w.caption)).map((w) => w.desktops)).toEqual([[first], [first]]);
        await screenshot(session, "5-second-desktop");
        await probe.invoke("setDesktop", { desktop: first });
        await tree("a");
        await tree("b", "Virtual-1");
        await probe.invoke("setDesktop", { desktop });
        await probe.waitFor((x) => treeOf(x, "Virtual-0") === "row[g, h]" || treeOf(x, "Virtual-1") === "row[g, h]", { description: "desktop Two kept its tree" });
        await probe.invoke("setDesktop", { desktop: first });
        await probe.waitFor((x) => x.currentDesktop === first, { description: "desktop one" });
    });

    it("on unload puts back the user's layout and padding on every output and desktop, and leaves every window visible and untiled", async () => {
        await session.unloadScript("tessellate");
        await until(session, STOPPED, () => session.lines.some((l) => l.endsWith(STOPPED)));
        const layout = (x: ProbeState) => JSON.stringify({ "Virtual-0": shapeOf(x.tiles["Virtual-0"]), "Virtual-1": shapeOf(x.tiles["Virtual-1"]) });
        const visible = (x: ProbeState, caption: string) => {
            const w = windowByCaption(x, caption)!;
            const shown = x.screens.reduce((n, o) => {
                const g = o.geometry;
                const width = Math.min(w.frame.x + w.frame.width, g.x + g.width) - Math.max(w.frame.x, g.x);
                const height = Math.min(w.frame.y + w.frame.height, g.y + g.height) - Math.max(w.frame.y, g.y);
                return n + Math.max(0, width) * Math.max(0, height);
            }, 0);
            return !w.tile && !w.minimized && shown >= (w.frame.width * w.frame.height) / 2;
        };
        let s = await probe.waitFor((x) => layout(x) === JSON.stringify(userLayout), { description: "the user's layout back on both outputs" });
        // a was only ever tiled here: back at the size it opened with. b, which KWin sent to
        // the other output while tiled, keeps the size KWin gave it then.
        s = await probe.waitFor((x) => visible(x, "a") && visible(x, "b") && windowByCaption(x, "a")!.frame.width === 400, { description: "a and b visible" });
        expect(windowByCaption(s, FOCUS_FRAME)).toBeUndefined();
        await screenshot(session, "6-after-unload");
        // Desktop Two was a fresh desktop: KWin's default layout, as on desktop one.
        await probe.invoke("setDesktop", { desktop: secondDesktop });
        await probe.waitFor((x) => x.currentDesktop === secondDesktop && layout(x) === JSON.stringify(userLayout), { description: "desktop Two's layout back" });
        // Untiled while their desktop was hidden, g and h keep their tiles' size (788x884), not
        // the one they opened with: still on screen and usable.
        await probe.waitFor((x) => ["g", "h"].every((c) => visible(x, c)), { description: "g and h visible" });
        await screenshot(session, "7-after-unload-desktop-two");
        expect(messagesFromPackage(session)).toEqual([]);
        expect(session.lines.filter((l) => l.includes("Tessellate:") && l.includes("failed"))).toEqual([]);
    });

    it("takes the gap from kwinrc [Script-tessellate] gap", async () => {
        const first = probe.latest().desktops[0]!.id;
        await probe.invoke("setDesktop", { desktop: first });
        await probe.waitFor((x) => x.currentDesktop === first, { description: "desktop one" });
        await run("kwriteconfig6", ["--file", "kwinrc", "--group", "Script-tessellate", "--key", "gap", "12"], { XDG_CONFIG_HOME: session.dirs.config });
        // readConfig reads KWin's in-memory kwinrc (KWIN-NOTES.md 56), which start() rereads (71).
        await scripting(session, "start");
        const started = session.lines.filter((l) => l.endsWith(STARTED)).length;
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => session.lines.filter((l) => l.endsWith(STARTED)).length > started);
        await tree("a");
        await frames({ a: [12, 12, 1576, 876] });
        await session.unloadScript("tessellate");
        await probe.waitFor((x) => x.tiles["Virtual-0"]!.padding === 4 && !windowByCaption(x, "a")!.tile, { description: "padding 4 again" });
        expect(messagesFromPackage(session)).toEqual([]);
    });
});

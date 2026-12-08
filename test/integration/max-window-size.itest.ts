// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The maximum window size settings (PLAN.md, Maximum window size) in a real
// KWin with Tessellate installed, on a 2560x1080 output: with
// limitWindowWidth on and maxWindowWidth=1000 one window is 1000 px wide in
// the middle, a second widens the layout to two, and a third fills the
// screen. Inside the layout keyboard resize and drags move the split; its
// outer edges stay, by keyboard and by mouse, across and down. Monocle shows
// one window at the cap; maximise isn't capped. A change of the setting
// re-lays out at once, and turning the limit off takes the spacer tiles
// away; after a KWin restart the setting still holds. The tests share the
// session and run in order. Every assertion is on what the probe reports.

import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
    inputFor, KWinSession, leaves, openTestWindow, Probe, REPO_ROOT, screenshot, tilesFilled, windowByCaption,
    type InputClient, type ProbeState, type Rect, type TestWindow,
} from "../harness/index.js";
import { installPackage, messagesFromPackage, run, STARTED, until } from "../harness/package.js";
import { describeWithKWin } from "../harness/require-kwin.js";

const OUT = "Virtual-0";
const WIDTH = 2560;
const HEIGHT = 1080;
const GAP = 8;

describeWithKWin("the maximum window size in a real KWin", () => {
    let session: KWinSession;
    let probe: Probe;
    let input: InputClient;
    let mainQml = "";
    const windows = new Map<string, TestWindow>();

    const count = (line: string) => session.lines.filter((l) => l.endsWith(line)).length;
    const frame = (s: ProbeState, caption: string): Rect => windowByCaption(s, caption)!.frame;
    const near = (a: number, b: number) => Math.abs(a - b) <= 1;
    /** The rectangle the captions' frames span. */
    const span = (s: ProbeState, captions: string[]): Rect => {
        const fs = captions.map((c) => frame(s, c));
        const x = Math.min(...fs.map((f) => f.x));
        const y = Math.min(...fs.map((f) => f.y));
        return { x, y, width: Math.max(...fs.map((f) => f.x + f.width)) - x, height: Math.max(...fs.map((f) => f.y + f.height)) - y };
    };
    /** Whether r is centred on the output, across and down. */
    const centred = (r: Rect) => near(r.x + r.width / 2, WIDTH / 2) && near(r.y + r.height / 2, HEIGHT / 2);
    /** The number of empty leaf tiles in the output's root: the spacers (no stacks here, whose headers are empty too). */
    const spacers = (s: ProbeState) => (s.tiles[OUT] ? leaves(s.tiles[OUT]).filter((t) => t.windows.length === 0).length : 0);
    const placed = (captions: string[]) => (s: ProbeState) =>
        captions.every((c) => !!windowByCaption(s, c)?.tile && !windowByCaption(s, c)!.minimized) && tilesFilled(s);
    /** Waits for the captions tiled, filling their tiles, each `width` wide and `height` high (null: the work area less the gaps), their span centred. */
    const capped = (captions: string[], width: number, height: number | null, description: string) => probe.waitFor((s) => {
        if (!placed(captions)(s)) return false;
        const sized = captions.every((c) => near(frame(s, c).width, width) && near(frame(s, c).height, height ?? HEIGHT - 2 * GAP));
        return sized && centred(span(s, captions)) && spacers(s) > 0;
    }, { description });
    const setting = async (key: string, value: number | boolean) => {
        await run("kwriteconfig6", ["--file", "kwinrc", "--group", "Script-tessellate", "--key", key, String(value)], { XDG_CONFIG_HOME: session.dirs.config });
    };
    const open = async (title: string) => {
        windows.set(title, await openTestWindow(session, { title, width: 400, height: 300 }, probe));
    };
    const activate = async (caption: string) => {
        await probe.invoke("activate", { caption });
        await probe.waitFor((x) => x.activeWindow === windowByCaption(x, caption)?.id && x.stackingOrder.at(-2) === windowByCaption(x, caption)?.id, {
            description: `${caption} active and on top`,
        });
    };
    /**
     * Drags one of the caption's edges, from just outside it (KWin's resize
     * area there), by d px across it, and waits until the resize is over.
     * The probe's mark from before the press.
     */
    const drag = async (caption: string, edge: "left" | "right" | "bottom", d: number): Promise<number> => {
        await activate(caption);
        const s = probe.latest();
        const f = frame(s, caption);
        const from = edge === "bottom"
            ? { x: f.x + f.width / 2, y: f.y + f.height }
            : { x: edge === "left" ? f.x - 1 : f.x + f.width, y: f.y + f.height / 2 };
        const id = windowByCaption(s, caption)?.id;
        const mark = probe.mark();
        await input.move(from);
        await input.button("left", true);
        const steps = Math.ceil(Math.abs(d) / 10);
        for (let i = 1; i <= steps; i++) await input.move(edge === "bottom" ? { x: from.x, y: from.y + (d * i) / steps } : { x: from.x + (d * i) / steps, y: from.y });
        await input.button("left", false);
        await probe.waitFor((x) => x.moves.some((m) => m.id === id && m.ev === "finish"), { description: `${caption} resized`, since: mark });
        return mark;
    };
    /** Whether any state the probe reported since mark had the span of the captions other than `want`: an outer edge that moved, even for a moment. */
    const spanMoved = async (captions: string[], want: Rect, since: number) => {
        const moved = (s: ProbeState) => captions.every((c) => !!windowByCaption(s, c)) && JSON.stringify(span(s, captions)) !== JSON.stringify(want);
        return probe.waitFor(moved, { since, timeoutMs: 0 }).then(() => true, () => false);
    };
    const frames = (s: ProbeState, captions: string[]) => captions.map((c) => frame(s, c));
    /** Waits until the captions are back in their tiles at exactly these frames. */
    const at = (captions: string[], want: Rect[], description: string) => probe.waitFor((s) => placed(captions)(s) && frames(s, captions).every((f, i) => {
        const w = want[i]!;
        return near(f.x, w.x) && near(f.y, w.y) && near(f.width, w.width) && near(f.height, w.height);
    }), { description });

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, "test-artifacts/.build/max-window-size-data");
        rmSync(data, { recursive: true, force: true });
        mainQml = await installPackage(data);
        session = await KWinSession.start({
            name: "max-window-size", outputs: 1, width: WIDTH, height: HEIGHT, kwinrc: ["[Script-tessellate]", "limitWindowWidth=true", "maxWindowWidth=1000"],
        });
        probe = await Probe.load(session);
        input = await inputFor(session);
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => count(STARTED) === 1);
    });

    afterAll(async () => {
        if (session) expect(messagesFromPackage(session)).toEqual([]);
        await Promise.all([...windows.values()].map((w) => w.close()));
        await session?.stop();
    });

    it("lays one window out 1000 px wide in the middle of the screen, and a second widens the layout to two, centred", async () => {
        await open("a");
        let s = await capped(["a"], 1000, null, "a 1000 px wide, centred");
        expect(frame(s, "a").x).toBe(780);
        await open("b");
        s = await capped(["a", "b"], 1000, null, "a and b 1000 px wide, centred together");
        // Half the gap between them, as between any two tiles, and beside the spacers.
        expect(span(s, ["a", "b"])).toEqual({ x: 276, y: GAP, width: 2008, height: HEIGHT - 2 * GAP });
        await screenshot(session, "1-two-windows");
    });

    it("keyboard resize moves the split between the windows, and at the layout's edge shrinks from the inner edge", async () => {
        const outer = span(probe.latest(), ["a", "b"]);
        await activate("a");
        await session.invokeShortcut("Tessellate Resize Right");
        let s = await probe.waitFor((x) => placed(["a", "b"])(x) && near(frame(x, "a").width, 1048), { description: "a 48 px wider" });
        expect(frame(s, "b").width).toBe(952);
        expect(span(s, ["a", "b"])).toEqual(outer);
        // b has no neighbour to its right: its left edge moves instead, and the layout keeps its extent.
        await activate("b");
        await session.invokeShortcut("Tessellate Resize Right");
        s = await probe.waitFor((x) => placed(["a", "b"])(x) && near(frame(x, "b").width, 904), { description: "b 48 px narrower" });
        expect(frame(s, "a").width).toBe(1096);
        expect(span(s, ["a", "b"])).toEqual(outer);
    });

    it("a drag of the layout's outer edge is refused, and a drag between the windows moves the split", async () => {
        const before = frames(probe.latest(), ["a", "b"]);
        const outer = span(probe.latest(), ["a", "b"]);
        // KWin refuses the drag (the spacers' minimums, KWIN-NOTES.md 206): the edge never moves, not even mid-drag.
        let mark = await drag("b", "right", 150);
        await at(["a", "b"], before, "a and b where they were");
        expect(await spanMoved(["a", "b"], outer, mark)).toBe(false);
        mark = await drag("a", "left", -150);
        await at(["a", "b"], before, "a and b where they were");
        expect(await spanMoved(["a", "b"], outer, mark)).toBe(false);
        mark = await drag("a", "right", -100);
        const s = await probe.waitFor((x) => placed(["a", "b"])(x) && frame(x, "a").width < before[0]!.width - 50, { description: "a narrower" });
        // The check above would have seen an edge move: a's own did.
        expect(await spanMoved(["a"], before[0]!, mark)).toBe(true);
        expect(span(s, ["a", "b"]).width).toBe(2008);
        expect(span(s, ["a", "b"]).x).toBe(276);
    });

    it("monocle shows one window at the maximum size, centred, and maximise fills the work area", async () => {
        await activate("a");
        await session.invokeShortcut("Tessellate Toggle Monocle");
        await probe.waitFor((s) => windowByCaption(s, "b")!.minimized && near(frame(s, "a").width, 1000) && centred(frame(s, "a")), {
            description: "a alone, 1000 px wide, centred",
        });
        await session.invokeShortcut("Tessellate Toggle Monocle");
        await probe.waitFor((s) => placed(["a", "b"])(s) && near(span(s, ["a", "b"]).width, 2008), { description: "a and b back" });
        await probe.invoke("setMaximize", { caption: "a", vertical: true, horizontal: true });
        await probe.waitFor((s) => windowByCaption(s, "a")!.maximizeMode === 3 && near(frame(s, "a").width, WIDTH) && near(frame(s, "a").height, HEIGHT), {
            description: "a maximised over the whole work area",
        });
        await probe.invoke("setMaximize", { caption: "a", vertical: false, horizontal: false });
        await probe.waitFor((s) => windowByCaption(s, "a")!.maximizeMode === 0 && placed(["a", "b"])(s) && near(span(s, ["a", "b"]).width, 2008), {
            description: "a back in the layout",
        });
    });

    it("a third window fills the screen with no spacer, and as it closes the two are centred again", async () => {
        await activate("b");
        await open("c");
        await probe.waitFor((s) => placed(["a", "b", "c"])(s) && spacers(s) === 0, { description: "a, b and c filling the screen" });
        expect(span(probe.latest(), ["a", "b", "c"])).toEqual({ x: GAP, y: GAP, width: WIDTH - 2 * GAP, height: HEIGHT - 2 * GAP });
        await windows.get("c")!.close();
        windows.delete("c");
        await probe.waitFor((s) => !windowByCaption(s, "c") && placed(["a", "b"])(s) && spacers(s) > 0 && near(span(s, ["a", "b"]).width, 2008) && centred(span(s, ["a", "b"])), {
            description: "a and b centred again",
        });
    });

    it("caps the height too, and refuses a drag of the layout's bottom edge", async () => {
        await setting("maxWindowHeight", 600);
        await setting("limitWindowHeight", true);
        const s = await probe.waitFor((x) => placed(["a", "b"])(x) && ["a", "b"].every((c) => near(frame(x, c).height, 600)) && centred(span(x, ["a", "b"])), {
            description: "a and b 600 px high, centred",
        });
        expect(frame(s, "a").y).toBe(240);
        const before = frames(s, ["a", "b"]);
        const mark = await drag("a", "bottom", 150);
        await at(["a", "b"], before, "a and b where they were");
        expect(await spanMoved(["a", "b"], span(s, ["a", "b"]), mark)).toBe(false);
        await screenshot(session, "2-height");
        await setting("limitWindowHeight", false);
        await probe.waitFor((x) => placed(["a", "b"])(x) && near(frame(x, "a").height, HEIGHT - 2 * GAP), { description: "a and b full height" });
    });

    it("a new width re-lays out at once, and turning the limit off takes the spacers away", async () => {
        await setting("maxWindowWidth", 1200);
        await capped(["a", "b"], 1200, null, "a and b 1200 px wide, centred");
        await setting("limitWindowWidth", false);
        const s = await probe.waitFor((x) => placed(["a", "b"])(x) && spacers(x) === 0 && near(span(x, ["a", "b"]).width, WIDTH - 2 * GAP), {
            description: "a and b filling the screen, with no spacer",
        });
        expect(s.tiles[OUT]!.children).toHaveLength(2);
    });

    it("after a KWin restart the setting still holds", async () => {
        await setting("maxWindowWidth", 1000);
        await setting("limitWindowWidth", true);
        await capped(["a", "b"], 1000, null, "a and b 1000 px wide again");
        await session.restart();
        windows.clear();
        probe = await Probe.load(session);
        input = await inputFor(session);
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => count(STARTED) === 2);
        await open("d");
        await capped(["d"], 1000, null, "d 1000 px wide, centred");
    });
});

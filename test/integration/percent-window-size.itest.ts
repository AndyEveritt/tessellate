// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Window sizes in % of the screen (PLAN.md, Maximum window size and Sizes)
// in a real KWin with Tessellate installed, on two outputs of different
// widths: each percentage is of the work area of the screen the windows
// tile on, as each window's share with its gap. At most 50% wide, one
// window takes half its own screen, centred, and two fill it, on each
// screen alike. At least 40% wide, keyboard resize stops where the
// neighbour's tile is 40% of its own screen. Every assertion is on what the
// probe reports.

import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
    KWinSession, leaves, openTestWindow, Probe, REPO_ROOT, screenshot, tilesFilled, windowByCaption, type ProbeState, type Rect, type TestWindow,
} from "../harness/index.js";
import { installPackage, messagesFromPackage, run, STARTED, until } from "../harness/package.js";
import { describeWithKWin } from "../harness/require-kwin.js";

const GAP = 8;
/** A probe command that does nothing, for a report of the state now. */
const NOTHING = "import QtQuick\nQtObject { property int value: 0 }";
/** Two screens side by side, of different widths and heights. */
const SCREENS = [{ name: "Virtual-0", x: 0, y: 0, width: 1920, height: 1080 }, { name: "Virtual-1", x: 1920, y: 0, width: 1280, height: 800 }];

describeWithKWin("window sizes in % of the screen in a real KWin", () => {
    let session: KWinSession;
    let probe: Probe;
    const windows = new Map<string, TestWindow>();
    const count = (line: string) => session.lines.filter((l) => l.endsWith(line)).length;
    const near = (a: number, b: number) => Math.abs(a - b) <= 1;
    const frame = (s: ProbeState, caption: string): Rect => windowByCaption(s, caption)!.frame;
    /** The leaf tile holding the caption's window, on its output. */
    const tileOf = (s: ProbeState, caption: string) => {
        const w = windowByCaption(s, caption);
        const root = w?.output ? s.tiles[w.output] : undefined;
        return root ? leaves(root).find((t) => t.windows.includes(w!.id)) : undefined;
    };
    const setting = (key: string, value: string | number | boolean) =>
        run("kwriteconfig6", ["--file", "kwinrc", "--group", "Script-tessellate", "--key", key, String(value)], { XDG_CONFIG_HOME: session.dirs.config });
    /** Opens a window, then sends it to its screen as Plasma's Window to Screen does. */
    const open = async (title: string, screen: string) => {
        windows.set(title, await openTestWindow(session, { title, width: 400, height: 300 }, probe));
        await probe.invoke("sendToScreen", { caption: title, screen });
        await probe.waitFor((s) => windowByCaption(s, title)?.output === screen && !!windowByCaption(s, title)?.tile, { description: `${title} tiled on ${screen}` });
    };
    /** Waits until each screen's captions are tiled side by side, each `share` of its screen's width as a tile, centred on it. */
    const shares = (perScreen: string[][], share: number, description: string) => probe.waitFor((s) => tilesFilled(s) && perScreen.every((captions, i) => {
        const o = SCREENS[i]!;
        const fs = captions.map((c) => windowByCaption(s, c)?.output === o.name ? frame(s, c) : null);
        if (fs.some((f) => !f)) return false;
        const width = Math.min(Math.round(share * o.width), (o.width - GAP) / captions.length) - GAP;
        const left = Math.min(...fs.map((f) => f!.x));
        const right = Math.max(...fs.map((f) => f!.x + f!.width));
        return fs.every((f) => near(f!.width, width) && near(f!.height, o.height - 2 * GAP)) && near((left + right) / 2, o.x + o.width / 2);
    }), { description });

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, "test-artifacts/.build/percent-window-size-data");
        rmSync(data, { recursive: true, force: true });
        const mainQml = await installPackage(data);
        session = await KWinSession.start({
            name: "percent-window-size",
            layout: SCREENS.map(({ x, y, width, height }) => ({ x, y, width, height })),
            kwinrc: ["[Script-tessellate]", "limitWindowWidth=true", "maxWindowWidthUnit=Percent", "maxWindowWidthPercent=50", "keyboardResizeStep=400"],
        });
        probe = await Probe.load(session);
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => count(STARTED) === 1);
    });

    afterAll(async () => {
        if (session) expect(messagesFromPackage(session)).toEqual([]);
        await Promise.all([...windows.values()].map((w) => w.close()));
        await session?.stop();
    });

    it("at most 50% wide: one window takes half its own screen, centred, and two fill it, on each screen", async () => {
        await open("a", "Virtual-0");
        await open("c", "Virtual-1");
        // Half of each work area as a tile, the gap inside it: 960 - 8 and 640 - 8 px wide.
        let s = await shares([["a"], ["c"]], 0.5, "a and c half their own screens wide, centred");
        expect([frame(s, "a").width, frame(s, "c").width]).toEqual([952, 632]);
        await screenshot(session, "1-one-each");
        await open("b", "Virtual-0");
        await open("d", "Virtual-1");
        s = await shares([["a", "b"], ["c", "d"]], 0.5, "two windows filling each screen");
        // Exactly as with no limit: the screen less the gaps.
        expect(frame(s, "b").x + frame(s, "b").width - frame(s, "a").x).toBe(1920 - 2 * GAP);
        expect(frame(s, "d").x + frame(s, "d").width - frame(s, "c").x).toBe(1280 - 2 * GAP);
    });

    it("a new percentage re-lays out each screen at once", async () => {
        await setting("maxWindowWidthPercent", 30);
        const s = await shares([["a", "b"], ["c", "d"]], 0.3, "each window 30% of its screen");
        expect([frame(s, "a").width, frame(s, "c").width]).toEqual([568, 376]);
        await screenshot(session, "2-thirty");
        await setting("limitWindowWidth", false);
        await shares([["a", "b"], ["c", "d"]], 1, "two windows filling each screen");
    });

    it("at least 40% wide: each tile's minimum is 40% of its own screen, and keyboard resize stops there", async () => {
        await setting("minimumWindowWidthUnit", "Percent");
        await setting("minimumWindowWidthPercent", 40);
        // KWin's tile minimums (KWIN-NOTES.md 102), relative to the output: 0.4 on both screens, where px would differ.
        // A tile's minimum has no signal the probe reports on, so each command it runs reports anew.
        const minimums = (s: ProbeState) => ["a", "b", "c", "d"].every((c) => near(1000 * (tileOf(s, c)?.min.width ?? 0), 400));
        for (const deadline = Date.now() + 5000; !minimums(probe.latest()) && Date.now() < deadline;) await probe.invoke("evalQml", { qml: NOTHING });
        expect(["a", "b", "c", "d"].map((c) => tileOf(probe.latest(), c)?.min.width)).toEqual([0.4, 0.4, 0.4, 0.4]);
        for (const [grow, shrink, width] of [["a", "b", 1920], ["c", "d", 1280]] as const) {
            await probe.invoke("activate", { caption: grow });
            await probe.waitFor((s) => s.activeWindow === windowByCaption(s, grow)?.id, { description: `${grow} active` });
            const mark = probe.mark();
            // 400 px would leave the neighbour 1/2 - 400 px wide: it stops at 40% of this screen instead.
            await session.invokeShortcut("Tessellate Resize Right");
            const s = await probe.waitFor((x) => near(tileOf(x, shrink)?.abs.width ?? 0, 0.4 * width) && tilesFilled(x), { description: `${shrink}'s tile 40% of its screen`, since: mark });
            expect(near(tileOf(s, grow)!.abs.width, 0.6 * width)).toBe(true);
            const below = (x: ProbeState) => (tileOf(x, shrink)?.abs.width ?? width) < Math.round(0.4 * width) - 1;
            expect(await probe.waitFor(below, { since: mark, timeoutMs: 0 }).then(() => true, () => false)).toBe(false);
        }
        await screenshot(session, "3-minimum");
    });
});

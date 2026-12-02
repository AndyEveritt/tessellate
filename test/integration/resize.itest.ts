// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Resizing with the mouse, as in COSMIC (PLAN.md, Sizes; KWIN-NOTES.md 67,
// 102-104): the installed package in a headless KWin with one 1600x900
// output, real windows, and real pointer drags of their edges through
// KWin's EIS. Assertions are on what the probe reports. Screenshots go to
// test-artifacts/resize/.

import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
    inputFor, KWinSession, openTestWindow, Probe, REPO_ROOT, screenshot, windowByCaption,
    type InputClient, type ProbeState, type ProbeTile, type Rect, type TestWindow,
} from "../harness/index.js";
import { installPackage, STARTED, until } from "../harness/package.js";
import { describeWithKWin } from "../harness/require-kwin.js";

const OUT = "Virtual-0";
/** COSMIC's minimum window width, relative to the 1600 px output. */
const MIN = 360 / 1600;

describeWithKWin("resizing with the mouse, as in COSMIC", () => {
    let session: KWinSession;
    let probe: Probe;
    let input: InputClient;
    const windows: TestWindow[] = [];

    const root = (s: ProbeState): ProbeTile => s.tiles[OUT]!;
    const frame = (s: ProbeState, caption: string): Rect => windowByCaption(s, caption)!.frame;
    /** Every tiled window has its tile's frame, less the gap (8 px at the output's edges, 4 between tiles): KWin has applied the layout. */
    const settled = (s: ProbeState) => s.windows.every((w) => {
        if (!w.tile) return true;
        const t = w.tile.reduce((x, i) => x.children[i]!, root(s));
        const left = t.rel.x > 1e-9 ? 4 : 8;
        const right = t.rel.x + t.rel.width < 1 - 1e-9 ? 4 : 8;
        return Math.abs(t.abs.x + left - w.frame.x) <= 1 && Math.abs(t.abs.width - left - right - w.frame.width) <= 1;
    });
    const ratio = (t: ProbeTile) => t.children[0]!.rel.width / t.children[1]!.rel.width;
    /**
     * Drags from just outside one of a window's vertical edges (KWin's resize
     * area there) by dx. The window is activated first: the resize areas of
     * neighbours overlap in the gap, and the top one takes the press.
     * `held` runs before the button is released.
     */
    const drag = async (caption: string, edge: "left" | "right", dx: number, held = async () => {}): Promise<void> => {
        await probe.invoke("activate", { caption });
        const s = await probe.waitFor((x) => x.activeWindow === windowByCaption(x, caption)?.id && x.stackingOrder.at(-2) === windowByCaption(x, caption)?.id, {
            description: `${caption} active and on top`,
        });
        const f = frame(s, caption);
        const from = { x: edge === "left" ? f.x - 1 : f.x + f.width, y: f.y + f.height / 2 };
        const id = windowByCaption(s, caption)?.id;
        const mark = probe.mark();
        await input.move(from);
        await input.button("left", true);
        const steps = Math.ceil(Math.abs(dx) / 10);
        for (let i = 1; i <= steps; i++) await input.move({ x: from.x + (dx * i) / steps, y: from.y });
        await held();
        await input.button("left", false);
        await probe.waitFor((x) => x.moves.some((m) => m.id === id && m.ev === "finish"), { description: `${caption} resized`, since: mark });
    };

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, "test-artifacts/.build/resize-data");
        rmSync(data, { recursive: true, force: true });
        const mainQml = await installPackage(data);
        session = await KWinSession.start({ name: "resize", outputs: 1, width: 1600, height: 900 });
        probe = await Probe.load(session);
        input = await inputFor(session);
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => session.lines.some((l) => l.endsWith(STARTED)));
        // row[a, row[b, c]]: with a at 0.3, b is wider than tall, so c splits it into a row.
        for (const title of ["a", "b"]) windows.push(await openTestWindow(session, { title, width: 400, height: 300 }, probe));
        await probe.invoke("setGeometry", { output: OUT, at: [0], rel: { x: 0, y: 0, width: 0.3, height: 1 } });
        await probe.waitFor((s) => Math.abs(root(s).children[0]!.rel.width - 0.3) < 1e-6, { description: "a at 0.3" });
        windows.push(await openTestWindow(session, { title: "c", width: 400, height: 300 }, probe));
        const s = await probe.waitFor((x) => root(x).children[1]?.children.length === 2 && root(x).children[1]!.dir === "h" && settled(x), {
            description: "row[a, row[b, c]]",
        });
        expect(ratio(root(s).children[1]!)).toBeCloseTo(1, 6);
    });

    afterAll(async () => {
        await Promise.all(windows.map((w) => w.close()));
        await session?.stop();
    });

    it("a drag of the a|b edge leaves b:c as it was, as COSMIC does (KWin gives the drag to b; c moves into place on release)", async () => {
        const c = root(probe.latest()).children[1]!.children[1]!.rel;
        await drag("a", "right", 160, async () => {
            // During the drag KWin gives it all to b (KWIN-NOTES.md 67); nothing fights it.
            const s = await probe.waitFor((x) => root(x).children[0]!.rel.width > 0.39, { description: "a wider mid-drag" });
            expect(root(s).children[1]!.children[1]!.rel).toEqual(c);
        });
        const s = await probe.waitFor((x) => root(x).children[0]!.rel.width > 0.35 && Math.abs(ratio(root(x).children[1]!) - 1) < 1e-6 && settled(x), {
            description: "a wider, b:c 1:1",
        });
        // The pointer moved 160 px (0.1); KWin starts resizing a few px into the motion.
        expect(Math.abs(root(s).children[0]!.rel.width - 0.4)).toBeLessThan(0.01);
        expect(Math.abs(root(s).children[1]!.children[0]!.abs.width - root(s).children[1]!.children[1]!.abs.width)).toBeLessThanOrEqual(1);
        await screenshot(session, "1-outer-edge-keeps-b-c");

        // From b's side (its left edge, which KWin moves with the group's), back again.
        await drag("b", "left", -160);
        const back = await probe.waitFor((x) => root(x).children[0]!.rel.width < 0.35 && Math.abs(ratio(root(x).children[1]!) - 1) < 1e-6 && settled(x), {
            description: "a narrower, b:c 1:1",
        });
        expect(Math.abs(root(back).children[0]!.rel.width - 0.3)).toBeLessThan(0.01);
    });

    it("the b|c edge moves only b and c", async () => {
        const before = root(probe.latest()).children[0]!.rel.width;
        await drag("c", "left", 80);
        const s = await probe.waitFor((x) => ratio(root(x).children[1]!) > 1.2 && settled(x), { description: "b wider than c" });
        expect(root(s).children[0]!.rel.width).toBe(before);
    });

    it("KWin stops an edge at COSMIC's minimum window size; a window shrunk by its left edge gets it back on release", async () => {
        // a's right edge towards a: its own tile minimum stops it (KWIN-NOTES.md 102).
        await drag("a", "right", -400);
        let s = await probe.waitFor((x) => settled(x), { description: "drag over" });
        const a = root(s).children[0]!.rel.width;
        expect(a).toBeGreaterThan(MIN);
        expect(a).toBeLessThan(MIN + 0.02);
        // c's left edge far right: c's own minimum is off while it is dragged (Driver.resizing), so it
        // shrinks below it, and the read-back gives it back on release, from b.
        await drag("c", "left", 500, async () => {
            await probe.waitFor((x) => root(x).children[1]!.children[1]!.rel.width < MIN - 0.1, { description: "c below the minimum during the drag" });
        });
        s = await probe.waitFor((x) => Math.abs(root(x).children[1]!.children[1]!.rel.width - MIN) < 1e-6 && settled(x), { description: "c at the minimum" });
        expect(root(s).children[1]!.children[1]!.min.width).toBeCloseTo(MIN, 9);
        await screenshot(session, "2-minimum");
    });
});

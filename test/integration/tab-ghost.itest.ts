// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// A tab's ghost (TabGhost.qml) while the tab is dragged out of its bar,
// with KWin's effects on and Geometry Change enabled, as on a real desktop
// (animations: 1): Geometry Change glides every frame change of a window
// while KWin moves none (KWIN-NOTES.md 187), and a ghost window moved on
// every motion trailed behind the pointer, leaving copies of itself along
// the path on a real desktop (190). The ghost's window covers the output
// under the pointer and the tab moves inside it, so KWin never sees it
// move. Checked on what the probe reports (one ghost at most, on the
// output under the pointer, never moved; one bar per stack) and on the
// frames KWin draws (no tab between where it was and where it went).

import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import {
    GEOMETRY_CHANGE_ENABLED, geometryChangeLoaded, inputFor, installGeometryChange, KWinSession, openTestWindow, Probe, recorderFor, REPO_ROOT, screenshot, untilStill,
    windowByCaption, type InputClient, type Point, type ProbeState, type ProbeTile, type TestWindow,
} from "../harness/index.js";
import { installPackage, messagesFromPackage, STARTED, until } from "../harness/package.js";
import { describeWithKWin, itWithOpenGL } from "../harness/require-kwin.js";
import { readPpm } from "../media/likeness.js";

const BAR = "Tabs";
const GHOST = "Dragging b";

/** A probe tile tree in setup.testing.ts's notation (drag-drop.itest.ts). */
function treeOf(s: ProbeState, output: string): string {
    const captions = new Map(s.windows.map((w) => [w.id, w.caption]));
    const show = (t: ProbeTile): string => {
        if (t.children.length === 0) return t.windows.length > 0 ? t.windows.map((id) => captions.get(id) ?? id).sort().join("+") : "_";
        return `${t.dir === "v" ? "column" : "row"}[${t.children.map(show).join(", ")}]`;
    };
    const root = s.tiles[output];
    if (!root || root.children.length === 0) return "empty";
    if (root.children.length === 1 && root.children[0]!.children.length === 0) return show(root.children[0]!);
    return show(root);
}

const ghosts = (s: ProbeState) => s.windows.filter((w) => w.caption === GHOST);
const bars = (s: ProbeState) => s.windows.filter((w) => w.caption === BAR);

describeWithKWin("a dragged tab's ghost with Geometry Change in a real KWin", () => {
    let session: KWinSession;
    let probe: Probe;
    let input: InputClient;
    const windows: TestWindow[] = [];
    let pointer: Point = { x: 400, y: 450 };

    const tree = (want: string, output = "Virtual-0") => probe.waitFor((s) => treeOf(s, output) === want, { description: `${output}: ${want}` });
    /** a beside a stack of b and c, c shown, with its bar. */
    async function stack(): Promise<void> {
        await input.move({ x: 400, y: 450 });
        for (const [i, title] of ["a", "b", "c"].entries()) {
            windows.push(await openTestWindow(session, { title, width: 400, height: 300, color: "#4d4d4d" }, probe));
            await probe.waitFor((s) => !!windowByCaption(s, title)?.tile, { description: `${title} tiled` });
            if (i === 1) await session.invokeShortcut("Tessellate Toggle Stack");
        }
        await tree("row[a, column[_, b+c]]");
        await probe.waitFor((s) => bars(s).length === 1, { description: "the stack's bar" });
    }
    /** Presses on b's tab, the first of two. */
    async function grab(): Promise<void> {
        const f = bars(probe.latest())[0]!.frame;
        pointer = { x: Math.round(f.x + f.width / 4), y: Math.round(f.y + f.height / 2) };
        await input.move(pointer);
        await input.button("left", true);
    }
    /** Moves the pointer to `to` in steps, as a hand would. */
    async function hover(to: Point, steps: number): Promise<void> {
        const from = pointer;
        for (let i = 1; i <= steps; i++) {
            await input.move({ x: Math.round(from.x + ((to.x - from.x) * i) / steps), y: Math.round(from.y + ((to.y - from.y) * i) / steps) });
        }
        pointer = to;
    }
    /** The ghost is under the pointer, its window covering the output there. */
    const carried = () => probe.waitFor((s) => {
        const g = ghosts(s);
        const screen = s.screens.find((o) => o.geometry.x <= pointer.x && pointer.x < o.geometry.x + o.geometry.width);
        return g.length === 1 && !!screen && JSON.stringify(g[0]!.frame) === JSON.stringify(screen.geometry);
    }, { description: "the ghost's window over the output under the pointer" });
    /** A ghost is over the pointer, whatever its window's size (with a window the tab's size, as before, the third test shows the glide). */
    const over = () => probe.waitFor((s) => ghosts(s).some((g) => g.frame.x <= pointer.x && pointer.x < g.frame.x + g.frame.width && g.frame.y <= pointer.y && pointer.y < g.frame.y + g.frame.height), { description: "a ghost over the pointer" });
    /** The probe's states since mark (and over the next 50 ms). */
    async function statesSince(mark: number): Promise<ProbeState[]> {
        const seen: ProbeState[] = [];
        await probe.waitFor((s) => {
            seen.push(s);
            return false;
        }, { since: mark, timeoutMs: 50 }).catch(() => undefined);
        return seen;
    }
    /**
     * Every state since mark had at most one ghost, covering an output, and
     * at most one bar (one stack); returns the ghost windows' ids seen.
     */
    async function checkSince(mark: number): Promise<string[]> {
        const ids = new Set<string>();
        for (const s of await statesSince(mark)) {
            expect(ghosts(s).length, `ghosts at ${s.seq}`).toBeLessThanOrEqual(1);
            expect(bars(s).length, `bars at ${s.seq}`).toBeLessThanOrEqual(1);
            for (const g of ghosts(s)) {
                ids.add(g.id);
                expect(s.screens.map((o) => JSON.stringify(o.geometry)), `the ghost's frame at ${s.seq}`).toContain(JSON.stringify(g.frame));
            }
        }
        return [...ids];
    }

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, "test-artifacts/.build/tab-ghost-data");
        rmSync(data, { recursive: true, force: true });
        const mainQml = await installPackage(data);
        await installGeometryChange(data);
        session = await KWinSession.start({
            name: "tab-ghost", outputs: 2, width: 1600, height: 900, animations: 1, kwinrc: GEOMETRY_CHANGE_ENABLED,
            extraEnv: { XDG_DATA_DIRS: `${data}:${process.env.XDG_DATA_DIRS ?? "/usr/local/share:/usr/share"}` },
        });
        probe = await Probe.load(session);
        input = await inputFor(session);
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => session.lines.some((l) => l.endsWith(STARTED)));
        expect(await geometryChangeLoaded(session)).toBe(true);
    });

    afterEach(async () => {
        await input.button("left", false);
        await Promise.all(windows.splice(0).map((w) => w.close()));
        await probe.waitFor((s) => s.windows.every((w) => !w.tile) && bars(s).length === 0 && ghosts(s).length === 0, { description: "no window left" });
    });

    afterAll(async () => {
        if (session) expect(messagesFromPackage(session)).toEqual([]);
        await session?.stop();
    });

    it("has one ghost while the tab is away, its window never moved on one output and shown afresh on another, and none after the drop", async () => {
        await stack();
        await grab();
        const mark = probe.mark();
        // Out of the bar and across a, over many motions.
        await hover({ x: 100, y: 450 }, 20);
        await carried();
        await hover({ x: 300, y: 700 }, 10);
        await carried();
        const one = await checkSince(mark);
        expect(one).toHaveLength(1);
        // Onto the other output: the ghost's window is shown afresh there, still one at a time.
        await hover({ x: 2400, y: 450 }, 10);
        await carried();
        await screenshot(session, "1-other-output");
        await input.button("left", false);
        await tree("b", "Virtual-1");
        const s = await probe.waitFor((x) => ghosts(x).length === 0, { description: "no ghost after the drop" });
        expect((await checkSince(mark)).length).toBeGreaterThanOrEqual(1);
        expect(bars(s).length).toBe(1);
    });

    it("has none after Escape", async () => {
        await stack();
        await grab();
        const mark = probe.mark();
        await hover({ x: 100, y: 450 }, 10);
        await carried();
        await input.keyPress("Escape");
        await probe.waitFor((x) => ghosts(x).length === 0, { description: "no ghost after Escape" });
        await tree("row[a, column[_, b+c]]");
        await input.button("left", false);
        await checkSince(mark);
        expect(ghosts(await probe.dump())).toEqual([]);
    });

    itWithOpenGL("draws the tab only where the pointer has been: none between, though Geometry Change glides windows moved", async () => {
        await stack();
        await grab();
        // Over a's left part, then within it: the same zone (its left edge, drop.ts), so KWin's outline stays and nothing else moves.
        await hover({ x: 100, y: 450 }, 10);
        await over();
        await hover({ x: 100, y: 200 }, 4);
        await over();
        const recorder = await recorderFor(session);
        const area = { x: 0, y: 0, width: 1600, height: 900 };
        await recorder.settle(area, path.join(session.artifactsDir, "settle"), 600);
        const dir = path.join(session.artifactsDir, "jump");
        rmSync(dir, { recursive: true, force: true });
        const recording = recorder.record(area, dir);
        await until(session, "the recording's first frame", () => recording.frames.length > 0);
        await input.move({ x: 100, y: 700 });
        pointer = { x: 100, y: 700 };
        await over();
        // Past Geometry Change's 250 ms glide, had it glided the tab.
        await untilStill(recording.frames, 600);
        const frames = await recording.stop();
        expect(frames.length).toBeGreaterThan(1);
        // Points the tab would cross on its way down, a little right of the pointer: as before the jump in every frame.
        const crossed = [300, 400, 500, 600].map((y) => ({ x: 120, y }));
        const pixel = (file: string, p: Point) => {
            const image = readPpm(file);
            const i = (p.y * image.width + p.x) * 3;
            return [...image.rgb.subarray(i, i + 3)].join(",");
        };
        const first = crossed.map((p) => pixel(path.join(dir, `${frames[0]!.hash}.ppm`), p));
        // The tab was drawn at the start and at the end, and not there in the other.
        const [start, end] = [frames[0]!, frames.at(-1)!].map((f) => path.join(dir, `${f.hash}.ppm`)) as [string, string];
        expect([pixel(start, { x: 120, y: 200 }) === pixel(end, { x: 120, y: 200 }), pixel(start, { x: 120, y: 700 }) === pixel(end, { x: 120, y: 700 })]).toEqual([false, false]);
        for (const f of frames) {
            expect(crossed.map((p) => pixel(path.join(dir, `${f.hash}.ppm`), p)), `frame at ${f.ms} ms`).toEqual(first);
        }
        await input.button("left", false);
        await probe.waitFor((x) => ghosts(x).length === 0, { description: "no ghost after the drop" });
    });
});

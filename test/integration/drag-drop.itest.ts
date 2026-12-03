// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Dragging tiled windows with the pointer in a real KWin (PLAN.md, Mouse
// interaction): the installed package in a headless session with two
// outputs side by side, real pointer drags by title bar through KWin's EIS
// input, and every assertion on what the probe reports: KWin's tile trees
// and the windows' frames during the drag, where the other windows make room
// once a zone takes effect (live reflow: 500 ms after the pointer leaves the
// window's slot, 150 ms between zones, with the pointer still) and the
// dragged window takes the size of where it will land, with no KWin outline;
// and the configures its client gets (WAYLAND_DEBUG). Each test opens its own
// windows and closes them; screenshots of the layout mid-drag go to
// test-artifacts/drag-drop/.

import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import {
    ConfigureMeter, contains, globalShortcuts, inputFor, KWinSession, openTestWindow, Probe, REPO_ROOT, screenshot, tessellateErrors, tilesFilled,
    windowByCaption, type InputClient, type Point, type ProbeState, type ProbeTile, type Rect, type TestWindow, type TestWindowOptions,
} from "../harness/index.js";
import { installPackage, messagesFromPackage, STARTED, until } from "../harness/package.js";
import { describeWithKWin } from "../harness/require-kwin.js";

/** Frames with the default 8 px gap on 1600x900 outputs. */
const WHOLE = { x: 8, y: 8, width: 1584, height: 884 };
const LEFT = { x: 8, y: 8, width: 788, height: 884 };
const RIGHT = { x: 804, y: 8, width: 788, height: 884 };
const LEFT_QUARTER = { x: 8, y: 8, width: 388, height: 884 };
const TOP = { x: 8, y: 8, width: 1584, height: 438 };
const TOP_RIGHT = { x: 804, y: 8, width: 788, height: 438 };
const OTHER = { x: 1608, y: 8, width: 1584, height: 884 };

/** A probe tile tree in setup.testing.ts's notation, as controller.itest.ts reads it. */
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

const same = (a: Rect | null | undefined, b: Rect | null | undefined) =>
    !!a && !!b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
const sameSize = (a: Rect | null | undefined, b: { width: number; height: number }) => !!a && a.width === b.width && a.height === b.height;

describeWithKWin("dragging tiled windows in a real KWin", () => {
    let session: KWinSession;
    let probe: Probe;
    let input: InputClient;
    const windows: TestWindow[] = [];
    let pointer: Point = { x: 400, y: 450 };

    /** Opens windows on Virtual-0 in turn; each is tiled before the next opens. */
    const open = (...titles: string[]) => openWith({}, ...titles);
    async function openWith(opts: Partial<TestWindowOptions>, ...titles: string[]): Promise<TestWindow[]> {
        await input.move({ x: 400, y: 450 });
        const opened: TestWindow[] = [];
        for (const title of titles) {
            const w = await openTestWindow(session, { title, width: 400, height: 300, ...opts }, probe);
            windows.push(w);
            opened.push(w);
            await probe.waitFor((s) => !!windowByCaption(s, title)?.tile && settled(s), { description: `${title} tiled` });
        }
        return opened;
    }
    const tree = (want: string, output = "Virtual-0") =>
        probe.waitFor((s) => treeOf(s, output) === want && settled(s), { description: `${output}: ${want}` });
    /**
     * Every tiled window shown fills its tile (less the padding): KWin has applied the layout. Hidden members keep their
     * size till shown. Not just inside its tile: a dropped window keeps its floating frame there until its client acks
     * the tile's, and a grab on that frame's title bar would miss the window's.
     */
    const settled = (s: ProbeState) => tilesFilled(s);
    const frame = (caption: string, want: Rect) =>
        probe.waitFor((s) => same(windowByCaption(s, caption)?.frame, want), { description: `${caption} at ${JSON.stringify(want)}` });
    /** Waits for the dragged window to have the size of where it will land (its position follows the pointer). */
    const sized = (caption: string, want: { width: number; height: number }) =>
        probe.waitFor((s) => sameSize(windowByCaption(s, caption)?.frame, want), { description: `${caption} sized ${want.width}x${want.height}` });
    /** KWin's outline never showed since `mark`, nor shows for a little longer: the window shows where it lands instead. */
    async function noOutline(mark: number): Promise<void> {
        const shown = await probe.waitFor((s) => s.outline !== null, { since: mark, timeoutMs: 300, description: "an outline" }).then((s) => s.outline, () => null);
        expect(shown).toBeNull();
    }

    /** Presses on the window's title bar and moves past KWin's drag distance: the move starts and KWin untiles it. */
    async function grab(caption: string): Promise<void> {
        const f = windowByCaption(probe.latest(), caption)!.frame;
        pointer = { x: Math.round(f.x + f.width / 2), y: f.y + 12 };
        await input.move(pointer);
        await input.button("left", true);
        await hover({ x: pointer.x + 30, y: pointer.y + 30 });
        await probe.waitFor((s) => !windowByCaption(s, caption)!.tiled, { description: `${caption} untiled by the move` });
    }
    /** Moves the pointer to `to` in a few steps, as a hand would. */
    async function hover(to: Point, steps = 2): Promise<void> {
        const from = pointer;
        for (let i = 1; i <= steps; i++) {
            await input.move({ x: Math.round(from.x + ((to.x - from.x) * i) / steps), y: Math.round(from.y + ((to.y - from.y) * i) / steps) });
        }
        pointer = to;
    }
    const release = () => input.button("left", false);
    /** The keys of Tessellate's Escape shortcut, while KGlobalAccel lists it (a session shortcut, KWIN-NOTES.md 117). */
    const cancelKey = async () => (await globalShortcuts(session.bus)).filter((g) => g.action.includes("Tessellate Cancel Drag")).map((g) => g.keys);

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, "test-artifacts/.build/drag-drop-data");
        rmSync(data, { recursive: true, force: true });
        const mainQml = await installPackage(data);
        session = await KWinSession.start({ name: "drag-drop", outputs: 2, width: 1600, height: 900, xwayland: true });
        probe = await Probe.load(session);
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => session.lines.some((l) => l.endsWith(STARTED)));
        input = await inputFor(session);
    });

    afterEach(async () => {
        await input.button("left", false);
        await input.key("Shift", false);
        await Promise.all(windows.splice(0).map((w) => w.close()));
        // Virtual-1 keeps KWin's default layout until a window lands there.
        await probe.waitFor((s) => s.windows.every((w) => !w.tile) && treeOf(s, "Virtual-0") === "empty", { description: "no window left" });
    });

    afterAll(async () => {
        if (session) {
            expect(messagesFromPackage(session)).toEqual([]);
            expect(tessellateErrors(session)).toEqual([]);
        }
        await session?.stop();
    });

    it("splits a window from its edge: its slot closes up, a makes room, and the dragged window takes the placeholder's size, with no outline; the drop lands as shown", async () => {
        await open("a", "b");
        await tree("row[a, b]");
        const mark = probe.mark();
        await grab("b");
        // Its slot stays, empty, until a zone elsewhere takes effect; b keeps its tile's size.
        expect(treeOf(probe.latest(), "Virtual-0")).toBe("row[a, _]");
        await sized("b", RIGHT);
        // a's left part (the nearest edge as a fraction of its size): split a, b on the left. The pointer stays still.
        await hover({ x: 100, y: 450 });
        await tree("row[_, a]");
        await frame("a", RIGHT);
        await sized("b", LEFT);
        await screenshot(session, "1-split-reflow");
        await noOutline(mark);
        await release();
        await tree("row[b, a]");
        await frame("b", LEFT);
        await frame("a", RIGHT);
        expect((await probe.dump()).outline).toBeNull();
    });

    it("stacks onto the middle third of a window: the dragged window takes a member's size, which it keeps as it lands; jitter within that third keeps the stack", async () => {
        await open("a", "b");
        const mark = probe.mark();
        await grab("b");
        await hover({ x: 400, y: 450 });
        // b's slot closes up: a takes the whole screen, and b the size of a member of the stack it joins, below the tab bar.
        await tree("a");
        await frame("a", WHOLE);
        const s = await probe.waitFor((x) => {
            const f = windowByCaption(x, "b")!.frame;
            return f.width === WHOLE.width && f.height < WHOLE.height && f.height > WHOLE.height - 64;
        }, { description: "b at a stack member's size" });
        const member = windowByCaption(s, "b")!.frame;
        await screenshot(session, "2-stack-fit");
        // A hand's jitter, within the middle third of a that gave the stack: a has grown under the pointer, which is now
        // over its left part, but the stack holds, past the 150 ms another zone would take to take effect.
        const jitter = probe.mark();
        for (const p of [{ x: 404, y: 455 }, { x: 397, y: 446 }, { x: 402, y: 452 }]) await hover(p, 1);
        const flipped = await probe.waitFor((x) => treeOf(x, "Virtual-0") !== "a", { since: jitter, timeoutMs: 700, description: "the layout changing" }).then(
            (x) => treeOf(x, "Virtual-0"), () => null);
        expect(flipped).toBeNull();
        await noOutline(mark);
        await release();
        // A header tile over the members; b, dropped, is the one shown, where its size already was.
        await tree("column[_, a+b]");
        await probe.waitFor((x) => windowByCaption(x, "a")?.minimized === true && windowByCaption(x, "b")?.minimized === false, { description: "a hidden, b shown" });
        const bottom = WHOLE.y + WHOLE.height;
        const near = (a: number, b: number) => Math.abs(a - b) < 0.01;
        await probe.waitFor((x) => {
            const f = windowByCaption(x, "b")!.frame;
            return near(f.width, member.width) && near(f.height, member.height) && near(f.x, WHOLE.x) && near(f.y + f.height, bottom);
        }, { description: `b at the member's size it had while dragged, ${member.width}x${member.height}` });
    });

    it("inserts into a group from its band, and wraps the whole tree from the root's band", async () => {
        await open("a", "b", "c");
        await tree("row[a, column[b, c]]");
        // The column's top band, 32-64 px from the top: c goes first in the column.
        await grab("c");
        await hover({ x: 1200, y: 45 });
        await tree("row[a, column[_, b]]");
        await sized("c", TOP_RIGHT);
        await release();
        await tree("row[a, column[c, b]]");
        await frame("c", TOP_RIGHT);
        // The root's top band: c wraps the rest, which make room below the placeholder.
        await grab("c");
        await hover({ x: 800, y: 16 });
        await tree("column[_, row[a, b]]");
        await sized("c", TOP);
        await screenshot(session, "3-wrap-reflow");
        await release();
        await tree("column[c, row[a, b]]");
        await frame("c", TOP);
    });

    it("drops on the other output: its slot closes as the pointer gets there, and the placeholder opens there", async () => {
        await open("a", "b");
        await grab("b");
        await hover({ x: 2400, y: 450 }, 3);
        await tree("a");
        await tree("_", "Virtual-1");
        await sized("b", OTHER);
        await screenshot(session, "4-other-output-reflow");
        await release();
        await tree("a");
        await tree("b", "Virtual-1");
        await frame("b", OTHER);
    });

    it("cancels over its own slot, and on Escape, which puts the layout back at once: back in its slot", async () => {
        await open("a", "b");
        await grab("b");
        await hover({ x: 1200, y: 450 });
        await release();
        await tree("row[a, b]");
        await frame("b", RIGHT);
        await grab("b");
        await hover({ x: 100, y: 450 });
        await tree("row[_, a]");
        await frame("a", RIGHT);
        expect(await cancelKey()).toEqual([["Esc"]]);
        await input.keyPress("Escape");
        // The shortcut's press reaches Tessellate after KWin has handled the key: a release sent with it can come first (KWIN-NOTES.md 181).
        await tree("row[a, _]");
        await frame("a", LEFT);
        await sized("b", RIGHT);
        await screenshot(session, "5-escape");
        await release();
        await tree("row[a, b]");
        await frame("b", RIGHT);
    });

    it("takes Escape while the drag lasts: at a screen edge, where KWin would quick-tile the window after its own cancel, it still lands back in its slot", async () => {
        await open("a", "b");
        expect(await cancelKey()).toEqual([]);
        await grab("b");
        await hover({ x: 4, y: 450 });
        await tree("row[_, a]");
        expect(await cancelKey()).toEqual([["Esc"]]);
        await input.keyPress("Escape");
        await tree("row[a, _]");
        // KWin never saw the key (KWIN-NOTES.md 178): its move goes on, the window under the pointer, till the release.
        await hover({ x: 300, y: 450 });
        await probe.waitFor((s) => contains(windowByCaption(s, "b")!.frame, { ...pointer, width: 0, height: 0 }, 0), { description: "b under the pointer" });
        await hover({ x: 4, y: 450 });
        await release();
        await tree("row[a, b]");
        await frame("b", RIGHT);
        expect(await cancelKey()).toEqual([]);
        // KWin's quick-tile outline, hidden while the drag lasted, is gone.
        expect((await probe.dump()).outline).toBeNull();
    });

    it("leaves Escape to KWin when no tiled window is dragged: it cancels a floating window's move", async () => {
        await open("a", "b");
        await session.invokeShortcut("Tessellate Toggle Float");
        const s = await probe.waitFor((x) => treeOf(x, "Virtual-0") === "a" && windowByCaption(x, "b")!.frame.width === 400, { description: "b floating at its own size" });
        const start = windowByCaption(s, "b")!.frame;
        await grab("b");
        await hover({ x: pointer.x + 200, y: pointer.y + 100 });
        await probe.waitFor((x) => contains(windowByCaption(x, "b")!.frame, { ...pointer, width: 0, height: 0 }, 0), { description: "b under the pointer" });
        expect(await cancelKey()).toEqual([]);
        // KWin puts it back where its move started.
        await input.keyPress("Escape");
        await frame("b", start);
        await release();
        await tree("a");
        await frame("b", start);
    });

    it("Toggle Float during the drag gives the window its floating size at once, and drops it floating where it is, at that size", async () => {
        await open("a", "b");
        await grab("b");
        await hover({ x: 400, y: 450 });
        await tree("a");
        await probe.waitFor((s) => windowByCaption(s, "b")!.frame.width === WHOLE.width, { description: "b at a stack member's size" });
        // Global shortcuts fire mid-drag (KWIN-NOTES.md 36). The layout is shown as the drop will leave it.
        const mark = probe.mark();
        await session.invokeShortcut("Tessellate Toggle Float");
        const floating = await probe.waitFor((s) => windowByCaption(s, "b")!.frame.width === 400, { description: "b at its floating size" });
        const size = windowByCaption(floating, "b")!.frame;
        await tree("a");
        await noOutline(mark);
        await hover({ x: 500, y: 500 });
        await release();
        const s = await tree("a");
        const b = windowByCaption(s, "b")!;
        expect([b.tile, b.frame.width, b.frame.height]).toEqual([null, size.width, size.height]);
        expect(contains(b.frame, { ...pointer, width: 0, height: 0 }, 0)).toBe(true);
    });

    it("wins over KWin's Shift snap: KWin's outline is hidden, and its tile replaced by our zone", async () => {
        await open("a", "b", "c");
        await tree("row[a, column[b, c]]");
        await grab("c");
        await input.key("Shift", true);
        // KWin's Shift outline would be a's whole tile; the zone is the left half of it.
        await hover({ x: 100, y: 450 });
        await tree("row[row[_, a], b]");
        await sized("c", LEFT_QUARTER);
        await probe.waitFor((s) => s.outline === null, { description: "no outline" });
        await screenshot(session, "6-shift");
        await release();
        await input.key("Shift", false);
        await tree("row[row[c, a], b]");
        await frame("c", LEFT_QUARTER);
    });

    it("wins over KWin's screen-edge snaps: quick tile at the side, maximise at the top", async () => {
        await open("a", "b");
        await grab("b");
        // KWin's quick-tile zone is the 20 px at the side; the root's band takes it first.
        await hover({ x: 4, y: 450 });
        await tree("row[_, a]");
        await sized("b", LEFT);
        await probe.waitFor((s) => s.outline === null, { description: "no outline" });
        await screenshot(session, "7-edge");
        await release();
        await tree("row[b, a]");
        await frame("b", LEFT);
        await grab("b");
        await hover({ x: 800, y: 0 });
        await tree("column[_, a]");
        await sized("b", TOP);
        await probe.waitFor((s) => s.outline === null, { description: "no outline" });
        await release();
        const s = await tree("column[b, a]");
        expect(windowByCaption(s, "b")!.maximizeMode).toBe(0);
        await frame("b", TOP);
    });

    it("keeps up with a window opening mid-drag: the preview is worked out again, the placeholder still empty", async () => {
        await open("a", "b");
        await grab("b");
        await hover({ x: 100, y: 450 });
        await tree("row[_, a]");
        await sized("b", LEFT);
        windows.push(await openTestWindow(session, { title: "c", width: 400, height: 300 }, probe));
        // b's slot closed, so c has the right half and a the left: the zone in effect splits a.
        await tree("row[row[_, a], c]");
        await sized("b", LEFT_QUARTER);
        await release();
        await tree("row[row[b, a], c]");
    });

    it("drops on a screen with tiling off as KWin does, at the window's floating size: there KWin maximises a window dropped at the top edge", async () => {
        await open("a", "b");
        await session.invokeShortcut("Tessellate Move to Screen Right");
        await tree("b", "Virtual-1");
        await probe.invoke("activate", { caption: "a" });
        await session.invokeShortcut("Tessellate Toggle Tiling");
        await probe.waitFor((s) => !windowByCaption(s, "a")!.tile, { description: "tiling off on Virtual-0" });
        await grab("b");
        await hover({ x: 800, y: 450 }, 3);
        // Over a screen with tiling off the window floats on the drop: it shows its floating size, as it was opened.
        await probe.waitFor((s) => windowByCaption(s, "b")!.frame.width === 400, { description: "b at its floating size" });
        await hover({ x: 800, y: 0 });
        // No outline of ours there (KWin's maximise outline may show).
        await release();
        const s = await probe.waitFor((x) => windowByCaption(x, "b")?.maximizeMode === 3 && windowByCaption(x, "b")?.output === "Virtual-0", {
            description: "b maximised by KWin on Virtual-0",
        });
        expect(treeOf(s, "Virtual-1")).toBe("empty");
        await probe.invoke("activate", { caption: "a" });
        await session.invokeShortcut("Tessellate Toggle Tiling");
        // b stays maximised (parked); a tiles again.
        await tree("a");
    });

    it("configures the dragged window once as the move starts, at its tile's size (never its size from before it was tiled), and once per change of where it will land", async () => {
        const [, , c] = await openWith({ trace: true }, "a", "b", "c");
        await tree("row[a, column[b, c]]");
        const meter = new ConfigureMeter(probe);
        meter.add(c!);
        const sizeOf = (caption: string, want: Rect) => (x: ProbeState) => sameSize(windowByCaption(x, caption)?.frame, want) && tilesFilled(x);
        // c is active (opened last): the press brings no focus configure. One configure, as it leaves its tile, at that tile's size.
        const start = c!.configures.length;
        const grabbed = await meter.count(() => grab("c"), (x) => !windowByCaption(x, "c")!.tiled && sizeOf("c", TOP_RIGHT)(x));
        expect(grabbed.counts).toEqual({ c: 1 });
        expect(c!.configures.slice(start).map((x) => x.width)).toEqual([TOP_RIGHT.width]);
        // a's left part: once the zone takes effect, one configure at the placeholder's size.
        const split = await meter.count(() => hover({ x: 100, y: 450 }), (x) => treeOf(x, "Virtual-0") === "row[row[_, a], b]" && sizeOf("c", LEFT_QUARTER)(x));
        expect(split.counts).toEqual({ c: 1 });
        // Over the placeholder, where it will land: nothing changes, nothing is sent.
        const still = await meter.count(() => hover({ x: 120, y: 470 }), (x) => treeOf(x, "Virtual-0") === "row[row[_, a], b]" && sizeOf("c", LEFT_QUARTER)(x));
        expect(still.counts).toEqual({ c: 0 });
        // Escape: back to its own slot's size, with one configure.
        const back = await meter.count(() => input.keyPress("Escape"), (x) => treeOf(x, "Virtual-0") === "row[a, column[b, _]]" && sizeOf("c", TOP_RIGHT)(x));
        expect(back.counts).toEqual({ c: 1 });
        await release();
        await tree("row[a, column[b, c]]");
        await frame("c", { ...TOP_RIGHT, y: 454 });
    });

    it("gets its zone with the pointer at rest after KWin's move stalled on a slow client: the catch-up, with no step, counts as one", async () => {
        const [, b] = await open("a", "b");
        await tree("row[a, b]");
        const id = windowByCaption(probe.latest(), "b")!.id;
        const steps = (s: ProbeState) => s.moves.filter((m) => m.id === id && m.ev === "step").length;
        // Stopped, the client can't ack the move's untile: KWin swallows every motion, with no step, and leaves the
        // window where it was (KWIN-NOTES.md 185) while the pointer goes on to a's left part and rests there.
        b!.process.kill("SIGSTOP");
        try {
            await grab("b");
            await hover({ x: 100, y: 450 });
            const stalled = await probe.dump();
            expect([steps(stalled), windowByCaption(stalled, "b")!.frame]).toEqual([0, RIGHT]);
        } finally {
            b!.process.kill("SIGCONT");
        }
        // On the ack KWin puts the window under the pointer, still with no step (189); the zone takes effect with no
        // more motion.
        const caught = await probe.waitFor((s) => contains(windowByCaption(s, "b")!.frame, { ...pointer, width: 0, height: 0 }, 0), { description: "b under the pointer" });
        expect(steps(caught)).toBe(0);
        await tree("row[_, a]");
        await sized("b", LEFT);
        expect(steps(probe.latest())).toBe(0);
        await release();
        await tree("row[b, a]");
        await frame("b", LEFT);
    });

    it("fits an Xwayland window as it does a Wayland one", async () => {
        await open("a");
        await openWith({ x11: true }, "b");
        await tree("row[a, b]");
        const mark = probe.mark();
        await grab("b");
        await sized("b", RIGHT);
        await hover({ x: 400, y: 450 });
        await tree("a");
        await probe.waitFor((s) => {
            const f = windowByCaption(s, "b")!.frame;
            return f.width === WHOLE.width && f.height < WHOLE.height;
        }, { description: "b at a stack member's size" });
        await hover({ x: 2400, y: 450 }, 3);
        await tree("_", "Virtual-1");
        await sized("b", OTHER);
        await noOutline(mark);
        await release();
        await tree("b", "Virtual-1");
        await frame("b", OTHER);
    });
});

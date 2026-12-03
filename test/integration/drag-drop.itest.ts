// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Dragging tiled windows with the pointer in a real KWin (PLAN.md, Mouse
// interaction): the installed package in a headless session with two
// outputs side by side, real pointer drags by title bar through KWin's EIS
// input, and every assertion on what the probe reports: KWin's tile trees,
// the windows' frames, and KWin's outline during the drag, where the other
// windows make room once a zone takes effect (live reflow: 500 ms after the
// pointer leaves the window's slot, 150 ms between zones, with the pointer
// still). Each test opens its own windows and closes them; screenshots of
// the layout mid-drag go to test-artifacts/drag-drop/.

import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import {
    contains, globalShortcuts, inputFor, KWinSession, openTestWindow, Probe, REPO_ROOT, screenshot, tessellateErrors, tilesFilled, windowByCaption,
    type InputClient, type Point, type ProbeState, type ProbeTile, type Rect, type TestWindow,
} from "../harness/index.js";
import { installPackage, messagesFromPackage, STARTED, until } from "../harness/package.js";
import { describeWithKWin } from "../harness/require-kwin.js";

/** Frames with the default 8 px gap on 1600x900 outputs. */
const WHOLE = { x: 8, y: 8, width: 1584, height: 884 };
const LEFT = { x: 8, y: 8, width: 788, height: 884 };
const RIGHT = { x: 804, y: 8, width: 788, height: 884 };
const LEFT_QUARTER = { x: 8, y: 8, width: 388, height: 884 };
const TOP = { x: 8, y: 8, width: 1584, height: 438 };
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

describeWithKWin("dragging tiled windows in a real KWin", () => {
    let session: KWinSession;
    let probe: Probe;
    let input: InputClient;
    const windows: TestWindow[] = [];
    let pointer: Point = { x: 400, y: 450 };

    /** Opens windows on Virtual-0 in turn; each is tiled before the next opens. */
    const open = async (...titles: string[]) => {
        await input.move({ x: 400, y: 450 });
        for (const title of titles) {
            windows.push(await openTestWindow(session, { title, width: 400, height: 300 }, probe));
            await probe.waitFor((s) => !!windowByCaption(s, title)?.tile && settled(s), { description: `${title} tiled` });
        }
    };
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
    /**
     * Waits for KWin's outline to be `want`. KWin adds the outline window only
     * once it has drawn a frame of it (KWIN-NOTES.md 74), which a headless
     * session short of render buffers can fail to do ("Failed to allocate a
     * graphics buffer", 98); a hand never stays still, so the pointer then
     * moves by a pixel, a step after which Tessellate shows the outline again.
     * Tessellate showing nothing still times out.
     */
    async function outline(want: Rect | null): Promise<void> {
        const matches = (s: ProbeState) => (want ? same(s.outline, want) : s.outline === null);
        const description = `outline ${JSON.stringify(want)}`;
        const mark = probe.mark();
        for (let i = 0; i < 4; i++) {
            try {
                await probe.waitFor(matches, { since: mark, description, timeoutMs: 2_500 });
                return;
            } catch {
                const failed = session.lines.filter((l) => l.includes("Failed to allocate a graphics buffer")).length;
                console.warn(`drag-drop: still waiting for ${description} (${failed} buffer allocation failures so far); nudging the pointer`);
                if (input && want) await input.move({ x: pointer.x + (i % 2 === 0 ? 1 : 0), y: pointer.y });
            }
        }
        await probe.waitFor(matches, { since: mark, description });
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
        session = await KWinSession.start({ name: "drag-drop", outputs: 2, width: 1600, height: 900 });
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

    it("splits a window from its edge: its slot closes up, a makes room, and the empty placeholder is outlined; the drop lands as shown", async () => {
        await open("a", "b");
        await tree("row[a, b]");
        await grab("b");
        // Its slot stays, empty, until a zone elsewhere takes effect.
        expect(treeOf(probe.latest(), "Virtual-0")).toBe("row[a, _]");
        // a's left part (the nearest edge as a fraction of its size): split a, b on the left. The pointer stays still.
        await hover({ x: 100, y: 450 });
        await outline(LEFT);
        await tree("row[_, a]");
        await frame("a", RIGHT);
        await screenshot(session, "1-split-reflow");
        await release();
        await tree("row[b, a]");
        await frame("b", LEFT);
        await frame("a", RIGHT);
        // KWin hid the outline on release, and Tessellate showed none after.
        expect((await probe.dump()).outline).toBeNull();
    });

    it("stacks onto the middle third of a window", async () => {
        await open("a", "b");
        await grab("b");
        await hover({ x: 400, y: 450 });
        // b's slot closes up: a takes the whole screen, and the outline marks it, the stack b joins.
        await outline(WHOLE);
        await tree("a");
        await frame("a", WHOLE);
        await screenshot(session, "2-stack-outline");
        await release();
        // A header tile over the members; b, dropped, is the one shown.
        await tree("column[_, a+b]");
        await probe.waitFor((s) => windowByCaption(s, "a")?.minimized === true && windowByCaption(s, "b")?.minimized === false, { description: "a hidden, b shown" });
    });

    it("inserts into a group from its band, and wraps the whole tree from the root's band", async () => {
        await open("a", "b", "c");
        await tree("row[a, column[b, c]]");
        // The column's top band, 32-64 px from the top: c goes first in the column.
        await grab("c");
        await hover({ x: 1200, y: 45 });
        await outline({ x: 804, y: 8, width: 788, height: 438 });
        await tree("row[a, column[_, b]]");
        await release();
        await tree("row[a, column[c, b]]");
        // The root's top band: c wraps the rest, which make room below the placeholder.
        await grab("c");
        await hover({ x: 800, y: 16 });
        await outline(TOP);
        await tree("column[_, row[a, b]]");
        await screenshot(session, "3-wrap-reflow");
        await release();
        await tree("column[c, row[a, b]]");
    });

    it("drops on the other output: its slot closes as the pointer gets there, and the placeholder opens there", async () => {
        await open("a", "b");
        await grab("b");
        await hover({ x: 2400, y: 450 }, 3);
        await outline(OTHER);
        await tree("a");
        await tree("_", "Virtual-1");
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
        await outline(LEFT);
        await frame("a", RIGHT);
        expect(await cancelKey()).toEqual([["Esc"]]);
        await input.keyPress("Escape");
        // The shortcut's press reaches Tessellate after KWin has handled the key: a release sent with it can come first (KWIN-NOTES.md 181).
        await outline(null);
        await tree("row[a, _]");
        await frame("a", LEFT);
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
        await outline(LEFT);
        expect(await cancelKey()).toEqual([["Esc"]]);
        await input.keyPress("Escape");
        await outline(null);
        await tree("row[a, _]");
        // KWin never saw the key (KWIN-NOTES.md 178): its move goes on, the window under the pointer, till the release.
        await hover({ x: 300, y: 450 });
        await probe.waitFor((s) => contains(windowByCaption(s, "b")!.frame, { ...pointer, width: 0, height: 0 }, 0), { description: "b under the pointer" });
        await hover({ x: 4, y: 450 });
        await release();
        await tree("row[a, b]");
        await frame("b", RIGHT);
        expect(await cancelKey()).toEqual([]);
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

    it("Toggle Float during the drag hides the outline and drops the window floating where it is", async () => {
        await open("a", "b");
        await grab("b");
        await hover({ x: 400, y: 450 });
        await outline(WHOLE);
        // Global shortcuts fire mid-drag (KWIN-NOTES.md 36). The layout is shown as the drop will leave it.
        await session.invokeShortcut("Tessellate Toggle Float");
        await outline(null);
        await tree("a");
        await hover({ x: 500, y: 500 });
        await release();
        const s = await tree("a");
        const b = windowByCaption(s, "b")!;
        expect([b.tile, b.frame.width]).toEqual([null, 400]);
        expect(contains(b.frame, { ...pointer, width: 0, height: 0 }, 0)).toBe(true);
    });

    it("wins over KWin's Shift snap: KWin's outline is replaced by ours, and its tile by our zone", async () => {
        await open("a", "b", "c");
        await tree("row[a, column[b, c]]");
        await grab("c");
        await input.key("Shift", true);
        // KWin's Shift outline is a's whole tile; ours is the left half of it.
        await hover({ x: 100, y: 450 });
        await outline(LEFT_QUARTER);
        await tree("row[row[_, a], b]");
        await screenshot(session, "6-shift-outline");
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
        await outline(LEFT);
        await screenshot(session, "7-edge-outline");
        await release();
        await tree("row[b, a]");
        await frame("b", LEFT);
        await grab("b");
        await hover({ x: 800, y: 0 });
        await outline(TOP);
        await release();
        const s = await tree("column[b, a]");
        expect(windowByCaption(s, "b")!.maximizeMode).toBe(0);
        await frame("b", TOP);
    });

    it("keeps up with a window opening mid-drag: the preview is worked out again, the placeholder still empty", async () => {
        await open("a", "b");
        await grab("b");
        await hover({ x: 100, y: 450 });
        await outline(LEFT);
        windows.push(await openTestWindow(session, { title: "c", width: 400, height: 300 }, probe));
        // b's slot closed, so c has the right half and a the left: the zone in effect splits a.
        await tree("row[row[_, a], c]");
        await outline(LEFT_QUARTER);
        await release();
        await tree("row[row[b, a], c]");
    });

    it("drops on a screen with tiling off as KWin does: there KWin maximises a window dropped at the top edge", async () => {
        await open("a", "b");
        await session.invokeShortcut("Tessellate Move to Screen Right");
        await tree("b", "Virtual-1");
        await probe.invoke("activate", { caption: "a" });
        await session.invokeShortcut("Tessellate Toggle Tiling");
        await probe.waitFor((s) => !windowByCaption(s, "a")!.tile, { description: "tiling off on Virtual-0" });
        await grab("b");
        await hover({ x: 800, y: 0 }, 3);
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
});

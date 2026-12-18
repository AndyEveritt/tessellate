// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Phase 0 spike S1 (tile API semantics). Each test records one KWin
// behaviour the driver relies on; KWIN-NOTES.md links to them. Tiles are
// addressed by child-index path from the root ([] is the root, [1, 0] the
// first child of the second child). Output 1600x900, default padding 4.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
    contains, eventually, gvString, KWinSession, openTestWindow, Probe, windowByCaption,
    type ProbeState, type ProbeTile, type Rect, type TestWindow,
} from "../harness/index.js";
import { describeWithKWin } from "../harness/require-kwin.js";

/** [start, size] of each child along the group's axis. */
function spans(group: ProbeTile): [number, number][] {
    const h = group.dir === "h";
    return group.children.map((c) => (h ? [c.rel.x, c.rel.width] : [c.rel.y, c.rel.height]));
}

function expectSpans(group: ProbeTile, expected: [number, number][]): void {
    const actual = spans(group);
    expect(actual).toHaveLength(expected.length);
    actual.forEach(([start, size], i) => {
        expect(start, `child ${i} start`).toBeCloseTo(expected[i]![0], 6);
        expect(size, `child ${i} size`).toBeCloseTo(expected[i]![1], 6);
    });
}

describeWithKWin("spike S1: KWin custom-tile API", () => {
    let session: KWinSession;
    let probe: Probe;
    let windows: TestWindow[] = [];

    const tree = async (ref: { desktop?: string } = {}) => (await probe.invoke("tree", ref)) as ProbeTile;
    const split = (at: number[], dir: "h" | "v") => probe.invoke("split", { at, dir }) as Promise<number[][]>;
    const setRel = (at: number[], rel: Rect) => probe.invoke("setGeometry", { at, rel });
    const col = (x: number, width: number): Rect => ({ x, y: 0, width, height: 1 });
    const row = (y: number, height: number): Rect => ({ x: 0, y, width: 1, height });

    async function open(title: string): Promise<void> {
        windows.push(await openTestWindow(session, { title, width: 300, height: 200 }, probe));
    }

    /** Wait until a window is in the tile at `at`; with `frame`, also until it has that frame. */
    function placed(caption: string, at: number[], frame?: Rect): Promise<ProbeState> {
        return probe.waitFor((s) => {
            const w = windowByCaption(s, caption);
            if (!w || JSON.stringify(w.tile) !== JSON.stringify(at)) return false;
            if (frame) return JSON.stringify(w.frame) === JSON.stringify(frame);
            const tile = at.reduce<ProbeTile | undefined>((t, i) => t?.children[i], s.tiles[s.activeScreen!] ?? undefined);
            // Fills the tile apart from padding (at most a full padding per side).
            return !!tile && contains(tile.abs, w.frame)
                && w.frame.width >= tile.abs.width - 2 * tile.padding
                && w.frame.height >= tile.abs.height - 2 * tile.padding;
        }, { description: `${caption} placed in ${JSON.stringify(at)}` });
    }

    async function manage(caption: string, at: number[]): Promise<ProbeState> {
        expect(await probe.invoke("manage", { at, caption })).toBe(true);
        return placed(caption, at);
    }

    beforeAll(async () => {
        session = await KWinSession.start({ name: "spike-s1", outputs: 1, width: 1600, height: 900 });
        probe = await Probe.load(session);
    });

    // Before, not after: a fresh KWin config starts with a default
    // three-column layout, and the first test needs an empty root too.
    beforeEach(async () => {
        await probe.invoke("reset");
        // KWin's default; one test lowers it, and children copy it from the root.
        await probe.invoke("setMinimumSize", { at: [], width: 0.15, height: 0.15 });
        expect((await tree()).children).toHaveLength(0);
    });

    afterEach(async () => {
        await Promise.all(windows.map((w) => w.close()));
        windows = [];
    });

    afterAll(async () => {
        await session?.stop();
    });

    describe("split", () => {
        it("split() on an empty root gives two equal children in that direction", async () => {
            expect(await split([], "h")).toEqual([[0], [1]]);
            let root = await tree();
            expect(root.dir).toBe("h");
            expectSpans(root, [[0, 0.5], [0.5, 0.5]]);

            await probe.invoke("reset");
            await split([], "v");
            root = await tree();
            expect(root.dir).toBe("v");
            expectSpans(root, [[0, 0.5], [0.5, 0.5]]);
        });

        it("split() on a non-empty root appends two overlapping children: never do it", async () => {
            await split([], "h");
            expect(await split([], "h")).toEqual([[2], [3]]);
            expectSpans(await tree(), [[0, 0.5], [0.5, 0.5], [0, 0.5], [0.5, 0.5]]);
        });

        it("split() along the parent's direction adds a sibling right after the tile, taking half its size", async () => {
            await split([], "h");
            expect(await split([0], "h")).toEqual([[0], [1]]);
            const root = await tree();
            expect(root.children.every((c) => c.children.length === 0)).toBe(true);
            expectSpans(root, [[0, 0.25], [0.25, 0.25], [0.5, 0.5]]);
        });

        it("tiles keep their windows when a split shifts their index, so windows can be reassigned to any slot", async () => {
            await split([], "h");
            await open("s1-shift-a");
            await open("s1-shift-b");
            await manage("s1-shift-a", [0]);
            await manage("s1-shift-b", [1]);
            // Insert before index 0: split [0] (new tile lands at [1]), then move a there.
            await split([0], "h");
            let s = await placed("s1-shift-b", [2]);
            expect(windowByCaption(s, "s1-shift-a")!.tile).toEqual([0]);
            s = await manage("s1-shift-a", [1]);
            expect(windowByCaption(s, "s1-shift-a")!.tile).toEqual([1]);
            expect(s.tiles[s.activeScreen!]!.children[0]!.windows).toEqual([]);
        });

        it("split() across the parent's direction nests; the tile's windows move to the new child under their centre", async () => {
            await split([], "h");
            await open("s1-nest");
            await manage("s1-nest", [1]);
            expect(await split([1], "v")).toEqual([[1, 0], [1, 1]]);
            const root = await tree();
            expect(root.children[1]!.dir).toBe("v");
            expect(root.children[1]!.windows).toEqual([]);
            expectSpans(root.children[1]!, [[0, 0.5], [0.5, 0.5]]);
            // Picked when the first child was inserted, before the second existed.
            await placed("s1-nest", [1, 0], { x: 802, y: 4, width: 794, height: 444 });
        });

        it("the default minimum size (0.15 of the output) breaks repeated splits; lowering the root's first fixes them", async () => {
            expect((await tree()).min).toEqual({ width: 0.15, height: 0.15 });
            await split([], "h");
            await split([1], "h");
            await split([2], "h");
            // [2] can't shrink below 0.15, and the new tile would cross the
            // edge, so KWin leaves it at 0x0.
            const broken = await tree();
            expectSpans(broken, [[0, 0.5], [0.5, 0.25], [0.75, 0.15], [0, 0]]);

            await probe.invoke("reset");
            await probe.invoke("setMinimumSize", { at: [], width: 0.01, height: 0.01 });
            await split([], "h");
            for (const i of [1, 2, 3]) await split([i], "h");
            const ok = await tree();
            expect(ok.children[4]!.min).toEqual({ width: 0.01, height: 0.01 });
            expectSpans(ok, [[0, 0.5], [0.5, 0.25], [0.75, 0.125], [0.875, 0.0625], [0.9375, 0.0625]]);
        });
    });

    describe("remove", () => {
        it("removing a middle child gives its space to both neighbours, split at its centre", async () => {
            await split([], "h");
            await split([1], "h");
            await setRel([0], col(0, 0.2));
            await setRel([1], col(0.2, 0.3));
            await probe.invoke("remove", { at: [1] });
            // The removed tile spanned 0.2-0.5, centre 0.35.
            expectSpans(await tree(), [[0, 0.35], [0.35, 0.65]]);
        });

        it("a non-root group left with one leaf collapses: the leaf goes, the group becomes a leaf and gets its windows", async () => {
            await split([], "h");
            await split([1], "v");
            await open("s1-collapse");
            await manage("s1-collapse", [1, 1]);
            await probe.invoke("remove", { at: [1, 0] });
            const root = await tree();
            expect(root.children).toHaveLength(2);
            expect(root.children[1]!.children).toEqual([]);
            expect(root.children[1]!.rel).toEqual(col(0.5, 0.5));
            await placed("s1-collapse", [1], { x: 802, y: 4, width: 794, height: 892 });
        });

        it("the root left with one child does not collapse; the child fills it", async () => {
            await split([], "h");
            await probe.invoke("remove", { at: [1] });
            const root = await tree();
            expect(root.children).toHaveLength(1);
            expect(root.children[0]!.rel).toEqual(col(0, 1));
        });
    });

    describe("sizes", () => {
        it("setting relativeGeometry on siblings in order gives exact weights; each write moves only the shared edges", async () => {
            await split([], "h");
            await split([1], "h");
            await setRel([0], col(0, 0.2));
            // Only [1]'s left edge followed; [2] is untouched.
            expectSpans(await tree(), [[0, 0.2], [0.2, 0.55], [0.75, 0.25]]);
            await setRel([1], col(0.2, 0.3));
            expectSpans(await tree(), [[0, 0.2], [0.2, 0.3], [0.5, 0.5]]);
        });

        it("KWin keeps a group covered: the last child's far edge stays at the group's edge", async () => {
            await split([], "h");
            await setRel([1], col(0.5, 0.3));
            expectSpans(await tree(), [[0, 0.5], [0.5, 0.5]]);
        });

        it("a write that would push a neighbour below its minimum size is ignored", async () => {
            await split([], "h");
            await setRel([0], col(0, 0.9));
            expectSpans(await tree(), [[0, 0.5], [0.5, 0.5]]);
        });

        it("resizeByPixels(delta, edge) moves one edge by output pixels, and the neighbour follows", async () => {
            await split([], "v");
            await probe.invoke("resizeByPixels", { at: [0], delta: 90, edge: "bottom" });
            expectSpans(await tree(), [[0, 0.6], [0.6, 0.4]]);
        });
    });

    describe("layout direction", () => {
        it("changing layoutDirection with children leaves their geometry as it was, and later resizes go wrong", async () => {
            await split([], "h");
            await probe.invoke("setDirection", { at: [], dir: "v" });
            let root = await tree();
            expect(root.dir).toBe("v");
            expect(root.children.map((c) => c.rel)).toEqual([col(0, 0.5), col(0.5, 0.5)]);
            // Neighbours are now looked up as if stacked: [0] has none to its
            // right, so KWin snaps its right edge to the group edge: it now
            // covers [1] completely instead of shrinking it.
            await probe.invoke("resizeByPixels", { at: [0], delta: 160, edge: "right" });
            root = await tree();
            expect(root.children.map((c) => c.rel)).toEqual([col(0, 1), col(0.5, 0.5)]);
        });

        it("flipping a populated group: set the direction, then each child's geometry in order", async () => {
            await split([], "h");
            await split([1], "h");
            await probe.invoke("setDirection", { at: [], dir: "v" });
            await setRel([0], row(0, 0.3));
            await setRel([1], row(0.3, 0.3));
            await setRel([2], row(0.6, 0.4));
            const root = await tree();
            expect(root.children.map((c) => c.rel)).toEqual([row(0, 0.3), row(0.3, 0.3), row(0.6, 0.4)]);
        });
    });

    describe("windows", () => {
        it("several windows in one tile all get the tile's geometry and report it as Window.tile; raising picks the top one", async () => {
            await split([], "h");
            await open("s1-many-a");
            await open("s1-many-b");
            await manage("s1-many-a", [1]);
            const s1 = await manage("s1-many-b", [1]);
            const a = windowByCaption(s1, "s1-many-a")!;
            const b = windowByCaption(s1, "s1-many-b")!;
            expect(s1.tiles[s1.activeScreen!]!.children[1]!.windows).toEqual([a.id, b.id]);
            expect(a.tile).toEqual([1]);
            expect(a.frame).toEqual({ x: 802, y: 4, width: 794, height: 892 });
            expect(b.frame).toEqual(a.frame);

            const above = (s: ProbeState, top: string, below: string) => s.stackingOrder.indexOf(top) > s.stackingOrder.indexOf(below);
            await probe.invoke("raise", { caption: "s1-many-a" });
            await probe.waitFor((s) => above(s, a.id, b.id), { description: "a above b" });
            await probe.invoke("raise", { caption: "s1-many-b" });
            await probe.waitFor((s) => above(s, b.id, a.id), { description: "b above a" });
        });

        it("padding is full at the output's edges and half between tiles (2 and 3 columns)", async () => {
            await split([], "h");
            await open("s1-pad-a");
            await open("s1-pad-b");
            await open("s1-pad-c");
            await manage("s1-pad-a", [0]);
            await manage("s1-pad-b", [1]);
            await placed("s1-pad-a", [0], { x: 4, y: 4, width: 794, height: 892 });
            await placed("s1-pad-b", [1], { x: 802, y: 4, width: 794, height: 892 });

            await split([1], "h"); // 800 | 400 | 400
            await manage("s1-pad-c", [2]);
            await placed("s1-pad-a", [0], { x: 4, y: 4, width: 794, height: 892 });
            await placed("s1-pad-b", [1], { x: 802, y: 4, width: 396, height: 892 });
            await placed("s1-pad-c", [2], { x: 1202, y: 4, width: 394, height: 892 });
        });

        it("a tile back at the size its slow client still has, before it acked the last change, leaves the window at that change's size; a frameGeometry write fixes it", async () => {
            await split([], "h");
            await open("s1-slow");
            const client = windows.at(-1)!.process;
            const half = { x: 4, y: 4, width: 794, height: 892 };
            await manage("s1-slow", [0]);
            await placed("s1-slow", [0], half);
            // Busy (stopped): KWin sends the configure for 0.6 (a frame 954 px wide), which the client can't ack yet.
            client.kill("SIGSTOP");
            try {
                await setRel([0], col(0, 0.6));
                // The client's size: KWin moves the window at once and sends no configure.
                await setRel([0], col(0, 0.5));
            } finally {
                client.kill("SIGCONT");
            }
            // The client acks the 0.6 configure, and KWin gives the window that one's frame, in its 0.5 tile.
            let s = await probe.waitFor((x) => windowByCaption(x, "s1-slow")?.frame.width === 954, { description: "the late ack's frame" });
            expect(windowByCaption(s, "s1-slow")!.tile).toEqual([0]);
            expect(s.tiles[s.activeScreen!]!.children[0]!.rel.width).toBeCloseTo(0.5, 6);
            // The client is idle again; a probe round trip later the frame still has the wrong size.
            s = await probe.dump();
            expect(windowByCaption(s, "s1-slow")!.frame).toEqual({ ...half, width: 954 });
            // A write of the frame sends a configure again: the window gets its tile's size back, and stays tiled.
            await probe.invoke("setFrame", { caption: "s1-slow", rect: half });
            await placed("s1-slow", [0], half);
        });
    });

    describe("echoes", () => {
        it("tile signals fire synchronously during a write; window geometry and tile signals arrive afterwards", async () => {
            await split([], "h");
            await open("s1-echo");
            await probe.invoke("clearEvents");
            await manage("s1-echo", [0]);
            let events = (await probe.dump()).events;
            expect(events["sync:tile.windowsChanged"]).toBe(1);
            expect(events["sync:window.tileChanged"]).toBeUndefined();
            expect(events["async:window.tileChanged"]).toBeGreaterThanOrEqual(1);
            expect(events["async:window.frameGeometryChanged"]).toBeGreaterThanOrEqual(1);

            await probe.invoke("clearEvents");
            await setRel([0], col(0, 0.4));
            await placed("s1-echo", [0], { x: 4, y: 4, width: 640 - 6, height: 892 });
            events = (await probe.dump()).events;
            expect(events["sync:tile.relativeGeometryChanged"]).toBe(2); // [0] and its neighbour
            expect(events["sync:tile.layoutModified"]).toBeGreaterThanOrEqual(1);
            expect(events["sync:window.frameGeometryChanged"]).toBeUndefined();
            expect(events["async:window.frameGeometryChanged"]).toBeGreaterThanOrEqual(1);
            expect(events["async:window.tileChanged"]).toBeUndefined();
            expect(Object.keys(events).filter((k) => k.startsWith("async:tile."))).toEqual([]);
        });
    });

    // Last: they add a desktop and start the activity manager.
    describe("workspaces", () => {
        it("each virtual desktop has its own root tile, and a tile only takes windows on its desktop", async () => {
            await probe.invoke("createDesktop", { position: 1, name: "S1 Two" });
            const two = (await probe.waitFor((s) => s.desktops.length === 2, { description: "second desktop" })).desktops[1]!.id;
            expect(await split([], "h")).toEqual([[0], [1]]);
            // A new desktop gets KWin's default three-column layout, not a copy.
            expect((await tree({ desktop: two })).children).toHaveLength(3);
            await probe.invoke("reset", { desktop: two });
            await probe.invoke("split", { desktop: two, at: [], dir: "v" });
            expect((await tree({ desktop: two })).dir).toBe("v");
            expect((await tree()).dir).toBe("h");

            await open("s1-desktop");
            expect(await probe.invoke("manage", { desktop: two, at: [0], caption: "s1-desktop" })).toBe(false);
            await probe.invoke("reset", { desktop: two });
        });

        it("a tile changed while its desktop isn't current resizes none of its windows, then or once the desktop is shown; a hidden Qt client acks a frame written meanwhile without taking it (KWIN-NOTES.md 215)", async () => {
            const start = await probe.dump();
            const one = start.currentDesktop!;
            const two = start.desktops.find((d) => d.id !== one)!.id;
            await split([], "h");
            expect(await split([1], "v")).toEqual([[1, 0], [1, 1]]);
            const a = await openTestWindow(session, { title: "s1-hidden-a", width: 300, height: 200, trace: true }, probe);
            windows.push(a);
            await open("s1-hidden-b");
            await open("s1-hidden-c");
            await manage("s1-hidden-a", [0]);
            await manage("s1-hidden-b", [1, 0]);
            await manage("s1-hidden-c", [1, 1]);
            const before = await probe.dump();
            const frame = (caption: string, s: ProbeState) => windowByCaption(s, caption)!.frame;
            expect(frame("s1-hidden-a", before)).toEqual({ x: 4, y: 4, width: 794, height: 892 });
            await probe.invoke("activate", { caption: "s1-hidden-a" });
            await probe.invoke("setDesktop", { desktop: two });
            await probe.waitFor((s) => s.currentDesktop === two, { description: "desktop two shown" });

            // Desktop one's left column grows to 0.75 while desktop two is shown.
            await probe.invoke("setGeometry", { desktop: one, at: [0], rel: col(0, 0.75) });
            expect((await tree({ desktop: one })).children[0]!.rel.width).toBeCloseTo(0.75, 6);
            // A frame write sends the hidden window's client a configure for the new size, which it acks
            // without drawing: it isn't shown (168).
            const wide = { x: 4, y: 4, width: 1194, height: 892 };
            await probe.invoke("setFrame", { caption: "s1-hidden-a", rect: wide });
            await eventually("the configure for the new size", async () => a.configures.some((c) => c.width === wide.width), 10_000);
            const sent = a.configures.length;

            // Shown again, desktop one's tiles move no window, and KWin's next configure for a, as it
            // activates it, has the old size: the hidden ack gave the window that size.
            await probe.invoke("setDesktop", { desktop: one });
            await probe.waitFor((s) => s.currentDesktop === one, { description: "desktop one shown" });
            await eventually("a's next configure", async () => a.configures.length > sent, 10_000);
            expect([...new Set(a.configures.slice(sent).map((c) => c.width))]).toEqual([794]);
            const shown = await probe.dump();
            const captions = ["s1-hidden-a", "s1-hidden-b", "s1-hidden-c"];
            expect(captions.map((c) => frame(c, shown))).toEqual(captions.map((c) => frame(c, before)));
            expect(shown.tiles[shown.activeScreen!]!.children[0]!.rel.width).toBeCloseTo(0.75, 6);

            // A tile change while the desktop is current moves its windows: b and c take their tiles,
            // the 0.75 edge included. a, whose tile didn't change, keeps the size it had.
            await setRel([1, 0], { x: 0.75, y: 0, width: 0.25, height: 0.4 });
            await placed("s1-hidden-b", [1, 0], { x: 1202, y: 4, width: 394, height: 354 });
            await placed("s1-hidden-c", [1, 1], { x: 1202, y: 362, width: 394, height: 534 });
            expect(frame("s1-hidden-a", await probe.dump())).toEqual(frame("s1-hidden-a", before));
        });

        it("root tiles are shared by all activities: rootTile(output, desktop) takes no activity", async () => {
            await session.startActivityManager();
            const first = (await probe.waitFor((s) => s.currentActivity !== "", { description: "an activity" })).currentActivity;
            const [second] = await session.bus.call(
                "org.kde.ActivityManager", "/ActivityManager/Activities",
                "org.kde.ActivityManager.Activities.AddActivity", [gvString("S1 Second")],
            );
            await probe.waitFor((s) => s.activities.includes(String(second)), { description: "second activity" });

            await split([], "v");
            await open("s1-activity");
            await manage("s1-activity", [0]);
            await probe.invoke("setActivity", { activity: String(second) });
            const s = await probe.waitFor((x) => x.currentActivity === second, { description: "activity switch" });
            const w = windowByCaption(s, "s1-activity")!;
            expect(w.activities).toEqual([first]);
            const root = s.tiles[s.activeScreen!]!;
            expect(root.dir).toBe("v");
            expect(root.children[0]!.windows).toEqual([w.id]);
            await probe.invoke("setActivity", { activity: first });
            await probe.waitFor((x) => x.currentActivity === first, { description: "switch back" });
        });
    });
});

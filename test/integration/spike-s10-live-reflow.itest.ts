// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Phase 0 spike S10 (live reflow during a drag): what KWin does when a
// script rewrites the custom tiles while it moves a tiled window, as a live
// reflow would (the dragged window's slot closes up, a placeholder tile
// opens where it would land, the other windows move into new tiles). Each
// test records what KWin does, as reported by the probe's move log (written
// inside the interactiveMoveResize* handlers; `about` counts the window's
// frameGeometryAboutToChange, i.e. KWin's moveResize calls, since the
// previous entry) and its move hooks, whose `reflow` batches run probe
// commands on the tick after a step. Findings: KWIN-NOTES.md, entries
// 174-180.

import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import {
    contains, inputFor, KWinSession, leaves, openTestWindow, Probe, windowByCaption,
    type InputClient, type Point, type ProbeCommand, type ProbeMove, type ProbeState, type ProbeTile, type Rect, type TestWindow,
} from "../harness/index.js";
import { describeWithKWin } from "../harness/require-kwin.js";

const W = 1280;
const H = 800;
const center = (r: Rect): Point => ({ x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) });
const rootOf = (s: ProbeState) => s.tiles[s.activeScreen!]!;
/** The tile at path, or undefined if there is none. */
const tileAt = (s: ProbeState, path: number[]): ProbeTile | undefined =>
    path.reduce<ProbeTile | undefined>((t, i) => t?.children[i], rootOf(s));
/** `frame` is the window geometry of `tile`: inside it, short only by padding. */
const fills = (tile: ProbeTile | undefined, frame: Rect | undefined) => !!tile && !!frame && contains(tile.abs, frame)
    && frame.width >= tile.abs.width - 2 * tile.padding - 1 && frame.height >= tile.abs.height - 2 * tile.padding - 1;
/** The window geometry KWin gives a tile's windows: padding full at the output's edges, half between tiles (KWIN-NOTES.md 6). */
const windowGeometry = (t: ProbeTile): Rect => {
    const inset = (edge: number, outer: number) => (Math.abs(edge - outer) < 1 ? t.padding : t.padding / 2);
    const [l, top] = [inset(t.abs.x, 0), inset(t.abs.y, 0)];
    const [r, bottom] = [inset(t.abs.x + t.abs.width, W), inset(t.abs.y + t.abs.height, H)];
    return { x: t.abs.x + l, y: t.abs.y + top, width: t.abs.width - l - r, height: t.abs.height - top - bottom };
};
const inside = (r: Rect, p: Point) => p.x >= r.x && p.x < r.x + r.width && p.y >= r.y && p.y < r.y + r.height;
/** The same size, to rounding. */
const sized = (a: Rect | undefined, b: Rect) => !!a && Math.abs(a.width - b.width) < 0.5 && Math.abs(a.height - b.height) < 0.5;
const same = (a: Rect, b: Rect) => JSON.stringify(a) === JSON.stringify(b);

describeWithKWin("spike S10: live reflow during a drag", () => {
    let session: KWinSession;
    let probe: Probe;
    let input: InputClient;
    let wins: TestWindow[] = [];
    /** Each window's floating frame before it was tiled, by caption. */
    const floating = new Map<string, Rect>();
    /** The last move-log entry the test has looked at. */
    let seen = 0;
    /** Where this test's KWin output starts in session.lines. */
    let from = 0;
    /** The left button is down (a failed test can leave it so). */
    let held = false;

    beforeAll(async () => {
        session = await KWinSession.start({ name: "spike-s10", outputs: 1, width: W, height: H });
        probe = await Probe.load(session);
        input = await inputFor(session);
    });

    beforeEach(async () => {
        if (held) await release();
        await Promise.all(wins.map((w) => w.close()));
        wins = [];
        floating.clear();
        await probe.invoke("setMoveHooks", {});
        await probe.invoke("setEscapeShortcut", { active: false });
        await probe.invoke("watchFrames", { prefix: "" });
        await probe.invoke("hideOutline");
        await probe.invoke("reset");
        await probe.invoke("setMinimumSize", { width: 0, height: 0 }); // any tile size, nesting cleanly (KWIN-NOTES.md 22)
        await probe.invoke("clearEvents");
        await probe.waitFor((s) => rootOf(s).children.length === 0 && s.windows.every((w) => !w.caption.startsWith("s10-")), { description: "reset" });
        from = session.lines.length;
    });

    afterAll(async () => {
        await session?.stop();
    });

    async function release(): Promise<void> {
        await input.button("left", false);
        held = false;
    }

    const frameOf = (s: ProbeState, caption: string) => windowByCaption(s, caption)?.frame;
    const idOf = (caption: string) => windowByCaption(probe.latest(), caption)!.id;

    /** A row of equal columns, one per caption, each window tiled in its own. */
    async function row(captions: string[]): Promise<void> {
        const n = captions.length;
        await probe.invoke("split", { dir: "h" });
        if (n === 1) await probe.invoke("remove", { at: [1] }); // the root's last child fills it (KWIN-NOTES.md 23)
        for (let i = 2; i < n; i++) await probe.invoke("split", { at: [i - 1], dir: "h" });
        for (let i = 0; i < n; i++) await probe.invoke("setGeometry", { at: [i], rel: { x: i / n, y: 0, width: 1 / n, height: 1 } });
        await probe.waitFor((s) => rootOf(s).children.length === n, { description: `${n} columns` });
        await input.move({ x: 300, y: 300 });
        for (const [i, title] of captions.entries()) {
            wins.push(await openTestWindow(session, { title, width: 300, height: 200 }, probe));
            const s = await probe.waitFor((st) => st.activeWindow === windowByCaption(st, title)?.id, { description: `${title} active` });
            floating.set(title, frameOf(s, title)!);
            await probe.invoke("manage", { at: [i], caption: title });
        }
        await probe.waitFor((s) => captions.every((c, i) => fills(tileAt(s, [i]), frameOf(s, c))), { description: "row tiled" });
        seen = (await probe.dump()).moves.at(-1)?.n ?? seen;
    }

    /** Apply one input action, then return the move-log entries of window `caption` it caused. */
    async function events(caption: string, action: () => Promise<void>): Promise<ProbeMove[]> {
        await action();
        const all = (await probe.dump()).moves.filter((e) => e.n > seen);
        seen = all.at(-1)?.n ?? seen;
        const id = idOf(caption);
        return all.filter((e) => e.id === id);
    }

    /** Press on the window's title bar and drag past the threshold: the move starts and KWin untiles it (KWIN-NOTES.md 30, 31). */
    async function grab(caption: string): Promise<void> {
        const f = frameOf(probe.latest(), caption)!;
        const at = { x: Math.round(f.x + f.width / 2), y: Math.round(f.y + 12) };
        const log = await events(caption, async () => { await input.move(at); await input.button("left", true); held = true; await input.move({ x: at.x + 40, y: at.y + 40 }); });
        expect(log).toMatchObject([{ ev: "start", move: true, tile: [0] }]);
        const size = floating.get(caption)!;
        await probe.waitFor((s) => !windowByCaption(s, caption)!.tiled && sized(frameOf(s, caption), size), { description: `${caption} untiled, at its pre-tile size` });
    }

    /** Move the pointer to p; with reflow hooks set, wait for the batch that step ran. Returns the window's entries. */
    async function step(caption: string, p: Point, reflow = false): Promise<ProbeMove[]> {
        const before = seen;
        await input.move(p);
        if (reflow) await probe.waitFor((s) => s.moves.some((e) => e.n > before && e.ev === "reflow"), { description: "reflow batch ran" });
        return events(caption, async () => {});
    }

    /** What KWin logged since the test started that looks like trouble. */
    const kwinTrouble = () => session.lines.slice(from).filter((l) => /warn|critical|error|qobject|deleted|null/i.test(l) && !/TESSELLATE_PROBE/.test(l));

    it("Escape after the start tile was removed: KWin manages the window into the leaf now under its start frame's centre, the neighbour's", async () => {
        await row(["s10-gone-x", "s10-gone-a"]);
        const s0 = probe.latest();
        const start = frameOf(s0, "s10-gone-x")!;
        const a = idOf("s10-gone-a");
        await grab("s10-gone-x");
        const over = center(tileAt(s0, [1])!.abs);
        await step("s10-gone-x", over);

        // The slot closes up: the neighbour's tile takes the whole root, and its window follows mid-move.
        await probe.invoke("remove", { at: [0] });
        await probe.waitFor((s) => rootOf(s).children.length === 1 && tileAt(s, [0])!.abs.width === W
            && fills(tileAt(s, [0]), frameOf(s, "s10-gone-a")), { description: "neighbour fills the root" });
        expect(await step("s10-gone-x", { x: over.x + 30, y: over.y + 30 })).toMatchObject([{ ev: "step", move: true, tile: null }]);

        await probe.invoke("watchFrames", { prefix: "s10-gone-x" });
        const log = await events("s10-gone-x", async () => { await input.keyPress("Escape"); await release(); });
        // At finish KWin has already put the window in a tile (window.tile, the requested one: KWIN-NOTES.md 33),
        // after two moveResize calls (the start frame, then the tile's), but its frame is still where it was dragged.
        expect(log).toMatchObject([{ ev: "finish", move: false, tile: [0], about: 2 }]);
        expect(log[0]!.frame).not.toEqual(start);
        expect(inside(log[0]!.frame, log[0]!.cursor)).toBe(true);
        // Then it shares the neighbour's tile (KWin's tiles hold several windows, KWIN-NOTES.md 25), and never
        // takes its start frame: the client gets one configure, for the tile.
        const end = await probe.waitFor((s) => tileAt(s, [0])!.windows.includes(idOf("s10-gone-x")) && tileAt(s, [0])!.windows.includes(a)
            && fills(tileAt(s, [0]), frameOf(s, "s10-gone-x")), { description: "in the neighbour's tile" });
        const frames = end.frames.filter((f) => f.sig === "geometry").map((f) => f.frame);
        expect(frames.length).toBeGreaterThan(0);
        expect(frames.some((f) => same(f, start))).toBe(false);
        expect(kwinTrouble()).toEqual([]);
    });

    it("Escape after the reflow emptied the root: no leaf to pick, so the window stays untiled, sent back to its start frame; at finish only `about` tells it from a release", async () => {
        for (const how of ["release", "Escape"] as const) {
            await row(["s10-empty-x"]);
            const s0 = probe.latest();
            const start = frameOf(s0, "s10-empty-x")!;
            await grab("s10-empty-x");
            const drop = { x: 900, y: 500 };
            await step("s10-empty-x", { x: 700, y: 450 });
            await probe.invoke("reset"); // every tile of the root removed
            await probe.waitFor((s) => rootOf(s).children.length === 0, { description: "root empty" });
            await step("s10-empty-x", drop);
            const log = await events("s10-empty-x", async () => {
                if (how === "Escape") await input.keyPress("Escape");
                await release();
            });
            // Either way window.tile is null at finish and the frame is where it was dragged; only Escape moved it (about).
            expect(log).toMatchObject([{ ev: "finish", move: false, tile: null, about: how === "Escape" ? 1 : 0 }]);
            expect(inside(log[0]!.frame, drop)).toBe(true);
            if (how === "Escape") {
                await probe.waitFor((s) => same(frameOf(s, "s10-empty-x")!, start), { description: "back at its start frame, untiled" });
            } else {
                const f = floating.get("s10-empty-x")!;
                const after = await probe.dump();
                expect(sized(frameOf(after, "s10-empty-x"), f)).toBe(true);
            }
            expect(windowByCaption(await probe.dump(), "s10-empty-x")!.tiled).toBe(false);
            await Promise.all(wins.map((w) => w.close()));
            wins = [];
            await probe.waitFor((s) => !windowByCaption(s, "s10-empty-x"), { description: "closed" });
        }
        expect(kwinTrouble()).toEqual([]);
    });

    for (const [right, expected, what] of [[0.4, 0, "still holds"], [0.2, 1, "no longer holds"]] as const) {
        it(`Escape after the start tile was kept but resized so it ${what} the start frame's centre: KWin manages the window into the leaf under that centre, at its new geometry`, async () => {
            const [x, a] = [`s10-kept-${right}-x`, `s10-kept-${right}-a`];
            await row([x, a]);
            const s0 = probe.latest();
            const startCentre = center(frameOf(s0, x)!);
            await grab(x);
            await step(x, center(tileAt(s0, [1])!.abs));
            await probe.invoke("setGeometry", { at: [0], rel: { x: 0, y: 0, width: right, height: 1 } });
            await probe.waitFor((s) => fills(tileAt(s, [1]), frameOf(s, a)) && Math.abs(tileAt(s, [1])!.abs.x - right * W) < 1, { description: "tiles moved" });
            const log = await events(x, async () => { await input.keyPress("Escape"); await release(); });
            expect(log).toMatchObject([{ ev: "finish", move: false, tile: [expected], about: 2 }]);
            expect(inside(tileAt(probe.latest(), [expected])!.abs, startCentre)).toBe(true);
            await probe.waitFor((s) => tileAt(s, [expected])!.windows.includes(idOf(x)) && fills(tileAt(s, [expected]), frameOf(s, x)),
                { description: `in tile ${expected}, at its new geometry` });
            expect(kwinTrouble()).toEqual([]);
        });
    }

    it("tile writes over several steps (remove, split, nest, manage, setRelativeGeometry): the move carries on, the other windows take their new tiles mid-move, and the next-tick outline still shows", async () => {
        const [x, a, b] = ["s10-many-x", "s10-many-a", "s10-many-b"];
        await row([x, a, b]);
        const batches: ProbeCommand[][] = [
            // Over a: the slot closes up, row[a, b].
            [{ action: "remove", args: { at: [0] } }],
            // Over b's right part: a placeholder after b, row[a, b, p].
            [{ action: "split", args: { at: [1], dir: "h" } }],
            // Over a's top: the placeholder moves there, row[column[p, a], b] (a nested split, then a managed into its new tile).
            [{ action: "remove", args: { at: [2] } }, { action: "split", args: { at: [0], dir: "v" } }, { action: "manage", args: { at: [0, 1], caption: a } }],
            // Still over it: the placeholder shrinks.
            [{ action: "setGeometry", args: { at: [0, 0], rel: { x: 0, y: 0, width: 2 / 3, height: 0.25 } } }],
        ];
        // Where the pointer goes for each batch, and where a and b are then (tile paths).
        const plan: { p: Point; a: number[]; b: number[] }[] = [
            { p: { x: 640, y: 400 }, a: [0], b: [1] },
            { p: { x: 1200, y: 400 }, a: [0], b: [1] },
            { p: { x: 400, y: 100 }, a: [0, 1], b: [1] },
            { p: { x: 400, y: 120 }, a: [0, 1], b: [1] },
        ];
        await probe.invoke("setMoveHooks", { outline: "later", reflow: batches });
        await grab(x);
        for (const [i, { p, a: atA, b: atB }] of plan.entries()) {
            const log = await step(x, p, true);
            // KWin's step came first, then the batch on the next tick, every command of it fine.
            expect(log.map((e) => e.ev)).toEqual(["step", "reflow"]);
            expect(log[0]).toMatchObject({ move: true, tile: null, cursor: p });
            expect(inside(log[0]!.frame, p)).toBe(true); // the window is still under the pointer
            expect(log[1]!.results!.every((r) => r.ok), JSON.stringify(log[1]!.results)).toBe(true);
            // The other windows take their new tiles while the move goes on, and the outline shows the tile under the pointer.
            await probe.waitFor((s) => fills(tileAt(s, atA), frameOf(s, a)) && fills(tileAt(s, atB), frameOf(s, b))
                && !!s.outline && same(s.outline, leaves(rootOf(s)).find((t) => inside(t.abs, p))!.abs), { description: `batch ${i}: windows and outline` });
            expect(windowByCaption(probe.latest(), x)!.tiled).toBe(false);
        }
        const s = probe.latest();
        expect(tileAt(s, [0, 0])!.abs).toMatchObject({ x: 0, y: 0, height: 200 });
        expect(tileAt(s, [0, 0])!.windows).toEqual([]);
        // A step with no batch left, then the release: the move ends as any move does, the window floating.
        expect(await step(x, { x: 420, y: 130 })).toMatchObject([{ ev: "step", move: true }]);
        const log = await events(x, () => release());
        expect(log).toMatchObject([{ ev: "finish", move: false, tile: null, about: 0 }]);
        expect((await probe.dump()).outline).toBeNull();
        expect(kwinTrouble()).toEqual([]);
    });

    it("the dragged window is never tiled by KWin into a tile made under the pointer; managed into one mid-move, it takes the tile's size but stays under the pointer, and the next motion untiles it again, with no step", async () => {
        const [x, a] = ["s10-self-x", "s10-self-a"];
        await row([x, a]);
        await probe.invoke("setMoveHooks", {
            reflow: [
                [{ action: "remove", args: { at: [0] } }, { action: "split", args: { at: [0], dir: "h" } }],
                [{ action: "manage", args: { at: [1], caption: x } }],
            ],
        });
        await grab(x);
        // A placeholder opens under the pointer, row[a, p]: KWin leaves the window out of it.
        let log = await step(x, { x: 1000, y: 400 }, true);
        expect(log.map((e) => e.ev)).toEqual(["step", "reflow"]);
        await probe.waitFor((s) => rootOf(s).children.length === 2 && fills(tileAt(s, [0]), frameOf(s, a)), { description: "row[a, p]" });
        expect(tileAt(probe.latest(), [1])!.windows).toEqual([]);
        // The next batch manages the dragged window into the placeholder: KWin gives it the tile's size, but while
        // it moves, each commit puts the frame under the pointer at the grab offset (XdgToplevelWindow::handleRoleCommit).
        const p = { x: 1010, y: 410 };
        log = await step(x, p, true);
        expect(log).toMatchObject([{ ev: "step", tile: null }, { ev: "reflow", tile: [1] }]);
        const placeholder = tileAt(probe.latest(), [1])!;
        const want = windowGeometry(placeholder);
        const big = await probe.waitFor((s) => sized(frameOf(s, x), want), { description: "dragged window at the tile's size" });
        expect(fills(placeholder, frameOf(big, x))).toBe(false);
        expect(inside(frameOf(big, x)!, p)).toBe(true);
        expect(windowByCaption(big, x)!.tile).toEqual([1]);
        // The next motion untiles it (Window::updateInteractiveMoveResize) instead of a step.
        log = await step(x, { x: 1020, y: 420 });
        expect(log).toEqual([]);
        const size = floating.get(x)!;
        await probe.waitFor((s) => !windowByCaption(s, x)!.tiled && tileAt(s, [1])!.windows.length === 0 && sized(frameOf(s, x), size),
            { description: "untiled again, at its pre-tile size" });
        expect(await step(x, { x: 1030, y: 430 })).toMatchObject([{ ev: "step", move: true, tile: null }]);
        log = await events(x, () => release());
        expect(log).toMatchObject([{ ev: "finish", tile: null }]);
        expect(kwinTrouble()).toEqual([]);
    });

    it("a session shortcut on Escape during the move takes the key: KWin doesn't cancel, the move goes on until the release; once it is gone, Escape cancels again", async () => {
        const [x, a] = ["s10-esc-x", "s10-esc-a"];
        await row([x, a]);
        const s0 = probe.latest();
        await grab(x);
        await step(x, center(tileAt(s0, [1])!.abs));
        await probe.invoke("setEscapeShortcut", { active: true });
        const before = seen;
        let log = await events(x, async () => {
            await input.keyPress("Escape");
            await probe.waitFor((s) => s.moves.some((e) => e.n > before && e.ev === "escape"), { description: "the shortcut fired" });
        });
        expect(log).toMatchObject([{ ev: "escape", move: true, tile: null }]);
        const p = { x: 1000, y: 300 };
        expect(await step(x, p)).toMatchObject([{ ev: "step", move: true, cursor: p }]);
        log = await events(x, () => release());
        expect(log).toMatchObject([{ ev: "finish", move: false, tile: null, about: 0 }]); // a release, not a cancel
        await probe.invoke("setEscapeShortcut", { active: false });

        // Tiled again and dragged again: KWin's own Escape is back.
        await probe.invoke("manage", { at: [0], caption: x });
        await probe.waitFor((s) => fills(tileAt(s, [0]), frameOf(s, x)), { description: "tiled again" });
        await grab(x);
        await step(x, center(tileAt(s0, [1])!.abs));
        log = await events(x, async () => { await input.keyPress("Escape"); await release(); });
        expect(log).toMatchObject([{ ev: "finish", move: false, tile: [0] }]);
        expect(kwinTrouble()).toEqual([]);
    });

    it("Escape at a screen edge: KWin re-tiles the window in the custom tile under its start centre, then quick-tiles it to the edge anyway", async () => {
        const [x, a] = ["s10-edge-x", "s10-edge-a"];
        await row([x, a]);
        await grab(x);
        for (const p of [{ x: 10, y: 400 }, { x: 2, y: 420 }]) await step(x, p);
        const log = await events(x, async () => { await input.keyPress("Escape"); await release(); });
        // Three moveResize calls: the start frame, the custom tile, the quick tile.
        expect(log).toMatchObject([{ ev: "finish", move: false, tile: "quick", about: 3 }]);
        await probe.waitFor((s) => windowByCaption(s, x)!.quickTile !== null && tileAt(s, [0])!.windows.length === 0
            && frameOf(s, x)!.x < 10 && frameOf(s, x)!.width < W / 2 + 10, { description: "quick-tiled to the left half" });
        expect(kwinTrouble()).toEqual([]);
    });
});

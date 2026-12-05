// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Phase 0 spike S11 (resizing a dragged window): whether a script can give a
// window KWin moves interactively the size of the tile it will land in, and
// how KWin, the client and the effects take it. The probe's move hooks run
// commands inside the interactiveMoveResize* handlers, on the tick after a
// step (`reflow`) or inside the window's requestedTileChanged handler when
// KWin untiles it on the first motion (`run.untile`); `resizeMoved` writes
// frameGeometry with a new size, placed round the pointer. Traced test
// windows count the configures KWin sends (TestWindow.configures); X11
// windows run on the session's Xwayland; a second session runs Geometry
// Change, its frames recorded (test/harness/recorder.ts). Findings:
// KWIN-NOTES.md, entries 182-188.

import path from "node:path";
import { rmSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import {
    ConfigureMeter, contains, GEOMETRY_CHANGE_ENABLED, geometryChangeLoaded, inputFor, installGeometryChange, KWinSession, openTestWindow, Probe, recorderFor,
    REPO_ROOT, untilStill, windowByCaption,
    type Configure, type InputClient, type Point, type ProbeMove, type ProbeState, type ProbeTile, type RecordedFrame, type Rect, type TestWindow,
} from "../harness/index.js";
import { describeWithKWin, itWithOpenGL } from "../harness/require-kwin.js";

const W = 1280;
const H = 800;
/** The floating size test windows open at: larger than a column's tile, smaller than the screen. */
const FLOAT = { width: 900, height: 600 };
type Size = { width: number; height: number };
const rootOf = (s: ProbeState) => s.tiles[s.activeScreen!]!;
const tileAt = (s: ProbeState, path: number[]): ProbeTile | undefined =>
    path.reduce<ProbeTile | undefined>((t, i) => t?.children[i], rootOf(s));
/** `frame` is the window geometry of `tile`: inside it, short only by padding. */
const fills = (tile: ProbeTile | undefined, frame: Rect | undefined) => !!tile && !!frame && contains(tile.abs, frame)
    && frame.width >= tile.abs.width - 2 * tile.padding - 1 && frame.height >= tile.abs.height - 2 * tile.padding - 1;
const inside = (r: Rect, p: Point) => p.x >= r.x && p.x < r.x + r.width && p.y >= r.y && p.y < r.y + r.height;
/** The same size, to rounding. */
const sized = (a: Rect | Size | undefined, b: Size) => !!a && Math.abs(a.width - b.width) < 0.5 && Math.abs(a.height - b.height) < 0.5;
const sizeOf = (r: Rect): Size => ({ width: r.width, height: r.height });
/** Where p is in r, as a fraction of its size. */
const fraction = (r: Rect, p: Point) => ({ x: (p.x - r.x) / r.width, y: (p.y - r.y) / r.height });
/** p is at fraction f of r, to a pixel. */
const atFraction = (r: Rect, p: Point, f: { x: number; y: number }) =>
    Math.abs(fraction(r, p).x - f.x) * r.width <= 1 && Math.abs(fraction(r, p).y - f.y) * r.height <= 1;
/** How often the picture changed in a recording. */
const changes = (frames: RecordedFrame[]) => frames.filter((f, i) => i > 0 && f.hash !== frames[i - 1]!.hash).length;

/** One session's windows, pointer and move log, as spike S10 drives them. */
function moves(get: () => { session: KWinSession; probe: Probe; input: InputClient }) {
    const wins = new Map<string, TestWindow>();
    /** Each window's floating frame before it was tiled, by caption. */
    const floating = new Map<string, Rect>();
    /** Each traced window's decoration: its frame's size less the client size KWin asks for. */
    const deco = new Map<string, Size>();
    let seen = 0;
    let held = false;
    const frameOf = (s: ProbeState, caption: string) => windowByCaption(s, caption)?.frame;
    const idOf = (caption: string) => windowByCaption(get().probe.latest(), caption)!.id;

    return {
        wins, floating, frameOf, idOf,
        async reset(prefix: string): Promise<void> {
            const { probe } = get();
            if (held) await this.release();
            for (const w of wins.values()) w.process.kill("SIGCONT");
            await Promise.all([...wins.values()].map((w) => w.close()));
            wins.clear();
            floating.clear();
            await probe.invoke("setMoveHooks", {});
            await probe.invoke("watchFrames", { prefix: "" });
            await probe.invoke("hideOutline");
            await probe.invoke("reset");
            await probe.invoke("setMinimumSize", { width: 0, height: 0 });
            await probe.invoke("clearEvents");
            await probe.waitFor((s) => rootOf(s).children.length === 0 && s.windows.every((w) => !w.caption.startsWith(prefix)), { description: "reset" });
        },
        async release(): Promise<void> {
            await get().input.button("left", false);
            held = false;
        },
        /** A row of equal columns, one per caption, each window tiled in its own; the windows open at FLOAT, traced. */
        async row(captions: string[], opts: { x11?: boolean } = {}): Promise<void> {
            const { session, probe, input } = get();
            const n = captions.length;
            await probe.invoke("split", { dir: "h" });
            for (let i = 2; i < n; i++) await probe.invoke("split", { at: [i - 1], dir: "h" });
            for (let i = 0; i < n; i++) await probe.invoke("setGeometry", { at: [i], rel: { x: i / n, y: 0, width: 1 / n, height: 1 } });
            await probe.waitFor((s) => rootOf(s).children.length === n, { description: `${n} columns` });
            await input.move({ x: 300, y: 300 });
            for (const [i, title] of captions.entries()) {
                wins.set(title, await openTestWindow(session, { title, ...FLOAT, trace: !opts.x11, x11: opts.x11 }, probe));
                const s = await probe.waitFor((st) => st.activeWindow === windowByCaption(st, title)?.id, { description: `${title} active` });
                floating.set(title, frameOf(s, title)!);
                await probe.invoke("manage", { at: [i], caption: title });
            }
            const s = await probe.waitFor((st) => captions.every((c, i) => fills(tileAt(st, [i]), frameOf(st, c))), { description: "row tiled" });
            if (!opts.x11) {
                const meter = new ConfigureMeter(probe);
                await meter.quiet(() => true);
                for (const c of captions) {
                    const last = wins.get(c)!.configures.at(-1)!;
                    const f = frameOf(s, c)!;
                    deco.set(c, { width: f.width - last.width, height: f.height - last.height });
                }
            }
            seen = (await probe.dump()).moves.at(-1)?.n ?? seen;
        },
        /** The frame size a configure asks for. */
        asked(caption: string, c: Configure): Size {
            const d = deco.get(caption)!;
            return { width: c.width + d.width, height: c.height + d.height };
        },
        /** The configures `caption` got from index `from` on, as frame sizes. */
        configuresSince(caption: string, from: number): Size[] {
            return wins.get(caption)!.configures.slice(from).map((c) => this.asked(caption, c));
        },
        /** Apply one input action, then return the move-log entries of window `caption` it caused. */
        async events(caption: string, action: () => Promise<void>): Promise<ProbeMove[]> {
            const { probe } = get();
            await action();
            const all = (await probe.dump()).moves.filter((e) => e.n > seen);
            seen = all.at(-1)?.n ?? seen;
            const id = idOf(caption);
            return all.filter((e) => e.id === id);
        },
        /** Press on the window's title bar and drag past the threshold: the move starts. Returns the press point and the entries. */
        async press(caption: string): Promise<{ at: Point; log: ProbeMove[] }> {
            const { probe, input } = get();
            const f = frameOf(probe.latest(), caption)!;
            const at = { x: Math.round(f.x + f.width / 2), y: Math.round(f.y + 12) };
            const log = await this.events(caption, async () => { await input.move(at); await input.button("left", true); held = true; await input.move({ x: at.x + 40, y: at.y + 40 }); });
            return { at, log };
        },
        /** press, then wait for KWin's untile to land: the window at its pre-tile size (KWIN-NOTES.md 31). */
        async grab(caption: string): Promise<ProbeMove[]> {
            const { log } = await this.press(caption);
            expect(log).toMatchObject([{ ev: "start", move: true, tile: [0] }]);
            const size = floating.get(caption)!;
            await get().probe.waitFor((s) => !windowByCaption(s, caption)!.tiled && sized(frameOf(s, caption), size), { description: `${caption} untiled, at its pre-tile size` });
            return log;
        },
        /** Move the pointer to p; with `reflow`, wait for the batch that step ran. Returns the window's entries. */
        async step(caption: string, p: Point, reflow = false): Promise<ProbeMove[]> {
            const { probe, input } = get();
            const before = seen;
            await input.move(p);
            if (reflow) await probe.waitFor((s) => s.moves.some((e) => e.n > before && e.ev === "reflow"), { description: "reflow batch ran" });
            return this.events(caption, async () => {});
        },
    };
}

describeWithKWin("spike S11: resizing a dragged window", () => {
    let session: KWinSession;
    let probe: Probe;
    let input: InputClient;
    let meter: ConfigureMeter;
    let from = 0;
    const m = moves(() => ({ session, probe, input }));
    const { frameOf } = m;

    beforeAll(async () => {
        session = await KWinSession.start({ name: "spike-s11", outputs: 1, width: W, height: H, xwayland: true });
        probe = await Probe.load(session);
        input = await inputFor(session);
        meter = new ConfigureMeter(probe);
    });

    beforeEach(async () => {
        await m.reset("s11-");
        from = session.lines.length;
    });

    afterAll(async () => {
        await session?.stop();
    });

    /** What KWin logged since the test started that looks like trouble (but for xkbcomp's warnings as Xwayland starts). */
    const kwinTrouble = () => session.lines.slice(from).filter((l) => /warn|critical|error|qobject|deleted|null/i.test(l)
        && !/TESSELLATE_PROBE|^> Warning:|Errors from xkbcomp/.test(l));
    const win = (caption: string) => m.wins.get(caption)!;
    /** Activates the window and waits until all is quiet, so a press on it sends no configure for focus. */
    const focus = async (caption: string) => {
        await probe.invoke("activate", { caption });
        await meter.quiet((s) => s.activeWindow === windowByCaption(s, caption)?.id);
    };
    const resize = (caption: string, size: Size, keep?: "fraction" | "pixels" | { fx: number; fy: number }) =>
        ({ action: "resizeMoved" as const, args: { caption, ...size, ...(keep ? { keep } : {}) } });

    it("resized mid-move by writing frameGeometry: one configure, acked; the size sticks through later motions, each a step, and the release is a plain finish at that size", async () => {
        const [x, a] = ["s11-stick-x", "s11-stick-a"];
        await m.row([x, a]);
        await m.grab(x);
        const size = { width: 500, height: 400 };
        await probe.invoke("setMoveHooks", { reflow: [[resize(x, size)]] });
        const before = win(x).configures.length;
        let log = await m.step(x, { x: 700, y: 300 }, true);
        expect(log.map((e) => e.ev)).toEqual(["step", "reflow"]);
        expect(log[1]!.results).toMatchObject([{ ok: true }]);
        let s = await probe.waitFor((st) => sized(frameOf(st, x), size), { description: "the new size, acked" });
        expect(inside(frameOf(s, x)!, s.cursor)).toBe(true);
        for (const p of [{ x: 720, y: 320 }, { x: 900, y: 500 }, { x: 400, y: 600 }]) {
            log = await m.step(x, p);
            expect(log).toMatchObject([{ ev: "step", move: true, resize: false, tile: null, cursor: p }]);
            expect(sized(log[0]!.frame, size)).toBe(true);
            expect(inside(log[0]!.frame, p)).toBe(true);
        }
        log = await m.events(x, () => m.release());
        expect(log).toMatchObject([{ ev: "finish", move: false, tile: null, about: 0 }]);
        expect(sized(log[0]!.frame, size)).toBe(true);
        s = await meter.quiet(() => true);
        expect(sized(frameOf(s, x), size)).toBe(true);
        // One configure for the resize; none for the steps or the release.
        expect(m.configuresSince(x, before)).toEqual([size]);
        expect(kwinTrouble()).toEqual([]);
    });

    it("the pointer stays at the same fraction of the frame through a resize, wherever the script placed it: KWin places the frame from its relative move offset on the ack and on every motion", async () => {
        const [x, a] = ["s11-fraction-x", "s11-fraction-a"];
        await m.row([x, a]);
        await m.grab(x);
        const p0 = { x: 500, y: 300 };
        await m.step(x, p0);
        const f0 = frameOf(probe.latest(), x)!;
        const want = fraction(f0, p0);
        const cases: { size: Size; keep: "fraction" | "pixels" | { fx: number; fy: number } }[] = [
            { size: { width: 300, height: 200 }, keep: "pixels" },
            { size: { width: 1000, height: 700 }, keep: { fx: 0.9, fy: 0.9 } },
            { size: { width: 400, height: 300 }, keep: "fraction" },
        ];
        // A resize after every other step; the steps between run an empty batch.
        await probe.invoke("setMoveHooks", { reflow: cases.flatMap((c) => [[resize(x, c.size, c.keep)], []]) });
        for (const [i, c] of cases.entries()) {
            const p = { x: 520 + 10 * i, y: 320 + 10 * i };
            const log = await m.step(x, p, true);
            const written = log[1]!.results![0] as { ok: true; value: Rect };
            const s = await probe.waitFor((st) => sized(frameOf(st, x), c.size), { description: `case ${i}: acked` });
            const f = frameOf(s, x)!;
            expect(atFraction(f, p, want), `case ${i}: ${JSON.stringify({ f, p, want })}`).toBe(true);
            // Only "fraction" asked for where KWin put it (to the pixel the probe rounds to).
            expect(Math.abs(written.value.x - f.x) <= 1 && Math.abs(written.value.y - f.y) <= 1, JSON.stringify(written.value)).toBe(c.keep === "fraction");
            // The next motion keeps it there.
            const q = { x: p.x + 5, y: p.y + 5 };
            const next = await m.step(x, q, true);
            expect(next).toMatchObject([{ ev: "step" }, { ev: "reflow", results: [] }]);
            expect(atFraction(next[0]!.frame, q, want)).toBe(true);
        }
        expect(want.x).toBeGreaterThan(0);
        await m.release();
        expect(kwinTrouble()).toEqual([]);
    });

    it("a plain grab: KWin asks for the pre-tile size before the first step; resized on the tick after that step, the window has drawn its pre-tile size and gets a second configure", async () => {
        const [x, a] = ["s11-late-x", "s11-late-a"];
        await m.row([x, a]);
        const tile = sizeOf(frameOf(probe.latest(), x)!);
        await focus(x);
        const before = win(x).configures.length;
        await probe.invoke("watchFrames", { prefix: x });
        await m.grab(x);
        await probe.invoke("setMoveHooks", { reflow: [[resize(x, tile)]] });
        await m.step(x, { x: 500, y: 300 }, true);
        const s = await probe.waitFor((st) => sized(frameOf(st, x), tile), { description: "the tile's size again" });
        await meter.quiet(() => true);
        const pre = sizeOf(m.floating.get(x)!);
        expect(m.configuresSince(x, before)).toEqual([pre, tile]);
        expect(s.frames.filter((f) => f.sig === "geometry").some((f) => sized(f.frame, pre))).toBe(true);
        await m.release();
        expect(kwinTrouble()).toEqual([]);
    });

    for (const [hook, name] of [
        ["untile", "in the requestedTileChanged handler of KWin's untile"],
        ["start", "by unmanaging it and resizing it in the interactiveMoveResizeStarted handler"],
    ] as const) {
        it(`resized ${name}, in the same turn as KWin asks for the pre-tile size: one configure, at the size asked for; the pre-tile size never reaches the client`, async () => {
            const [x, a] = [`s11-${hook}-x`, `s11-${hook}-a`];
            await m.row([x, a]);
            const tile = sizeOf(frameOf(probe.latest(), x)!);
            const batch = [...(hook === "start" ? [{ action: "untile" as const, args: { caption: x } }] : []), resize(x, tile)];
            await probe.invoke("setMoveHooks", { run: { [hook]: { batches: [batch] } } });
            await focus(x);
            const before = win(x).configures.length;
            await probe.invoke("watchFrames", { prefix: x });
            const { log } = await m.press(x);
            expect(log.map((e) => e.ev)).toEqual(["start", "hook"]);
            expect(log[1]).toMatchObject({ hook, tile: null });
            expect(log[1]!.results!.every((r) => r.ok)).toBe(true);
            let s = await probe.waitFor((st) => !windowByCaption(st, x)!.tiled, { description: "untiled, acked" });
            const p = { x: 500, y: 300 };
            const steps = await m.step(x, p);
            expect(steps).toMatchObject([{ ev: "step", move: true, tile: null }]);
            expect(sized(steps[0]!.frame, tile)).toBe(true);
            expect(inside(steps[0]!.frame, p)).toBe(true);
            s = await meter.quiet(() => true);
            expect(m.configuresSince(x, before)).toEqual([tile]);
            expect(s.frames.filter((f) => f.sig === "geometry").every((f) => sized(f.frame, tile))).toBe(true);
            // Escape still cancels into the start tile: KWin took the start state before the Started handler ran.
            const end = await m.events(x, async () => { await input.keyPress("Escape"); await m.release(); });
            expect(end).toMatchObject([{ ev: "finish", tile: [0] }]);
            await probe.waitFor((st) => fills(tileAt(st, [0]), frameOf(st, x)), { description: "back in its tile" });
            expect(kwinTrouble()).toEqual([]);
        });
    }

    it("resized on the tick after the Started handler (Qt.callLater): too late, KWin has sent the pre-tile size; a write of the size the client still has is applied with no configure, so the window ends at its pre-tile size", async () => {
        const [x, a] = ["s11-later-x", "s11-later-a"];
        await m.row([x, a]);
        const tile = sizeOf(frameOf(probe.latest(), x)!);
        const pre = sizeOf(m.floating.get(x)!);
        await probe.invoke("setMoveHooks", { run: { start: { when: "later", batches: [[resize(x, tile)]] } } });
        await focus(x);
        const before = win(x).configures.length;
        const { log } = await m.press(x);
        expect(log.map((e) => e.ev)).toEqual(["start", "hook"]);
        expect(log[1]).toMatchObject({ hook: "start", tile: null, results: [{ ok: true }] });
        const s = await meter.quiet(() => true);
        expect(m.configuresSince(x, before)).toEqual([pre]);
        expect(sized(frameOf(s, x), pre)).toBe(true);
        await m.release();
        expect(kwinTrouble()).toEqual([]);
    });

    it("a stopped client: resized mid-move, the move goes on at the old size until it acks the new one; and KWin's untile stalls the move until the client acks it, with no step, hooks or not", async () => {
        const [x, a] = ["s11-slow-x", "s11-slow-a"];
        await m.row([x, a]);
        await m.grab(x);
        const pre = sizeOf(m.floating.get(x)!);
        const size = { width: 400, height: 300 };
        await m.step(x, { x: 500, y: 300 });
        await probe.invoke("setMoveHooks", { reflow: [[resize(x, size)]] });
        win(x).process.kill("SIGSTOP");
        let log = await m.step(x, { x: 520, y: 320 }, true);
        expect(log.map((e) => e.ev)).toEqual(["step", "reflow"]);
        for (const p of [{ x: 600, y: 400 }, { x: 700, y: 420 }]) {
            log = await m.step(x, p);
            expect(log).toMatchObject([{ ev: "step", move: true }]);
            expect(sized(log[0]!.frame, pre)).toBe(true);
            expect(inside(log[0]!.frame, p)).toBe(true);
        }
        win(x).process.kill("SIGCONT");
        let s = await probe.waitFor((st) => sized(frameOf(st, x), size), { description: "acked" });
        expect(inside(frameOf(s, x)!, { x: 700, y: 420 })).toBe(true);
        await m.events(x, () => m.release());

        // Its pre-tile size is now the dragged size (KWin takes the frame a window is tiled from).
        for (const hooks of [false, true]) {
            await probe.invoke("setMoveHooks", {});
            await probe.invoke("manage", { at: [0], caption: x });
            await probe.waitFor((st) => fills(tileAt(st, [0]), frameOf(st, x)), { description: "tiled again" });
            const tile = frameOf(probe.latest(), x)!;
            if (hooks) await probe.invoke("setMoveHooks", { run: { untile: { batches: [[resize(x, sizeOf(tile))]] } } });
            await focus(x);
            win(x).process.kill("SIGSTOP");
            const { log: started } = await m.press(x);
            expect(started.map((e) => e.ev)).toEqual(hooks ? ["start", "hook"] : ["start"]);
            const far = { x: 900, y: 500 };
            for (const p of [{ x: 700, y: 400 }, far]) expect(await m.step(x, p)).toEqual([]);
            s = await probe.dump();
            expect(frameOf(s, x)).toEqual(tile);
            expect(inside(tile, far)).toBe(false);
            win(x).process.kill("SIGCONT");
            s = await probe.waitFor((st) => !windowByCaption(st, x)!.tiled && inside(frameOf(st, x)!, far), { description: "acked: under the pointer" });
            expect(sized(frameOf(s, x), hooks ? sizeOf(tile) : size)).toBe(true);
            expect(await m.step(x, { x: 910, y: 510 })).toMatchObject([{ ev: "step" }]);
            await m.events(x, () => m.release());
        }
        expect(kwinTrouble()).toEqual([]);
    });

    for (const [where, what] of [
        ["left edge", "quick-tiles it, and its restore frame is its pre-tile frame"],
        ["top edge", "maximises it, and its restore frame is its pre-tile frame"],
        ["Shift", "tiles it in the custom tile under the pointer, and its restore frame is the one it was dropped at"],
    ] as const) {
        it(`released at the ${where === "Shift" ? "Shift-held drop" : where} after a mid-move resize: KWin ${what}`, async () => {
            const id = where.replace(" ", "-").toLowerCase();
            const [x, a] = [`s11-${id}-x`, `s11-${id}-a`];
            await m.row([x, a]);
            const pre = m.floating.get(x)!;
            await m.grab(x);
            const size = { width: 500, height: 400 };
            await m.step(x, { x: 640, y: 280 });
            await probe.invoke("setMoveHooks", { reflow: [[resize(x, size)]] });
            await m.step(x, { x: 640, y: 300 }, true);
            await probe.waitFor((st) => sized(frameOf(st, x), size), { description: "resized" });
            const path = where === "left edge" ? [{ x: 10, y: 400 }, { x: 2, y: 420 }] : where === "top edge" ? [{ x: 640, y: 10 }, { x: 640, y: 0 }] : [{ x: 960, y: 400 }];
            for (const p of path) await m.step(x, p);
            if (where === "Shift") {
                await input.key("Shift", true);
                await m.step(x, { x: 970, y: 410 });
            }
            const log = await m.events(x, async () => { await m.release(); if (where === "Shift") await input.key("Shift", false); });
            // At finish KWin has asked for the new frame; the frame is still the dragged one.
            expect(log).toMatchObject([{ ev: "finish", move: false, tile: where === "left edge" ? "quick" : where === "Shift" ? [1] : null }]);
            expect(sized(log[0]!.frame, size)).toBe(true);
            const dropped = log[0]!.frame;
            let s = await meter.quiet(() => true);
            const w = windowByCaption(s, x)!;
            if (where === "left edge") expect(w.frame).toEqual({ x: 0, y: 0, width: W / 2, height: H });
            if (where === "top edge") expect(w).toMatchObject({ maximizeMode: 3, frame: { x: 0, y: 0, width: W, height: H } });
            if (where === "Shift") expect(fills(tileAt(s, [1]), w.frame)).toBe(true);
            if (where === "top edge") await probe.invoke("setMaximize", { caption: x, vertical: false, horizontal: false });
            else await probe.invoke("untile", { caption: x });
            s = await meter.quiet(() => true);
            expect(frameOf(s, x)).toEqual(where === "Shift" ? dropped : pre);
            expect(kwinTrouble()).toEqual([]);
        });
    }

    it("a plain release after a mid-move resize: the window is at that size at finish, and the Finished handler can give it its pre-tile size back where it chooses", async () => {
        const [x, a] = ["s11-drop-x", "s11-drop-a"];
        await m.row([x, a]);
        const pre = sizeOf(m.floating.get(x)!);
        await m.grab(x);
        const size = { width: 500, height: 400 };
        await m.step(x, { x: 640, y: 280 });
        await probe.invoke("setMoveHooks", { reflow: [[resize(x, size)]], run: { finish: { batches: [[resize(x, pre, { fx: 0.5, fy: 0.02 })]] } } });
        await m.step(x, { x: 640, y: 300 }, true);
        await probe.waitFor((st) => sized(frameOf(st, x), size), { description: "resized" });
        await m.step(x, { x: 600, y: 200 });
        const log = await m.events(x, () => m.release());
        expect(log.map((e) => e.ev)).toEqual(["finish", "hook"]);
        expect(log[0]).toMatchObject({ move: false, tile: null, about: 0 });
        expect(sized(log[0]!.frame, size)).toBe(true);
        const written = (log[1]!.results![0] as { ok: true; value: Rect }).value;
        const s = await probe.waitFor((st) => sized(frameOf(st, x), pre), { description: "its pre-tile size back" });
        expect(frameOf(s, x)).toEqual(written);
        expect(kwinTrouble()).toEqual([]);
    });

    it("X11: an Xwayland window takes a mid-move resize at once, where the script put it; the next motion puts the pointer back at its fraction of the frame", async () => {
        const [x, a] = ["s11-x11-x", "s11-x11-a"];
        await m.row([x, a], { x11: true });
        await m.grab(x);
        const p0 = { x: 500, y: 300 };
        await m.step(x, p0);
        const want = fraction(frameOf(probe.latest(), x)!, p0);
        const size = { width: 400, height: 300 };
        await probe.invoke("setMoveHooks", { reflow: [[resize(x, size, "pixels")]] });
        const p1 = { x: 520, y: 320 };
        let log = await m.step(x, p1, true);
        expect(log.map((e) => e.ev)).toEqual(["step", "reflow"]);
        const written = (log[1]!.results![0] as { ok: true; value: Rect }).value;
        // Applied in the write: the reflow entry, logged after it, has it.
        expect(log[1]!.frame).toEqual(written);
        expect(atFraction(written, p1, want)).toBe(false);
        const p2 = { x: 530, y: 330 };
        log = await m.step(x, p2);
        expect(log).toMatchObject([{ ev: "step", move: true }]);
        expect(sized(log[0]!.frame, size)).toBe(true);
        expect(atFraction(log[0]!.frame, p2, want)).toBe(true);
        await m.release();
        expect(kwinTrouble()).toEqual([]);
    });

    for (const hook of ["untile", "start"] as const) {
        it(`X11: an Xwayland window resized ${hook === "untile" ? "in the requestedTileChanged handler of KWin's untile" : "by unmanaging and resizing it in the Started handler"} goes to its pre-tile frame and on to the new one in the same turn${hook === "start" ? ", and the first motion already steps" : ""}`, async () => {
            const [x, a] = [`s11-x11${hook}-x`, `s11-x11${hook}-a`];
            await m.row([x, a], { x11: true });
            const tile = sizeOf(frameOf(probe.latest(), x)!);
            const pre = sizeOf(m.floating.get(x)!);
            const batch = [...(hook === "start" ? [{ action: "untile" as const, args: { caption: x } }] : []), resize(x, tile)];
            await probe.invoke("setMoveHooks", { run: { [hook]: { batches: [batch] } } });
            await probe.invoke("watchFrames", { prefix: x });
            const { log } = await m.press(x);
            expect(log.map((e) => e.ev)).toEqual(hook === "start" ? ["start", "hook", "step"] : ["start", "hook"]);
            const written = (log[1]!.results!.at(-1) as { ok: true; value: Rect }).value;
            expect(log[1]!.frame).toEqual(written);
            // KWin's frame was at the pre-tile size between its untile and the write, inside the turn (an X11 configure each).
            const s = await meter.quiet(() => true);
            const frames = s.frames.filter((f) => f.sig === "geometry").map((f) => f.frame);
            expect(sized(frames[0], pre)).toBe(true);
            expect(frames[1]).toEqual(written);
            expect(frames.slice(1).every((f) => sized(f, tile))).toBe(true);
            if (hook === "start") expect(inside(log[2]!.frame, log[2]!.cursor)).toBe(true);
            expect(await m.step(x, { x: 500, y: 300 })).toMatchObject([{ ev: "step", move: true }]);
            expect(sized(frameOf(probe.latest(), x), tile)).toBe(true);
            await m.release();
            expect(kwinTrouble()).toEqual([]);
        });
    }
});

describeWithKWin("spike S11: resizing a dragged window, with Geometry Change", () => {
    let session: KWinSession;
    let probe: Probe;
    let input: InputClient;
    let meter: ConfigureMeter;
    const m = moves(() => ({ session, probe, input }));
    const { frameOf } = m;

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, "test-artifacts/.build/spike-s11-data");
        rmSync(data, { recursive: true, force: true });
        await installGeometryChange(data);
        // Animations 4 times slower than normal: Geometry Change's 250 ms take a second.
        session = await KWinSession.start({
            name: "spike-s11-effects", outputs: 1, width: W, height: H, animations: 4, kwinrc: GEOMETRY_CHANGE_ENABLED,
            extraEnv: { XDG_DATA_DIRS: `${data}:${process.env.XDG_DATA_DIRS ?? "/usr/local/share:/usr/share"}` },
        });
        probe = await Probe.load(session);
        input = await inputFor(session);
        meter = new ConfigureMeter(probe);
        expect(await geometryChangeLoaded(session)).toBe(true);
    });

    afterAll(async () => {
        await session?.stop();
    });

    /** Waits until the screen has been still for a second: the animations of what came before are over. */
    async function still(): Promise<void> {
        await (await recorderFor(session)).settle({ x: 0, y: 0, width: W, height: H }, path.join(session.artifactsDir, "settle"), 1000);
    }

    /** How often the screen changes from `act` until it has been still for 500 ms. */
    async function changesDuring(name: string, act: () => Promise<void>, ready: (s: ProbeState) => boolean): Promise<number> {
        const recorder = await recorderFor(session);
        const dir = path.join(session.artifactsDir, name);
        rmSync(dir, { recursive: true, force: true });
        const recording = recorder.record({ x: 0, y: 0, width: W, height: H }, dir);
        try {
            await act();
            await probe.waitFor(ready, { description: `${name}: done` });
            await untilStill(recording.frames, 500);
        } finally {
            await recording.stop();
        }
        return changes(recording.frames);
    }

    itWithOpenGL("Geometry Change animates no frame change while any window is moved: the moved window's resize and another window's new tile land at once; after the release the same changes animate", async () => {
        await m.reset("s11-gc-");
        const [x, a] = ["s11-gc-x", "s11-gc-a"];
        await m.row([x, a]);
        await still();
        await m.grab(x);
        await m.step(x, { x: 600, y: 300 });
        await still();
        const size = { width: 500, height: 400 };
        // One batch: the dragged window resized, and the empty slot's tile narrowed, which widens a's.
        await probe.invoke("setMoveHooks", { reflow: [[
            { action: "resizeMoved", args: { caption: x, ...size } },
            { action: "setGeometry", args: { at: [0], rel: { x: 0, y: 0, width: 0.3, height: 1 } } },
        ]] });
        const moving = await changesDuring("1-during-move", () => m.step(x, { x: 610, y: 310 }, true).then(() => undefined),
            (s) => sized(frameOf(s, x), size) && fills(tileAt(s, [1]), frameOf(s, a)) && frameOf(s, a)!.width > W * 0.6);
        await m.release();
        await meter.quiet(() => true);
        await still();
        // The same changes with no move: the slot's tile back to half, and x resized by a script.
        const after = await changesDuring("2-after-release", async () => {
            await probe.invoke("setGeometry", { at: [0], rel: { x: 0, y: 0, width: 0.5, height: 1 } });
            await probe.invoke("setFrame", { caption: x, rect: { x: 100, y: 100, width: 700, height: 500 } });
        }, (s) => sized(frameOf(s, x), { width: 700, height: 500 }) && fills(tileAt(s, [1]), frameOf(s, a)) && frameOf(s, a)!.width < W * 0.6);
        // During the move: the step and the two resizes, in a frame or a few. After: a second of animation.
        expect(moving).toBeLessThanOrEqual(3);
        expect(after).toBeGreaterThan(10);
    });
});

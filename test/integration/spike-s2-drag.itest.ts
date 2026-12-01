// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Phase 0 spike S2 (interactive moves of tiled windows). Each test records
// what KWin does, as reported by the probe's interactiveMoveResize* log
// (written inside the signal handlers) and its move hooks, which act like a
// tiling script would. Findings: KWIN-NOTES.md, entries 30-36.

import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import {
    contains, inputFor, KWinSession, leaves, openTestWindow, Probe, screenshot, windowByCaption,
    type InputClient, type Point, type ProbeMove, type ProbeState, type ProbeTile, type Rect, type TestWindow,
} from "../harness/index.js";
import { describeWithKWin } from "../harness/require-kwin.js";

const center = (r: Rect): Point => ({ x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) });
const rootOf = (s: ProbeState) => s.tiles[s.activeScreen!]!;
/** `frame` is the window geometry of `tile`: inside it, short only by padding. */
const fills = (tile: ProbeTile, frame: Rect) => contains(tile.abs, frame)
    && frame.width >= tile.abs.width - 2 * tile.padding - 1 && frame.height >= tile.abs.height - 2 * tile.padding - 1;

describeWithKWin("spike S2: interactive moves of tiled windows", () => {
    let session: KWinSession;
    let probe: Probe;
    let input: InputClient;
    let win: TestWindow | undefined;
    let id: string;
    let seen = 0;

    beforeAll(async () => {
        session = await KWinSession.start({ name: "spike-s2", outputs: 1, width: 1280, height: 800 });
        probe = await Probe.load(session);
        input = await inputFor(session);
    });

    beforeEach(async () => {
        await win?.close();
        win = undefined;
        await probe.invoke("setMoveHooks", {});
        await probe.invoke("hideOutline");
        await probe.invoke("reset");
        await probe.invoke("clearEvents");
        await probe.waitFor((s) => rootOf(s).children.length === 0, { description: "root reset" });
    });

    afterAll(async () => {
        await session?.stop();
    });

    /** Split the root, open a window and tile it in the first leaf. Returns its frame before tiling. */
    async function tiledWindow(title: string, dir: "h" | "v" = "h"): Promise<Rect> {
        await probe.invoke("split", { dir });
        await probe.waitFor((s) => rootOf(s).children.length === 2, { description: "root split" });
        await input.move({ x: 300, y: 300 });
        win = await openTestWindow(session, { title, width: 300, height: 200 }, probe);
        const floating = (await probe.waitFor((s) => s.activeWindow === windowByCaption(s, title)?.id)).windows;
        id = windowByCaption(probe.latest(), title)!.id;
        await probe.invoke("manage", { at: [0], caption: title });
        await probe.waitFor((s) => inLeaf(s, 0), { description: "window tiled" });
        seen = (await probe.dump()).moves.at(-1)?.n ?? 0;
        return floating.find((w) => w.id === id)!.frame;
    }

    /** Apply one input action, then return the drag events it caused. */
    async function events(action: () => Promise<void>): Promise<ProbeMove[]> {
        await action();
        const log = (await probe.dump()).moves.filter((e) => e.n > seen && e.id === id);
        seen = log.at(-1)?.n ?? seen;
        return log;
    }

    /** The window is in leaf `i` and, once its configure has landed, fills it. */
    const inLeaf = (s: ProbeState, i: number) => {
        const leaf = leaves(rootOf(s))[i]!;
        return leaf.windows.includes(id) && fills(leaf, windowByCaption(s, win!.title)!.frame);
    };

    const grabPoint = () => {
        const f = windowByCaption(probe.latest(), win!.title)!.frame;
        return { x: Math.round(f.x + f.width / 2), y: Math.round(f.y + 12) }; // in the title bar
    };

    it("signals: start on the first motion of a drag, a step per later motion, finish on release", async () => {
        const before = await tiledWindow("s2-timing");
        const tiled = windowByCaption(probe.latest(), "s2-timing")!.frame;
        const grab = grabPoint();
        const at = (i: number) => ({ x: grab.x + 40 * i, y: grab.y + 30 * i });

        // Start fires inside the motion that crosses the drag threshold, while
        // the window is still tiled; KWin then untiles it in the same motion
        // without a step.
        const first = await events(async () => { await input.move(grab); await input.button("left", true); await input.move(at(1)); });
        expect(first).toMatchObject([{ ev: "start", move: true, resize: false, tile: [0], frame: tiled }]);
        const untiled = await probe.dump();
        expect(windowByCaption(untiled, "s2-timing")!.tiled).toBe(false);
        expect(leaves(rootOf(untiled))[0]!.windows).toEqual([]);
        // Back to its pre-tile size (once the client has acked), under the cursor.
        await probe.waitFor((s) => windowByCaption(s, "s2-timing")!.frame.width === before.width
            && windowByCaption(s, "s2-timing")!.frame.height === before.height, { description: "pre-tile size" });

        // One step per motion; cursorPos is already the new position.
        for (const i of [2, 3]) {
            expect(await events(() => input.move(at(i)))).toMatchObject([{ ev: "step", move: true, resize: false, cursor: at(i), tile: null, pick: [0] }]);
        }
        // pick() follows the cursor into the other tile.
        const right = center(leaves(rootOf(untiled))[1]!.abs);
        expect(await events(() => input.move(right))).toMatchObject([{ ev: "step", cursor: right, pick: [1] }]);
        // Finish fires on release, after the move flag is cleared; with no
        // script action the window stays floating where it was dropped.
        expect(await events(() => input.button("left", false))).toMatchObject([{ ev: "finish", move: false, resize: false, cursor: right, tile: null }]);
        expect((await probe.dump()).events).toMatchObject({
            "async:window.interactiveMoveResizeStarted": 1,
            "async:window.interactiveMoveResizeStepped": 3,
            "async:window.interactiveMoveResizeFinished": 1,
        });
    });

    it("signals: resizing a tiled window's edge sets resize, emits no steps and resizes the tile", async () => {
        await tiledWindow("s2-resize");
        const tile = leaves(rootOf(probe.latest()))[0]!;
        const f = windowByCaption(probe.latest(), "s2-resize")!.frame;
        const edge = { x: f.x + f.width + 1, y: f.y + f.height / 2 }; // Breeze's resize area outside the frame
        const log = await events(() => input.drag(edge, { x: edge.x + 100, y: edge.y }, { steps: 5 }));
        expect(log.map((e) => [e.ev, e.move, e.resize])).toEqual([["start", false, true], ["finish", false, false]]);
        const after = await probe.waitFor((s) => leaves(rootOf(s))[0]!.abs.width > tile.abs.width, { description: "tile resized" });
        expect(leaves(rootOf(after))[0]!.windows).toEqual([id]);
    });

    for (const when of ["now", "later"] as const) {
        it(`re-tiling on drop (${when}): tile.manage() in the finish handler wins`, async () => {
            await tiledWindow(`s2-drop-${when}`);
            await probe.invoke("setMoveHooks", { manage: { target: "pick", when } });
            const target = leaves(rootOf(probe.latest()))[1]!;
            const log = await events(() => input.drag(grabPoint(), center(target.abs)));
            expect(log.find((e) => e.ev === "finish")).toMatchObject({ ev: "finish", tile: null, pick: [1] });
            await probe.waitFor((s) => inLeaf(s, 1), { description: "window in the right tile" });
        });
    }

    it("outline: showOutline() in the step handler is hidden again by KWin; on the next tick it stays", async () => {
        await tiledWindow("s2-outline");
        const [left, right] = leaves(rootOf(probe.latest()));
        const grab = grabPoint();
        await events(async () => { await input.move(grab); await input.button("left", true); await input.move({ x: grab.x + 40, y: grab.y + 40 }); });

        await probe.invoke("setMoveHooks", { outline: "now" });
        await events(() => input.move(center(left!.abs)));
        expect((await probe.dump()).outline).toBeNull();

        await probe.invoke("setMoveHooks", { outline: "later" });
        for (const target of [right!, left!]) {
            await events(() => input.move(center(target.abs)));
            await probe.waitFor((s) => JSON.stringify(s.outline) === JSON.stringify(target.abs), { description: "outline on the picked tile" });
        }
        await screenshot(session, "outline-later-left-tile");
        await events(() => input.button("left", false));
        expect((await probe.dump()).outline).toBeNull(); // KWin hides it on finish
    });

    it("screen edge: our next-tick outline replaces KWin's quick-tile outline, and manage() on finish beats the quick tile", async () => {
        await tiledWindow("s2-edge", "v");
        const [, bottom] = leaves(rootOf(probe.latest()));
        await probe.invoke("setMoveHooks", { outline: "later", manage: { target: "pick", when: "now" } });
        const grab = grabPoint();
        await events(async () => { await input.move(grab); await input.button("left", true); await input.move({ x: grab.x - 40, y: grab.y + 40 }); });
        for (const p of [{ x: 10, y: 600 }, { x: 2, y: 620 }]) {
            await events(() => input.move(p));
            await probe.waitFor((s) => JSON.stringify(s.outline) === JSON.stringify(bottom!.abs), { description: "our outline at the edge" });
        }
        await screenshot(session, "edge-outline-later");
        const log = await events(() => input.button("left", false));
        // KWin quick-tiled the window (a tile outside the custom tree) before
        // emitting finish; the drop handler then moved it into our tile.
        expect(log).toMatchObject([{ ev: "finish", tile: "quick", pick: [1] }, { ev: "drop", tile: [1] }]);
        await probe.waitFor((s) => inLeaf(s, 1), { description: "window in the bottom tile" });
    });

    it("Shift: KWin shows its own outline and manages the window into the custom tile under the cursor before finish; manage() in finish still wins", async () => {
        await tiledWindow("s2-shift");
        const right = leaves(rootOf(probe.latest()))[1]!;
        await probe.invoke("setMoveHooks", { manage: { target: "origin", when: "now" } });
        const grab = grabPoint();
        await events(async () => { await input.move(grab); await input.button("left", true); await input.move({ x: grab.x + 40, y: grab.y + 40 }); });
        await events(() => input.key("Shift", true));
        await events(() => input.move(center(right.abs)));
        // KWin's outline is the window geometry the tile would give (inside its padding).
        await probe.waitFor((s) => !!s.outline && fills(right, s.outline), { description: "KWin's Shift outline" });
        const log = await events(async () => { await input.button("left", false); await input.key("Shift", false); });
        expect(log).toMatchObject([{ ev: "finish", tile: [1] }, { ev: "drop", tile: [0] }]);
        await probe.waitFor((s) => inLeaf(s, 0), { description: "window back in its origin tile" });
    });

    it("Escape: KWin cancels the move and re-tiles the window in its origin tile before finish", async () => {
        await tiledWindow("s2-escape");
        const grab = grabPoint();
        await events(async () => { await input.move(grab); await input.button("left", true); await input.move({ x: grab.x + 400, y: grab.y + 40 }); });
        const log = await events(async () => { await input.keyPress("Escape"); await input.button("left", false); });
        expect(log).toMatchObject([{ ev: "finish", move: false, tile: [0], pick: [1] }]);
        await probe.waitFor((s) => inLeaf(s, 0), { description: "back in its tile" });
    });

    it("Ctrl: leaves no trace a script can see; global shortcuts with a key still fire mid-drag", async () => {
        await tiledWindow("s2-ctrl");
        const grab = grabPoint();
        const drop = { x: grab.x + 200, y: grab.y + 200 };
        await events(async () => { await input.move(grab); await input.button("left", true); await input.move({ x: grab.x + 40, y: grab.y + 40 }); });
        // The shortcut's report comes over D-Bus, apart from the key acks, and
        // can be followed by another before keyPress returns: wait since the mark.
        const mark = probe.mark();
        await input.keyPress("K", ["Meta", "Ctrl", "Alt"]);
        await probe.waitFor((s) => s.reason === "keyCheck", { since: mark, description: "shortcut mid-drag" });
        await input.key("Ctrl", true);
        const log = await events(async () => { await input.move(drop); await input.button("left", false); await input.key("Ctrl", false); });
        expect(log).toMatchObject([{ ev: "step", move: true }, { ev: "finish", move: false, tile: null }]);
        expect(windowByCaption(await probe.dump(), "s2-ctrl")!.tiled).toBe(false);
    });
});

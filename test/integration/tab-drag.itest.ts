// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Dragging a tab out of a stack's tab bar (PLAN.md, "Window stacks": Tab
// bar) with Tessellate loaded in a real KWin with two outputs side by side:
// real pointer drags from a tab through KWin's EIS input, the bar keeping
// the pointer, a ghost under it, and KWin's outline where the tab would
// land, as for a window dragged by its title bar, with the other windows
// making room and the stack closing up once a zone takes effect (live
// reflow), the tab hidden till it lands. Every assertion is on
// what the probe reports. Each test opens its own windows and closes them;
// screenshots mid-drag go to test-artifacts/tab-drag/.

import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import {
    contains, globalShortcuts, inputFor, KWinSession, openTestWindow, Probe, REPO_ROOT, screenshot, tessellateErrors, windowByCaption,
    type InputClient, type Point, type ProbeState, type ProbeTile, type Rect, type TestWindow,
} from "../harness/index.js";
import { installPackage, messagesFromPackage, STARTED, until } from "../harness/package.js";
import { describeWithKWin } from "../harness/require-kwin.js";

/** The tab bar's caption once KWin has it (TabBar.qml), and the ghost's while a tab is carried (TabGhost.qml). */
const BAR = "Tabs";
const ghostOf = (caption: string) => `Dragging ${caption}`;
/** Frames with the default 8 px gap on 1600x900 outputs. */
const LEFT_QUARTER = { x: 8, y: 8, width: 388, height: 884 };
const LEFT = { x: 8, y: 8, width: 788, height: 884 };
const OTHER = { x: 1608, y: 8, width: 1584, height: 884 };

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

const same = (a: Rect | null | undefined, b: Rect | null | undefined) =>
    !!a && !!b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
const barsOf = (s: ProbeState) => s.windows.filter((w) => w.caption === BAR);
const idOf = (s: ProbeState, caption: string) => windowByCaption(s, caption)?.id;

describeWithKWin("dragging a tab out of a stack's tab bar in a real KWin", () => {
    let session: KWinSession;
    let probe: Probe;
    let input: InputClient;
    const windows: TestWindow[] = [];
    let pointer: Point = { x: 400, y: 450 };

    /** Every tiled window shown fills its tile (less the padding): KWin has applied the layout. */
    const settled = (s: ProbeState) => s.windows.every((w) => {
        if (!w.tile || !w.output || w.minimized) return true;
        const tile = w.tile.reduce<ProbeTile | null>((t, i) => t?.children[i] ?? null, s.tiles[w.output] ?? null);
        return !tile || contains(tile.abs, w.frame, 0);
    });
    const tree = (want: string, output = "Virtual-0") =>
        probe.waitFor((s) => treeOf(s, output) === want && settled(s), { description: `${output}: ${want}` });
    const frame = (caption: string, want: Rect) =>
        probe.waitFor((s) => same(windowByCaption(s, caption)?.frame, want), { description: `${caption} at ${JSON.stringify(want)}` });
    const active = (caption: string) => probe.waitFor((s) => s.activeWindow === idOf(s, caption), { description: `${caption} active` });

    /** a beside a stack of the others (Meta+S on the first, the rest open into it), the last one shown, with its bar. */
    async function stack(...members: string[]): Promise<void> {
        await input.move({ x: 400, y: 450 });
        for (const [i, title] of ["a", ...members].entries()) {
            windows.push(await openTestWindow(session, { title, width: 400, height: 300 }, probe));
            await probe.waitFor((s) => !!windowByCaption(s, title)?.tile && settled(s) && s.activeWindow === idOf(s, title), { description: `${title} tiled` });
            if (i === 1) await session.invokeShortcut("Tessellate Toggle Stack");
        }
        await tree(`row[a, column[_, ${[...members].sort().join("+")}]]`);
        await probe.waitFor((s) => barsOf(s).length === 1, { description: "the stack's bar" });
    }

    /** The centre of tab i of n in the bar. */
    const tabAt = (i: number, n: number): Point => {
        const f = barsOf(probe.latest())[0]!.frame;
        return { x: Math.round(f.x + ((i + 0.5) * f.width) / n), y: Math.round(f.y + f.height / 2) };
    };
    /** Presses on tab i of n. */
    async function grab(i: number, n: number): Promise<void> {
        pointer = tabAt(i, n);
        await input.move(pointer);
        await input.button("left", true);
    }
    /** Moves the pointer to `to` in a few steps, as a hand would. */
    async function hover(to: Point, steps = 3): Promise<void> {
        const from = pointer;
        for (let i = 1; i <= steps; i++) {
            await input.move({ x: Math.round(from.x + ((to.x - from.x) * i) / steps), y: Math.round(from.y + ((to.y - from.y) * i) / steps) });
        }
        pointer = to;
    }
    const release = () => input.button("left", false);

    /**
     * Waits for KWin's outline to be `want`. KWin adds the outline window only once it has drawn a frame of it,
     * which a headless session short of render buffers can fail to do (KWIN-NOTES.md 98); then the pointer
     * moves by a pixel, a report after which Tessellate shows the outline again (drag-drop.itest.ts).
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
                console.warn(`tab-drag: still waiting for ${description}; nudging the pointer`);
                if (want) await input.move({ x: pointer.x + (i % 2 === 0 ? 1 : 0), y: pointer.y });
            }
        }
        await probe.waitFor(matches, { since: mark, description });
    }
    /** The ghost of `caption`'s tab is under the pointer (or gone, with false). */
    const ghost = (caption: string, shown = true) => probe.waitFor((s) => {
        const g = windowByCaption(s, ghostOf(caption));
        return shown ? !!g && contains(g.frame, { ...pointer, width: 0, height: 0 }, 0) && g.layer > 2 : !g;
    }, { description: shown ? `the ghost of ${caption} under the pointer` : `no ghost of ${caption}` });

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, "test-artifacts/.build/tab-drag-data");
        rmSync(data, { recursive: true, force: true });
        const mainQml = await installPackage(data);
        session = await KWinSession.start({ name: "tab-drag", outputs: 2, width: 1600, height: 900 });
        probe = await Probe.load(session);
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => session.lines.some((l) => l.endsWith(STARTED)));
        input = await inputFor(session);
    });

    afterEach(async () => {
        await input.button("left", false);
        await Promise.all(windows.splice(0).map((w) => w.close()));
        await probe.waitFor((s) => s.windows.every((w) => !w.tile) && treeOf(s, "Virtual-0") === "empty" && barsOf(s).length === 0, { description: "no window left" });
    });

    afterAll(async () => {
        if (session) {
            expect(messagesFromPackage(session)).toEqual([]);
            expect(tessellateErrors(session)).toEqual([]);
        }
        await session?.stop();
    });

    it("splits a window from its edge: the bar keeps the pointer, a ghost follows it, a makes room and the outline shows the empty placeholder", async () => {
        await stack("b", "c");
        await grab(0, 2);
        await hover({ x: 100, y: 450 });
        await outline(LEFT_QUARTER);
        await ghost("b");
        // a makes room; the member stays hidden in its stack's tile, out of the placeholder, until the drop.
        await tree("row[row[_, a], column[_, b+c]]");
        await frame("a", { x: 404, y: 8, width: 392, height: 884 });
        let s = probe.latest();
        expect([windowByCaption(s, "b")!.minimized, barsOf(s).length]).toEqual([true, 1]);
        await screenshot(session, "1-split-reflow");
        await release();
        await tree("row[row[b, a], column[_, c]]");
        await frame("b", LEFT_QUARTER);
        await active("b");
        await ghost("b", false);
        s = await probe.dump();
        expect([s.outline, windowByCaption(s, "b")!.minimized]).toEqual([null, false]);
    });

    it("stacks onto the middle of another window, and drops on the other output", async () => {
        await stack("b", "c");
        await grab(0, 2);
        await hover({ x: 400, y: 450 });
        await outline(LEFT);
        await release();
        await tree("row[column[_, a+b], column[_, c]]");
        await probe.waitFor((s) => windowByCaption(s, "a")?.minimized === true && windowByCaption(s, "b")?.minimized === false, { description: "a hidden, b shown" });
        // a's tab (hidden behind b in the new stack, whose bar is on the left): to the other output.
        const left = barsOf(probe.latest()).find((x) => x.frame.x < 800)!.frame;
        pointer = { x: Math.round(left.x + left.width / 4), y: Math.round(left.y + left.height / 2) };
        await input.move(pointer);
        await input.button("left", true);
        await hover({ x: 2400, y: 450 }, 4);
        await outline(OTHER);
        await ghost("a");
        // The placeholder fills the other output; a stays hidden in its stack's tile till it lands.
        await tree("_", "Virtual-1");
        expect(windowByCaption(probe.latest(), "a")!.minimized).toBe(true);
        await screenshot(session, "2-other-output-reflow");
        await release();
        await tree("a", "Virtual-1");
        await tree("row[column[_, b], column[_, c]]");
        await frame("a", OTHER);
        await active("a");
    });

    it("released back over its own bar, the drag cancels and the tab is reordered as within the bar", async () => {
        await stack("b", "c", "d");
        await grab(0, 3);
        await hover({ x: 100, y: 450 });
        await outline(LEFT_QUARTER);
        await tree("row[row[_, a], column[_, b+c+d]]");
        // Back over its bar: back in its stack at once.
        await hover(tabAt(1, 3));
        await outline(null);
        await tree("row[a, column[_, b+c+d]]");
        await ghost("b", false);
        await release();
        // b is the second tab now: from d, the third, Next wraps round to c (it went to b before).
        await session.invokeShortcut("Tessellate Next");
        await active("c");
        const s = await tree("row[a, column[_, b+c+d]]");
        expect(windowByCaption(s, "b")!.minimized).toBe(true);
    });

    it("Escape cancels it: the outline and the ghost go, and the rest of the press does nothing", async () => {
        await stack("b", "c");
        await grab(0, 2);
        await hover({ x: 100, y: 450 });
        await outline(LEFT_QUARTER);
        // Bound to Escape only while the drag lasts, as a session shortcut (KWIN-NOTES.md 117).
        const cancelKey = async () => (await globalShortcuts(session.bus)).filter((g) => g.action.includes("Tessellate Cancel Drag")).map((g) => g.keys);
        expect(await cancelKey()).toEqual([["Esc"]]);
        await input.keyPress("Escape");
        await outline(null);
        await ghost("b", false);
        // The layout as before the drag, at once.
        await tree("row[a, column[_, b+c]]");
        await frame("a", LEFT);
        await hover({ x: 120, y: 460 });
        await release();
        expect(await cancelKey()).toEqual([]);
        let s = await tree("row[a, column[_, b+c]]");
        expect([windowByCaption(s, "b")!.minimized, s.outline]).toEqual([true, null]);
        // The bar works as before: a click on b's tab shows it.
        await input.click(tabAt(0, 2));
        await active("b");
        s = await tree("row[a, column[_, b+c]]");
        expect(windowByCaption(s, "c")!.minimized).toBe(true);
    });

    it("Toggle Float during the drag hides the outline and drops the tab floating under the pointer", async () => {
        await stack("b", "c");
        await grab(0, 2);
        await hover({ x: 400, y: 450 });
        await outline(LEFT);
        // Global shortcuts fire while the button is held (KWIN-NOTES.md 36).
        await session.invokeShortcut("Tessellate Toggle Float");
        await outline(null);
        await hover({ x: 500, y: 500 });
        await release();
        const s = await probe.waitFor((x) => {
            const b = windowByCaption(x, "b");
            return treeOf(x, "Virtual-0") === "row[a, column[_, c]]" && !!b && !b.tile && !b.minimized && contains(b.frame, { ...pointer, width: 0, height: 0 }, 0);
        }, { description: "b floating under the pointer" });
        expect(windowByCaption(s, "b")!.frame.width).toBe(400);
        await active("b");
    });
});

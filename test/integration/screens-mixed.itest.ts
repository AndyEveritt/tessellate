// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Environment matrix (PLAN.md, Testing strategy): mixed scale factors
// (1.0, 1.5 and 2.0) and a vertical monitor, side by side: a 1600x900
// screen at scale 1 (Virtual-0), a 1280x720 one at 1.5 (Virtual-1) and a
// portrait 900x1600 one at 2 (Virtual-2). And Polonium's bugs about
// vertical monitors and screens, each as a test: #79 (no layout split a
// portrait screen top to bottom), #54 (a second window on another monitor
// left the first in the middle of the screen), #3 (KWin's "Window to Next
// Screen" didn't retile the window there), #154 (splitting a tile on a
// vertical monitor with the Meta+T editor crashed KWin), and #56 and #177
// (a window dragged between displays crashed KWin or got stuck to one).
// Every step checks each window is tiled, on screen, in a tile of its own
// output, filling it; the tests share the session and run in order.

import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
    inputFor, KWinSession, openOn, Probe, REPO_ROOT, screenshot, settled, tessellateErrors, treesOf, windowByCaption,
    type InputClient, type OutputLayout, type Point, type ProbeState,
} from "../harness/index.js";
import { installPackage, STARTED, STOPPED, until } from "../harness/package.js";
import { describeWithKWin } from "../harness/require-kwin.js";

const LAYOUT: OutputLayout[] = [
    { x: 0, y: 0, width: 1600, height: 900 },
    { x: 1600, y: 0, width: 1280, height: 720, scale: 1.5 },
    { x: 2880, y: 0, width: 900, height: 1600, scale: 2 },
];
const [ONE, HALF, TWO] = ["Virtual-0", "Virtual-1", "Virtual-2"] as const;

describeWithKWin("Tessellate on screens at scales 1, 1.5 and 2, one of them vertical", () => {
    let session: KWinSession;
    let probe: Probe;
    let input: InputClient;
    const open: string[] = [];

    const openWindow = async (title: string, output: string) => {
        await openOn(session, probe, output, { title, app: `${title}.test` });
        open.push(title);
    };
    const activate = async (caption: string) => {
        await probe.invoke("activate", { caption });
        await probe.waitFor((s) => windowByCaption(s, caption)?.id === s.activeWindow, { description: `${caption} active` });
    };

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, "test-artifacts/.build/screens-mixed-data");
        rmSync(data, { recursive: true, force: true });
        const mainQml = await installPackage(data);
        session = await KWinSession.start({ name: "screens-mixed", layout: LAYOUT });
        probe = await Probe.load(session);
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => session.lines.some((l) => l.endsWith(STARTED)));
        input = await inputFor(session);
    });

    afterAll(async () => {
        await session?.stop();
    });

    it("tiles on every screen at its scale; a second window on another screen goes beside the first (#54); a portrait screen splits top to bottom (#79)", async () => {
        const s = await probe.dump();
        expect(s.screens.map((o) => o.scale)).toEqual([1, 1.5, 2]);
        await openWindow("a", ONE);
        await openWindow("b", ONE);
        await openWindow("c", HALF);
        await openWindow("d", HALF);
        await openWindow("e", TWO);
        await openWindow("f", TWO);
        await settled(probe, open, { trees: `${ONE}: row[a, b] | ${HALF}: row[c, d] | ${TWO}: column[e, f]` });
        await screenshot(session, "1-three-scales");
    });

    it("KWin's own Window to Next Screen moves a tiled window into the next screen's tree (#3), where the keys act on it", async () => {
        await activate("d");
        await session.invokeShortcut("Window to Next Screen");
        await probe.waitFor((x) => windowByCaption(x, "d")?.output === TWO, { description: "d on the portrait screen" });
        // Beside the window focused there last, as any window arriving on a screen.
        await settled(probe, open, { trees: `${ONE}: row[a, b] | ${HALF}: c | ${TWO}: column[e, row[f, d]]` });
        // KWin kept d active with no windowActivated (KWIN-NOTES.md 167, 89): the keys act on d there, not on f.
        await session.invokeShortcut("Tessellate Move Left");
        await settled(probe, open, { trees: `${ONE}: row[a, b] | ${HALF}: c | ${TWO}: column[e, row[d, f]]` });
        await session.invokeShortcut("Window to Previous Screen");
        await probe.waitFor((x) => windowByCaption(x, "d")?.output === HALF, { description: "d back" });
        await settled(probe, open, { trees: `${ONE}: row[a, b] | ${HALF}: row[c, d] | ${TWO}: column[e, f]` });
    });

    it("a window dragged across screens of other scales lands in the tree it is dropped on (#56, #177)", async () => {
        /**
         * Drags caption by its title bar to `to` as a hand does: press,
         * move until it is out of its tile and KWin's move goes on (a
         * client at scale 2 takes a moment to ack), then on in steps
         * that each wait for KWin's move, hold until the other windows have
         * made room (the zone has taken effect: `preview`, the trees then),
         * and release.
         */
        const drag = async (caption: string, to: (s: ProbeState) => Point, output: string, preview: string) => {
            const f = windowByCaption(await probe.dump(), caption)!.frame;
            const from: Point = { x: Math.round(f.x + f.width / 2), y: Math.round(f.y + 12) };
            await input.move(from);
            await input.button("left", true);
            await input.move({ x: from.x + 40, y: from.y + 40 });
            // Out of its tile at its tile's size (Tessellate's, as the move starts: KWIN-NOTES.md 184).
            await probe.waitFor((s) => {
                const w = windowByCaption(s, caption)!;
                return !w.tiled && w.frame.width === f.width && w.frame.height === f.height;
            }, { description: `${caption} untiled by the move, at its tile's size` });
            // KWin holds the move, with no step, until the client acks leaving its tile (a client at scale 2 takes a
            // moment, KWIN-NOTES.md 185, 189): the pointer moves on by a pixel at a time, as a hand does, until a
            // motion is a step.
            for (let i = 1; ; i++) {
                const p = { x: from.x + 40 + (i % 2), y: from.y + 40 };
                const mark = probe.mark();
                await input.move(p);
                const stepped = await probe.waitFor((s) => s.moves.some((m) => m.ev === "step" && m.cursor.x === p.x && m.cursor.y === p.y), {
                    since: mark, timeoutMs: i < 20 ? 500 : 10_000, description: `the move going on at ${p.x},${p.y}`,
                }).then(() => true, (error: unknown) => {
                    if (i >= 20) throw error;
                    return false;
                });
                if (stepped) break;
            }
            const target = to(probe.latest());
            for (let i = 1; i <= 8; i++) {
                const p = { x: Math.round(from.x + ((target.x - from.x) * i) / 8), y: Math.round(from.y + ((target.y - from.y) * i) / 8) };
                const mark = probe.mark();
                await input.move(p);
                await probe.waitFor((s) => s.moves.some((m) => m.ev === "step" && m.cursor.x === p.x && m.cursor.y === p.y), { since: mark, description: `the move at ${p.x},${p.y}` });
            }
            await probe.waitFor((s) => treesOf(s) === preview, { description: `the zone in effect: ${preview}` });
            await input.button("left", false);
            await probe.waitFor((s) => windowByCaption(s, caption)?.output === output && windowByCaption(s, caption)?.tile !== null, { description: `${caption} dropped on ${output}` });
        };
        // Onto the bottom of e, on the portrait screen at scale 2.
        await drag("a", (s) => {
            const e = windowByCaption(s, "e")!.frame;
            return { x: Math.round(e.x + e.width / 2), y: Math.round(e.y + e.height * 0.8) };
        }, TWO, `${ONE}: b | ${HALF}: row[c, d] | ${TWO}: column[column[e, _], f]`);
        await settled(probe, open, { trees: `${ONE}: b | ${HALF}: row[c, d] | ${TWO}: column[column[e, a], f]` });
        // And back across the screen at 1.5, onto b's left edge.
        await drag("a", (s) => {
            const b = windowByCaption(s, "b")!.frame;
            return { x: Math.round(b.x + b.width * 0.1), y: Math.round(b.y + b.height / 2) };
        }, ONE, `${ONE}: row[_, b] | ${HALF}: row[c, d] | ${TWO}: column[e, f]`);
        await settled(probe, open, { trees: `${ONE}: row[a, b] | ${HALF}: row[c, d] | ${TWO}: column[e, f]` });
        await screenshot(session, "2-dragged");
    });

    it("a window dragged at once, before its client has redrawn, lands where it is released", async () => {
        // e's client, at scale 2, hasn't redrawn at its own size when the pointer is already over a: KWin reports no step (KWIN-NOTES.md 165).
        const s = await probe.dump();
        const e = windowByCaption(s, "e")!.frame;
        const a = windowByCaption(s, "a")!.frame;
        await input.drag({ x: Math.round(e.x + e.width / 2), y: Math.round(e.y + 12) }, { x: Math.round(a.x + a.width * 0.9), y: Math.round(a.y + a.height / 2) }, { steps: 6 });
        await probe.waitFor((x) => windowByCaption(x, "e")?.output === ONE, { description: "e dropped on the first screen" });
        // Onto a's right edge: a and e split a's slot, though released before that zone's delay had passed (the release
        // takes the zone under the pointer at once, PLAN.md decisions log, Q27).
        await settled(probe, open, { trees: `${ONE}: row[row[a, e], b] | ${HALF}: row[c, d] | ${TWO}: f` });
    });

    it("splitting a tile of the portrait screen in KWin's editor, its window active, crashes nothing; Tessellate lays it out again (#154)", async () => {
        await activate("f");
        const before = await settled(probe, open);
        const trees = treesOf(before);
        await probe.invoke("split", { output: TWO, at: windowByCaption(before, "f")!.tile!, dir: "v" });
        await settled(probe, open, { trees, description: "Tessellate's layout again" });
        // Still working: a new window there tiles.
        await openWindow("g", TWO);
        await settled(probe, open);
    });

    it("Tessellate kept running through it all, with nothing in KWin's log", () => {
        expect(session.lines.some((l) => l.endsWith(STOPPED))).toBe(false);
        expect(tessellateErrors(session)).toEqual([]);
    });
});

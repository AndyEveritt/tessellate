// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The pointerFollowsFocus setting (src/controller/pointer.ts) where tiles
// don't fall on whole pixels: three windows on a 1366 px screen at
// scale 1, a screen at scale 1.25 and one at 1.5, and focus
// moving between screens of those scales. Every assertion is on the
// pointer and focus as the probe reports them.

import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, it } from "vitest";
import {
    inputFor, KWinSession, openTestWindow, Probe, REPO_ROOT, screenshot, tilesFilled, windowByCaption,
    type InputClient, type OutputLayout, type TestWindowOptions, type ProbeState, type Rect,
} from "../harness/index.js";
import { installPackage, STARTED, until } from "../harness/package.js";
import { describeWithKWin } from "../harness/require-kwin.js";

/** A 1366x768 screen at scale 1, a 2048x1280 one at 1.25 (1638.4x1024 logical) right of it and a 1920x1080 one at 1.5 (1280x720) below it. */
const LAYOUT: OutputLayout[] = [
    { x: 0, y: 0, width: 1366, height: 768 },
    { x: 1366, y: 0, width: 1638.4, height: 1024, scale: 1.25 },
    { x: 0, y: 768, width: 1280, height: 720, scale: 1.5 },
];
const [ONE, QUARTER, HALF] = ["Virtual-0", "Virtual-1", "Virtual-2"] as const;

type Point = { x: number; y: number };
const centre = (r: Rect): Point => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
const near = (a: Point, b: Point) => Math.abs(a.x - b.x) <= 1 && Math.abs(a.y - b.y) <= 1;

describeWithKWin("the pointer following keyboard focus between tiles off whole pixels, at fractional scales", () => {
    let session: KWinSession;
    let probe: Probe;
    let input: InputClient;

    const frame = (s: ProbeState, caption: string): Rect => windowByCaption(s, caption)!.frame;
    const active = (caption: string) => probe.waitFor((s) => windowByCaption(s, caption)?.id === s.activeWindow, { description: `${caption} active` });
    const pointerIn = (caption: string) =>
        probe.waitFor((s) => near(s.cursor, centre(frame(s, caption))), { timeoutMs: 3_000, description: `the pointer at the centre of ${caption}` });
    async function place(p: Point): Promise<void> {
        const m = probe.mark();
        await input.move(p);
        await probe.waitFor((s) => near(s.cursor, p), { since: m, description: `the pointer at ${p.x},${p.y}` });
    }
    /** Windows that keep a size of their own, which don't fill their tiles. */
    const own: string[] = [];
    /** Opens a window on the active screen, then sends it to `output`. */
    async function open(title: string, output: string, opts: Partial<TestWindowOptions> = {}): Promise<void> {
        if (opts.minHeight) own.push(title);
        await openTestWindow(session, { title, width: 300, height: 200, ...opts }, probe);
        await probe.waitFor((s) => tilesFilled(s, own) && windowByCaption(s, title)?.tile !== null, { description: `${title} tiled` });
        if (output !== ONE) await probe.invoke("sendToScreen", { caption: title, screen: output });
        await probe.waitFor((s) => tilesFilled(s, own) && windowByCaption(s, title)?.output === output, { description: `${title} on ${output}` });
    }
    const activeCaption = (s: ProbeState): string => s.windows.find((w) => w.id === s.activeWindow)!.caption;
    /**
     * With the pointer in the active window, near its lower left corner
     * (off the target, which a window taller than its tile can overlap),
     * presses a key: focus goes to `to` (on another screen too), and the
     * pointer to its centre.
     */
    async function follows(key: string, to: string): Promise<void> {
        const f = frame(probe.latest(), activeCaption(probe.latest()));
        await place({ x: Math.round(f.x) + 20, y: Math.round(f.y + f.height * 0.75) });
        await session.invokeShortcut(`Tessellate ${key}`);
        await active(to);
        await pointerIn(to);
    }
    /** Focuses caption from outside, with the pointer on its screen first, as a click leaves it: focus coming from another screen brings the pointer too. */
    async function activate(caption: string): Promise<void> {
        const c = centre(frame(probe.latest(), caption));
        await place({ x: Math.round(c.x), y: Math.round(c.y) });
        await probe.invoke("activate", { caption });
        await active(caption);
    }

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, "test-artifacts/.build/pointer-fractional-data");
        rmSync(data, { recursive: true, force: true });
        const mainQml = await installPackage(data);
        session = await KWinSession.start({
            name: "pointer-fractional", layout: LAYOUT,
            kwinrc: ["[Script-tessellate]", "pointerFollowsFocus=true", "debug=true"],
        });
        probe = await Probe.load(session);
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => session.lines.some((l) => l.endsWith(STARTED)));
        input = await inputFor(session);
        for (const [t, o] of [["a", ONE], ["b", ONE], ["c", ONE], ["d", ONE], ["e", QUARTER], ["f", QUARTER], ["g", QUARTER], ["h", HALF], ["i", HALF]] as const) await open(t, o);
        await probe.waitFor((s) => tilesFilled(s) && s.windows.filter((w) => w.caption.length === 1).length === 9, { description: "every window tiled" });
        await screenshot(session, "0-start");
    });

    afterAll(async () => {
        await session?.stop();
    });

    // Virtual-0: row[a, column[b, row[c, d]]], c and d 341.5 px wide tiles.
    it("follows Meta+arrow focus between tiles with fractional edges on a screen at scale 1", async () => {
        await activate("d");
        await follows("Focus Left", "c");
        await follows("Focus Up", "b");
        await follows("Focus Left", "a");
        await follows("Focus Right", "b");
    });

    // Virtual-1: row[e, column[f, g]] at scale 1.25.
    it("follows Meta+arrow focus on a screen at scale 1.25", async () => {
        await activate("g");
        await follows("Focus Up", "f");
        await follows("Focus Left", "e");
        await follows("Focus Right", "f");
    });

    it("follows Meta+arrow focus after a keyboard resize at scale 1.25", async () => {
        await activate("e");
        const before = frame(probe.latest(), "e").width;
        await session.invokeShortcut("Tessellate Resize Left");
        await probe.waitFor((s) => tilesFilled(s) && frame(s, "e").width < before, { description: "e narrower" });
        await follows("Focus Right", "f");
        await follows("Focus Down", "g");
        await follows("Focus Left", "e");
    });

    // Virtual-2: row[h, i] at scale 1.5.
    it("follows Meta+arrow focus on a screen at scale 1.5", async () => {
        await activate("i");
        await follows("Focus Left", "h");
        await follows("Focus Right", "i");
    });

    it("follows Meta+arrow focus to a window on another screen, at scales 1, 1.25 and 1.5", async () => {
        // Into another screen, focus goes to the window focused last there.
        await activate("b");
        await follows("Focus Right", "e");
        await follows("Focus Left", "b");
        await activate("c");
        await follows("Focus Down", "i");
        await follows("Focus Up", "c");
    });

    it("follows Meta+arrow focus, and a move, to a window whose own minimum height is taller than its tile", async () => {
        await activate("i");
        await open("j", HALF, { minHeight: 420, firm: true });
        await probe.waitFor((s) => windowByCaption(s, "j")?.tile !== null && frame(s, "j").height > 420, { description: "j tiled at its minimum height" });
        await follows("Focus Up", "i");
        await follows("Focus Down", "j");
        await follows("Focus Left", "h");
        await follows("Focus Right", "j");
        // Moved into h's taller tile and back into the short one, where it is again at its minimum.
        await follows("Swap Left", "j");
        await follows("Swap Right", "j");
    });
});

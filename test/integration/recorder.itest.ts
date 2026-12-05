// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The screen recorder (harness/recorder.ts, test/fixtures/screen-recorder)
// the docs' media are made with: KWin's ScreenShot2 interface serves it
// directly over D-Bus, with no authorisation (KWIN-NOTES.md 169), one area
// in device pixels per call, fast enough to follow an animation. Frames go
// to test-artifacts/recorder/. How fast depends on the machine's load (the
// suite's parallel KWins slow it several times over), so the frame rate
// the docs' media need is checked where they are filmed, with the machine
// to themselves (test/media/stage.ts, Clip.act); here, that the frames
// are right and follow an animation.

import { readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect } from "vitest";
import { KWinSession, openTestWindow, Probe, recorderFor, sleep, windowByCaption, type RecordedFrame, type ScreenRecorder } from "../harness/index.js";
import { describeWithKWin, itWithOpenGL } from "../harness/require-kwin.js";

/** A P6 PPM's size and the colour at (x, y), as "#rrggbb". */
function readPpm(file: string): { width: number; height: number; pixel(x: number, y: number): string } {
    const data = readFileSync(file);
    const header = /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(data.toString("latin1", 0, 32));
    if (!header) throw new Error(`${file}: not a P6 PPM`);
    const [width, height, start] = [Number(header[1]), Number(header[2]), header[0].length];
    return { width, height, pixel: (x, y) => `#${data.subarray(start + (y * width + x) * 3, start + (y * width + x) * 3 + 3).toString("hex")}` };
}

/** How much slower than normal KWin animates here: the window's opening lasts a couple of seconds, many frames even on a loaded machine. */
const SLOWDOWN = 8;

/** Resolves once the frames show a picture other than the first, held for `quietMs` (at most `timeoutMs`). */
async function settled(frames: RecordedFrame[], quietMs: number, timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
        const last = frames.at(-1);
        if (last && last.hash !== frames[0]!.hash) {
            let i = frames.length - 1;
            while (frames[i - 1]!.hash === last.hash) i--;
            if (last.ms - frames[i]!.ms >= quietMs) return;
        }
        if (Date.now() > deadline) throw new Error(`the screen didn't settle in ${timeoutMs} ms: ${frames.length} frames`);
        await sleep(50);
    }
}

describeWithKWin("the screen recorder", () => {
    let session: KWinSession;
    let probe: Probe;
    let recorder: ScreenRecorder;

    beforeAll(async () => {
        session = await KWinSession.start({ name: "recorder", outputs: 2, width: 800, height: 600, scale: 2, animations: SLOWDOWN });
        probe = await Probe.load(session);
        recorder = await recorderFor(session);
    });

    afterAll(async () => {
        await session?.stop();
    });

    itWithOpenGL("saves an area of the screen, any output's, in device pixels", async () => {
        await openTestWindow(session, { title: "red", width: 300, height: 200, color: "#c0392b" }, probe);
        const f = windowByCaption(probe.latest(), "red")!.buffer;
        const area = { x: f.x + 50, y: f.y + 50, width: 100, height: 60 };
        // Once KWin has animated it in.
        let ppm = readPpm(await shot(area, "red.ppm"));
        for (const deadline = Date.now() + 20_000; ppm.pixel(0, 0) !== "#c0392b" && Date.now() < deadline;) ppm = readPpm(await shot(area, "red.ppm"));
        expect([ppm.width, ppm.height]).toEqual([200, 120]);
        expect([ppm.pixel(0, 0), ppm.pixel(199, 119)]).toEqual(["#c0392b", "#c0392b"]);
        // Virtual-1, empty: the wallpaper's black.
        expect(readPpm(await shot({ x: 900, y: 100, width: 10, height: 10 }, "empty.ppm")).pixel(5, 5)).toBe("#000000");
    });

    itWithOpenGL("records frames one after another while a window opens, each new picture once", async () => {
        const dir = path.join(session.artifactsDir, "frames");
        rmSync(dir, { recursive: true, force: true });
        const recording = recorder.record({ x: 0, y: 0, width: 800, height: 600 }, dir);
        await openTestWindow(session, { title: "blue", width: 400, height: 300 }, probe);
        // KWin animates a new window in after it maps, then the screen stays still.
        await settled(recording.frames, 2000, 30_000);
        const frames = await recording.stop();
        // In the order KWin gave them.
        for (let i = 1; i < frames.length; i++) expect(frames[i]!.ms).toBeGreaterThan(frames[i - 1]!.ms);
        // Each picture once, named by its hash, in device pixels: the folder holds the frames' pictures and nothing else.
        const pictures = [...new Set(frames.map((f) => f.hash))];
        expect(readdirSync(dir).sort()).toEqual(pictures.map((h) => `${h}.ppm`).sort());
        for (const h of pictures) expect(readPpm(path.join(dir, `${h}.ppm`)).width).toBe(1600);
        // The animation followed: pictures between the screen before and the window shown (about 60 alone, 28 with every CPU busy).
        expect(pictures.length).toBeGreaterThan(4);
    }, 60_000);

    async function shot(area: { x: number; y: number; width: number; height: number }, name: string): Promise<string> {
        const file = path.join(session.artifactsDir, name);
        const { format } = await recorder.shot(area, file);
        // QImage::Format_RGBX8888 (R, G, B, unused bytes), with the software renderer.
        expect(format).toBe(16);
        return file;
    }
});

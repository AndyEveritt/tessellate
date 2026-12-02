// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The screen recorder (harness/recorder.ts, test/fixtures/screen-recorder)
// the docs' media are made with: KWin's ScreenShot2 interface serves it
// directly over D-Bus, with no authorisation (KWIN-NOTES.md 169), one area
// in device pixels per call, fast enough to follow an animation. Frames go
// to test-artifacts/recorder/.

import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { KWinSession, openTestWindow, Probe, recorderFor, sleep, windowByCaption, type ScreenRecorder } from "../harness/index.js";
import { describeWithKWin } from "../harness/require-kwin.js";

/** A P6 PPM's size and the colour at (x, y), as "#rrggbb". */
function readPpm(file: string): { width: number; height: number; pixel(x: number, y: number): string } {
    const data = readFileSync(file);
    const header = /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(data.toString("latin1", 0, 32));
    if (!header) throw new Error(`${file}: not a P6 PPM`);
    const [width, height, start] = [Number(header[1]), Number(header[2]), header[0].length];
    return { width, height, pixel: (x, y) => `#${data.subarray(start + (y * width + x) * 3, start + (y * width + x) * 3 + 3).toString("hex")}` };
}

describeWithKWin("the screen recorder", () => {
    let session: KWinSession;
    let probe: Probe;
    let recorder: ScreenRecorder;

    beforeAll(async () => {
        session = await KWinSession.start({ name: "recorder", outputs: 2, width: 800, height: 600, scale: 2, animations: 2 });
        probe = await Probe.load(session);
        recorder = await recorderFor(session);
    });

    afterAll(async () => {
        await session?.stop();
    });

    it("saves an area of the screen, any output's, in device pixels", async () => {
        await openTestWindow(session, { title: "red", width: 300, height: 200, color: "#c0392b" }, probe);
        const f = windowByCaption(probe.latest(), "red")!.buffer;
        const area = { x: f.x + 50, y: f.y + 50, width: 100, height: 60 };
        // Once KWin has faded it in.
        let ppm = readPpm(await shot(area, "red.ppm"));
        for (const deadline = Date.now() + 5000; ppm.pixel(0, 0) !== "#c0392b" && Date.now() < deadline;) ppm = readPpm(await shot(area, "red.ppm"));
        expect([ppm.width, ppm.height]).toEqual([200, 120]);
        expect([ppm.pixel(0, 0), ppm.pixel(199, 119)]).toEqual(["#c0392b", "#c0392b"]);
        // Virtual-1, empty: the wallpaper's black.
        expect(readPpm(await shot({ x: 900, y: 100, width: 10, height: 10 }, "empty.ppm")).pixel(5, 5)).toBe("#000000");
    });

    it("records frames one after another while a window opens, each new picture once", async () => {
        const dir = path.join(session.artifactsDir, "frames");
        const recording = recorder.record({ x: 0, y: 0, width: 800, height: 600 }, dir);
        await openTestWindow(session, { title: "blue", width: 400, height: 300 }, probe);
        // KWin fades a new window in (at half speed here) after it maps.
        for (const deadline = Date.now() + 10_000; (recording.frames.at(-1)?.ms ?? 0) < 1500 && Date.now() < deadline;) await sleep(50);
        const frames = await recording.stop();
        const seconds = (frames.at(-1)!.ms - frames[0]!.ms) / 1000;
        // Software rendering on a busy machine: well under KWin's 60 Hz, still enough to follow an animation.
        expect(frames.length / seconds).toBeGreaterThan(10);
        expect(new Set(frames.map((f) => f.hash)).size).toBeGreaterThan(3);
        for (const f of frames) expect(readPpm(path.join(dir, `${f.hash}.ppm`)).width).toBe(1600);
    });

    async function shot(area: { x: number; y: number; width: number; height: number }, name: string): Promise<string> {
        const file = path.join(session.artifactsDir, name);
        const { format } = await recorder.shot(area, file);
        // QImage::Format_RGBX8888 (R, G, B, unused bytes), with the software renderer.
        expect(format).toBe(16);
        return file;
    }
});

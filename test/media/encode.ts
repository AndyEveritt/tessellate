// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// From a timeline (timeline.ts) to ffmpeg's input: the frames at a steady
// STEP_MS frame rate, with each cue (cue.qml's picture) laid over them at
// the bottom, its opacity from playback time. make.ts encodes the result
// as a GIF, compare.ts as one side of a comparison.

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { REPO_ROOT, resolveQmlRuntime } from "../harness/index.js";
import { WORK_DIR } from "./stage.js";
import { STEP_MS, type Cue, type Shown, type ShownCue } from "./timeline.js";

const execFileP = promisify(execFile);
export const CUE_QML = path.join(REPO_ROOT, "test/media/cue.qml");
/** A cue's fades, ms of playback, and its distance from the bottom of the clip, px. */
const CUE_FADE_IN_MS = 150;
const CUE_FADE_OUT_MS = 250;
const CUE_MARGIN = 28;

export async function ffmpeg(args: string[]): Promise<void> {
    await execFileP("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { maxBuffer: 1 << 24 });
}

/** cue.qml's picture of a cue (made once, offscreen), `scale` times its logical size: its file and size. */
export async function cueImage(cue: Cue, scale = 1): Promise<{ file: string; width: number; height: number }> {
    const args = "keys" in cue ? [`--keys=${cue.keys}`, ...(cue.times ? [`--times=${cue.times}`] : [])] : [`--text=${cue.text}`];
    const key = createHash("sha256").update(args.join("\n")).update(scale === 1 ? "" : `scale ${scale}`).update(readFileSync(CUE_QML)).digest("hex").slice(0, 16);
    const file = path.join(WORK_DIR, ".cues", `${key}.png`);
    if (!existsSync(file)) {
        mkdirSync(path.dirname(file), { recursive: true });
        await execFileP(resolveQmlRuntime(), [CUE_QML, "--", ...args, `--out=${file}`], {
            env: { ...process.env, QT_QPA_PLATFORM: "offscreen", QT_QUICK_BACKEND: "software", ...(scale === 1 ? {} : { QT_SCALE_FACTOR: String(scale) }) }, timeout: 20_000,
        });
    }
    const png = readFileSync(file);
    return { file, width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

/** framesWithCues's options. */
export interface FramesOptions {
    /** The concat list's file name in the frames' folder, without its extension. Default "list". */
    name?: string;
    /** The frames' device pixels per logical pixel, which the cues are drawn at. Default 1. */
    scale?: number;
    /** The output's frames a second. Default one per STEP_MS. */
    fps?: number;
    /**
     * Filter graph lines that rework the frames, from the link labelled
     * `input` to `output`, before the cues go over them; `width` x `height`
     * is then the reworked frames' size.
     */
    prepare?: (input: string, output: string) => string[];
}

/**
 * ffmpeg inputs and filter graph for frames shown as `shown` (their files
 * <hash>.ppm in `frames`) with `cues` over them, `width` x `height`: the
 * graph's last output is labelled `[out]`, at STEP_MS a frame unless
 * `opts.fps` says.
 */
export async function framesWithCues(frames: string, shown: Shown[], cues: ShownCue[], width: number, height: number, opts: FramesOptions = {}): Promise<{ inputs: string[]; graph: string[]; seconds: number }> {
    const scale = opts.scale ?? 1;
    // The concat demuxer takes each file's duration; the last file is listed twice, or its duration is lost.
    // Each file read at 100 frames a second, so durations keep their hundredths: at the default 25, 20 ms becomes 10 and 30.
    // With `opts.fps`, frames last fractions of a millisecond (16.67 ms at 60): each is read at 1000 frames a second, and its
    // duration is the step between rounded running totals, so they keep their milliseconds and don't add up to drift.
    const rate = opts.fps === undefined ? 100 : 1000;
    let total = 0;
    const list = shown.flatMap((f) => {
        const from = Math.round(total);
        total += f.ms;
        const ms = opts.fps === undefined ? f.ms : Math.round(total) - from;
        return [`file '${f.hash}.ppm'`, `option framerate ${rate}`, `duration ${(ms / 1000).toFixed(3)}`];
    });
    list.push(`file '${shown.at(-1)!.hash}.ppm'`, `option framerate ${rate}`);
    const listFile = path.join(frames, `${opts.name ?? "list"}.ffconcat`);
    writeFileSync(listFile, ["ffconcat version 1.0", ...list, ""].join("\n"));
    const seconds = total / 1000;
    const fps = opts.fps ?? 1000 / STEP_MS;
    const inputs: string[] = ["-f", "concat", "-safe", "0", "-i", listFile];
    const graph = [`[0:v]fps=${fps},format=rgb24[${opts.prepare ? "frames" : "b0"}]`];
    if (opts.prepare) graph.push(...opts.prepare("frames", "b0"));
    for (const [i, c] of cues.entries()) {
        const image = await cueImage(c.cue, scale);
        inputs.push("-framerate", String(fps), "-loop", "1", "-t", seconds.toFixed(3), "-i", image.file);
        const [start, end] = [c.start / 1000, c.end / 1000];
        const fadeIn = Math.min(CUE_FADE_IN_MS / 1000, (end - start) / 2);
        const fadeOut = Math.min(CUE_FADE_OUT_MS / 1000, (end - start) / 2);
        graph.push(
            `[${i + 1}:v]format=rgba,fade=t=in:st=${start.toFixed(3)}:d=${fadeIn.toFixed(3)}:alpha=1,fade=t=out:st=${(end - fadeOut).toFixed(3)}:d=${fadeOut.toFixed(3)}:alpha=1[c${i}]`,
            `[b${i}][c${i}]overlay=x=${Math.round((width - image.width) / 2)}:y=${height - image.height - Math.round(CUE_MARGIN * scale)}:enable='between(t,${start.toFixed(3)},${end.toFixed(3)})'[b${i + 1}]`,
        );
    }
    graph.push(`[b${cues.length}]null[out]`);
    return { inputs, graph, seconds };
}

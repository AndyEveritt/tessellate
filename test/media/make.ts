// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// `make media`: films every scenario (scenarios.ts), each in its own
// headless KWin, and writes the docs' stills and clips into docs/images/:
//   npm run media -- [--only NAME,...] [--force] [--reuse] [--effect ID[=PACKAGE]]
// NAME is a scenario or one of its takes. --reuse encodes the takes filmed
// last time again, without KWin: for trying encoder settings. --effect
// names the KWin effect that animates layout changes (stage.ts), by
// default Tessellate's own. A still is written only if its pixels changed
// beyond rendering's noise (likeness.ts); a clip only if its fingerprint
// (timeline.ts) or its settled frames did, recorded in
// docs/images/fingerprints.json; or with --force. Frames and the
// encoder's input stay in test-artifacts/media/<take>/.

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs, promisify } from "node:util";
import { REPO_ROOT, resolveQmlRuntime } from "../harness/index.js";
import { SCENARIOS, type Scenario } from "./scenarios.js";
import { DEFAULT_EFFECT, Stage, WORK_DIR, type Effect, type Take } from "./stage.js";
import { alike, readPpm, signature, signaturesAlike, type Image } from "./likeness.js";
import { fingerprint, settledFrames, STEP_MS, timelineWithCues, type Cue } from "./timeline.js";

/** What fingerprints.json keeps of a clip: its fingerprint (timeline.ts) and its settled frames' signature (likeness.ts). */
interface Print { print: string; frames: string; }

const execFileP = promisify(execFile);
export const OUT_DIR = path.join(REPO_ROOT, "docs/images");
const FINGERPRINTS = path.join(OUT_DIR, "fingerprints.json");
/** Bump when the encoding changes, so every clip is made again. */
const ENCODING = "gif-2";
const CUE_QML = path.join(REPO_ROOT, "test/media/cue.qml");
/** A cue's fades, ms of playback, and its distance from the bottom of the clip, px. */
const CUE_FADE_IN_MS = 150;
const CUE_FADE_OUT_MS = 250;
const CUE_MARGIN = 28;

/**
 * Files whose changes alter how things move between settled frames, or a
 * cue's look: a clip's fingerprint includes them. (The scenes' own look
 * shows in the settled frames; a change to how make.ts encodes bumps
 * ENCODING.)
 */
const MOTION_SOURCES = ["package/contents/ui", "src/effect", "test/media/cue.qml"];

function sourcesDigest(): string {
    const hash = createHash("sha256");
    const walk = (p: string): void => {
        if (statSync(p).isDirectory()) {
            for (const name of readdirSync(p).sort()) walk(path.join(p, name));
        } else if (!p.endsWith(".test.ts")) {
            hash.update(path.relative(REPO_ROOT, p)).update(readFileSync(p));
        }
    };
    for (const p of MOTION_SOURCES) walk(path.join(REPO_ROOT, p));
    return hash.digest("hex");
}

async function ffmpeg(args: string[]): Promise<void> {
    await execFileP("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { maxBuffer: 1 << 24 });
}

/** Replaces `file` with `fresh` if their bytes differ; says which. */
function replaceIfChanged(fresh: string, file: string): boolean {
    if (existsSync(file) && readFileSync(file).equals(readFileSync(fresh))) return false;
    renameSync(fresh, file);
    return true;
}

/** A PNG's pixels. */
async function readPng(file: string): Promise<Image> {
    const { stdout } = await execFileP("ffprobe", ["-v", "error", "-show_entries", "stream=width,height", "-of", "csv=p=0", file]);
    const [width, height] = stdout.trim().split(",").map(Number) as [number, number];
    const raw = await execFileP("ffmpeg", ["-v", "error", "-i", file, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { encoding: "buffer", maxBuffer: 1 << 26 });
    return { width, height, rgb: raw.stdout };
}

async function writeStill(take: Take, frames: string, force: boolean): Promise<string> {
    const still = path.join(frames, `${settledFrames(take.segments)[0]}.ppm`);
    const file = path.join(OUT_DIR, `${take.name}.png`);
    if (!force && existsSync(file) && alike(readPpm(still), await readPng(file))) return "unchanged";
    const fresh = path.join(WORK_DIR, take.name, `${take.name}.png`);
    await ffmpeg(["-i", still, "-compression_level", "9", "-pred", "mixed", fresh]);
    return replaceIfChanged(fresh, file) ? "written" : "unchanged";
}

/** cue.qml's picture of a cue (made once, offscreen): its file and size. */
async function cueImage(cue: Cue): Promise<{ file: string; width: number; height: number }> {
    const arg = "keys" in cue ? `--keys=${cue.keys}` : `--text=${cue.text}`;
    const key = createHash("sha256").update(arg).update(readFileSync(CUE_QML)).digest("hex").slice(0, 16);
    const file = path.join(WORK_DIR, ".cues", `${key}.png`);
    if (!existsSync(file)) {
        mkdirSync(path.dirname(file), { recursive: true });
        await execFileP(resolveQmlRuntime(), [CUE_QML, "--", arg, `--out=${file}`], {
            env: { ...process.env, QT_QPA_PLATFORM: "offscreen", QT_QUICK_BACKEND: "software" }, timeout: 20_000,
        });
    }
    const png = readFileSync(file);
    return { file, width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

async function writeClip(take: Take, frames: string, fingerprints: Record<string, Print>, force: boolean, effect: Effect): Promise<string> {
    const file = path.join(OUT_DIR, `${take.name}.gif`);
    const print = fingerprint(take.segments, `${ENCODING} ${take.slowdown} ${effect.id} ${sourcesDigest()}`);
    const settled = signature(settledFrames(take.segments).map((hash) => readPpm(path.join(frames, `${hash}.ppm`))));
    const before = fingerprints[take.name];
    if (!force && existsSync(file) && before?.print === print && signaturesAlike(before.frames, settled)) return "unchanged";
    const { frames: shown, cues } = timelineWithCues(take.segments, take.slowdown);
    // The concat demuxer takes each file's duration; the last file is listed twice, or its duration is lost.
    // Each file read at 100 frames a second, so durations keep their hundredths: at the default 25, 20 ms becomes 10 and 30.
    const list = shown.flatMap((f) => [`file '${f.hash}.ppm'`, "option framerate 100", `duration ${(f.ms / 1000).toFixed(3)}`]);
    list.push(`file '${shown.at(-1)!.hash}.ppm'`, "option framerate 100");
    const listFile = path.join(frames, "list.ffconcat");
    writeFileSync(listFile, ["ffconcat version 1.0", ...list, ""].join("\n"));
    const total = shown.reduce((sum, f) => sum + f.ms, 0) / 1000;
    const fps = 1000 / STEP_MS;
    // A steady STEP_MS frame rate, each cue laid over it with its opacity from playback time, then runs of the same frame merged.
    const inputs: string[] = ["-f", "concat", "-safe", "0", "-i", listFile];
    const graph = [`[0:v]fps=${fps},format=rgb24[b0]`];
    for (const [i, c] of cues.entries()) {
        const image = await cueImage(c.cue);
        inputs.push("-framerate", String(fps), "-loop", "1", "-t", total.toFixed(3), "-i", image.file);
        const [start, end] = [c.start / 1000, c.end / 1000];
        const fadeIn = Math.min(CUE_FADE_IN_MS / 1000, (end - start) / 2);
        const fadeOut = Math.min(CUE_FADE_OUT_MS / 1000, (end - start) / 2);
        graph.push(
            `[${i + 1}:v]format=rgba,fade=t=in:st=${start.toFixed(3)}:d=${fadeIn.toFixed(3)}:alpha=1,fade=t=out:st=${(end - fadeOut).toFixed(3)}:d=${fadeOut.toFixed(3)}:alpha=1[c${i}]`,
            `[b${i}][c${i}]overlay=x=${Math.round((take.width - image.width) / 2)}:y=${take.height - image.height - CUE_MARGIN}:enable='between(t,${start.toFixed(3)},${end.toFixed(3)})'[b${i + 1}]`,
        );
    }
    graph.push(
        `[b${cues.length}]mpdecimate=hi=1:lo=1:frac=1:max=0,split[a][b]`,
        "[a]palettegen=max_colors=128:stats_mode=full[p]",
        "[b][p]paletteuse=dither=none:diff_mode=rectangle",
    );
    const fresh = path.join(WORK_DIR, take.name, `${take.name}.gif`);
    await ffmpeg([...inputs, "-filter_complex", graph.join(";"), "-fps_mode", "vfr", "-loop", "0", fresh]);
    replaceIfChanged(fresh, file);
    fingerprints[take.name] = { print, frames: settled };
    return "written";
}

const takeFile = (name: string) => path.join(WORK_DIR, name, "take.json");
const readTake = (name: string) => JSON.parse(readFileSync(takeFile(name), "utf8")) as Take;

/** Runs the scenario in a scene of its own; returns its takes, also saved as test-artifacts/media/<take>/take.json. */
async function film(scenario: Scenario, effect: Effect): Promise<Take[]> {
    const stage = await Stage.start({ ...scenario.stage, effect });
    try {
        await scenario.run(stage);
    } finally {
        await stage.stop();
    }
    for (const take of stage.takes) writeFileSync(takeFile(take.name), JSON.stringify(take) + "\n");
    return stage.takes;
}

async function main(): Promise<void> {
    const { values } = parseArgs({ options: {
        only: { type: "string" }, force: { type: "boolean", default: false }, reuse: { type: "boolean", default: false },
        effect: { type: "string", default: DEFAULT_EFFECT },
    } });
    const [effectId, effectPackage] = values.effect.split("=");
    const effect: Effect = { id: effectId!, package: effectPackage ? path.resolve(effectPackage) : undefined };
    const only = values.only?.split(",").map((s) => s.trim()).filter(Boolean) ?? [];
    const known = SCENARIOS.flatMap((s) => [s.name, ...s.takes]);
    const unknown = only.filter((n) => !known.includes(n));
    if (unknown.length) throw new Error(`unknown media: ${unknown.join(", ")}; known: ${known.join(", ")}`);
    const chosen = SCENARIOS.filter((s) => only.length === 0 || only.includes(s.name) || s.takes.some((t) => only.includes(t)));
    const fingerprints = existsSync(FINGERPRINTS) ? (JSON.parse(readFileSync(FINGERPRINTS, "utf8")) as Record<string, Print>) : {};
    const started = Date.now();
    for (const scenario of chosen) {
        const t = Date.now();
        const takes = values.reuse ? scenario.takes.map(readTake) : await film(scenario, effect);
        for (const take of takes.filter((t) => only.length === 0 || only.includes(scenario.name) || only.includes(t.name))) {
            const frames = path.join(WORK_DIR, take.name, "frames");
            const result = take.kind === "still" ? await writeStill(take, frames, values.force) : await writeClip(take, frames, fingerprints, values.force, effect);
            const ext = take.kind === "still" ? "png" : "gif";
            const size = statSync(path.join(OUT_DIR, `${take.name}.${ext}`)).size;
            console.log(`${take.name}.${ext}: ${result}, ${(size / 1024).toFixed(0)} KiB, ${take.width}x${take.height}`);
        }
        console.log(`${scenario.name}: ${((Date.now() - t) / 1000).toFixed(0)} s`);
    }
    // Takes no scenario makes any more are forgotten.
    const sorted = Object.fromEntries(Object.entries(fingerprints).filter(([name]) => known.includes(name)).sort(([a], [b]) => a.localeCompare(b)));
    writeFileSync(FINGERPRINTS, JSON.stringify(sorted, null, 2) + "\n");
    console.log(`done in ${((Date.now() - started) / 1000).toFixed(0)} s`);
}

await main();

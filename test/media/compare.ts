// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Two animation effects side by side, for judging them: each comparison
// (comparisons.ts) is filmed once per side, in its own headless KWin, and
// made into an MP4 (H.264) with the sides in step, labelled at the top, the
// area to watch boxed and a caption under it, at normal speed and then
// REPLAY times slower; plus a GIF of each, and all.mp4 with a title card
// before each comparison:
//   npm run media:compare -- --right ID=PACKAGE [--left ID[=PACKAGE]]
//       [--build DIR] [--only NAME,...] [--out DIR] [--reuse]
// Left defaults to Tessellate's own effect. --build films another build's
// packages (Stage's build). Output: test-artifacts/anim-comparison/.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { REPO_ROOT } from "../harness/index.js";
import { COMPARISONS, type Comparison } from "./comparisons.js";
import { ffmpeg, framesWithCues } from "./encode.js";
import { DEFAULT_EFFECT, Stage, WORK_DIR, type Effect, type Take } from "./stage.js";
import { alignedTimelines } from "./timeline.js";

/** Filmed this many times slower than normal, so the slowed replay has frames enough. */
const SLOWDOWN = 8;
/** The replay's speed: this many times slower than normal. */
const REPLAY = 4;
const HEAD = 48;
const FOOT = 52;
const GAP = 12;
const BACKGROUND = "0x1b1e20";
const HIGHLIGHT = "0xf67400";
const FONT = "/usr/share/fonts/noto/NotoSans-Regular.ttf";
const BOLD = "/usr/share/fonts/noto/NotoSans-Bold.ttf";

let texts = 0;
/** drawtext's options for `s`: from a file, which needs no escaping at either of a filter graph's levels. */
function text(s: string): string {
    const file = path.join(WORK_DIR, ".compare", "out", "texts", `${++texts}.txt`);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, s);
    return `expansion=none:textfile=${file}`;
}

function effectArg(arg: string): Effect {
    const [id, pkg] = arg.split("=");
    return { id: id!, package: pkg ? path.resolve(pkg) : undefined };
}

const takeFile = (c: Comparison, side: string) => path.join(WORK_DIR, ".compare", `${c.name}-${side}.json`);

/** Films one side, or with `reuse` reads what was filmed last time. */
async function film(c: Comparison, side: "left" | "right", effect: Effect, build: string | undefined, reuse: boolean): Promise<Take> {
    if (reuse) return JSON.parse(readFileSync(takeFile(c, side), "utf8")) as Take;
    const stage = await Stage.start({ name: `${c.name}-${side}`, effect, build, slowdown: SLOWDOWN });
    try {
        await c.run(stage, `compare-${c.name}-${side}`);
    } finally {
        await stage.stop();
    }
    mkdirSync(path.dirname(takeFile(c, side)), { recursive: true });
    writeFileSync(takeFile(c, side), JSON.stringify(stage.takes[0]));
    return stage.takes[0]!;
}

/** One side at one speed, its cues and highlight drawn: an intermediate MP4. */
async function side(take: Take, shown: ReturnType<typeof alignedTimelines>, which: "a" | "b", out: string): Promise<void> {
    const frames = path.join(WORK_DIR, take.name, "frames");
    const { inputs, graph } = await framesWithCues(frames, shown[which], shown.cues, take.width, take.height, `list-${path.basename(out, ".mp4")}`);
    const h = take.highlight;
    graph.push(h ? `[out]drawbox=x=${h.x}:y=${h.y}:w=${h.width}:h=${h.height}:color=${HIGHLIGHT}:t=4[v]` : "[out]null[v]");
    await ffmpeg([...inputs, "-filter_complex", graph.join(";"), "-map", "[v]", "-c:v", "libx264", "-crf", "12", "-preset", "fast", "-pix_fmt", "yuv444p", out]);
}

/** The two sides at one speed, side by side, labelled and captioned. */
async function pair(c: Comparison, left: Take, right: Take, labels: [string, string], replay: number, dir: string): Promise<string> {
    const shown = alignedTimelines(left.segments, right.segments, left.slowdown, right.slowdown, replay);
    const [a, b] = [path.join(dir, `left-${replay}.mp4`), path.join(dir, `right-${replay}.mp4`)];
    await side(left, shown, "a", a);
    await side(right, shown, "b", b);
    const speed = replay === 1 ? "Normal speed" : `${replay}× slower`;
    const label = (s: string, x: string) => `drawtext=fontfile=${BOLD}:${text(s)}:fontsize=22:fontcolor=white:x=${x}:y=(${HEAD}-th)/2`;
    const out = path.join(dir, `pair-${replay}.mp4`);
    await ffmpeg(["-i", a, "-i", b, "-filter_complex", `[0:v]pad=w=iw+${GAP}:h=ih:x=0:y=0:color=${BACKGROUND}[l];` + [
        `[l][1:v]hstack,pad=w=iw:h=ih+${HEAD + FOOT}:x=0:y=${HEAD}:color=${BACKGROUND}`,
        label(labels[0], `(${left.width}-tw)/2`),
        label(labels[1], `${left.width + GAP}+(${right.width}-tw)/2`),
        `drawtext=fontfile=${FONT}:${text(speed)}:fontsize=18:fontcolor=0xbdc3c7:x=w-tw-16:y=h-${FOOT}+(${FOOT}-th)/2`,
        `drawtext=fontfile=${FONT}:${text(c.caption)}:fontsize=18:fontcolor=white:x=16:y=h-${FOOT}+(${FOOT}-th)/2,format=yuv420p[v]`,
    ].join(","), "-map", "[v]", "-c:v", "libx264", "-crf", "20", "-preset", "slow", "-r", "25", out]);
    return out;
}

/** A title card as long as `seconds`, the size of the clips. */
async function card(c: Comparison, width: number, height: number, out: string, seconds = 3): Promise<void> {
    await ffmpeg(["-f", "lavfi", "-i", `color=c=${BACKGROUND}:s=${width}x${height}:r=25:d=${seconds}`, "-vf", [
        `drawtext=fontfile=${BOLD}:${text(c.title)}:fontsize=36:fontcolor=white:x=(w-tw)/2:y=h/2-60`,
        `drawtext=fontfile=${FONT}:${text(c.caption)}:fontsize=20:fontcolor=0xbdc3c7:x=(w-tw)/2:y=h/2+10`,
        "format=yuv420p",
    ].join(","), "-c:v", "libx264", "-crf", "20", "-preset", "slow", out]);
}

async function concat(parts: string[], out: string): Promise<void> {
    await ffmpeg([...parts.flatMap((p) => ["-i", p]), "-filter_complex", `${parts.map((_, i) => `[${i}:v]`).join("")}concat=n=${parts.length}:v=1[v]`,
        "-map", "[v]", "-c:v", "libx264", "-crf", "20", "-preset", "slow", "-pix_fmt", "yuv420p", "-movflags", "+faststart", out]);
}

async function main(): Promise<void> {
    const { values } = parseArgs({ options: {
        left: { type: "string", default: DEFAULT_EFFECT }, right: { type: "string" }, build: { type: "string" },
        only: { type: "string" }, out: { type: "string", default: path.join(REPO_ROOT, "test-artifacts/anim-comparison") },
        reuse: { type: "boolean", default: false },
        "left-label": { type: "string", default: "tessellate-anim" }, "right-label": { type: "string", default: "Geometry Change" },
    } });
    if (!values.right) throw new Error("--right ID=PACKAGE: the effect to compare with");
    const [left, right] = [effectArg(values.left), effectArg(values.right)];
    const build = values.build && path.resolve(values.build);
    const only = values.only?.split(",") ?? [];
    const work = path.join(WORK_DIR, ".compare", "out");
    mkdirSync(values.out, { recursive: true });
    const all: string[] = [];
    for (const c of COMPARISONS.filter((x) => only.length === 0 || only.includes(x.name))) {
        const t = Date.now();
        const a = await film(c, "left", left, build, values.reuse);
        const b = await film(c, "right", c.both ? { ...right, withOwn: true } : right, build, values.reuse);
        const dir = path.join(work, c.name);
        rmSync(dir, { recursive: true, force: true });
        mkdirSync(dir, { recursive: true });
        const labels: [string, string] = [values["left-label"], c.both ? `${values["left-label"]} + ${values["right-label"]}` : values["right-label"]];
        const parts = [await pair(c, a, b, labels, 1, dir), await pair(c, a, b, labels, REPLAY, dir)];
        const mp4 = path.join(values.out, `${c.name}.mp4`);
        await concat(parts, mp4);
        await ffmpeg(["-i", mp4, "-filter_complex", "[0:v]fps=20,scale=iw/2:-2:flags=lanczos,split[a][b];[a]palettegen=max_colors=192[p];[b][p]paletteuse=dither=bayer:bayer_scale=4",
            "-loop", "0", path.join(values.out, `${c.name}.gif`)]);
        const titleCard = path.join(dir, "title.mp4");
        await card(c, a.width + GAP + b.width, a.height + HEAD + FOOT, titleCard);
        all.push(titleCard, mp4);
        console.log(`${c.name}: ${((Date.now() - t) / 1000).toFixed(0)} s`);
    }
    if (all.length > 0) await concat(all, path.join(values.out, "all.mp4"));
    writeFileSync(path.join(work, "done"), "");
}

await main();

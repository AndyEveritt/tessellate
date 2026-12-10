// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// `make promo`: the release video. Films each scene of promo-scenes.ts in
// its own headless KWin, then cuts the footage on a 120 BPM grid (a beat
// is 0.5 s, a bar 2 s, and every shot is a whole number of bars) into two
// silent H.264 videos, with captions, the keys' cues and title cards:
//   tessellate-1.0.mp4         1920x1080, about a minute
//   tessellate-1.0-teaser.mp4  1080x1080, 20 s
// with beats.txt (each cut's time), README.md (how to add music) and
// stills/ (a frame a second, for checking), in test-artifacts/promo/:
//   npm run media:promo -- [--only SCENE,...] [--reuse]
// --only films just those scenes and reuses the others' last takes;
// --reuse films nothing and only cuts again.

import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs, promisify } from "node:util";
import { REPO_ROOT } from "../harness/index.js";
import { ffmpeg, framesWithCues } from "./encode.js";
import { PROMO_SCENES, SNAP_MS, take, type PromoScene } from "./promo-scenes.js";
import { Stage, WORK_DIR, type Take } from "./stage.js";
import { timelineWithCues } from "./timeline.js";

const execFileP = promisify(execFile);
const OUT_DIR = path.join(REPO_ROOT, "test-artifacts/promo");
const WORK = path.join(WORK_DIR, ".promo");
const FPS = 60;
/** One bar at 120 BPM, s. */
const BAR = 2;
const BEAT = BAR / 4;
/** A crossfade into or out of a card, s; every other cut is hard. */
const XFADE = 0.2;
const CAPTION_FADE = 0.25;
const BACKGROUND = "0x1b1e20";
const ACCENT = "0x3daee9";
const FONT = "/usr/share/fonts/noto/NotoSans-Regular.ttf";
const BOLD = "/usr/share/fonts/noto/NotoSans-Bold.ttf";

/** Words over a shot, from `from` to `to` s into it (default: all of it), in the lower third or, where that would hide what the shot shows, at the top. */
interface Caption { text: string; from?: number; to?: number; top?: boolean; }

type Shot =
    | { take: string; bars: number; /** Where in the take's playback the shot starts, ms. */ from?: number; caption?: Caption }
    | { card: "title" | "end"; bars: number };

interface Cut {
    file: string;
    width: number;
    height: number;
    /** Captions' type size, px. */
    captionSize: number;
    shots: Shot[];
}

const MAIN: Cut = {
    file: "tessellate-1.0", width: 1920, height: 1080, captionSize: 64,
    shots: [
        { take: take("chaos"), bars: 2, caption: { text: "Your windows. Everywhere." } },
        { take: take("chaos"), bars: 1, from: SNAP_MS },
        { card: "title", bars: 2 },
        { take: take("tiling"), bars: 3, caption: { text: "Every new window finds its place." } },
        { take: take("keyboard"), bars: 4, caption: { text: "Drive it from the keyboard…" } },
        { take: take("mouse"), bars: 2, caption: { text: "…or the mouse." } },
        { take: take("stacks"), bars: 5, caption: { text: "Stack it. Focus it.", top: true } },
        { take: take("floating"), bars: 3, caption: { text: "Float when you need to." } },
        { take: take("screens"), bars: 2, caption: { text: "Every screen. Even the wide ones." } },
        { take: take("wide"), bars: 2, caption: { text: "Every screen. Even the wide ones." } },
        { take: take("looks"), bars: 4, caption: { text: "Built on KWin. Feels like Plasma.", top: true } },
        { card: "end", bars: 2 },
    ],
};

const TEASER: Cut = {
    file: "tessellate-1.0-teaser", width: 1080, height: 1080, captionSize: 72,
    shots: [
        { take: take("chaos-square"), bars: 2, from: SNAP_MS - 2 * 1000, caption: { text: "Your windows. Everywhere.", to: 2 } },
        { card: "title", bars: 1 },
        { take: take("tiling-square"), bars: 2, caption: { text: "Every window\nfinds its place." } },
        { take: take("stacks-square"), bars: 3, caption: { text: "Stack it.\nFocus it.", top: true } },
        { card: "end", bars: 2 },
    ],
};

let texts = 0;
/** drawtext's options for `s`: from a file, which needs no escaping at either of a filter graph's levels. */
function text(s: string): string {
    const file = path.join(WORK, "texts", `${++texts}.txt`);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, s);
    return `expansion=none:textfile=${file}`;
}

/** How wide drawtext sets `s` in `font` at `size`, px: the bounding box of its ink. */
async function textWidth(s: string, font: string, size: number): Promise<number> {
    const { stderr } = await execFileP("ffmpeg", ["-hide_banner", "-f", "lavfi", "-i", "color=c=black:s=4000x600:d=0.1:r=10",
        "-vf", `drawtext=fontfile=${font}:${text(s)}:fontsize=${size}:fontcolor=white:x=100:y=100,bbox`, "-frames:v", "1", "-f", "null", "-"]);
    const m = / w:(\d+) /.exec(stderr);
    if (!m) throw new Error(`could not measure "${s}"`);
    return Number(m[1]);
}

const takeFile = (name: string) => path.join(WORK_DIR, name, "take.json");
const readTake = (name: string) => JSON.parse(readFileSync(takeFile(name), "utf8")) as Take;

/** Films the scene in a stage of its own; its take is saved as test-artifacts/media/<take>/take.json. */
async function film(scene: PromoScene): Promise<void> {
    const t = Date.now();
    const stage = await Stage.start(scene.stage);
    try {
        await scene.run(stage, take(scene.name));
    } finally {
        await stage.stop();
    }
    for (const filmed of stage.takes) writeFileSync(takeFile(filmed.name), JSON.stringify(filmed) + "\n");
    console.log(`${scene.name}: filmed in ${((Date.now() - t) / 1000).toFixed(0)} s`);
}

/** The caption as a transparent picture as wide as the video: bold white words over a dark translucent band, with a shadow. */
async function captionImage(caption: string, cut: Cut, out: string): Promise<number> {
    const lines = caption.split("\n").length;
    // drawtext's lines are as tall as the font's whole height, ascent and descent: they are drawn a quarter of the size closer together.
    const height = Math.round(cut.captionSize * (1.1 * lines + 1.6));
    const pad = Math.round(cut.captionSize * 0.45);
    await ffmpeg(["-f", "lavfi", "-i", `color=c=black@0.0:s=${cut.width}x${height}:d=1`, "-vf", [
        // The colour source has no alpha of its own: it is cleared here.
        "format=rgba,colorchannelmixer=aa=0",
        `drawtext=fontfile=${BOLD}:${text(caption)}:fontsize=${cut.captionSize}:fontcolor=white:text_align=center:line_spacing=${-Math.round(cut.captionSize * 0.25)}`
            + `:x=(w-tw)/2:y=(h-th)/2:box=1:boxcolor=${BACKGROUND}@0.6:boxborderw=${pad}|${pad * 2}:shadowcolor=black@0.5:shadowx=2:shadowy=3`,
    ].join(","), "-frames:v", "1", out]);
    return height;
}

/** How long a shot is in the cut, s, and its extra frames before and after for crossfades. */
interface Slot { seconds: number; head: number; tail: number; }

/** A shot of footage as an intermediate MP4 at the cut's size, its cues and caption laid over. */
async function footage(shot: Extract<Shot, { take: string }>, slot: Slot, cut: Cut, fades: { in: boolean; out: boolean }, out: string): Promise<void> {
    const filmed = readTake(shot.take);
    const frames = path.join(WORK_DIR, filmed.name, "frames");
    const { frames: shown, cues } = timelineWithCues(filmed.segments, filmed.slowdown, 1000 / FPS);
    const { inputs, graph, seconds } = await framesWithCues(frames, shown, cues, filmed.width, filmed.height, { name: `promo-${path.basename(out, ".mp4")}`, scale: filmed.scale, fps: FPS });
    const from = (shot.from ?? 0) / 1000;
    const natural = seconds - from;
    const note = natural > slot.seconds + 0.05 ? `, ${(natural - slot.seconds).toFixed(2)} s trimmed` : `, ${(slot.seconds - natural).toFixed(2)} s held`;
    console.log(`  ${shot.take} from ${from.toFixed(2)} s: ${natural.toFixed(2)} s of footage in ${slot.seconds} s${note}`);
    const total = slot.head + slot.seconds + slot.tail;
    const fit = filmed.width === cut.width && filmed.height === cut.height ? "null"
        : `scale=${cut.width}:${cut.height}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${cut.width}:${cut.height}:(ow-iw)/2:(oh-ih)/2:color=${BACKGROUND},setsar=1`;
    graph.push(`[out]trim=start=${from.toFixed(3)},setpts=PTS-STARTPTS,tpad=start_mode=clone:start_duration=${slot.head}:stop_mode=clone:stop_duration=${total},trim=duration=${total.toFixed(3)},${fit},format=rgb24[shot]`);
    let last = "shot";
    if (shot.caption) {
        const image = path.join(WORK, `${path.basename(out, ".mp4")}-caption.png`);
        const height = await captionImage(shot.caption.text, cut, image);
        const start = slot.head + (shot.caption.from ?? 0);
        const end = slot.head + (shot.caption.to ?? slot.seconds);
        const fadeIn = fades.in || shot.caption.from !== undefined ? `fade=t=in:st=${start.toFixed(3)}:d=${CAPTION_FADE}:alpha=1,` : "";
        const fadeOut = fades.out || shot.caption.to !== undefined ? `fade=t=out:st=${(end - CAPTION_FADE).toFixed(3)}:d=${CAPTION_FADE}:alpha=1,` : "";
        inputs.push("-framerate", String(FPS), "-loop", "1", "-t", total.toFixed(3), "-i", image);
        // The lower third, above the keys' cues at the bottom; or the top, clear of Plasma's OSD and the applet's popup.
        const y = Math.round(cut.height * (shot.caption.top ? 0.14 : 0.72) - height / 2);
        graph.push(`[${cues.length + 1}:v]format=rgba,${fadeIn}${fadeOut}null[cap]`,
            `[shot][cap]overlay=x=0:y=${y}:enable='between(t,${start.toFixed(3)},${end.toFixed(3)})'[captioned]`);
        last = "captioned";
    }
    graph.push(`[${last}]format=yuv420p[v]`);
    await ffmpeg([...inputs, "-filter_complex", graph.join(";"), "-map", "[v]", "-r", String(FPS), "-c:v", "libx264", "-crf", "14", "-preset", "fast", out]);
}

/**
 * The tile motif: a layout building up, as Tessellate builds one: each beat
 * the newest tile splits along its longer side, so tiles spiral in. Each
 * tile as [x, y, w, h, from, to] in s (to: when it splits, or Infinity).
 */
function tiles(width: number, height: number, splits: number, gap: number): [number, number, number, number, number, number][] {
    const out: [number, number, number, number, number, number][] = [];
    let active = [gap, gap, width - 2 * gap, height - 2 * gap] as [number, number, number, number];
    for (let i = 0; i < splits; i++) {
        const [x, y, w, h] = active;
        const at = i * BEAT;
        const [a, b]: [number, number, number, number][] = w >= h
            ? [[x, y, (w - gap) / 2, h], [x + (w + gap) / 2, y, (w - gap) / 2, h]]
            : [[x, y, w, (h - gap) / 2], [x, y + (h + gap) / 2, w, (h - gap) / 2]];
        out.push([...a!, at, Infinity]);
        active = b!;
        if (i === splits - 1) out.push([...b!, at, Infinity]);
    }
    return out;
}

/** A card as an intermediate MP4: the dark background, the tile motif, and its words. */
async function card(kind: "title" | "end", slot: Slot, cut: Cut, out: string): Promise<void> {
    const { width: w, height: h } = cut;
    const total = slot.head + slot.seconds + slot.tail;
    const u = h / 1080;
    const at = (s: number) => (slot.head + s).toFixed(3);
    // The end card's motif is there from the start; the title card's builds up on the beat.
    const motif = tiles(w, h, kind === "title" ? Math.min(7, slot.seconds / BEAT - 1) : 6, Math.round(28 * u)).map(([x, y, bw, bh, from]) => {
        const shown = kind === "title" ? from : 0;
        const box = `x=${Math.round(x)}:y=${Math.round(y)}:w=${Math.round(bw)}:h=${Math.round(bh)}`;
        return `drawbox=${box}:color=${ACCENT}@0.08:t=fill:enable='gte(t,${at(shown)})',drawbox=${box}:color=${ACCENT}@0.45:t=${Math.max(2, Math.round(3 * u))}:enable='gte(t,${at(shown)})'`;
    });
    const titleSize = Math.round((kind === "title" ? 150 : 120) * u * (w < h * 1.2 ? 0.9 : 1));
    // Measured as ink: "1.0" goes where it ends in the whole title, the space before it included.
    const [whole, version] = [await textWidth("Tessellate 1.0", BOLD, titleSize), await textWidth("1.0", BOLD, titleSize)];
    const nameX = Math.round((w - whole) / 2);
    const name = whole - version;
    const titleY = kind === "title" ? Math.round(h * 0.42 - titleSize / 2) : Math.round(h * 0.3 - titleSize / 2);
    const appear = (s: number, d = 0.3) => `alpha='clip((t-${at(s)})/${d},0,1)'`;
    const words = [
        `drawtext=fontfile=${BOLD}:${text("Tessellate")}:fontsize=${titleSize}:fontcolor=white:x=${nameX}:y=${titleY}:${appear(kind === "title" ? BEAT : 0)}`,
        `drawtext=fontfile=${BOLD}:${text("1.0")}:fontsize=${titleSize}:fontcolor=${ACCENT}:x=${nameX + name}:y=${titleY}:${appear(kind === "title" ? 2 * BEAT : 0)}`,
    ];
    const line = (s: string, size: number, y: number, colour: string, from: number, font = FONT) =>
        `drawtext=fontfile=${font}:${text(s)}:fontsize=${Math.round(size * u)}:fontcolor=${colour}:x=(w-tw)/2:y=${Math.round(y)}:${appear(from)}`;
    if (kind === "title") {
        words.push(line("Automatic tiling for KDE Plasma", 52, h * 0.42 + titleSize * 0.75, "0xeff0f1", 3 * BEAT));
    } else {
        const top = h * 0.3 + titleSize * 0.8;
        words.push(
            line("Plasma 6.7+  ·  Wayland  ·  GPL", 46, top, "0xeff0f1", BEAT),
            line("github.com/AndyEveritt/tessellate", 46, top + 90 * u, ACCENT, 2 * BEAT, BOLD),
            line("Free on the KDE Store", 46, top + 180 * u, "0xeff0f1", 3 * BEAT),
        );
    }
    // The words on a dark band, so the motif behind them doesn't get in their way.
    const band = kind === "title"
        ? `drawbox=x=0:y=${Math.round(h * 0.42 - titleSize * 0.9)}:w=${w}:h=${Math.round(titleSize * 2.6)}:color=${BACKGROUND}@0.75:t=fill`
        : `drawbox=x=0:y=${Math.round(h * 0.3 - titleSize * 0.9)}:w=${w}:h=${Math.round(titleSize * 1.7 + 300 * u)}:color=${BACKGROUND}@0.75:t=fill`;
    await ffmpeg(["-f", "lavfi", "-i", `color=c=${BACKGROUND}:s=${w}x${h}:r=${FPS}:d=${total.toFixed(3)}`, "-vf", [...motif, band, ...words, "format=yuv420p"].join(","),
        "-c:v", "libx264", "-crf", "14", "-preset", "fast", out]);
}

/** Every shot of the cut, then the cut: hard cuts on the bar, crossfades into and out of cards. */
async function edit(cut: Cut): Promise<string> {
    const dir = path.join(WORK, cut.file);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    const isCard = (s: Shot | undefined) => s !== undefined && "card" in s;
    const crossfade = (i: number) => isCard(cut.shots[i]) || isCard(cut.shots[i + 1]);
    const parts: { file: string; length: number }[] = [];
    const beats: string[] = [];
    let at = 0;
    for (const [i, shot] of cut.shots.entries()) {
        const slot: Slot = { seconds: shot.bars * BAR, head: i > 0 && crossfade(i - 1) ? XFADE / 2 : 0, tail: i < cut.shots.length - 1 && crossfade(i) ? XFADE / 2 : 0 };
        const file = path.join(dir, `${String(i).padStart(2, "0")}.mp4`);
        const label = "card" in shot ? `${shot.card} card` : shot.take;
        console.log(`${cut.file} ${i}: ${label}, ${shot.bars} bars`);
        if ("card" in shot) {
            await card(shot.card, slot, cut, file);
        } else {
            // A caption that goes on into the next shot, or comes on from the one before, doesn't fade at that cut.
            const caption = (s: Shot | undefined) => (s && "take" in s ? s.caption?.text : undefined);
            await footage(shot, slot, cut, {
                in: caption(cut.shots[i - 1]) !== shot.caption?.text, out: caption(cut.shots[i + 1]) !== shot.caption?.text,
            }, file);
        }
        beats.push(`${clock(at)}  bar ${String(at / BAR + 1).padStart(2)}  ${label} (${shot.bars} bars)${i > 0 ? (crossfade(i - 1) ? ", crossfade" : ", hard cut") : ""}`);
        parts.push({ file, length: slot.head + slot.seconds + slot.tail });
        at += shot.bars * BAR;
    }
    beats.push(`${clock(at)}  end`);
    // xfade wants both its inputs in the same time base, and concat's output is in microseconds: every link is in frames.
    const graph: string[] = parts.map((_, i) => `[${i}:v]fps=${FPS},settb=1/${FPS},setsar=1,format=yuv420p[v${i}]`);
    let current = "v0";
    let length = parts[0]!.length;
    for (let i = 1; i < parts.length; i++) {
        const next = `s${i}`;
        if (crossfade(i - 1)) {
            graph.push(`[${current}][v${i}]xfade=transition=fade:duration=${XFADE}:offset=${(length - XFADE).toFixed(3)},settb=1/${FPS}[${next}]`);
            length += parts[i]!.length - XFADE;
        } else {
            graph.push(`[${current}][v${i}]concat=n=2:v=1:a=0,settb=1/${FPS}[${next}]`);
            length += parts[i]!.length;
        }
        current = next;
    }
    const out = path.join(OUT_DIR, `${cut.file}.mp4`);
    await ffmpeg([...parts.flatMap((p) => ["-i", p.file]), "-filter_complex", graph.join(";"), "-map", `[${current}]`, "-an",
        "-c:v", "libx264", "-crf", "18", "-preset", "slow", "-profile:v", "high", "-pix_fmt", "yuv420p", "-r", String(FPS), "-movflags", "+faststart", out]);
    writeFileSync(path.join(OUT_DIR, `${cut.file}.beats.txt`), beats.join("\n") + "\n");
    // A frame a second, for looking over.
    const stills = path.join(OUT_DIR, "stills", cut.file);
    rmSync(stills, { recursive: true, force: true });
    mkdirSync(stills, { recursive: true });
    await ffmpeg(["-i", out, "-vf", "fps=1", path.join(stills, "%02d.png")]);
    console.log(`${out}: ${length.toFixed(2)} s`);
    return out;
}

/** s as m:ss.mmm. */
function clock(s: number): string {
    return `${Math.floor(s / 60)}:${(s % 60).toFixed(3).padStart(6, "0")}`;
}

/** README.md for the output folder: what is there, and the ffmpeg line that adds a music track to each video. */
function readme(cuts: Cut[]): string {
    const length = (c: Cut) => c.shots.reduce((sum, s) => sum + s.bars * BAR, 0);
    return [
        "# Tessellate 1.0 release video",
        "",
        "Made by `make promo` (`test/media/promo.ts`). Do not commit these files.",
        "",
        ...cuts.map((c) => `- \`${c.file}.mp4\`: ${c.width}x${c.height}, ${FPS} fps, ${length(c)} s, silent. Its cuts are listed in \`${c.file}.beats.txt\`.`),
        "- `beats.txt`: both videos' cuts.",
        "- `stills/`: one frame a second of each video.",
        "",
        "## Adding music",
        "",
        `The videos are cut on a 120 BPM grid: a beat is ${BEAT} s and a bar ${BAR} s, and every cut is on a bar. Pick a 120 BPM track whose first downbeat is at its very start (trim it first if not). This command adds it, ends with the video and fades the music out over the last 2 s:`,
        "",
        ...cuts.flatMap((c) => [
            "```sh",
            `ffmpeg -i ${c.file}.mp4 -i music.mp3 -map 0:v -map 1:a -c:v copy -c:a aac -b:a 192k -af "afade=t=out:st=${length(c) - 2}:d=2" -shortest -movflags +faststart ${c.file}-music.mp4`,
            "```",
            "",
        ]),
    ].join("\n");
}

async function main(): Promise<void> {
    const { values } = parseArgs({ options: { only: { type: "string" }, reuse: { type: "boolean", default: false } } });
    const only = values.only?.split(",").map((s) => s.trim()).filter(Boolean) ?? [];
    const unknown = only.filter((n) => !PROMO_SCENES.some((s) => s.name === n));
    if (unknown.length) throw new Error(`unknown scenes: ${unknown.join(", ")}; known: ${PROMO_SCENES.map((s) => s.name).join(", ")}`);
    const started = Date.now();
    if (!values.reuse) {
        for (const scene of PROMO_SCENES.filter((s) => only.length === 0 || only.includes(s.name))) await film(scene);
    }
    mkdirSync(OUT_DIR, { recursive: true });
    const cuts = [MAIN, TEASER];
    for (const cut of cuts) await edit(cut);
    const beats = cuts.map((c) => [`# ${c.file}.mp4`, readFileSync(path.join(OUT_DIR, `${c.file}.beats.txt`), "utf8")].join("\n"));
    writeFileSync(path.join(OUT_DIR, "beats.txt"), beats.join("\n"));
    writeFileSync(path.join(OUT_DIR, "README.md"), readme(cuts));
    console.log(`done in ${((Date.now() - started) / 1000).toFixed(0)} s`);
}

await main();

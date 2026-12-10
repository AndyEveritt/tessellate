// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// `make promo`: the release video. Films each scene of promo-scenes.ts in
// its own headless KWin, then cuts the footage on a 120 BPM grid (a beat
// is 0.5 s, a bar 2 s, and every shot is a whole number of bars) into two
// silent H.264 videos, with captions, the keys' cues and title cards:
//   tessellate-1.0.mp4         1920x1080, 66 s
//   tessellate-1.0-teaser.mp4  1080x1080, 22 s
// with beats.txt (each cut's time), README.md (how to add music) and
// stills/ (a frame a second, for checking), in test-artifacts/promo/.
// Each session films a chain of takes, each starting where the one before
// ended, and a new session opens through dark:
//   npm run media:promo -- [--only SCENE,...] [--reuse] [--music | --music-only]
// --only films just those scenes and reuses the others' last takes;
// --reuse films nothing and only cuts again; --music then adds the four
// music tracks of music.ts to both videos, in music/; --music-only does
// only that, with the videos as they are.

import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs, promisify } from "node:util";
import { REPO_ROOT } from "../harness/index.js";
import { ffmpeg, framesWithCues } from "./encode.js";
import { checkMusicTools, makeMusic, type MusicCut } from "./music.js";
import type { MusicPlan, Section } from "./music-score.js";
import { PROMO_SCENES, SNAP_MS, STACK_MS, take, type PromoScene } from "./promo-scenes.js";
import { Stage, WORK_DIR, type Take } from "./stage.js";
import { timelineWithCues } from "./timeline.js";

const execFileP = promisify(execFile);
const OUT_DIR = path.join(REPO_ROOT, "test-artifacts/promo");
const WORK = path.join(WORK_DIR, ".promo");
const FPS = 60;
/** One bar at 120 BPM, s. */
const BAR = 2;
const BEAT = BAR / 4;
/** A crossfade into or out of a card, s; every other cut is hard, unless it fades through dark. */
const XFADE = 0.2;
/** A fade through dark into a new session, s. */
const FADE_DARK = 0.6;
const CAPTION_FADE = 0.25;
const BACKGROUND = "0x1b1e20";
const ACCENT = "0x3daee9";
const FONT = "/usr/share/fonts/noto/NotoSans-Regular.ttf";
const BOLD = "/usr/share/fonts/noto/NotoSans-Bold.ttf";

/**
 * Words over a shot, from `from` to `to` s into it (default: all of it): in
 * the lower third, or where that would hide what the shot shows, at the top
 * or (a letterboxed shot) in the band below the picture.
 */
interface Caption {
    text: string; from?: number; to?: number; at?: "top" | "below";
    /** Over one half of the picture only (one of two screens), smaller, so the bezel between them stays clear. */
    half?: "left" | "right";
}

type Shot =
    | {
        take: string; bars: number;
        /** The section of the music it belongs to (music-score.ts). */
        music: Section;
        /** Where in the take's playback the shot starts, ms. */
        from?: number;
        caption?: Caption;
        /** The shot opens a new session: the cut into it fades through dark (FADE_DARK), as a break in the footage. */
        dark?: boolean;
        /** The take is two screens side by side, of equal width: a dark bezel this wide (device px) goes between them. */
        bezel?: number;
    }
    | { card: "title" | "end"; bars: number; music: Section };

interface Cut {
    file: string;
    width: number;
    height: number;
    /** Captions' type size, px. */
    captionSize: number;
    shots: Shot[];
}

/*
 * The main video: one session from the chaos to the applet, each shot
 * starting where the one before ended; then the two sessions with other
 * screens, each opening through dark.
 */
const MAIN: Cut = {
    file: "tessellate-1.0", width: 1920, height: 1080, captionSize: 64,
    shots: [
        { take: take("chaos"), bars: 2, music: "intro", caption: { text: "One key tiles every window", from: SNAP_MS / 1000 } },
        { card: "title", bars: 2, music: "A" },
        { take: take("arrange"), bars: 5, music: "A", caption: { text: "Arrange windows any way you like, no preset layouts" } },
        { take: take("mouse"), bars: 2, music: "A", caption: { text: "Drag windows and borders with the mouse" } },
        { take: take("stacks-select"), bars: 2, music: "B", caption: { text: "Select and move groups of windows" } },
        { take: take("stacks"), bars: 3, music: "B", caption: { text: "Stack windows as tabs" } },
        { take: take("monocle"), bars: 2, music: "B", caption: { text: "Focus on a single window", at: "top" } },
        { take: take("floating"), bars: 2, music: "C", caption: { text: "Float any window" } },
        { take: take("title-bars"), bars: 1, music: "C", caption: { text: "Hide title bars on tiled windows" } },
        { take: take("new-windows"), bars: 2, music: "C", caption: { text: "New windows tile automatically" } },
        { take: take("desktops"), bars: 1, music: "C", caption: { text: "Move windows between desktops" } },
        { take: take("applet"), bars: 2, music: "pre", caption: { text: "Panel applet with quick settings", at: "top" } },
        { take: take("screens"), bars: 3, music: "peak", dark: true, bezel: 60, caption: { text: "Move windows between screens", half: "left" } },
        { take: take("wide"), bars: 2, music: "peak", dark: true, caption: { text: "Limit window width for wide screens", at: "below" } },
        { card: "end", bars: 2, music: "end" },
    ],
};

/* The teaser: one square session, from the chaos to new windows on desktop 2. */
const TEASER: Cut = {
    file: "tessellate-1.0-teaser", width: 1080, height: 1080, captionSize: 72,
    shots: [
        { take: take("chaos-square"), bars: 2, music: "intro", caption: { text: "One key tiles\nevery window", from: SNAP_MS / 1000 } },
        { card: "title", bars: 1, music: "A" },
        { take: take("stacks-square"), bars: 1, music: "A", caption: { text: "Select a group\nof windows" } },
        { take: take("stacks-square"), bars: 2, music: "B", from: STACK_MS, caption: { text: "Stack windows\nas tabs" } },
        { take: take("monocle-square"), bars: 1, music: "pre", caption: { text: "Focus on\na single window", at: "top" } },
        { take: take("new-windows-square"), bars: 2, music: "peak", caption: { text: "New windows\ntile automatically" } },
        { card: "end", bars: 2, music: "end" },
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

/** Films the scene in a stage of its own; its takes are saved as test-artifacts/media/<take>/take.json. */
async function film(scene: PromoScene): Promise<void> {
    const t = Date.now();
    const stage = await Stage.start(scene.stage);
    try {
        await scene.run(stage);
    } finally {
        await stage.stop();
    }
    for (const filmed of stage.takes) writeFileSync(takeFile(filmed.name), JSON.stringify(filmed) + "\n");
    console.log(`${scene.name}: filmed in ${((Date.now() - t) / 1000).toFixed(0)} s`);
}

/** The caption as a transparent picture as wide as the video: bold white words over a dark translucent band, with a shadow. */
async function captionImage(caption: string, cut: Cut, out: string, size = cut.captionSize): Promise<number> {
    const lines = caption.split("\n").length;
    // drawtext's lines are as tall as the font's whole height, ascent and descent: they are drawn a quarter of the size closer together.
    const height = Math.round(size * (1.1 * lines + 1.6));
    const pad = Math.round(size * 0.45);
    await ffmpeg(["-f", "lavfi", "-i", `color=c=black@0.0:s=${cut.width}x${height}:d=1`, "-vf", [
        // The colour source has no alpha of its own: it is cleared here.
        "format=rgba,colorchannelmixer=aa=0",
        `drawtext=fontfile=${BOLD}:${text(caption)}:fontsize=${size}:fontcolor=white:text_align=center:line_spacing=${-Math.round(size * 0.25)}`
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
    // Two screens get a bezel between them before the cues go over the picture, which is then as much wider.
    const bezel = shot.bezel ?? 0;
    const width = filmed.width + bezel;
    const prepare = bezel === 0 ? undefined : (input: string, output: string) => [
        `[${input}]split[left][right]`,
        `[left]crop=iw/2:ih:0:0,pad=iw+${bezel}:ih:0:0:color=${BACKGROUND}[padded]`,
        `[right]crop=iw/2:ih:iw/2:0[second]`,
        `[padded][second]hstack[${output}]`,
    ];
    const { inputs, graph, seconds } = await framesWithCues(frames, shown, cues, width, filmed.height, { name: `promo-${path.basename(out, ".mp4")}`, scale: filmed.scale, fps: FPS, prepare });
    const from = (shot.from ?? 0) / 1000;
    const natural = seconds - from;
    const note = natural > slot.seconds + 0.05 ? `, ${(natural - slot.seconds).toFixed(2)} s trimmed` : `, ${(slot.seconds - natural).toFixed(2)} s held`;
    console.log(`  ${shot.take} from ${from.toFixed(2)} s: ${natural.toFixed(2)} s of footage in ${slot.seconds} s${note}`);
    const total = slot.head + slot.seconds + slot.tail;
    const fit = width === cut.width && filmed.height === cut.height ? "null"
        : `scale=${cut.width}:${cut.height}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${cut.width}:${cut.height}:(ow-iw)/2:(oh-ih)/2:color=${BACKGROUND},setsar=1`;
    graph.push(`[out]trim=start=${from.toFixed(3)},setpts=PTS-STARTPTS,tpad=start_mode=clone:start_duration=${slot.head}:stop_mode=clone:stop_duration=${total},trim=duration=${total.toFixed(3)},${fit},format=rgb24[shot]`);
    let last = "shot";
    if (shot.caption) {
        const image = path.join(WORK, `${path.basename(out, ".mp4")}-caption.png`);
        // A letterboxed picture's band below it, and the caption's size there: as big as fits.
        const band = Math.floor((cut.height - Math.round(filmed.height * Math.min(cut.width / width, cut.height / filmed.height))) / 2);
        const below = shot.caption.at === "below";
        const size = below ? Math.min(cut.captionSize, Math.floor((band - 8) / 2.7)) : shot.caption.half ? Math.round(cut.captionSize * 0.8) : cut.captionSize;
        const height = await captionImage(shot.caption.text, cut, image, size);
        // The caption picture is as wide as the video, its words centred: moved by a quarter of the width, they centre on one half.
        const x = shot.caption.half === "left" ? -cut.width / 4 : shot.caption.half === "right" ? cut.width / 4 : 0;
        const start = slot.head + (shot.caption.from ?? 0);
        const end = slot.head + (shot.caption.to ?? slot.seconds);
        const fadeIn = fades.in || shot.caption.from !== undefined ? `fade=t=in:st=${start.toFixed(3)}:d=${CAPTION_FADE}:alpha=1,` : "";
        const fadeOut = fades.out || shot.caption.to !== undefined ? `fade=t=out:st=${(end - CAPTION_FADE).toFixed(3)}:d=${CAPTION_FADE}:alpha=1,` : "";
        inputs.push("-framerate", String(FPS), "-loop", "1", "-t", total.toFixed(3), "-i", image);
        // The lower third, above the keys' cues at the bottom; the top, clear of Plasma's OSD and the applet's popup; or the band below the picture.
        const y = below ? cut.height - band + Math.round((band - height) / 2) : Math.round(cut.height * (shot.caption.at === "top" ? 0.14 : 0.72) - height / 2);
        graph.push(`[${cues.length + 1}:v]format=rgba,${fadeIn}${fadeOut}null[cap]`,
            `[shot][cap]overlay=x=${Math.round(x)}:y=${y}:enable='between(t,${start.toFixed(3)},${end.toFixed(3)})'[captioned]`);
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

/** Every shot of the cut, then the cut: hard cuts on the bar, crossfades into and out of cards, fades through dark into new sessions. */
async function edit(cut: Cut): Promise<string> {
    const dir = path.join(WORK, cut.file);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    const isCard = (s: Shot | undefined) => s !== undefined && "card" in s;
    /** The transition from shot i to the next: none (a hard cut), a crossfade around a card, or a fade through dark into a new session. */
    const transition = (i: number): { kind: "fade" | "fadeblack"; seconds: number } | null => {
        const next = cut.shots[i + 1];
        if (i < 0 || next === undefined) return null;
        if ("take" in next && next.dark) return { kind: "fadeblack", seconds: FADE_DARK };
        return isCard(cut.shots[i]) || isCard(next) ? { kind: "fade", seconds: XFADE } : null;
    };
    const parts: { file: string; length: number }[] = [];
    const beats: string[] = [];
    let at = 0;
    for (const [i, shot] of cut.shots.entries()) {
        const slot: Slot = { seconds: shot.bars * BAR, head: (transition(i - 1)?.seconds ?? 0) / 2, tail: (transition(i)?.seconds ?? 0) / 2 };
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
        const into = i === 0 ? "" : `, ${{ none: "hard cut", fade: "crossfade", fadeblack: "fade through dark" }[transition(i - 1)?.kind ?? "none"]}`;
        beats.push(`${clock(at)}  bar ${String(at / BAR + 1).padStart(2)}  ${label} (${shot.bars} bars)${into}`);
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
        const t = transition(i - 1);
        if (t) {
            graph.push(`[${current}][v${i}]xfade=transition=${t.kind}:duration=${t.seconds}:offset=${(length - t.seconds).toFixed(3)},settb=1/${FPS}[${next}]`);
            length += parts[i]!.length - t.seconds;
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

/**
 * Where the cut's music has to follow the picture: the snap is the first
 * frame that changes after the first shot's Meta+Y cue comes on.
 */
function musicPlan(cut: Cut): MusicPlan {
    const shots: MusicPlan["shots"] = [];
    const dark: number[] = [];
    let at = 0;
    let title = 0;
    let end = 0;
    for (const shot of cut.shots) {
        shots.push({ at, bars: shot.bars, section: shot.music });
        if ("card" in shot && shot.card === "title") title = at;
        if ("card" in shot && shot.card === "end") end = at;
        if ("take" in shot && shot.dark) dark.push(at);
        at += shot.bars * BAR;
    }
    const first = cut.shots[0]!;
    if (!("take" in first)) throw new Error(`${cut.file} doesn't open on footage`);
    const filmed = readTake(first.take);
    const { frames, cues } = timelineWithCues(filmed.segments, filmed.slowdown, 1000 / FPS);
    const cue = cues.find((c) => "keys" in c.cue && c.cue.keys === "Meta+Y");
    if (!cue) throw new Error(`no Meta+Y in ${first.take}`);
    let now = 0;
    let before: string | undefined;
    let snap: number | undefined;
    for (const f of frames) {
        if (now >= cue.start && before !== undefined && f.hash !== before) {
            snap = now;
            break;
        }
        before = f.hash;
        now += f.ms;
    }
    if (snap === undefined) throw new Error(`nothing moves after Meta+Y in ${first.take}`);
    // The video shows the change from its first frame at or after that time.
    return { seconds: at, snap: Math.ceil(((snap - (first.from ?? 0)) * FPS) / 1000 - 1e-6) / FPS, title, end, dark, shots };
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
        "- `music/`: made by `make promo MUSIC=1`, both videos with each of four music tracks composed to the cut; its README.md lists them.",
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

function musicCut(cut: Cut): MusicCut {
    return { file: cut.file, video: path.join(OUT_DIR, `${cut.file}.mp4`), plan: musicPlan(cut) };
}

async function main(): Promise<void> {
    const { values } = parseArgs({ options: {
        only: { type: "string" }, reuse: { type: "boolean", default: false },
        music: { type: "boolean", default: false }, "music-only": { type: "boolean", default: false },
    } });
    const only = values.only?.split(",").map((s) => s.trim()).filter(Boolean) ?? [];
    const unknown = only.filter((n) => !PROMO_SCENES.some((s) => s.name === n));
    if (unknown.length) throw new Error(`unknown scenes: ${unknown.join(", ")}; known: ${PROMO_SCENES.map((s) => s.name).join(", ")}`);
    const started = Date.now();
    const cuts = [MAIN, TEASER];
    // Checked first, so a missing tool fails before the filming rather than after it.
    if (values.music || values["music-only"]) await checkMusicTools();
    if (values["music-only"]) {
        await makeMusic(cuts.map(musicCut), OUT_DIR, WORK);
        console.log(`done in ${((Date.now() - started) / 1000).toFixed(0)} s`);
        return;
    }
    if (!values.reuse) {
        for (const scene of PROMO_SCENES.filter((s) => only.length === 0 || only.includes(s.name))) await film(scene);
    }
    mkdirSync(OUT_DIR, { recursive: true });
    for (const cut of cuts) await edit(cut);
    const beats = cuts.map((c) => [`# ${c.file}.mp4`, readFileSync(path.join(OUT_DIR, `${c.file}.beats.txt`), "utf8")].join("\n"));
    writeFileSync(path.join(OUT_DIR, "beats.txt"), beats.join("\n"));
    writeFileSync(path.join(OUT_DIR, "README.md"), readme(cuts));
    if (values.music) await makeMusic(cuts.map(musicCut), OUT_DIR, WORK);
    console.log(`done in ${((Date.now() - started) / 1000).toFixed(0)} s`);
}

await main();

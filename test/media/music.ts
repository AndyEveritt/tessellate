// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// `make promo MUSIC=1`: the release video's music. Each style of
// music-tracks.ts is composed to each cut (its MusicPlan), each part
// rendered to a stem with fluidsynth and the FluidR3 GM soundfont, the
// stems mixed with ffmpeg (levels, panning, EQ, the bus's filter sweep and
// dips, gentle compression), mastered to -14 LUFS integrated with true
// peaks below -1 dBTP, and muxed with the video (the picture copied, not
// encoded again), into test-artifacts/promo/music/.

import { execFile } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { ffmpeg } from "./encode.js";
import { midiFile, Song, type MusicPlan, type Part } from "./music-score.js";
import { STYLES, type Style } from "./music-tracks.js";

const execFileP = promisify(execFile);
const SOUNDFONT = "/usr/share/soundfonts/FluidR3_GM.sf2";
const RATE = 48000;
/** The master's integrated loudness, LUFS, and the most its true peak may reach, dBTP. */
const TARGET_LUFS = -14;
const MAX_TRUE_PEAK = -1;
const INSTALL = "sudo pacman -S fluidsynth soundfont-fluid";

export interface MusicCut {
    /** The video's name, e.g. tessellate-1.0. */
    file: string;
    /** The silent video. */
    video: string;
    plan: MusicPlan;
}

interface Loudness { lufs: number; truePeak: number; range: number; }

/** Fails with what to install where fluidsynth or the soundfont is missing (an image from before the music). */
export async function checkMusicTools(): Promise<void> {
    const missing: string[] = [];
    try {
        await execFileP("fluidsynth", ["--version"]);
    } catch {
        missing.push("fluidsynth");
    }
    if (!existsSync(SOUNDFONT)) missing.push(`the FluidR3 soundfont (${SOUNDFONT})`);
    if (missing.length) throw new Error(`The music needs ${missing.join(" and ")}: ${INSTALL} (the devcontainer's image has them).`);
}

/** Integrated loudness, true peak and loudness range of an audio file, from ffmpeg's EBU R128 meter. */
async function loudness(file: string): Promise<Loudness> {
    const { stderr } = await execFileP("ffmpeg", ["-hide_banner", "-nostats", "-i", file, "-af", "ebur128=peak=true", "-f", "null", "-"], { maxBuffer: 1 << 26 });
    const summary = stderr.slice(stderr.lastIndexOf("Summary:"));
    const number = (re: RegExp) => {
        const m = re.exec(summary);
        if (!m) throw new Error(`no ${String(re)} in ffmpeg's loudness summary of ${file}`);
        return Number(m[1]);
    };
    return { lufs: number(/I:\s+(-?[\d.]+) LUFS/), truePeak: number(/True peak:\s+Peak:\s+(-?[\d.]+|-inf) dBFS/), range: number(/LRA:\s+([\d.]+) LU/) };
}

/** One part rendered alone by fluidsynth, in 32-bit float so nothing clips before the mix. */
async function renderPart(part: Part, song: Song, style: Style, dir: string): Promise<string> {
    const mid = path.join(dir, `${part.name}.mid`);
    const wav = path.join(dir, `${part.name}.wav`);
    writeFileSync(mid, midiFile(part, song.total + 0.5));
    const room = style.room;
    await execFileP("fluidsynth", [
        "-ni", "-q", "-F", wav, "-r", String(RATE), "-g", "0.6",
        "-o", "audio.file.format=float",
        "-o", `synth.reverb.room-size=${room.size}`, "-o", `synth.reverb.level=${room.level}`,
        "-o", `synth.reverb.width=${room.width}`, "-o", `synth.reverb.damp=${room.damp}`,
        SOUNDFONT, mid,
    ], { maxBuffer: 1 << 24 });
    return wav;
}

/** The bus filter's cutoff as ffmpeg commands (asendcmd's file): a step every 40 ms, evenly in pitch between the song's points. */
function sweepCommands(song: Song): string {
    const lines: string[] = [];
    const points = song.sweep;
    for (let i = 0; i < points.length; i++) {
        const [t0, f0] = points[i]!;
        const next = points[i + 1];
        lines.push(`${t0.toFixed(3)} lowpass@sweep f ${f0.toFixed(0)};`);
        if (!next) continue;
        const [t1, f1] = next;
        for (let t = t0 + 0.04; t < t1 - 1e-6; t += 0.04) {
            lines.push(`${t.toFixed(3)} lowpass@sweep f ${(f0 * Math.pow(f1 / f0, (t - t0) / (t1 - t0))).toFixed(0)};`);
        }
    }
    return lines.join("\n") + "\n";
}

/** The bus level over time as an ffmpeg expression: down by each dip's depth in its last half second, back up at its end. */
function dipLevel(song: Song): string {
    if (song.dips.length === 0) return "1";
    return song.dips.map((d) => `(1-${d.depth}*min(clip((t-${d.from.toFixed(3)})/0.5,0,1),clip((${d.to.toFixed(3)}-t)/0.06,0,1)))`).join("*");
}

/** The song mixed from its stems and effects to a float WAV, before mastering. */
async function mix(song: Song, style: Style, dir: string): Promise<string> {
    const stems: string[] = [];
    // A few fluidsynth runs at a time.
    for (let i = 0; i < song.parts.length; i += 6) stems.push(...await Promise.all(song.parts.slice(i, i + 6).map((p) => renderPart(p, song, style, dir))));
    const seconds = song.plan.seconds.toFixed(3);
    const inputs: string[] = [];
    const graph: string[] = [];
    const fit = `aformat=sample_fmts=fltp:sample_rates=${RATE}:channel_layouts=stereo,apad,atrim=0:${seconds}`;
    song.parts.forEach((p, i) => {
        inputs.push("-i", stems[i]!);
        graph.push(`[${i}:a]${fit},volume=${p.options.gain ?? 0}dB${p.options.filter ? `,${p.options.filter}` : ""}[s${i}]`);
    });
    song.effects.forEach((e, j) => {
        const i = song.parts.length + j;
        inputs.push("-f", "lavfi", "-i", e.source);
        graph.push(`[${i}:a]${fit}${e.filter ? `,${e.filter}` : ""},volume=${e.gain}dB[s${i}]`);
    });
    const n = song.parts.length + song.effects.length;
    const commands = path.join(dir, "sweep.cmd");
    writeFileSync(commands, sweepCommands(song));
    graph.push(`${Array.from({ length: n }, (_, i) => `[s${i}]`).join("")}amix=inputs=${n}:normalize=0:duration=first[mix]`);
    graph.push(`[mix]asendcmd=f=${commands},lowpass@sweep=f=20000:p=2,volume='${dipLevel(song)}':eval=frame${style.bus ? `,${style.bus}` : ""}`
        + `,acompressor=threshold=0.125:ratio=2.5:attack=15:release=200:knee=4,atrim=0:${seconds}[bus]`);
    const out = path.join(dir, "premaster.wav");
    await ffmpeg([...inputs, "-filter_complex", graph.join(";"), "-map", "[bus]", "-c:a", "pcm_f32le", "-ar", String(RATE), out]);
    return out;
}

/** The mix brought to TARGET_LUFS, its peaks held under MAX_TRUE_PEAK by a limiter: gain and limit adjusted until it measures right. */
async function master(premaster: string, seconds: number, out: string): Promise<Loudness> {
    let gain = TARGET_LUFS - (await loudness(premaster)).lufs;
    let limit = -2;
    let measured: Loudness | undefined;
    for (let i = 0; i < 6; i++) {
        await ffmpeg(["-i", premaster, "-af",
            `volume=${gain.toFixed(2)}dB,alimiter=limit=${Math.pow(10, limit / 20).toFixed(4)}:level=0:attack=4:release=60,`
            + `afade=t=out:st=${(seconds - 0.2).toFixed(3)}:d=0.2,atrim=0:${seconds.toFixed(3)}`,
            "-ar", String(RATE), "-c:a", "pcm_s24le", out]);
        measured = await loudness(out);
        const ok = Math.abs(measured.lufs - TARGET_LUFS) <= 0.2 && measured.truePeak < MAX_TRUE_PEAK;
        if (ok) break;
        if (measured.truePeak >= MAX_TRUE_PEAK) limit -= 0.5;
        gain += TARGET_LUFS - measured.lufs;
    }
    return measured!;
}

/** A picture of the track for checking it: its waveform over its spectrogram, with the hit, the title card, the fades through dark and the end card marked. */
async function picture(wav: string, plan: MusicPlan, out: string): Promise<void> {
    const width = 1600;
    const x = (s: number) => Math.round((s / plan.seconds) * width);
    const marks = [[plan.snap, "red"], [plan.title, "yellow"], ...plan.dark.map((d) => [d, "cyan"] as const), [plan.end, "lime"]] as const;
    const boxes = marks.map(([s, colour]) => `drawbox=x=${x(s)}:y=0:w=2:h=ih:color=${colour}@0.9:t=fill`).join(",");
    await ffmpeg(["-i", wav, "-filter_complex",
        `[0:a]asplit[a][b];[a]showwavespic=s=${width}x300:colors=white[w];[b]showspectrumpic=s=${width}x400:legend=0:scale=log[sp];[w][sp]vstack,${boxes}[v]`,
        "-map", "[v]", "-frames:v", "1", out]);
}

/** Every style's track for every cut, alone and with its video, and README.md. */
export async function makeMusic(cuts: MusicCut[], outDir: string, workDir: string): Promise<void> {
    const dir = path.join(outDir, "music");
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    const rows: string[] = [];
    for (const style of STYLES) {
        for (const cut of cuts) {
            const teaser = cut.file.endsWith("-teaser");
            const work = path.join(workDir, "music", style.name, cut.file);
            rmSync(work, { recursive: true, force: true });
            mkdirSync(work, { recursive: true });
            const song = new Song(cut.plan, `${style.name}/${cut.file}`);
            style.compose(song);
            const premaster = await mix(song, style, work);
            const track = `${style.name}${teaser ? "-teaser" : ""}`;
            const wav = path.join(dir, `${track}.wav`);
            const level = await master(premaster, cut.plan.seconds, wav);
            await ffmpeg(["-i", wav, "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", path.join(dir, `${track}.m4a`)]);
            const video = path.join(dir, `${cut.file}-${style.name}.mp4`);
            await ffmpeg(["-i", cut.video, "-i", wav, "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", video]);
            await picture(wav, cut.plan, path.join(work, "check.png"));
            const figures = `${level.lufs.toFixed(1)} LUFS, true peak ${level.truePeak.toFixed(1)} dBTP, range ${level.range.toFixed(1)} LU`;
            console.log(`${path.basename(video)}: ${figures}`);
            rows.push(`| ${style.name} | \`${path.basename(video)}\` | \`${track}.wav\`, \`${track}.m4a\` | ${figures} |`);
        }
    }
    writeFileSync(path.join(dir, "README.md"), readme(cuts, rows));
}

function readme(cuts: MusicCut[], rows: string[]): string {
    const at = (c: MusicCut) => `\`${c.file}.mp4\`: the hit at ${c.plan.snap.toFixed(3)} s (Meta+Y's result), an accent on the title card at ${c.plan.title} s${c.plan.dark.length ? `, a breakdown before each fade through dark (${c.plan.dark.map((d) => `${d} s`).join(", ")})` : ""}, the final hit on the end card at ${c.plan.end} s and the last chord dying away by the end, ${c.plan.seconds} s.`;
    return [
        "# Tessellate 1.0 release video: music",
        "",
        "Four original 120 BPM tracks, each composed to the cut of both videos by `test/media/music-tracks.ts` and made by `make promo MUSIC=1` (or `npm run media:promo -- --music-only`, which leaves the videos as they are). Do not commit these files.",
        "",
        `It needs fluidsynth and the FluidR3 GM soundfont: \`${INSTALL}\`. The devcontainer's image has them.`,
        "",
        "| Style | Video | Track alone | Loudness |",
        "| --- | --- | --- | --- |",
        ...rows,
        "",
        ...STYLES.flatMap((s) => [`- **${s.name}**: ${s.about[0]} ${s.about[1]}`]),
        "",
        "Where the music follows the picture:",
        "",
        ...cuts.map((c) => `- ${at(c)}`),
        "",
    ].join("\n");
}

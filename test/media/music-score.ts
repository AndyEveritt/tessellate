// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The release video's music, as a score. A song is laid out on the cut it
// goes with (MusicPlan): each shot belongs to a section of the music, and
// the song's bars follow them, so the music changes where the picture does.
// A song is made of parts, one instrument each, with notes and controller
// changes in beats (120 BPM: a beat is 0.5 s, a bar 4 beats). Each part
// becomes a Standard MIDI File that music.ts renders with fluidsynth;
// effects made with ffmpeg (a noise riser, a sub boom, vinyl noise) and the
// bus's filter sweep are part of the song too.

/**
 * The sections of the music, in order: the cold open, the first groove, the
 * second with the hook, a contrasting one, the build into the key change,
 * the biggest section (in the new key) and the end card.
 */
export type Section = "intro" | "A" | "B" | "C" | "pre" | "peak" | "end";

/** Where the music has to follow the picture, in s from the start of the video. */
export interface MusicPlan {
    /** The video's length. */
    seconds: number;
    /** When Meta+Y's result starts to move: the hit. */
    snap: number;
    /** The title card's first frame. */
    title: number;
    /** The end card's first frame: the final hit. */
    end: number;
    /** Cuts that fade through dark. */
    dark: number[];
    /** Each shot: where it starts, how many bars it lasts, and its section of the music. */
    shots: { at: number; bars: number; section: Section }[];
}

export interface Note { at: number; len: number; key: number; vel: number; }
export interface Control { at: number; cc: number; value: number; }

export interface PartOptions {
    /** General MIDI program; for drums, the kit (FluidR3: 0 standard, 16 power, 24 electronic, 32 jazz, 48 orchestra). */
    program: number;
    /** On MIDI channel 10, the drum kits. */
    drums?: boolean;
    /** -1 (left) to 1 (right). */
    pan?: number;
    /** fluidsynth's reverb and chorus sends, 0 to 127. */
    reverb?: number;
    chorus?: number;
    /** The part's level in the mix, dB. */
    gain?: number;
    /** ffmpeg filters on the part's stem (EQ and such). */
    filter?: string;
    /** Random variation of each note: its time by up to `time` beats, its velocity by up to `vel`. */
    human?: { time: number; vel: number };
}

/** A sound made with an ffmpeg source rather than fluidsynth: `source` is a lavfi source of the song's length. */
export interface Effect { name: string; gain: number; source: string; filter?: string; }

/** A small seeded random generator (mulberry32), so a song comes out the same each time. */
export function random(seed: string): () => number {
    let state = 0;
    for (const c of seed) state = (Math.imul(state, 31) + c.charCodeAt(0)) | 0;
    return () => {
        state = (state + 0x6d2b79f5) | 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

export class Part {
    readonly notes: Note[] = [];
    readonly controls: Control[] = [];

    constructor(readonly name: string, readonly options: PartOptions, private readonly rand: () => number) {}

    /** A note at `at` beats, `len` beats long. */
    note(at: number, key: number, len: number, vel: number): this {
        const human = this.options.human;
        const shift = human ? (this.rand() * 2 - 1) * human.time : 0;
        const vary = human ? Math.round((this.rand() * 2 - 1) * human.vel) : 0;
        this.notes.push({ at: Math.max(0, at + shift), len, key, vel: Math.min(127, Math.max(1, Math.round(vel + vary))) });
        return this;
    }

    /** Several notes at once, each `strum` beats after the one below it. */
    chord(at: number, keys: number[], len: number, vel: number, strum = 0): this {
        keys.forEach((key, i) => this.note(at + i * strum, key, len - i * strum, vel));
        return this;
    }

    cc(at: number, cc: number, value: number): this {
        this.controls.push({ at, cc, value: Math.min(127, Math.max(0, Math.round(value))) });
        return this;
    }

    /** A controller moving from v0 to v1 between two times, a step each 16th. */
    ramp(from: number, to: number, cc: number, v0: number, v1: number): this {
        for (let t = from; t <= to + 1e-9; t += 0.25) this.cc(t, cc, v0 + ((v1 - v0) * (t - from)) / Math.max(to - from, 1e-9));
        return this;
    }
}

/** A chord's pitch classes (0 is C): all of them, the four at most a voicing holds, its root and its bass. */
export interface Chord { name: string; root: number; pcs: number[]; voice: number[]; bass: number; }

/** Each chord quality's intervals above the root. */
const QUALITIES: Record<string, number[]> = {
    "": [0, 4, 7], "m": [0, 3, 7], "5": [0, 7], "dim": [0, 3, 6], "sus2": [0, 2, 7], "sus4": [0, 5, 7],
    "6": [0, 4, 7, 9], "m6": [0, 3, 7, 9], "7": [0, 4, 7, 10], "m7": [0, 3, 7, 10], "maj7": [0, 4, 7, 11], "7sus4": [0, 5, 7, 10],
    "add9": [0, 4, 7, 14], "madd9": [0, 3, 7, 14], "9": [0, 4, 7, 10, 14], "m9": [0, 3, 7, 10, 14], "maj9": [0, 4, 7, 11, 14],
    "13": [0, 4, 10, 14, 21], "6/9": [0, 4, 7, 9, 14],
};
const LETTERS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

const pitchClass = (letter: string, accidental: string) => (LETTERS[letter]! + (accidental === "#" ? 1 : accidental === "b" ? -1 : 0) + 12) % 12;

/** A chord from its name: a root, a quality from QUALITIES, and a bass note after a slash ("Am7", "C/E", "F#7sus4"). */
export function chord(name: string): Chord {
    const m = /^([A-G])([#b]?)(.*?)(?:\/([A-G])([#b]?))?$/.exec(name);
    const intervals = m && QUALITIES[m[3]!];
    if (!m || !intervals) throw new Error(`unknown chord ${name}`);
    const root = pitchClass(m[1]!, m[2]!);
    // Five notes are too many for a voicing: leave out the fifth, then the root (the bass plays it).
    let voiced = intervals;
    while (voiced.length > 4) voiced = voiced.includes(7) ? voiced.filter((i) => i !== 7) : voiced.filter((i) => i !== 0);
    return { name, root, pcs: intervals.map((i) => (root + i) % 12), voice: voiced.map((i) => (root + i) % 12), bass: m[4] ? pitchClass(m[4], m[5]!) : root };
}

export function transpose(c: Chord, semitones: number): Chord {
    const up = (p: number) => (p + semitones + 120) % 12;
    return { name: `${c.name}+${semitones}`, root: up(c.root), pcs: c.pcs.map(up), voice: c.voice.map(up), bass: up(c.bass) };
}

/** The key with pitch class `pc` in the octave from `lo` up. */
export function inOctave(pc: number, lo: number): number {
    return lo + ((((pc - lo) % 12) + 12) % 12);
}

/** Every key from `lo` to `hi` that is one of the chord's notes, low to high. */
export function tonesIn(c: Chord, lo: number, hi: number): number[] {
    const out: number[] = [];
    for (let k = lo; k <= hi; k++) if (c.pcs.includes(k % 12)) out.push(k);
    return out;
}

/** The chord voiced in close position between `lo` and about `hi`, as near as it can be to `prev`, so each voice moves as little as it can. */
export function voiceLead(c: Chord, prev: number[] | undefined, lo = 55, hi = 76): number[] {
    const n = c.voice.length;
    const candidates: number[][] = [];
    for (let r = 0; r < n; r++) {
        const keys = [inOctave(c.voice[r]!, lo)];
        for (let k = 1; k < n; k++) keys.push(inOctave(c.voice[(r + k) % n]!, keys[k - 1]! + 1));
        if (n < 4) keys.push(keys[0]! + 12);
        if (keys.at(-1)! <= hi + 4) candidates.push(keys);
    }
    if (!prev) return candidates[0]!;
    const cost = (v: number[]) => v.reduce((sum, k, i) => sum + Math.abs(k - (prev[i] ?? prev.at(-1)!)), 0);
    return candidates.reduce((best, v) => (cost(v) < cost(best) ? v : best));
}

/** How the song's chords go, section by section. Each entry is a bar: one chord, or two ("F G") for its two halves. */
export interface Harmony {
    intro: string;
    A: string[];
    B: string[];
    C: string[];
    pre: string[];
    /** The peak is the B section's chords this many semitones higher: the key change. */
    lift: number;
    /** The second half of each section's last bar, and of the bar before a cut through dark: a chord that leads on rather than resolving. */
    turn: Record<"A" | "B" | "C" | "pre" | "peak", string>;
    /** The two halves of the bar before the end card. */
    build: [string, string];
    end: string;
}

export interface Bar {
    n: number;
    /** Its first beat. */
    at: number;
    section: Section;
    /** Which bar of its section it is, and of its chord progression. */
    inSection: number;
    idx: number;
    /** Which phrase of its section: a new phrase starts with each shot, and after 4 bars of the same shot. */
    phrase: number;
    phraseStart: boolean;
    /** The next bar starts a new phrase, or a new section. */
    phraseEnd: boolean;
    sectionStart: boolean;
    sectionEnd: boolean;
    /** The cut at its end fades through dark. */
    intoDark: boolean;
    /** The next bar is the end card's. */
    intoEnd: boolean;
    /** The chords of its two halves, and their voicings. */
    chords: [Chord, Chord];
    voicings: [number[], number[]];
}

export class Song {
    readonly parts: Part[] = [];
    readonly effects: Effect[] = [];
    /** The bus filter's cutoff, as [s, Hz] points; between two points it moves evenly in pitch. */
    readonly sweep: [number, number][] = [];
    /** In beats: the song's length, the hit, the title card, the end card, and the cuts through dark. */
    readonly total: number;
    readonly snap: number;
    readonly title: number;
    readonly end: number;
    readonly dark: number[];
    /** The first beat of the groove, after the hit. */
    readonly groove: number;
    /** Every bar, once arrange() has laid out the chords. */
    bars: Bar[] = [];

    constructor(readonly plan: MusicPlan, private readonly seed: string) {
        this.total = plan.seconds * 2;
        this.snap = plan.snap * 2;
        this.title = plan.title * 2;
        this.end = plan.end * 2;
        this.dark = plan.dark.map((s) => s * 2);
        this.groove = Math.ceil(this.snap + 0.05);
    }

    part(name: string, options: PartOptions): Part {
        const part = new Part(name, options, random(`${this.seed}/${name}`));
        this.parts.push(part);
        return part;
    }

    /** Lays the bars out on the plan's shots, with their chords. */
    arrange(h: Harmony): void {
        const count = Math.ceil(this.total / 4);
        const section: Section[] = Array.from({ length: count }, () => "end");
        const phraseStart: boolean[] = Array.from({ length: count }, () => false);
        for (const shot of this.plan.shots) {
            const first = Math.round(shot.at / 2);
            for (let k = 0; k < shot.bars && first + k < count; k++) {
                section[first + k] = shot.section;
                phraseStart[first + k] = k % 4 === 0;
            }
        }
        const lists: Record<"A" | "B" | "C" | "pre" | "peak", string[]> = { A: h.A, B: h.B, C: h.C, pre: h.pre, peak: h.B };
        const halves = (entry: string, lift: number): [Chord, Chord] => {
            const [a, b] = entry.split(" ").map((name) => transpose(chord(name), lift));
            return [a!, b ?? a!];
        };
        let prev: number[] | undefined;
        let inSection = 0;
        let phrase = 0;
        for (let n = 0; n < count; n++) {
            const sec = section[n]!;
            const sectionStart = n === 0 || section[n - 1] !== sec;
            inSection = sectionStart ? 0 : inSection + 1;
            phrase = sectionStart ? 0 : phraseStart[n] ? phrase + 1 : phrase;
            const sectionEnd = n === count - 1 || section[n + 1] !== sec;
            const intoDark = this.dark.includes((n + 1) * 4);
            const intoEnd = section[n + 1] === "end" && sec !== "end";
            const list = sec === "intro" || sec === "end" ? undefined : lists[sec];
            const idx = list ? inSection % list.length : 0;
            let chords: [Chord, Chord];
            if (sec === "intro") chords = halves(h.intro, 0);
            else if (sec === "end") chords = halves(h.end, 0);
            else if (intoEnd) chords = halves(h.build.join(" "), 0);
            else {
                const lift = sec === "peak" ? h.lift : 0;
                chords = halves(list![idx]!, lift);
                if (sectionEnd || intoDark) chords = [chords[0], chord(h.turn[sec])];
            }
            const v0 = voiceLead(chords[0], prev);
            const v1 = chords[1] === chords[0] ? v0 : voiceLead(chords[1], v0);
            prev = v1;
            this.bars.push({
                n, at: n * 4, section: sec, inSection, idx, phrase, phraseStart: sectionStart || phraseStart[n]!,
                phraseEnd: sectionEnd || phraseStart[n + 1] === true, sectionStart, sectionEnd, intoDark, intoEnd, chords, voicings: [v0, v1],
            });
        }
    }

    /** The bar that holds beat `t`. */
    bar(t: number): Bar {
        return this.bars[Math.max(0, Math.min(this.bars.length - 1, Math.floor(t / 4)))]!;
    }

    /** The chord at beat `t`, and its voicing. */
    harmony(t: number): { chord: Chord; voicing: number[] } {
        const b = this.bar(t);
        const half = t - b.at >= 2 - 1e-9 ? 1 : 0;
        return { chord: b.chords[half], voicing: b.voicings[half] };
    }

    /** The bus's filter: closed at `introHz` from the start, opening towards the hit and fully at it. */
    filterSweep(introHz: number): void {
        this.sweep.push([0, introHz], [this.plan.snap - 0.03, Math.min(introHz * 8, 4000)], [this.plan.snap, 20000]);
    }

    /**
     * Where a riser belongs, [from, to] s: the bar into each new section of
     * B or the peak, the bar before each cut through dark, and the two bars
     * before the end card.
     */
    lifts(): [number, number][] {
        const out: [number, number][] = [];
        for (const b of this.bars) {
            const next = this.bars[b.n + 1];
            if (b.intoEnd) out.push([(b.at - 4) / 2, (b.at + 4) / 2]);
            else if (b.intoDark || (b.sectionEnd && (next?.section === "B" || next?.section === "peak"))) out.push([b.at / 2, (b.at + 4) / 2]);
        }
        return out;
    }

    /** Pink noise rising to each [from, to] window's end, high-passed: the lift into a hit. */
    riser(windows: [number, number][], gain: number): void {
        const level = windows.map(([a, b]) => `if(between(t,${a.toFixed(3)},${b.toFixed(3)}),pow((t-${a.toFixed(3)})/${(b - a).toFixed(3)},2.5),0)`).join("+");
        this.effects.push({
            name: `riser${this.effects.length}`, gain,
            source: `anoisesrc=d=${this.plan.seconds}:c=pink:r=48000:a=0.6:s=7`,
            filter: `highpass=f=900,lowpass=f=9000,volume='${level}':eval=frame`,
        });
    }

    /** A low sine falling in pitch and dying away at each time (s): the weight under a hit. */
    boom(times: number[], gain: number): void {
        const one = (at: number) => {
            const u = `(t-${at.toFixed(3)})`;
            return `if(gte(t,${at.toFixed(3)}),sin(2*PI*(44*${u}+7.5*(1-exp(-8*${u}))))*exp(-2.2*${u}),0)`;
        };
        const sum = times.map(one).join("+");
        this.effects.push({ name: "boom", gain, source: `aevalsrc=exprs='${sum}|${sum}':s=48000:d=${this.plan.seconds}` });
    }

    /** Record crackle and hiss, steady under the whole song. */
    vinyl(gain: number): void {
        this.effects.push({ name: "crackle", gain, source: `anoisesrc=d=${this.plan.seconds}:c=velvet:density=0.0006:r=48000:a=0.9:s=3`, filter: "highpass=f=1200,lowpass=f=7000" });
        this.effects.push({ name: "hiss", gain: gain - 8, source: `anoisesrc=d=${this.plan.seconds}:c=pink:r=48000:a=0.3:s=5`, filter: "highpass=f=2500,lowpass=f=6000" });
    }
}

/** A variable-length quantity, as MIDI writes delta times. */
function vlq(n: number): number[] {
    const out = [n & 0x7f];
    for (let v = n >> 7; v > 0; v >>= 7) out.unshift((v & 0x7f) | 0x80);
    return out;
}

/** A part as a Standard MIDI File (format 0, 480 ticks a beat, 120 BPM), `beats` long. */
export function midiFile(part: Part, beats: number): Buffer {
    const PPQ = 480;
    const ch = part.options.drums ? 9 : 0;
    const tick = (b: number) => Math.max(0, Math.round(b * PPQ));
    // Each event with its tick and an order among events at the same tick: settings, note-offs, controls, note-ons.
    const events: { tick: number; order: number; bytes: number[] }[] = [];
    const pan = Math.round(64 + (part.options.pan ?? 0) * 63);
    events.push({ tick: 0, order: 0, bytes: [0xff, 0x51, 0x03, 0x07, 0xa1, 0x20] });
    events.push({ tick: 0, order: 0, bytes: [0xc0 | ch, part.options.program] });
    for (const [cc, v] of [[7, 110], [10, pan], [11, 127], [91, part.options.reverb ?? 0], [93, part.options.chorus ?? 0]] as const) {
        events.push({ tick: 0, order: 0, bytes: [0xb0 | ch, cc, v] });
    }
    for (const n of part.notes) {
        const on = tick(n.at);
        const off = Math.max(on + 1, tick(n.at + n.len));
        events.push({ tick: on, order: 3, bytes: [0x90 | ch, n.key, n.vel] });
        events.push({ tick: off, order: 1, bytes: [0x80 | ch, n.key, 0] });
    }
    for (const c of part.controls) events.push({ tick: tick(c.at), order: 2, bytes: [0xb0 | ch, c.cc, c.value] });
    events.sort((a, b) => a.tick - b.tick || a.order - b.order);
    const track: number[] = [];
    let last = 0;
    for (const e of events) {
        track.push(...vlq(e.tick - last), ...e.bytes);
        last = e.tick;
    }
    // The end of the track at the song's end, so the render lasts as long as the video and no tail is cut.
    track.push(...vlq(Math.max(0, tick(beats) - last)), 0xff, 0x2f, 0x00);
    const header = Buffer.from([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, PPQ >> 8, PPQ & 0xff]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(track.length);
    return Buffer.concat([header, Buffer.from("MTrk"), length, Buffer.from(track)]);
}

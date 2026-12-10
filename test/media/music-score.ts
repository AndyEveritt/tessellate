// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The release video's music, as a score: a song is laid out on the cut it
// goes with (MusicPlan: where the snap, the title card, the fades through
// dark and the end card are), and is made of parts, one instrument each,
// with notes and controller changes in beats (120 BPM: a beat is 0.5 s,
// a bar 4 beats). Each part becomes a Standard MIDI File that music.ts
// renders with fluidsynth; effects made with ffmpeg (a noise riser, a sub
// boom, vinyl noise) and the bus's filter sweep are part of the song too.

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
    /** Every cut, the first shot's start included. */
    cuts: number[];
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

/** A chord: its bass note, a voicing to hold, and the tones (low to high) arpeggios and melodies pick from. */
export interface Chord { bass: number; voicing: number[]; tones: number[]; }

export class Song {
    readonly parts: Part[] = [];
    readonly effects: Effect[] = [];
    /** The bus filter's cutoff, as [s, Hz] points; between two points it moves evenly in pitch. */
    readonly sweep: [number, number][] = [];
    /** Dips in the bus's level, [from, to] s, at most `depth` (0 to 1) down. */
    readonly dips: { from: number; to: number; depth: number }[] = [];
    /** In beats: the song's length, the hit, the title card, the end card, and the cuts through dark. */
    readonly total: number;
    readonly snap: number;
    readonly title: number;
    readonly end: number;
    readonly dark: number[];
    /** The first beat of the groove, after the hit. */
    readonly groove: number;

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

    /** The second of the two kinds of section the groove alternates between: every 8 bars from the title card on, 4 in a short video. */
    sectionB(bar: number): boolean {
        const length = this.plan.seconds > 40 ? 8 : 4;
        return bar >= this.title / 4 && Math.floor((bar - this.title / 4) / length) % 2 === 1;
    }

    /** The last two beats before a fade through dark: a breakdown. */
    inDip(t: number): boolean {
        return this.dark.some((d) => t >= d - 2 && t < d);
    }

    /** The two bars before the end card: the build. */
    inBuild(t: number): boolean {
        return t >= this.end - 8 && t < this.end;
    }

    /** The full groove plays: after the hit, before the end card, outside a breakdown. */
    grooving(t: number): boolean {
        return t >= this.groove && t < this.end && !this.inDip(t);
    }

    /** The bus's filter: closed at `introHz` from the start, opening towards the hit and fully at it; down to `dipHz` in each breakdown. */
    filterSweep(introHz: number, dipHz: number): void {
        this.sweep.push([0, introHz], [this.plan.snap - 0.03, Math.min(introHz * 8, 4000)], [this.plan.snap, 20000]);
        for (const d of this.plan.dark) this.sweep.push([d - 1, 20000], [d - 0.5, dipHz * 1.4], [d - 0.03, dipHz], [d, 20000]);
        this.sweep.sort((a, b) => a[0] - b[0]);
        for (const d of this.plan.dark) this.dips.push({ from: d - 1, to: d, depth: 0.3 });
    }

    /** Pink noise rising to each [from, to] window's end, high-passed: the lift into a hit. */
    riser(windows: [number, number][], gain: number): void {
        const level = windows.map(([a, b]) => `if(between(t,${a.toFixed(3)},${b.toFixed(3)}),pow((t-${a.toFixed(3)})/${(b - a).toFixed(3)},2.5),0)`).join("+");
        this.effects.push({
            name: "riser", gain,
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

/**
 * Which chord each bar plays: `intro` before the hit's bar, then `a` (or `b`
 * in the song's B sections) in turn from the hit's bar on, `build` over the
 * two bars before the end card, and `end` from it.
 */
export function progression(song: Song, h: { intro: Chord; a: Chord[]; b: Chord[]; build: [Chord, Chord]; end: Chord }): (bar: number) => Chord {
    const endBar = Math.round(song.end / 4);
    const first = Math.floor(song.snap / 4);
    return (bar) => {
        if (bar >= endBar) return h.end;
        if (bar >= endBar - 2) return h.build[bar - (endBar - 2)]!;
        if (bar < first) return h.intro;
        const list = song.sectionB(bar) ? h.b : h.a;
        return list[(bar - first) % list.length]!;
    };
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

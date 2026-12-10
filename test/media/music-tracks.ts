// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The four tracks of the release video's music, each written for any cut
// (music-score.ts's MusicPlan). Each one follows the shots' sections: a
// held-back intro while the windows open, a hit as Meta+Y tiles them, a
// first groove (A), a second with the hook (B), a lighter section in other
// chords (C), a build into a key change (pre), the biggest section with the
// hook at its strongest (peak), and a final chord on the end card that dies
// away as the video ends. Something changes at every shot, and at least
// every 4 bars: a layer, the drum pattern, the bass rhythm or the chords'
// rhythm. The beat goes on through the fades through dark, which build into
// the next shot on an unresolved chord. All four tracks are original.

import { inOctave, tonesIn, type Bar, type Part, type Song } from "./music-score.js";

export interface Style {
    name: string;
    /** Two lines: what it sounds like. */
    about: [string, string];
    /** fluidsynth's reverb room for every part. */
    room: { size: number; level: number; width: number; damp: number };
    /** Filters on the mix bus before the compressor, if any. */
    bus?: string;
    compose(song: Song): void;
}

/** Beats from `from` up to (not including) `to`, every `step`. */
function* beats(from: number, to: number, step = 1): Generator<number> {
    for (let t = from; t < to - 1e-9; t += step) yield t;
}

/** A hook: for each bar of the progression, its notes as [beat in the bar, length, degree], a degree being a chord tone counted up from the melody's lowest note. */
type Hook = [number, number, number][][];

interface Line { base: number; vel: number; below?: number; swing?: (t: number) => number; which?: number; shorten?: number; }

/**
 * The hook's bar for `b` (or bar `which` of it) on `part`: each note the
 * chord tone `degree` steps up from `base` in the chord at its time, or
 * `below` steps under it for a harmony; so the same hook fits any chords
 * and comes back in the new key by itself.
 */
function melody(s: Song, part: Part, b: Bar, hook: Hook, o: Line): void {
    for (const [at, len, degree] of hook[(o.which ?? b.idx) % hook.length]!) {
        const t = b.at + at;
        const tones = tonesIn(s.harmony(t).chord, o.base, o.base + 30);
        const key = tones[Math.max(0, Math.min(tones.length - 1, degree - (o.below ?? 0)))]!;
        part.note(o.swing ? o.swing(t) : t, key, len * (o.shorten ?? 0.95), o.vel + (at === 0 ? 6 : 0));
    }
}

/** Chord tones rising in 8ths over the bar from `base`: a run into what comes next. */
function run(s: Song, part: Part, b: Bar, base: number, vel: number): void {
    let i = 0;
    for (const t of beats(b.at, b.at + 4, 0.5)) {
        const tones = tonesIn(s.harmony(t).chord, base, base + 36);
        part.note(t, tones[Math.min(i++, tones.length - 1)]!, 0.45, vel + i * 3);
    }
}

/** The bar's chords held: one chord over the bar, or one per half. */
function hold(part: Part, b: Bar, vel: number, shift = 0, len = 3.95): void {
    if (b.chords[0] === b.chords[1]) part.chord(b.at, b.voicings[0].map((k) => k + shift), len, vel);
    else b.voicings.forEach((v, h) => part.chord(b.at + 2 * h, v.map((k) => k + shift), Math.min(len, 1.95), vel));
}

/** The bass note of the chord at `t`, in the octave from `lo`. */
const bassAt = (s: Song, t: number, lo: number) => inOctave(s.harmony(t).chord.bass, lo);

/** Velocity rising over a bar, for rolls: from v0 on its first beat to v1 on its last. */
const rising = (b: Bar, t: number, v0: number, v1: number) => v0 + ((v1 - v0) * (t - b.at)) / 4;

/** The bars where the band plays: from the title card's bar to the bar before the end card. */
const band = (s: Song) => s.bars.filter((b) => b.section !== "intro" && b.section !== "end");

const ARP = [0, 2, 4, 2, 1, 3, 5, 3, 0, 2, 4, 5, 4, 3, 2, 1];

const electronic: Style = {
    name: "electronic",
    about: [
        "Upbeat synth-pop house in A minor: four-on-the-floor kick, offbeat bass, a bright saw arpeggio, piano stabs and a square-lead hook answered by a saw lead.",
        "Half-time for monocle, a lighter jazzy section in C major with a glockenspiel counter-melody, then a pre-chorus that lifts the peak up a tone to B minor.",
    ],
    room: { size: 0.6, level: 0.7, width: 0.9, damp: 0.4 },
    compose(s) {
        s.arrange({
            intro: "Amadd9",
            A: ["Am7", "Fmaj7", "C", "G/B"],
            B: ["F", "G", "Am7/C", "Em7/G"],
            C: ["Dm9", "G9", "Cmaj9", "Am9"],
            pre: ["Fmaj7 G", "Em7"],
            lift: 2,
            turn: { A: "E7sus4", B: "E7sus4", C: "E7sus4", pre: "F#7sus4", peak: "F#7sus4" },
            build: ["G", "A"],
            end: "Bmadd9",
        });
        const hook: Hook = [
            [[0, 0.5, 2], [0.5, 0.5, 2], [1, 1, 3], [2.5, 0.5, 2], [3, 1, 1]],
            [[0, 0.5, 2], [0.5, 0.5, 2], [1, 1, 3], [2.5, 0.5, 4], [3, 1, 3]],
            [[0, 0.5, 4], [0.5, 0.5, 3], [1, 1, 2], [2.5, 0.5, 1], [3, 1, 2]],
            [[0, 1.5, 1], [1.5, 0.5, 2], [2, 2, 3]],
        ];
        const kit = 24;
        const kick = s.part("kick", { program: kit, drums: true, gain: -1, filter: "highpass=f=28,equalizer=f=58:t=q:w=1:g=2", human: { time: 0, vel: 3 } });
        const clap = s.part("clap", { program: kit, drums: true, gain: -7, reverb: 45, human: { time: 0.004, vel: 5 } });
        const snare = s.part("snare", { program: kit, drums: true, gain: -8, reverb: 40, filter: "highpass=f=180" });
        const hats = s.part("hats", { program: kit, drums: true, gain: -14, pan: 0.3, filter: "highpass=f=4000", human: { time: 0.008, vel: 8 } });
        const shaker = s.part("shaker", { program: kit, drums: true, gain: -17, pan: -0.35, filter: "highpass=f=3000", human: { time: 0.01, vel: 10 } });
        const crash = s.part("crash", { program: kit, drums: true, gain: -12, pan: -0.25, reverb: 50, filter: "highpass=f=2500" });
        const bass = s.part("bass", { program: 38, gain: -4, filter: "highpass=f=35,lowpass=f=2200" });
        const pad = s.part("pad", { program: 89, gain: -12, reverb: 80, chorus: 60, filter: "highpass=f=200,lowpass=f=9000" });
        const arp = s.part("arp", { program: 81, gain: -17, pan: 0.2, reverb: 60, chorus: 30, filter: "highpass=f=350,lowpass=f=6500", human: { time: 0, vel: 6 } });
        const keys = s.part("keys", { program: 0, gain: -9, pan: -0.2, reverb: 55, filter: "highpass=f=180", human: { time: 0.006, vel: 6 } });
        const lead = s.part("lead", { program: 80, gain: -12, pan: 0.05, reverb: 70, chorus: 50, filter: "highpass=f=300,lowpass=f=7000" });
        const answer = s.part("answer", { program: 81, gain: -14, pan: -0.15, reverb: 70, chorus: 40, filter: "highpass=f=300,lowpass=f=6500" });
        const glock = s.part("glockenspiel", { program: 9, gain: -15, pan: 0.3, reverb: 80, human: { time: 0.005, vel: 6 } });
        s.filterSweep(320);
        s.riser([[0.6, s.plan.snap], ...s.lifts()], -15);
        s.boom([s.plan.snap, s.plan.end, ...s.bars.filter((b) => b.section === "peak" && b.sectionStart).map((b) => b.at / 2)], -8);

        // The intro: the pad, filtered, and a pluck on each beat as the windows open, quickening into the hit.
        const am = s.bars[0]!;
        pad.chord(0, am.voicings[0], s.snap, 58);
        let i = 0;
        for (let t = 1; t < s.snap - 0.2; t += t < 4 ? 1 : 0.5) arp.note(t, am.voicings[0][i++ % 4]! + 12, 0.3, 54 + t * 7);
        crash.note(s.snap, 49, 2, 120);
        kick.note(s.snap, 36, 1, 127);
        bass.note(s.snap, bassAt(s, s.snap, 33), s.groove - s.snap, 112);
        keys.chord(s.snap, am.voicings[0].map((k) => k + 12), 1.6, 112);
        for (const t of beats(s.groove, s.title)) kick.note(t, 36, 0.5, 112);
        for (const t of beats(s.groove, s.title, 0.25)) snare.note(t, 38, 0.2, 60 + (t - s.groove) * 14);

        for (const b of band(s)) {
            const { section: sec, phrase: p, at: t0 } = b;
            const half = sec === "B" && p === 2;
            const light = sec === "C" && p < 2;
            const peak = sec === "peak";
            const roll = b.intoDark || b.intoEnd || (sec === "pre" && b.sectionEnd);
            if (b.phraseStart && !(sec === "C" && p === 0)) crash.note(t0, 49, 2, peak ? 124 : 112);
            if (sec === "C" && p === 0) crash.note(t0, 55, 2, 96);
            // Pad: the chords held, an octave up in the peak.
            hold(pad, b, sec === "C" ? 66 : 72, peak ? 12 : 0);
            if (peak) hold(pad, b, 60);
            // Kick: four on the floor; half-time for monocle; a broken beat while the C section is light; 8ths in the last bar of the build.
            for (const t of beats(t0, t0 + 4, sec === "pre" && b.sectionEnd ? 0.5 : 1)) {
                const beat = t - t0;
                if (half && beat !== 0 && beat !== 2.5) continue;
                if (light && beat !== 0 && beat !== 1.5 && beat !== 2.5) continue;
                kick.note(t, 36, 0.5, beat === 0 ? 122 : 108);
            }
            if (half) kick.note(t0 + 2.5, 36, 0.5, 104);
            if (light) for (const beat of [1.5, 2.5]) kick.note(t0 + beat, 36, 0.5, 100);
            // Clap on 2 and 4 (on 3 in half-time), not under the rolls' last beats.
            for (const beat of half ? [2] : light ? [3] : [1, 3]) if (!(roll && beat === 3)) clap.note(t0 + beat, 39, 0.5, 100);
            // Hats: offbeat 8ths, then 16ths from the second phrase, open hats in B and the peak; a shaker while C is light.
            const sixteenths = p > 0 || sec !== "A";
            for (const t of beats(t0, t0 + 4, light ? 0.5 : 0.25)) {
                const k = Math.round((t - t0) * 4) % 4;
                if (light) shaker.note(t, 70, 0.2, k === 2 ? 80 : 56);
                else if (sixteenths || k === 2) hats.note(t, 42, 0.2, [50, 30, 82, 30][k]!);
                if ((sec === "B" || peak) && k === 2 && !half) hats.note(t, 46, 0.45, 70);
            }
            if (sec === "C" && p >= 2) for (const t of beats(t0, t0 + 4, 0.25)) shaker.note(t, 70, 0.2, 48);
            // Rolls into the next section, a cut through dark or the end card, and a short fill at each other phrase's end.
            if (roll) {
                for (const t of beats(t0, t0 + 2, 0.5)) snare.note(t, 38, 0.25, rising(b, t, 54, 90));
                for (const t of beats(t0 + 2, t0 + 4, 0.25)) snare.note(t, 38, 0.2, rising(b, t, 80, 122));
            } else if (b.phraseEnd) for (const t of beats(t0 + 3, t0 + 4, 0.25)) snare.note(t, 38, 0.2, 70 + (t - t0 - 3) * 40);
            // Bass: offbeat 8ths; a syncopated line with octave jumps from the last phrase of A and in B; long notes in C; straight 8ths in the build; rolling in the peak.
            const syncopated = (sec === "A" && p >= 3) || (sec === "B" && !half);
            for (const t of beats(t0, t0 + 4, 0.25)) {
                const beat = t - t0;
                const low = bassAt(s, t, 33);
                if (sec === "C") {
                    if (beat === 0 || beat === 2.5) bass.note(t, low, beat === 0 ? 2.3 : 1.4, 100);
                } else if (sec === "pre") {
                    if (beat % 0.5 === 0) bass.note(t, low, 0.4, beat % 1 === 0 ? 108 : 92);
                } else if (half) {
                    if (beat === 0 || beat === 2.5) bass.note(t, low, 1.4, 108);
                } else if (syncopated) {
                    const at = [0, 0.75, 1.5, 2, 2.5, 3.25, 3.5].indexOf(beat);
                    if (at >= 0) bass.note(t, low + (at === 2 || at === 5 ? 12 : 0), 0.3, at === 0 ? 112 : 96);
                } else if (beat % 1 === 0.5 || (peak && beat % 1 === 0.75)) bass.note(t, low + (peak && beat % 1 === 0.75 ? 12 : 0), 0.4, 104);
            }
            // Arpeggio: through A, quieter under the hook in B's later phrases, up an octave in the peak; in C the piano arpeggiates instead.
            if (sec === "A" || (sec === "B" && p >= 1 && !half) || sec === "pre" || peak) {
                for (const t of beats(t0, t0 + 4, 0.25)) {
                    const v = s.harmony(t).voicing;
                    const k = Math.round((t - t0) * 4);
                    const tones = [...v, ...v.map((x) => x + 12)];
                    arp.note(t, tones[ARP[k % 16]! % tones.length]! + (peak || (sec === "pre" && b.sectionEnd) ? 12 : 0), 0.22, ([92, 62, 76, 62][k % 4]! - (sec === "B" ? 12 : 0)));
                }
            }
            if (sec === "C") for (const t of beats(t0, t0 + 4, 0.5)) {
                const v = s.harmony(t).voicing;
                keys.note(t, v[Math.round((t - t0) * 2) % v.length]! + 12, 0.45, 70 + (t % 1 === 0 ? 8 : 0));
            }
            // Piano stabs: from A's third phrase on the offbeats, in B on the chord changes, in the peak on every offbeat.
            if ((sec === "A" && p >= 2) || peak) for (const beat of [0.5, 1.5, 2.5, 3.5]) keys.chord(t0 + beat, s.harmony(t0 + beat).voicing.map((k) => k + 12), 0.3, peak ? 96 : 86);
            if (sec === "B" && !half) keys.chord(t0, b.voicings[0].map((k) => k + 12), 0.6, 92);
            // The hook: hinted on the glockenspiel in A's last phrase; stated in B, call on the square lead and answer on the saw; a counter-melody in C; in the peak an octave up, in two parts.
            if (sec === "A" && p >= 3) melody(s, glock, b, hook, { base: 81, vel: 80 });
            if (sec === "B") melody(s, b.idx < 2 ? lead : answer, b, hook, { base: b.idx < 2 ? 69 : 64, vel: half ? 88 : 96 });
            if (sec === "C" && p >= 1) melody(s, glock, b, hook, { base: 76, vel: 74, which: 2 + (b.inSection % 2) });
            if (peak && !b.intoEnd) {
                melody(s, lead, b, hook, { base: 81, vel: 104 });
                melody(s, answer, b, hook, { base: 69, vel: 92, below: 1 });
            }
            if (b.intoEnd || (sec === "pre" && b.sectionEnd)) run(s, lead, b, 69, 84);
        }

        // The end: one hit, and the chord left to die away.
        const e = s.end;
        const end = s.bar(e);
        crash.note(e, 49, 4, 122).note(e, 57, 4, 110);
        kick.note(e, 36, 1, 127);
        bass.note(e, bassAt(s, e, 33) + 12, 7, 112).ramp(e + 4, e + 7.4, 11, 127, 0);
        pad.chord(e, end.voicings[0], 7.6, 100).ramp(e + 3.5, e + 7.6, 11, 127, 0);
        keys.chord(e, [bassAt(s, e, 33) + 12, ...end.voicings[0], end.voicings[0][0]! + 12], 7.5, 106, 0.015);
        tonesIn(end.chords[0], 71, 90).reverse().forEach((k, n) => arp.note(e + n * 0.25, k, 0.5, 90 - n * 9));
    },
};

const lofi: Style = {
    name: "lofi",
    about: [
        "Chill lo-fi with a synthwave tint in D major: swung half-time drums, warm Rhodes ninth chords, a round bass and a lazy vibraphone hook answered by a flute.",
        "A stop-time bar for monocle, a lighter nylon-guitar section that drifts to F major, then a pre-chorus that lifts the peak up a tone to E major.",
    ],
    room: { size: 0.5, level: 0.6, width: 0.8, damp: 0.6 },
    bus: "lowpass=f=11000",
    compose(s) {
        s.arrange({
            intro: "Dmaj9",
            A: ["Gmaj9", "F#m7", "Em9", "A13"],
            B: ["Bm9", "Bm9/A", "Gmaj9", "A13"],
            C: ["Gm9", "C9", "Fmaj9", "Bbmaj7"],
            pre: ["Gmaj9", "Amaj7"],
            lift: 2,
            turn: { A: "A7sus4", B: "A7sus4", C: "A7sus4", pre: "B7sus4", peak: "B7sus4" },
            build: ["Amaj9", "B13"],
            end: "Emaj9",
        });
        // A lazy swing: offbeat 8ths and 16ths land late.
        const sw = (t: number) => {
            const f = ((t % 1) + 1) % 1;
            return t + (Math.abs(f - 0.5) < 1e-6 ? 0.07 : Math.abs(f - 0.25) < 1e-6 || Math.abs(f - 0.75) < 1e-6 ? 0.035 : 0);
        };
        const hook: Hook = [
            [[0.5, 0.5, 3], [1, 0.5, 2], [1.5, 1, 1], [3, 0.5, 2], [3.5, 0.5, 3]],
            [[0.5, 0.5, 3], [1, 0.5, 2], [1.5, 1.5, 4], [3.5, 0.5, 3]],
            [[0, 0.5, 4], [0.5, 0.5, 3], [1, 1, 2], [2.5, 0.5, 1], [3, 1, 2]],
            [[0.5, 1, 1], [1.5, 2, 0]],
        ];
        const kit = 32;
        const kick = s.part("kick", { program: kit, drums: true, gain: -2, filter: "highpass=f=30,lowpass=f=4000", human: { time: 0.012, vel: 6 } });
        const snare = s.part("snare", { program: kit, drums: true, gain: -7, reverb: 55, filter: "highpass=f=150,lowpass=f=7000", human: { time: 0.012, vel: 6 } });
        const hats = s.part("hats", { program: kit, drums: true, gain: -16, pan: 0.3, filter: "highpass=f=3000,lowpass=f=9000", human: { time: 0.015, vel: 10 } });
        const cymbal = s.part("cymbal", { program: kit, drums: true, gain: -17, pan: -0.3, reverb: 60, filter: "highpass=f=2500,lowpass=f=8000" });
        const rhodes = s.part("rhodes", { program: 4, gain: -5, reverb: 45, chorus: 70, filter: "highpass=f=90,lowpass=f=4500,vibrato=f=0.6:d=0.02", human: { time: 0.01, vel: 6 } });
        const bass = s.part("bass", { program: 33, gain: -5, filter: "highpass=f=35,lowpass=f=1400", human: { time: 0.01, vel: 5 } });
        const pad = s.part("pad", { program: 89, gain: -15, reverb: 70, chorus: 50, filter: "highpass=f=200,lowpass=f=3200" });
        const vibes = s.part("vibes", { program: 11, gain: -9, pan: -0.2, reverb: 70, chorus: 30, filter: "highpass=f=250,lowpass=f=6000", human: { time: 0.01, vel: 6 } });
        const flute = s.part("flute", { program: 73, gain: -14, pan: 0.25, reverb: 75, filter: "highpass=f=300,lowpass=f=6000", human: { time: 0.012, vel: 5 } });
        const guitar = s.part("guitar", { program: 24, gain: -9, pan: 0.3, reverb: 55, filter: "highpass=f=150,lowpass=f=6000", human: { time: 0.012, vel: 6 } });
        const synth = s.part("synth", { program: 90, gain: -19, pan: 0.35, reverb: 60, chorus: 60, filter: "highpass=f=300,lowpass=f=3500" });
        s.filterSweep(650);
        s.vinyl(-31);
        s.riser([[1, s.plan.snap], ...s.lifts()], -23);
        s.boom([s.plan.snap], -14);

        // The intro: the Rhodes picks out the chord a note a beat as the windows open, the pad swelling under it.
        const intro = s.bars[0]!.voicings[0];
        intro.forEach((k, n) => rhodes.note(n, k, s.snap - n, 52));
        pad.chord(0, intro, s.snap, 60).ramp(0, s.snap, 11, 50, 120);
        pad.cc(s.snap, 11, 127);
        kick.note(s.snap, 36, 1, 116);
        snare.note(s.snap, 38, 1, 90);
        cymbal.note(s.snap, 49, 4, 72);
        rhodes.chord(s.snap, s.harmony(8).voicing, s.title - s.snap, 84, 0.03);
        bass.note(s.snap, bassAt(s, 8, 36), s.title - s.snap, 96);
        for (const t of beats(s.groove, s.title, 0.5)) hats.note(sw(t), 42, 0.2, 44);

        for (const b of band(s)) {
            const { section: sec, phrase: p, at: t0 } = b;
            const stop = sec === "B" && p === 2 && b.phraseStart;
            const light = sec === "C" && p < 2;
            const peak = sec === "peak";
            const roll = b.intoDark || b.intoEnd || (sec === "pre" && b.sectionEnd);
            if (b.phraseStart) cymbal.note(t0, b.sectionStart ? 49 : 53, 3, b.sectionStart ? 74 : 62);
            // Keys: Rhodes chords on 1 and the "and" of 3 (in C the nylon guitar picks the chords instead), 8th pulses in the pre-chorus.
            if (stop) {
                for (const beat of [0, 1.5]) rhodes.chord(t0 + beat, s.harmony(t0 + beat).voicing, 0.4, 80, 0.02);
            } else if (light) {
                for (const t of beats(t0, t0 + 4, 0.5)) {
                    const v = s.harmony(t).voicing;
                    guitar.note(sw(t), [v[0]! - 12, v[2]!, v[1]!, v[3] ?? v[2]!][Math.round((t - t0) * 2) % 4]!, 0.9, t % 1 === 0 ? 74 : 62);
                }
            } else if (sec === "pre") {
                for (const t of beats(t0, t0 + 4, 0.5)) rhodes.chord(sw(t), s.harmony(t).voicing, 0.4, rising(b, t, 48, 72), 0.015);
            } else {
                rhodes.chord(t0, b.voicings[0], 1.7, peak ? 84 : 68, 0.025);
                rhodes.chord(sw(t0 + 2.5), b.voicings[1].slice(1), 1.3, peak ? 72 : 56, 0.02);
                if (peak) for (const t of beats(t0, t0 + 4, 0.5)) synth.note(sw(t), s.harmony(t).voicing[Math.round((t - t0) * 2) % 4]! + 12, 0.4, 70);
                if (sec === "C" || peak) guitar.chord(sw(t0 + 1.5), b.voicings[0].map((k) => k + 12), 0.4, 58, 0.02);
            }
            hold(pad, b, peak ? 62 : 50);
            // Drums: a swung boom-bap, a rimshot groove while C is light, a stop-time bar for monocle; 16th hats from B on.
            const play = !stop;
            if (play && !light) for (const [beat, vel] of [[0, 100], [1.75, 70], [2.5, 88]] as const) kick.note(sw(t0 + beat), 36, 0.5, vel);
            if (stop) kick.note(t0, 36, 0.5, 104).note(sw(t0 + 1.5), 36, 0.5, 92);
            if (light) kick.note(t0, 36, 0.5, 90);
            if (play && !roll) snare.note(t0 + 2, light ? 37 : 38, 0.5, light ? 80 : 96);
            if (play && !light && !roll) snare.note(sw(t0 + 3.75), 37, 0.25, 36);
            const step = sec === "A" && p < 1 ? 0.5 : 0.25;
            for (const t of beats(t0, t0 + 4, step)) if (!(stop && t >= t0 + 2)) hats.note(sw(t), light ? 44 : 42, 0.2, (t % 0.5 === 0 ? 52 : 34) + (peak ? 6 : 0));
            if (sec === "A" && p >= 2) snare.note(sw(t0 + 1.25), 37, 0.25, 34);
            if (roll) for (const t of beats(t0 + 2, t0 + 4, 0.25)) snare.note(sw(t), 38, 0.2, rising(b, t, 40, 100));
            else if (b.phraseEnd) for (const t of beats(t0 + 3.5, t0 + 4, 0.25)) snare.note(sw(t), 38, 0.2, 60);
            // Bass: on 1, a pickup and the fifth; walking up through B; long notes while C is light; 8ths in the pre-chorus.
            const low = (t: number) => bassAt(s, t, 36);
            if (stop) bass.note(t0, low(t0), 1.4, 96).note(sw(t0 + 1.5), low(t0), 0.4, 80);
            else if (light) bass.note(t0, low(t0), 1.9, 90).note(t0 + 2, low(t0 + 2) + 7, 1.9, 78);
            else if (sec === "pre") for (const t of beats(t0, t0 + 4, 0.5)) bass.note(sw(t), low(t), 0.4, t % 1 === 0 ? 84 : 70);
            else {
                bass.note(t0, low(t0), 1.4, 94);
                bass.note(t0 + 1.75, low(t0), 0.25, 58);
                bass.note(sw(t0 + 2.5), low(t0 + 2.5) + (b.chords[1] === b.chords[0] ? 7 : 0), 0.9, 82);
                const next = s.bars[b.n + 1];
                if (next && (sec === "B" || peak)) bass.note(sw(t0 + 3.5), inOctave(next.chords[0].bass, 36) - 1, 0.4, 70);
            }
            // The hook: hinted on the vibraphone in A's last phrase; in B the vibraphone calls and the flute answers; the synth answers as a counter-melody in C; in the peak vibraphone and flute together in octaves.
            if (sec === "A" && p >= 3) melody(s, vibes, b, hook, { base: 69, vel: 64, swing: sw });
            if (sec === "B" && !stop) melody(s, b.idx < 2 ? vibes : flute, b, hook, { base: b.idx < 2 ? 69 : 74, vel: 84, swing: sw });
            if (stop) melody(s, vibes, b, hook, { base: 69, vel: 84, swing: sw, which: 0 });
            if (sec === "C" && p >= 1) melody(s, synth, b, hook, { base: 62, vel: 60, swing: sw, which: 2 + (b.inSection % 2) });
            if (peak && !b.intoEnd) {
                melody(s, vibes, b, hook, { base: 69, vel: 92, swing: sw });
                melody(s, flute, b, hook, { base: 81, vel: 84, swing: sw });
            }
            if (b.intoEnd || (sec === "pre" && b.sectionEnd)) run(s, vibes, b, 69, 70);
        }

        // The end: the major ninth, slowly strummed, left to ring.
        const e = s.end;
        const end = s.bar(e);
        kick.note(e, 36, 1, 100);
        cymbal.note(e, 49, 6, 64);
        rhodes.chord(e, [...end.voicings[0], end.voicings[0][0]! + 12], 7.4, 78, 0.08);
        bass.note(e, bassAt(s, e, 36), 7, 94).ramp(e + 3, e + 7.2, 11, 127, 0);
        pad.chord(e, end.voicings[0], 7.6, 64).ramp(e + 2, e + 7.6, 11, 127, 0);
        vibes.note(e + 0.5, tonesIn(end.chords[0], 79, 90)[1]!, 6, 72);
    },
};

/** A figure for one bar of the rock track: [beat, length, what to play, velocity], what to play being a letter each part reads in its own way. */
type Figure = [number, number, string, number][];

const rock: Style = {
    name: "rock",
    about: [
        "Driving indie rock in E minor: a power-chord riff guitar with a moving top note on the left, a chord guitar with syncopated strums on the right, walking pick bass, a live-feel kit with fills, and a lead-guitar hook answered by the second guitar.",
        "Chords change every bar or half bar over a walking bass; half-time for monocle, a clean-guitar section in G major, then a chromatic climb into the peak a tone up in F sharp minor.",
    ],
    room: { size: 0.45, level: 0.5, width: 0.9, damp: 0.5 },
    compose(s) {
        s.arrange({
            intro: "E5",
            A: ["Em", "Em/D", "Cadd9", "G D/F#"],
            B: ["Cadd9", "Dsus4 D", "G D/F#", "Bm7"],
            C: ["G D/F#", "Em7", "Cadd9", "G/B D"],
            pre: ["A G/B", "Cadd9"],
            lift: 2,
            turn: { A: "Bsus4", B: "Dsus4", C: "Dsus4", pre: "C#sus4", peak: "C#sus4" },
            build: ["D", "E"],
            end: "F#m",
        });
        const hook: Hook = [
            [[0, 0.75, 2], [0.75, 0.75, 2], [1.5, 0.5, 3], [2, 1, 4], [3, 1, 3]],
            [[0, 0.75, 2], [0.75, 0.75, 2], [1.5, 0.5, 3], [2, 1, 5], [3, 1, 4]],
            [[0, 1, 4], [1, 0.5, 3], [1.5, 0.5, 2], [2, 2, 3]],
            [[0, 0.75, 2], [0.75, 0.75, 1], [1.5, 2.5, 0]],
        ];
        const kit = 16;
        const drums = s.part("drums", { program: kit, drums: true, gain: -2, reverb: 25, filter: "highpass=f=35", human: { time: 0.02, vel: 7 } });
        const cymbals = s.part("cymbals", { program: kit, drums: true, gain: -13, pan: 0.2, reverb: 30, filter: "highpass=f=3000", human: { time: 0.02, vel: 8 } });
        const riff = s.part("guitar-riff", { program: 30, pan: -0.75, gain: -8, reverb: 25, filter: "highpass=f=90,lowpass=f=6000,equalizer=f=400:t=q:w=1:g=-3", human: { time: 0.012, vel: 6 } });
        const chords = s.part("guitar-chords", { program: 29, pan: 0.75, gain: -9, reverb: 30, filter: "highpass=f=160,lowpass=f=6500,equalizer=f=400:t=q:w=1:g=-3", human: { time: 0.015, vel: 6 } });
        const clean = s.part("clean", { program: 27, pan: -0.3, gain: -8, reverb: 50, chorus: 40, filter: "highpass=f=150", human: { time: 0.01, vel: 6 } });
        const bass = s.part("bass", { program: 34, gain: -4, filter: "highpass=f=40,lowpass=f=3200", human: { time: 0.012, vel: 5 } });
        const lead = s.part("lead", { program: 30, pan: 0.1, gain: -11, reverb: 60, filter: "highpass=f=200,lowpass=f=6000", human: { time: 0.01, vel: 5 } });
        const answer = s.part("answer", { program: 29, pan: -0.2, gain: -12, reverb: 60, filter: "highpass=f=200,lowpass=f=6000", human: { time: 0.01, vel: 5 } });
        const organ = s.part("organ", { program: 16, gain: -12, reverb: 50, filter: "highpass=f=200,lowpass=f=5000" });
        s.filterSweep(260);
        s.riser(s.lifts(), -17);

        // The riff guitar's notes, from the chord's root in the octave from E2: P a power chord (root, fifth, octave), R the root alone (palm-muted when short),
        // O the octave, F the fifth, T the top note (the third, or the suspended note), S the ninth, E the open low E as a pedal, A the next bar's power chord, early.
        const root = (t: number) => inOctave(s.harmony(t).chord.root, 40);
        const top = (t: number) => {
            const c = s.harmony(t).chord;
            const i = [3, 4, 5, 2].find((n) => c.pcs.includes((c.root + n) % 12));
            return root(t) + 12 + (i ?? 0);
        };
        const riffKeys = (kind: string, t: number): number[] => {
            const r = root(t);
            return ({ P: [r, r + 7, r + 12], R: [r], O: [r + 12], F: [r + 7], T: [top(t)], S: [r + 14], E: [40] } as Record<string, number[]>)[kind]!;
        };
        // The chord guitar's: C the chord at the time, N the next bar's chord, early, a0 to a3 one note of the chord.
        const chordKeys = (kind: string, t: number): number[] => {
            const v = s.harmony(t).voicing;
            return kind === "C" ? v : [v[Number(kind.slice(1)) % v.length]!];
        };
        // The bass's: r the bass note, o its octave, f the chord's note a fifth (or the nearest to it) above the bass,
        // a a note leading into the next bar's bass note, in its nearest octave, a half step away.
        const bassKeys = (kind: string, t: number, b: Bar): number[] => {
            const r = bassAt(s, t, 28);
            if (kind === "o") return [r + 12];
            if (kind === "f") return [r + [7, 8, 9, 5, 4, 3].find((i) => s.harmony(t).chord.pcs.includes((r + i) % 12))!];
            if (kind !== "a") return [r];
            const next = s.bars[b.n + 1];
            if (!next || next.section === "end") return [r];
            const low = inOctave(next.chords[0].bass, 28);
            const n = Math.abs(low + 12 - r) < Math.abs(low - r) ? low + 12 : low;
            return [n === r ? n + 2 : n > r ? (n - 1 >= 28 ? n - 1 : n + 1) : n + 1];
        };
        // A bar whose first beat a guitar played early (on the "and" of 4 before it, held over the bar line) doesn't strike it again.
        const tied = new Set<string>();
        /**
         * One bar of a figure on a part. A note held over the chord change in
         * the bar's middle is struck again on the new chord. An early chord
         * (A, N) only goes into a bar in the same phrase; otherwise it is the
         * bar's own chord, short.
         */
        const play = (part: Part, b: Bar, figure: Figure, keys: (kind: string, t: number) => number[], boost = 0, strum = 0) => {
            const change = b.chords[0] !== b.chords[1];
            for (const [beat, len, kind, vel] of figure) {
                const t = b.at + beat;
                if (beat === 0 && tied.has(`${part.name}:${b.n}`)) continue;
                const v = vel + boost;
                if (kind === "A" || kind === "N") {
                    if (b.phraseEnd) part.chord(t, keys(kind === "A" ? "P" : "C", t), 0.45, v, strum);
                    else {
                        part.chord(t, keys(kind === "A" ? "P" : "C", b.at + 4), len, v, strum);
                        tied.add(`${part.name}:${b.n + 1}`);
                    }
                    continue;
                }
                if (change && beat < 2 && beat + len > 2) {
                    part.chord(t, keys(kind, t), 2 - beat, v, strum);
                    part.chord(b.at + 2, keys(kind, b.at + 2), beat + len - 2, v - 6, strum);
                } else part.chord(t, keys(kind, t), len, v, strum);
            }
        };

        // The riff guitar's figures.
        const RIFF: Record<string, Figure> = {
            // Palm-muted 8ths on the root, power chords accented 3-3-2.
            chug: [[0, 0.45, "P", 112], [0.5, 0.2, "R", 70], [1, 0.2, "R", 74], [1.5, 0.45, "P", 110], [2, 0.2, "R", 70], [2.5, 0.2, "R", 74], [3, 0.45, "P", 112], [3.5, 0.2, "R", 76]],
            // A power chord ringing, the top note stepping third, ninth, a muted root, a syncopated chord on the "and" of 3, the octave, and the next chord early.
            move: [[0, 1, "P", 114], [1, 0.5, "T", 96], [1.5, 0.5, "S", 92], [2, 0.25, "R", 76], [2.5, 0.75, "P", 110], [3.25, 0.25, "O", 88], [3.5, 1, "A", 108]],
            // Two dotted-8th power chords, then single notes: third, octave, ninth, third, fifth.
            climb: [[0, 0.75, "P", 112], [0.75, 0.75, "P", 104], [1.5, 0.5, "T", 94], [2, 0.5, "O", 96], [2.5, 0.5, "S", 90], [3, 0.5, "T", 92], [3.5, 0.5, "F", 88]],
            // The open low E as a pedal under the moving top notes.
            pedal: [[0, 1, "P", 112], [1, 0.25, "E", 80], [1.5, 0.5, "T", 96], [2, 0.25, "E", 80], [2.5, 0.5, "S", 94], [3, 0.25, "E", 80], [3.5, 0.5, "O", 96]],
            // Power chords left to ring, 3-3-2 in 8ths.
            ring332: [[0, 1.5, "P", 112], [1.5, 1.5, "P", 106], [3, 1, "P", 108]],
            // A power chord held over the bar.
            whole: [[0, 3.9, "P", 110]],
            // Power chords 3-3-2 in 16ths, twice a bar.
            drive: [[0, 0.6, "P", 114], [0.75, 0.6, "P", 104], [1.5, 0.4, "P", 108], [2, 0.6, "P", 112], [2.75, 0.6, "P", 104], [3.5, 0.4, "P", 110]],
            // Straight 8ths, for the bar into the end card only.
            eighths: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5].map((beat) => [beat, 0.45, "P", 96 + beat * 8] as [number, number, string, number]),
        };
        // The chord guitar's, higher up and in another rhythm.
        const CHORDS: Record<string, Figure> = {
            ring: [[0, 3.9, "C", 96]],
            halves: [[0, 1.9, "C", 98], [2, 1.9, "C", 92]],
            s332: [[0, 0.6, "C", 104], [1.5, 0.6, "C", 98], [3, 0.4, "C", 100]],
            offbeat: [[0.5, 0.25, "C", 88], [1.5, 0.3, "C", 100], [2.5, 0.25, "C", 88], [3.5, 0.3, "C", 100]],
            push: [[0, 0.9, "C", 104], [1.5, 0.4, "C", 94], [2.5, 1, "C", 100], [3.5, 1, "N", 104]],
            arp: [[0, 0.9, "a0", 86], [0.5, 0.9, "a1", 76], [1, 0.9, "a2", 80], [1.5, 0.9, "a3", 76], [2, 0.9, "a0", 84], [2.5, 0.9, "a2", 76], [3, 0.9, "a1", 80], [3.5, 0.9, "a3", 76]],
        };
        // The clean guitar's picked pattern while C is light, notes left to ring.
        const PICKED: Figure = [[0, 1.2, "a0", 86], [0.75, 1, "a2", 74], [1.5, 1, "a1", 78], [2, 1.2, "a3", 80], [2.75, 1, "a2", 72], [3.5, 0.75, "a1", 76]];
        const BASS: Record<string, Figure> = {
            b332: [[0, 1.4, "r", 108], [1.5, 1.4, "r", 100], [3, 0.45, "r", 104], [3.5, 0.45, "a", 96]],
            walk: [[0, 0.45, "r", 108], [0.5, 0.2, "r", 84], [1, 0.45, "f", 96], [1.5, 0.45, "o", 100], [2, 0.45, "r", 106], [2.5, 0.45, "r", 90], [3, 0.45, "f", 96], [3.5, 0.45, "a", 98]],
            octaves: [[0, 0.45, "r", 108], [0.5, 0.45, "o", 96], [1, 0.45, "r", 104], [1.5, 0.45, "o", 96], [2, 0.45, "r", 106], [2.5, 0.45, "o", 96], [3, 0.45, "r", 104], [3.5, 0.2, "o", 92], [3.75, 0.2, "a", 96]],
            drive: [[0, 0.6, "r", 110], [0.75, 0.6, "r", 100], [1.5, 0.4, "o", 104], [2, 0.6, "r", 108], [2.75, 0.6, "r", 100], [3.5, 0.4, "a", 104]],
            long: [[0, 1.4, "r", 100], [1.5, 0.45, "f", 86], [2, 1.4, "r", 96], [3.5, 0.45, "a", 88]],
            half: [[0, 1.9, "r", 106], [2, 1.4, "r", 100], [3.5, 0.45, "a", 96]],
            eighths: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5].map((beat) => [beat, 0.45, "r", 100 + beat * 6] as [number, number, string, number]),
        };
        /** Which figures the riff guitar, the chord guitar and the bass play in a bar (null: that guitar rests). */
        const figures = (b: Bar): [string | null, string | null, string] => {
            const p = b.phrase;
            switch (b.section) {
                case "A": {
                    const a: [string, string, string][] = [["chug", "ring", "b332"], ["move", "s332", "walk"], ["climb", "offbeat", "octaves"], ["pedal", "push", "walk"]];
                    return a[Math.min(p, 3)]!;
                }
                case "B": return p === 2 ? ["whole", "arp", "half"] : p === 0 ? ["ring332", "offbeat", "drive"] : ["move", "halves", "drive"];
                case "C": return p < 2 ? [null, null, "long"] : p === 2 ? ["climb", "s332", "walk"] : ["chug", "push", "walk"];
                case "pre": return ["drive", "halves", "octaves"];
                default:
                    if (b.intoEnd) return ["eighths", "halves", "eighths"];
                    if (b.intoDark) return ["ring332", "ring", "drive"];
                    return p === 0 ? ["move", "push", "octaves"] : ["climb", "offbeat", "walk"];
            }
        };

        // The intro: a palm-muted guitar alone, louder each 8th, hats coming in, and a snare pickup into the hit.
        for (const t of beats(0, s.snap - 0.2, 0.5)) riff.chord(t, [40, 47], 0.3, 40 + (t / s.snap) * 55);
        for (const t of beats(2, s.snap - 0.2, 0.5)) cymbals.note(t, 42, 0.2, 50 + (t % 1 === 0 ? 14 : 0));
        for (const t of beats(3, s.snap - 0.2, 0.5)) drums.note(t, 38, 0.2, 50 + (t - 3) * 22);
        // The hit: both guitars, the chord guitar left ringing into the title card while the riff guitar chugs and the bass leads in.
        cymbals.note(s.snap, 49, 4, 127);
        drums.note(s.snap, 36, 1, 127).note(s.snap, 38, 1, 112);
        riff.chord(s.snap, [40, 47, 52], s.groove - s.snap, 116);
        chords.chord(s.snap, [52, 55, 59, 64], s.title - s.snap, 110, 0.012);
        bass.note(s.snap, 28, s.groove - s.snap, 110);
        for (const t of beats(s.groove, s.title, 0.5)) riff.chord(t, t % 1.5 === 0 ? [40, 47, 52] : [40], t % 1.5 === 0 ? 0.45 : 0.2, t % 1.5 === 0 ? 108 : 74);
        for (const [t, key] of [[s.groove, 28], [s.groove + 1, 35], [s.title - 0.5, 38]] as const) if (t < s.title) bass.note(t, key, 0.45, 100);
        for (const t of beats(s.title - 1, s.title, 0.25)) drums.note(t, 38, 0.2, 80 + (t - s.title + 1) * 30);

        for (const b of band(s)) {
            const { section: sec, phrase: p, at: t0 } = b;
            const half = sec === "B" && p === 2;
            const light = sec === "C" && p < 2;
            const peak = sec === "peak";
            const roll = b.intoDark || b.intoEnd || (sec === "pre" && b.sectionEnd);
            if (b.phraseStart && !light) cymbals.note(t0, 49, 3, peak ? 124 : 116);
            if (light && b.phraseStart) cymbals.note(t0, 55, 2, 90);
            // The guitars and bass, each with its own figure; the clean guitar picks while C is light, and strums quietly over the band in the rest of C.
            const [r, c, lo] = figures(b);
            const boost = peak ? 12 : sec === "pre" ? -8 + b.inSection * 6 : 0;
            if (r) play(riff, b, RIFF[r]!, riffKeys, boost);
            if (c) play(chords, b, CHORDS[c]!, chordKeys, boost, 0.012);
            play(bass, b, BASS[lo]!, (kind, t) => bassKeys(kind, t, b));
            if (light) play(clean, b, PICKED, chordKeys);
            if (sec === "C" && !light) play(clean, b, CHORDS.offbeat!, (kind, t) => chordKeys(kind, t).map((k) => k + 12), -24, 0.01);
            if (peak) hold(organ, b, 72);
            // Drums: kick on 1 and 3, snare on 2 and 4, hats then ride; a kick on the "and" of 3 from the second phrase; half-time for monocle; side stick and floor tom while C is light.
            for (const t of beats(t0, t0 + 4)) {
                const beat = t - t0;
                if (roll && beat >= 2) continue;
                if (light) {
                    if (beat === 0 || beat === 2) drums.note(t, 36, 0.5, 100);
                    if (beat === 1 || beat === 3) drums.note(t, 37, 0.3, 92);
                    drums.note(t + 0.5, 43, 0.3, 76);
                    continue;
                }
                if (half) {
                    if (beat === 0) drums.note(t, 36, 0.5, 118);
                    if (beat === 2) drums.note(t, 38, 0.5, 116);
                    cymbals.note(t, 51, 0.5, 90);
                    continue;
                }
                if (beat === 0 || beat === 2 || (sec === "pre" && beat % 1 === 0)) drums.note(t, 36, 0.5, 118);
                if (beat === 2 && (p > 0 || sec !== "A")) drums.note(t + 0.5, 36, 0.4, 100);
                if (sec === "B" && beat === 3) drums.note(t + 0.5, 36, 0.4, 96);
                if (beat === 1 || beat === 3) drums.note(t, 38, 0.5, 112);
                const ride = (sec === "A" && p >= 2) || sec === "B" || peak;
                for (const h of [0, 0.5]) cymbals.note(t + h, ride ? 51 : 42, 0.3, (ride ? 96 : 88) - (h ? 24 : 0));
            }
            // Rolls into each new section, cut through dark and the end card; tom fills at other phrases' ends.
            if (roll) {
                for (const t of beats(t0 + 2, t0 + 3.5, 0.25)) drums.note(t, 38, 0.2, rising(b, t, 80, 120));
                for (const [k, tom] of [48, 45].entries()) drums.note(t0 + 3.5 + k * 0.25, tom, 0.25, 116);
            } else if (b.phraseEnd && !light) for (const [k, tom] of [48, 47, 45, 43].entries()) drums.note(t0 + 3 + k * 0.25, tom, 0.25, 100 + k * 5);
            // The hook: the lead guitar calls and the second guitar answers in B; in C the clean guitar plays the answer high as a counter-melody; in the peak both guitars play it in harmony, the lead an octave up.
            if (sec === "A" && p >= 3) melody(s, answer, b, hook, { base: 64, vel: 86, which: b.inSection % 2 });
            if (sec === "B") melody(s, b.idx < 2 ? lead : answer, b, hook, { base: b.idx < 2 ? 64 : 59, vel: 100 });
            if (sec === "C" && p >= 1) melody(s, clean, b, hook, { base: 72, vel: 80, which: 2 + (b.inSection % 2) });
            if (peak && !b.intoEnd) {
                melody(s, lead, b, hook, { base: 76, vel: 108 });
                melody(s, answer, b, hook, { base: 64, vel: 100, below: -1 });
            }
            if (b.intoEnd || (sec === "pre" && b.sectionEnd)) run(s, lead, b, 64, 92);
        }

        // The end: the big chord, everything hit together, then let ring.
        const e = s.end;
        const end = s.bar(e);
        cymbals.note(e, 49, 6, 127).note(e, 57, 6, 120);
        drums.note(e, 36, 1, 127).note(e, 38, 1, 120);
        riff.chord(e, [42, 49, 54, 57], 7.5, 120).ramp(e + 3, e + 7.5, 11, 127, 0);
        chords.chord(e, [54, 57, 61, 66, 69], 7.5, 116, 0.015).ramp(e + 3, e + 7.5, 11, 127, 0);
        bass.note(e, bassAt(s, e, 28), 7.5, 112).ramp(e + 3, e + 7.5, 11, 127, 0);
        lead.note(e, tonesIn(end.chords[0], 76, 90)[0]!, 7, 102).ramp(e + 2, e + 7, 11, 127, 0);
        organ.chord(e, end.voicings[0], 7.5, 80).ramp(e + 2, e + 7.5, 11, 127, 0);
    },
};

const cinematic: Style = {
    name: "cinematic",
    about: [
        "Orchestral in D minor: a driving cello ostinato, spiccato strings, timpani and bass drum, brass, and a heroic horn theme answered by the violins.",
        "Half-time for monocle, a lighter harp, flute and pizzicato section in F major, then a pre-chorus that lifts the peak up a tone to E minor, with trumpets and choir, ending on E major.",
    ],
    room: { size: 0.78, level: 0.8, width: 1, damp: 0.35 },
    compose(s) {
        s.arrange({
            intro: "Dm",
            A: ["Dm", "Bb", "F/A", "C"],
            B: ["Gm", "Bb", "Dm/F", "A"],
            C: ["Bb", "F/A", "Gm7", "C"],
            pre: ["C", "D"],
            lift: 2,
            turn: { A: "Asus4", B: "Asus4", C: "Csus4", pre: "B7sus4", peak: "B7sus4" },
            build: ["C", "D"],
            end: "E",
        });
        const hook: Hook = [
            [[0, 1.5, 2], [1.5, 0.5, 3], [2, 2, 4]],
            [[0, 1, 5], [1, 1, 4], [2, 2, 3]],
            [[0, 1.5, 4], [1.5, 0.5, 3], [2, 1, 2], [3, 1, 3]],
            [[0, 3, 2], [3, 1, 1]],
        ];
        const cello = s.part("cello", { program: 42, gain: -6, pan: -0.2, reverb: 70, filter: "highpass=f=40", human: { time: 0.008, vel: 5 } });
        const contrabass = s.part("contrabass", { program: 43, gain: -8, pan: 0.1, reverb: 60, filter: "highpass=f=28,lowpass=f=2000" });
        const strings = s.part("strings", { program: 48, gain: -7, reverb: 85, chorus: 20, filter: "highpass=f=120", human: { time: 0.01, vel: 4 } });
        const violins = s.part("violins", { program: 49, gain: -9, pan: 0.25, reverb: 85, filter: "highpass=f=250" });
        const ostinato = s.part("ostinato", { program: 48, gain: -10, pan: -0.3, reverb: 60, filter: "highpass=f=200", human: { time: 0.006, vel: 8 } });
        const pizz = s.part("pizzicato", { program: 45, gain: -10, pan: 0.35, reverb: 65 });
        const harp = s.part("harp", { program: 46, gain: -10, pan: -0.35, reverb: 75, human: { time: 0.006, vel: 6 } });
        const flute = s.part("flute", { program: 73, gain: -12, pan: 0.3, reverb: 80, human: { time: 0.008, vel: 4 } });
        const brass = s.part("brass", { program: 61, gain: -9, pan: 0.15, reverb: 75, filter: "highpass=f=90", human: { time: 0.01, vel: 5 } });
        const horns = s.part("horns", { program: 60, gain: -7, pan: -0.25, reverb: 85 });
        const trumpet = s.part("trumpet", { program: 56, gain: -12, pan: 0.2, reverb: 80, filter: "highpass=f=200" });
        const choir = s.part("choir", { program: 52, gain: -14, reverb: 90 });
        const timpani = s.part("timpani", { program: 47, gain: -5, reverb: 70, filter: "highpass=f=35", human: { time: 0.01, vel: 6 } });
        const perc = s.part("percussion", { program: 48, drums: true, gain: -8, reverb: 75, human: { time: 0.01, vel: 6 } });
        s.filterSweep(1600);
        s.riser(s.lifts(), -22);
        s.boom([s.plan.snap, s.plan.end, ...s.bars.filter((b) => b.section === "peak" && b.sectionStart).map((b) => b.at / 2)], -9);
        const tuned = (t: number) => bassAt(s, t, 36);

        // The intro: a low D swelling, a high A held over it, pizzicato notes as the windows open, and a timpani roll into the hit.
        contrabass.note(0, 26, s.snap, 80).ramp(0, s.snap, 11, 50, 120);
        cello.note(0, 38, s.snap, 76).ramp(0, s.snap, 11, 50, 120);
        violins.note(0, 81, s.snap, 54).ramp(0, s.snap, 11, 40, 110);
        [62, 65, 69, 74].forEach((k, n) => pizz.note(n + 1, k, 0.5, 70 + n * 6));
        for (const t of beats(3, s.snap - 0.1, 0.125)) timpani.note(t, 38, 0.125, 30 + ((t - 3) / (s.snap - 3)) * 75);
        for (const p of [contrabass, cello, violins]) p.cc(s.snap, 11, 127);
        perc.note(s.snap, 35, 2, 127).note(s.snap, 49, 4, 118);
        timpani.note(s.snap, 38, 2, 127);
        brass.chord(s.snap, [50, 57, 62, 65], 1.5, 116);
        strings.chord(s.snap, [57, 62, 65, 69, 74], s.title - s.snap, 100);
        contrabass.note(s.snap, 26, s.title - s.snap, 110);
        for (const t of beats(s.groove, s.title, 0.5)) cello.note(t, 38, 0.42, 90);

        for (const b of band(s)) {
            const { section: sec, phrase: p, at: t0 } = b;
            const half = sec === "B" && p === 2;
            const light = sec === "C" && p < 2;
            const peak = sec === "peak";
            const roll = b.intoDark || b.intoEnd || (sec === "pre" && b.sectionEnd);
            if (b.phraseStart && !light) {
                perc.note(t0, 49, 4, peak ? 112 : 96);
                timpani.note(t0, tuned(t0), 1, 112);
            }
            if (light && b.phraseStart) perc.note(t0, 81, 2, 80);
            // Strings and low strings hold the chords; the choir from B's later phrases on and in the peak.
            hold(strings, b, light ? 60 : peak ? 92 : sec === "B" ? 82 : 74, light ? 12 : 0);
            contrabass.note(t0, inOctave(b.chords[0].bass, 26), 1.95, 86).note(t0 + 2, inOctave(b.chords[1].bass, 26), 1.95, 82);
            if ((sec === "B" && p >= 1) || peak || sec === "pre") hold(choir, b, peak ? 72 : 58, 12);
            // The cello's 8ths and the high strings' 16ths drive it; half-time for monocle; the harp and pizzicato carry the light part of C.
            for (const t of beats(t0, t0 + 4, 0.5)) {
                const low = bassAt(s, t, 36);
                if (light) {
                    if ((t - t0) % 1 === 0) pizz.note(t, low + 12, 0.5, 74);
                    continue;
                }
                if (half && (t - t0) % 2 !== 0) continue;
                cello.note(t, low + ((t - t0) % 2 === 1 ? 12 : 0), half ? 1.8 : 0.42, (t - t0) % 1 === 0 ? 92 : 72);
            }
            if ((sec === "A" && p >= 1) || (sec === "B" && !half) || sec === "pre" || peak || (sec === "C" && p >= 2)) {
                for (const t of beats(t0, t0 + 4, 0.25)) {
                    const tones = tonesIn(s.harmony(t).chord, 62, 86);
                    const k = Math.round((t - t0) * 4);
                    ostinato.note(t, tones[ARP[k % 16]! % tones.length]!, 0.2, [92, 60, 74, 60][k % 4]!);
                }
            }
            if (sec === "C") for (const t of beats(t0, t0 + 4, 0.25)) {
                const tones = tonesIn(s.harmony(t).chord, 55, 84);
                harp.note(t, tones[Math.round((t - t0) * 4) % tones.length]!, 1, 66);
            }
            if (sec === "A" && p >= 2) for (const beat of [0, 1, 2, 3]) pizz.note(t0 + beat, tonesIn(s.harmony(t0 + beat).chord, 62, 80)[beat % 3]!, 0.5, 70);
            // Percussion: timpani on 1, the bass drum and timpani driving in B and the peak; brass stabs in B.
            if (!light && !roll) timpani.note(t0, tuned(t0), 1, 100);
            if ((sec === "B" && !half) || peak) {
                perc.note(t0, 35, 1, 100).note(t0 + 2.5, 35, 1, 92);
                timpani.note(t0 + 1.5, tuned(t0), 0.5, 84).note(t0 + 2, tuned(t0 + 2), 0.5, 88);
                for (const [d, len] of [[0, 1], [1.5, 0.45], [2, 1.9]] as const) brass.chord(t0 + d, s.harmony(t0 + d).voicing.map((k) => k - 12), len, peak ? 104 : 92);
            }
            if (half) {
                perc.note(t0, 35, 2, 110);
                brass.chord(t0, b.voicings[0].map((k) => k - 12), 1.9, 100);
            }
            // Rolls into each new section, each cut through dark and the end card.
            if (roll) {
                for (const t of beats(t0, t0 + 4, 0.25)) timpani.note(t, tuned(t), 0.25, rising(b, t, 60, 118));
                for (const t of beats(t0 + 2, t0 + 4, 0.125)) perc.note(t, 38, 0.125, rising(b, t, 50, 120));
                brass.chord(t0, s.harmony(t0).voicing.map((k) => k - 12), 3.9, 80).ramp(t0, t0 + 3.75, 11, 70, 127).cc(t0 + 4, 11, 127);
            } else if (b.phraseEnd && !light) for (const t of beats(t0 + 3, t0 + 4, 0.25)) perc.note(t, 38, 0.2, 70 + (t - t0 - 3) * 40);
            // The theme: hinted by the horns in A's last phrase; in B the horns call and the violins answer; the flute sings the answer as a counter-melody in C; in the peak trumpets and horns in octaves.
            if (sec === "A" && p >= 3) melody(s, horns, b, hook, { base: 57, vel: 84, which: b.inSection % 2 });
            if (sec === "B") melody(s, b.idx < 2 ? horns : violins, b, hook, { base: b.idx < 2 ? 57 : 69, vel: 100 });
            if (sec === "C" && p >= 1) melody(s, flute, b, hook, { base: 74, vel: 84, which: 2 + (b.inSection % 2) });
            if (peak && !b.intoEnd) {
                melody(s, trumpet, b, hook, { base: 69, vel: 108 });
                melody(s, horns, b, hook, { base: 57, vel: 104 });
                melody(s, violins, b, hook, { base: 81, vel: 90 });
            }
            if (b.intoEnd || (sec === "pre" && b.sectionEnd)) run(s, violins, b, 69, 84);
        }

        // The end: E major, the whole orchestra, then dying away, faded out most of a second before the video ends so the hall's reverb dies away with it.
        const e = s.end;
        const v = s.bar(e).voicings[0];
        perc.note(e, 35, 2, 127).note(e, 49, 6, 124).note(e, 57, 6, 116);
        timpani.note(e, tuned(e), 3, 127);
        contrabass.note(e, bassAt(s, e, 28), 7.5, 110);
        cello.note(e, bassAt(s, e, 40), 7.5, 108);
        strings.chord(e, [...v, v[0]! + 12, v[1]! + 12], 7.6, 104);
        violins.chord(e, tonesIn(s.bar(e).chords[0], 80, 92), 7.6, 96);
        brass.chord(e, v.map((k) => k - 12), 7, 112);
        horns.chord(e, v, 7, 104);
        trumpet.note(e, tonesIn(s.bar(e).chords[0], 76, 88)[0]!, 7, 100);
        choir.chord(e, v.map((k) => k + 12), 7.6, 84);
        for (const p of [contrabass, cello, strings, violins, brass, horns, trumpet, choir]) p.ramp(e + 2, e + 5.6, 11, 127, 0);
    },
};

export const STYLES: Style[] = [electronic, lofi, rock, cinematic];

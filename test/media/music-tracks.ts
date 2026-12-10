// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The four tracks of the release video's music, each written for any cut
// (music-score.ts's MusicPlan): a held-back intro while the windows open,
// a hit as Meta+Y tiles them and the groove from there, an accent on the
// title card, A and B sections in turn, a breakdown before each fade
// through dark, a build over the last shot, and a final chord on the end
// card that dies away as the video ends. All four are original.

import { progression, type Chord, type Song } from "./music-score.js";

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

/** The first beat of each bar from the hit's bar up to the end card. */
function* bars(song: Song): Generator<[number, number]> {
    for (let bar = Math.floor(song.snap / 4); bar * 4 < song.end; bar++) yield [bar, bar * 4];
}

/** Where a section starts and a crash belongs: the title card, each change between A and B, and each cut through dark. */
function accents(song: Song): number[] {
    const out = new Set<number>([song.title, ...song.dark]);
    for (const [bar, t] of bars(song)) if (t > song.title && song.sectionB(bar) !== song.sectionB(bar - 1)) out.add(t);
    return [...out].filter((t) => t < song.end - 8).sort((a, b) => a - b);
}

const ARP = [0, 2, 4, 2, 1, 3, 5, 3, 0, 2, 4, 5, 4, 3, 2, 1];

const electronic: Style = {
    name: "electronic",
    about: ["Upbeat synth-pop house in A minor: four-on-the-floor kick, offbeat bass, a bright saw arpeggio and piano stabs.", "A filtered intro opens into the drop at the snap; the B sections add open hats, stabs and a square-lead hook."],
    room: { size: 0.6, level: 0.7, width: 0.9, damp: 0.4 },
    compose(s) {
        const am7: Chord = { bass: 45, voicing: [57, 60, 64, 67], tones: [57, 60, 64, 67, 69, 72] };
        const fmaj7: Chord = { bass: 41, voicing: [57, 60, 64, 65], tones: [53, 57, 60, 64, 65, 69] };
        const c: Chord = { bass: 36, voicing: [55, 60, 64, 67], tones: [55, 60, 64, 67, 72, 76] };
        const g: Chord = { bass: 43, voicing: [55, 59, 62, 67], tones: [55, 59, 62, 67, 71, 74] };
        const em7: Chord = { bass: 40, voicing: [55, 59, 62, 64], tones: [52, 55, 59, 62, 64, 67] };
        const end: Chord = { bass: 33, voicing: [57, 60, 64, 71], tones: [57, 60, 64, 69, 71, 76] };
        const chordAt = progression(s, { intro: am7, a: [am7, fmaj7, c, g], b: [fmaj7, g, em7, am7], build: [fmaj7, g], end });
        const kit = 24;
        const kick = s.part("kick", { program: kit, drums: true, gain: -1, filter: "highpass=f=28,equalizer=f=58:t=q:w=1:g=2", human: { time: 0, vel: 3 } });
        const clap = s.part("clap", { program: kit, drums: true, gain: -7, reverb: 45, human: { time: 0.004, vel: 5 } });
        const snare = s.part("snare", { program: kit, drums: true, gain: -7, reverb: 40, filter: "highpass=f=180" });
        const hats = s.part("hats", { program: kit, drums: true, gain: -14, pan: 0.3, filter: "highpass=f=4000", human: { time: 0.008, vel: 8 } });
        const crash = s.part("crash", { program: kit, drums: true, gain: -12, pan: -0.25, reverb: 50, filter: "highpass=f=2500" });
        const bass = s.part("bass", { program: 38, gain: -4, filter: "highpass=f=35,lowpass=f=2200" });
        const pad = s.part("pad", { program: 89, gain: -12, reverb: 80, chorus: 60, filter: "highpass=f=200,lowpass=f=9000" });
        const arp = s.part("arp", { program: 81, gain: -16, pan: 0.2, reverb: 60, chorus: 30, filter: "highpass=f=350,lowpass=f=6500", human: { time: 0, vel: 6 } });
        const keys = s.part("keys", { program: 0, gain: -9, pan: -0.2, reverb: 55, filter: "highpass=f=180", human: { time: 0.006, vel: 6 } });
        const lead = s.part("lead", { program: 80, gain: -15, pan: 0.05, reverb: 75, chorus: 50, filter: "highpass=f=300,lowpass=f=6000" });
        s.filterSweep(320, 450);
        s.riser([[0.6, s.plan.snap], [s.plan.end - 4, s.plan.end]], -14);
        s.boom([s.plan.snap, s.plan.end], -7);

        // The intro: the pad, filtered, and a pluck on each beat as the windows open, quickening into the hit.
        pad.chord(0, am7.voicing, s.snap, 58);
        let i = 0;
        for (let t = 1; t < s.snap - 0.2; t += t < 4 ? 1 : 0.5) arp.note(t, am7.tones[(i++ * 2) % am7.tones.length]! + 12, 0.3, 54 + t * 7);
        // The hit, and the stabs on each accent.
        const stab = (t: number, len: number, vel: number) => keys.chord(t, chordAt(Math.floor(t / 4)).voicing.map((k) => k + 12), len, vel);
        crash.note(s.snap, 49, 2, 120);
        kick.note(s.snap, 36, 1, 127);
        bass.note(s.snap, am7.bass, s.groove - s.snap, 112);
        stab(s.snap, 1.6, 112);
        for (const t of accents(s)) {
            crash.note(t, 49, 2, 112);
            stab(t, 1.2, 104);
        }
        for (const [bar, t0] of bars(s)) {
            const at = Math.max(t0, s.snap);
            pad.chord(at, chordAt(bar).voicing, t0 + 4 - at - 0.05, 72);
        }
        for (const t of beats(s.groove, s.end)) {
            const bar = Math.floor(t / 4), beat = t % 4, ch = chordAt(bar), b = s.sectionB(bar), lift = s.inBuild(t) && t >= s.end - 4 ? 12 : 0;
            for (let k = 0; k < 4; k++) arp.note(t + k / 4, ch.tones[ARP[(beat * 4 + k) % 16]!]! + 12 + lift, 0.22, [92, 62, 76, 62][k]!);
            if (!s.grooving(t)) continue;
            if (t !== s.end - 1) kick.note(t, 36, 0.5, beat === 0 ? 120 : 108);
            if (beat % 2 === 1 && !s.inBuild(t)) clap.note(t, 39, 0.5, 100);
            if (!s.inBuild(t)) {
                for (let k = 0; k < 4; k++) hats.note(t + k / 4, 42, 0.2, [50, 30, 82, 30][k]!);
                if (b) hats.note(t + 0.5, 46, 0.45, 72);
            }
            bass.note(t + 0.5, ch.bass + (beat === 3 ? 12 : 0), 0.42, 104);
            if (b) bass.note(t, ch.bass, 0.28, 82);
            if (b && beat % 2 === 1) keys.chord(t + 0.5, ch.voicing.map((k) => k + 12), 0.35, 86);
            // The hook, over the B sections: chord tones from the top down.
            if (b && beat === 0 && !s.inBuild(t)) {
                const top = ch.tones.slice(-3).map((k) => k + 12);
                for (const [d, k, len] of [[0, 2, 1], [1.5, 1, 0.5], [2, 0, 1], [3, 1, 0.5], [3.5, 2, 0.5]] as const) lead.note(t + d, top[k]!, len, 96);
            }
        }
        // The build: a snare roll quickening into the end card.
        for (const t of beats(s.end - 8, s.end, 0.5)) snare.note(t, 38, 0.25, 50 + (t - s.end + 8) * 6);
        for (const t of beats(s.end - 4, s.end, 0.25)) snare.note(t, 38, 0.2, 80 + (t - s.end + 4) * 10);
        // The end: one hit, and the chord left to die away.
        const e = s.end;
        crash.note(e, 49, 4, 122).note(e, 57, 4, 110);
        kick.note(e, 36, 1, 127);
        bass.note(e, end.bass + 12, 7, 112).ramp(e + 4, e + 7.4, 11, 127, 0);
        pad.chord(e, end.voicing, 7.6, 100).ramp(e + 3.5, e + 7.6, 11, 127, 0);
        keys.chord(e, [45, 57, 64, 69, 71, 76], 7.5, 106, 0.015);
        end.tones.slice().reverse().forEach((k, n) => arp.note(e + n * 0.25, k + 24, 0.5, 90 - n * 9));
    },
};

const lofi: Style = {
    name: "lofi",
    about: ["Chill lo-fi with a synthwave tint in D major: half-time swung drums, warm Rhodes ninth chords and a round bass.", "Vinyl crackle under a muffled intro; vibraphone and a soft polysynth arpeggio carry the B sections."],
    room: { size: 0.5, level: 0.6, width: 0.8, damp: 0.6 },
    bus: "lowpass=f=11000",
    compose(s) {
        const gmaj9: Chord = { bass: 43, voicing: [59, 62, 66, 69], tones: [55, 59, 62, 66, 69, 74] };
        const fsm7: Chord = { bass: 42, voicing: [57, 61, 64, 69], tones: [54, 57, 61, 64, 69, 73] };
        const em9: Chord = { bass: 40, voicing: [55, 59, 62, 66], tones: [52, 55, 59, 62, 66, 71] };
        const a13: Chord = { bass: 45, voicing: [55, 59, 61, 66], tones: [57, 61, 64, 67, 69, 73] };
        const bm9: Chord = { bass: 47, voicing: [57, 61, 62, 66], tones: [54, 57, 61, 62, 66, 69] };
        const dmaj9: Chord = { bass: 38, voicing: [54, 57, 61, 64, 69], tones: [57, 61, 62, 64, 66, 69] };
        const chordAt = progression(s, { intro: dmaj9, a: [gmaj9, fsm7, em9, a13], b: [bm9, gmaj9, em9, a13], build: [em9, a13], end: dmaj9 });
        // A lazy swing: offbeat 8ths and 16ths land late.
        const sw = (t: number) => {
            const f = ((t % 1) + 1) % 1;
            return t + (Math.abs(f - 0.5) < 1e-6 ? 0.07 : Math.abs(f - 0.25) < 1e-6 || Math.abs(f - 0.75) < 1e-6 ? 0.035 : 0);
        };
        const kit = 32;
        const kick = s.part("kick", { program: kit, drums: true, gain: -2, filter: "highpass=f=30,lowpass=f=4000", human: { time: 0.012, vel: 6 } });
        const snare = s.part("snare", { program: kit, drums: true, gain: -7, reverb: 55, filter: "highpass=f=150,lowpass=f=7000", human: { time: 0.012, vel: 6 } });
        const hats = s.part("hats", { program: kit, drums: true, gain: -16, pan: 0.3, filter: "highpass=f=3000,lowpass=f=9000", human: { time: 0.015, vel: 10 } });
        const cymbal = s.part("cymbal", { program: kit, drums: true, gain: -17, pan: -0.3, reverb: 60, filter: "highpass=f=2500,lowpass=f=8000" });
        const rhodes = s.part("rhodes", { program: 4, gain: -5, reverb: 45, chorus: 70, filter: "highpass=f=90,lowpass=f=4500,vibrato=f=0.6:d=0.02", human: { time: 0.01, vel: 6 } });
        const bass = s.part("bass", { program: 33, gain: -5, filter: "highpass=f=35,lowpass=f=1400", human: { time: 0.01, vel: 5 } });
        const pad = s.part("pad", { program: 89, gain: -15, reverb: 70, chorus: 50, filter: "highpass=f=200,lowpass=f=3200" });
        const vibes = s.part("vibes", { program: 11, gain: -12, pan: -0.3, reverb: 80, chorus: 30, filter: "highpass=f=250,lowpass=f=6000", human: { time: 0.01, vel: 6 } });
        const synth = s.part("synth", { program: 90, gain: -19, pan: 0.35, reverb: 60, chorus: 60, filter: "highpass=f=300,lowpass=f=3500" });
        s.filterSweep(650, 500);
        s.vinyl(-31);
        s.riser([[1, s.plan.snap], [s.plan.end - 4, s.plan.end]], -24);
        s.boom([s.plan.snap], -14);

        // The intro: the Rhodes picks out the chord a note a beat as the windows open, the pad swelling under it.
        dmaj9.voicing.forEach((k, n) => rhodes.note(n, k, s.snap - n, 52));
        pad.chord(0, dmaj9.voicing, s.snap, 60).ramp(0, s.snap, 11, 50, 120);
        pad.cc(s.snap, 11, 127);
        // The hit.
        kick.note(s.snap, 36, 1, 116);
        snare.note(s.snap, 38, 1, 90);
        cymbal.note(s.snap, 49, 4, 72);
        rhodes.chord(s.snap, chordAt(1).voicing, 4 - (s.snap % 4), 84, 0.03);
        bass.note(s.snap, chordAt(1).bass, s.groove - s.snap + 1, 96);
        cymbal.note(s.title, 53, 2, 74);
        vibes.note(s.title, chordAt(s.title / 4).tones.at(-1)! + 12, 2, 76);
        for (const t of accents(s).filter((t) => t !== s.title)) cymbal.note(t, 49, 3, 66);
        for (const [bar, t0] of bars(s)) {
            const ch = chordAt(bar), next = chordAt(bar + 1), b = s.sectionB(bar);
            if (t0 >= s.groove - 1) {
                rhodes.chord(t0, ch.voicing, 1.7, 66, 0.025);
                rhodes.chord(sw(t0 + 2.5), ch.voicing.slice(1), 1.3, 54, 0.02);
                pad.chord(t0, ch.voicing, 3.95, 50);
                if (b) for (const t of beats(t0, t0 + 4, 0.5)) synth.note(sw(t), ch.voicing[(t * 2) % ch.voicing.length]! + 12, 0.4, 46);
                if (b && t0 + 4 <= s.end - 8) {
                    const top = ch.tones.slice(-3).map((k) => k + 12);
                    vibes.note(sw(t0 + 0.5), top[1]!, 1, 72).note(t0 + 2, top[2]!, 0.5, 66).note(sw(t0 + 2.5), top[0]!, 1.25, 70);
                }
            }
            const play = (t: number) => s.grooving(Math.floor(t));
            for (const [t, vel] of [[t0, 100], [t0 + 1.75, 70], [sw(t0 + 2.5), 88]] as const) if (play(t)) kick.note(t, 36, 0.5, vel);
            if (play(t0 + 2)) snare.note(t0 + 2, 38, 0.5, 96);
            if (play(t0 + 3.75)) snare.note(sw(t0 + 3.75), 37, 0.25, 36);
            for (const t of beats(t0, t0 + 4, b || s.inBuild(t0) ? 0.25 : 0.5)) if (t >= s.groove && t < s.end) hats.note(sw(t), 42, 0.2, (t % 0.5 === 0 ? 52 : 34) + (s.inBuild(t) ? (t - s.end + 8) * 3 : 0));
            if (play(t0)) bass.note(t0, ch.bass, 1.4, 92);
            if (play(t0 + 1.75)) bass.note(t0 + 1.75, ch.bass, 0.25, 58);
            if (play(t0 + 2.5)) bass.note(sw(t0 + 2.5), ch.bass + 7, 0.9, 80);
            if (play(t0 + 3.5)) bass.note(sw(t0 + 3.5), next.bass - 1, 0.4, 70);
        }
        // The build: ghost snares growing, the pad swelling.
        for (const t of beats(s.end - 4, s.end, 0.25)) snare.note(sw(t), 38, 0.2, 30 + (t - s.end + 4) * 11);
        pad.ramp(s.end - 8, s.end - 0.25, 11, 90, 127);
        // The end: the D major ninth, slowly strummed, left to ring.
        const e = s.end;
        kick.note(e, 36, 1, 100);
        cymbal.note(e, 49, 6, 64);
        rhodes.chord(e, [...dmaj9.voicing, 74], 7.4, 78, 0.08);
        bass.note(e, dmaj9.bass, 7, 94).ramp(e + 3, e + 7.2, 11, 127, 0);
        pad.chord(e, dmaj9.voicing, 7.6, 64).ramp(e + 2, e + 7.6, 11, 127, 0);
        vibes.note(e + 0.5, 81, 6, 72);
    },
};

const rock: Style = {
    name: "rock",
    about: ["Driving indie rock in E minor: two overdriven guitars panned wide, pick bass and a live-feel kit with fills.", "A palm-muted guitar builds the intro; the B sections open up on the ride with a singing lead line."],
    room: { size: 0.45, level: 0.5, width: 0.9, damp: 0.5 },
    compose(s) {
        const power = (root: number): Chord => ({ bass: root - 12 >= 28 ? root - 12 : root, voicing: [root, root + 7, root + 12], tones: [root, root + 7, root + 12] });
        const e5 = power(40), c5 = power(48), g5 = power(43), d5 = power(50), b5 = power(47);
        const end: Chord = { bass: 28, voicing: [40, 47, 52, 55, 59, 64], tones: [64, 67, 71, 76] };
        const chordAt = progression(s, { intro: e5, a: [e5, c5, g5, d5], b: [c5, d5, g5, b5], build: [c5, d5], end });
        const lines = new Map<Chord, [number, number, number][]>([
            [c5, [[0, 72, 1.5], [1.5, 71, 0.5], [2, 67, 2]]],
            [d5, [[0, 74, 1.5], [1.5, 72, 0.5], [2, 69, 2]]],
            [g5, [[0, 71, 1], [1, 74, 1], [2, 79, 2]]],
            [b5, [[0, 78, 1.5], [1.5, 75, 0.5], [2, 71, 2]]],
        ]);
        const kit = 16;
        const drums = s.part("drums", { program: kit, drums: true, gain: -2, reverb: 25, filter: "highpass=f=35", human: { time: 0.02, vel: 7 } });
        const cymbals = s.part("cymbals", { program: kit, drums: true, gain: -13, pan: 0.2, reverb: 30, filter: "highpass=f=3000", human: { time: 0.02, vel: 8 } });
        const gtrL = s.part("guitar-left", { program: 30, pan: -0.8, gain: -8, reverb: 25, filter: "highpass=f=100,lowpass=f=6000,equalizer=f=400:t=q:w=1:g=-3", human: { time: 0.015, vel: 6 } });
        const gtrR = s.part("guitar-right", { program: 29, pan: 0.8, gain: -8, reverb: 25, filter: "highpass=f=100,lowpass=f=6000,equalizer=f=400:t=q:w=1:g=-3", human: { time: 0.015, vel: 6 } });
        const bass = s.part("bass", { program: 34, gain: -4, filter: "highpass=f=40,lowpass=f=3200", human: { time: 0.012, vel: 5 } });
        const lead = s.part("lead", { program: 29, pan: 0.1, gain: -10, reverb: 65, filter: "highpass=f=200,lowpass=f=6000", human: { time: 0.01, vel: 5 } });
        const guitars = (t: number, keys: number[], len: number, vel: number) => {
            gtrL.chord(t, keys, len, vel);
            gtrR.chord(t, keys, len, vel - 4);
        };
        s.filterSweep(260, 400);

        // The intro: a palm-muted guitar alone, louder each 8th, hats coming in, and a snare pickup into the hit.
        for (const t of beats(0, s.snap - 0.2, 0.5)) gtrL.chord(t, [40, 47], 0.3, 40 + (t / s.snap) * 55);
        for (const t of beats(2, s.snap - 0.2, 0.5)) cymbals.note(t, 42, 0.2, 50 + (t % 1 === 0 ? 14 : 0));
        for (const t of beats(3, s.snap - 0.2, 0.5)) drums.note(t, 38, 0.2, 50 + (t - 3) * 22);
        // The hit.
        cymbals.note(s.snap, 49, 4, 127);
        drums.note(s.snap, 36, 1, 127).note(s.snap, 38, 1, 112);
        guitars(s.snap, e5.voicing, s.groove - s.snap + 0.4, 116);
        bass.note(s.snap, e5.bass, s.groove - s.snap, 110);
        for (const t of accents(s)) cymbals.note(t, 49, 3, 118);
        for (const t of beats(s.groove, s.end)) {
            const bar = Math.floor(t / 4), beat = t % 4, ch = chordAt(bar), b = s.sectionB(bar), build = s.inBuild(t);
            const phrase = Math.floor((bar - s.title / 4) % 4);
            if (s.inDip(t)) {
                // The breakdown: one chord left ringing, fading, and the drums out.
                if (s.dark.includes(t + 2)) {
                    guitars(t, ch.voicing, 2, 104);
                    gtrL.ramp(t, t + 1.9, 11, 127, 60).cc(t + 2, 11, 127);
                    gtrR.ramp(t, t + 1.9, 11, 127, 60).cc(t + 2, 11, 127);
                }
                continue;
            }
            for (const half of [0, 0.5]) {
                const accent = half === 0 && beat === 0;
                guitars(t + half, ch.voicing, b || build ? 0.48 : 0.36, (b || build ? 100 : 88) + (accent ? 14 : 0) + (build ? (t - s.end + 8) * 2 : 0));
                bass.note(t + half, ch.bass, 0.45, accent ? 108 : 94);
            }
            const fill = phrase === 3 && beat === 3 && !build;
            if (beat === 0 || beat === 2) drums.note(t, 36, 0.5, 118);
            if (beat === 2 || (b && beat === 3)) drums.note(t + 0.5, 36, 0.4, 100);
            if (build) {
                for (const k of beats(0, 1, t >= s.end - 4 ? 0.25 : 0.5)) drums.note(t + k, 38, 0.2, 70 + (t - s.end + 8) * 7);
                if (beat === 0) cymbals.note(t, 49, 2, 110);
                if (t === s.end - 1) for (const [k, tom] of [48, 47, 45, 43].entries()) drums.note(t + k * 0.25, tom, 0.25, 112);
                continue;
            }
            if (fill) {
                for (const [k, tom] of [48, 47, 45, 43].entries()) drums.note(t + k * 0.25, tom, 0.25, 100 + k * 5);
                continue;
            }
            if (beat % 2 === 1) drums.note(t, 38, 0.5, 112);
            if (beat === 3) drums.note(t + 0.75, 38, 0.2, 40);
            for (const half of [0, 0.5]) cymbals.note(t + half, b ? 51 : 42, 0.3, (b ? 96 : 88) - (half ? 24 : 0));
            if (b && beat === 0) for (const [d, key, len] of lines.get(ch) ?? []) lead.note(t + d, key, len, 100);
        }
        // The end: the big chord, everything hit together, then let ring.
        const e = s.end;
        cymbals.note(e, 49, 6, 127).note(e, 57, 6, 120);
        drums.note(e, 36, 1, 127).note(e, 38, 1, 120);
        guitars(e, end.voicing, 7.5, 120);
        gtrL.ramp(e + 3, e + 7.5, 11, 127, 0);
        gtrR.ramp(e + 3, e + 7.5, 11, 127, 0);
        bass.note(e, end.bass, 7.5, 112).ramp(e + 3, e + 7.5, 11, 127, 0);
        lead.note(e, 76, 7, 102).ramp(e + 2, e + 7, 11, 127, 0);
    },
};

const cinematic: Style = {
    name: "cinematic",
    about: ["Orchestral in D minor: driving cello ostinato, short violin figures, timpani and bass drum, brass and horns.", "Low strings and a timpani roll build the intro; the B sections add brass, a horn theme and choir, ending on D major."],
    room: { size: 0.85, level: 0.85, width: 1, damp: 0.3 },
    compose(s) {
        const dm: Chord = { bass: 38, voicing: [57, 62, 65, 69], tones: [62, 65, 69, 74, 77, 81] };
        const bb: Chord = { bass: 34, voicing: [58, 62, 65, 70], tones: [58, 62, 65, 70, 74, 77] };
        const f: Chord = { bass: 41, voicing: [57, 60, 65, 69], tones: [60, 65, 69, 72, 77, 81] };
        const c: Chord = { bass: 36, voicing: [55, 60, 64, 67], tones: [60, 64, 67, 72, 76, 79] };
        const gm: Chord = { bass: 43, voicing: [55, 58, 62, 67], tones: [55, 58, 62, 67, 70, 74] };
        const a: Chord = { bass: 33, voicing: [57, 61, 64, 69], tones: [57, 61, 64, 69, 73, 76] };
        const dMajor: Chord = { bass: 38, voicing: [57, 62, 66, 69], tones: [62, 66, 69, 74, 78, 81] };
        const chordAt = progression(s, { intro: dm, a: [dm, bb, f, c], b: [gm, bb, dm, a], build: [bb, a], end: dMajor });
        const theme = new Map<Chord, [number, number, number][]>([
            [gm, [[0, 67, 1.5], [1.5, 70, 0.5], [2, 74, 2]]],
            [bb, [[0, 74, 1], [1, 72, 1], [2, 70, 2]]],
            [dm, [[0, 69, 1.5], [1.5, 72, 0.5], [2, 74, 2]]],
            [a, [[0, 73, 2], [2, 76, 2]]],
        ]);
        const cello = s.part("cello", { program: 42, gain: -6, pan: -0.2, reverb: 70, filter: "highpass=f=40", human: { time: 0.008, vel: 5 } });
        const contrabass = s.part("contrabass", { program: 43, gain: -8, pan: 0.1, reverb: 60, filter: "highpass=f=28,lowpass=f=2000" });
        const strings = s.part("strings", { program: 48, gain: -7, reverb: 85, chorus: 20, filter: "highpass=f=120", human: { time: 0.01, vel: 4 } });
        const violins = s.part("violins", { program: 49, gain: -10, pan: 0.25, reverb: 85, filter: "highpass=f=250" });
        const ostinato = s.part("ostinato", { program: 48, gain: -10, pan: -0.3, reverb: 60, filter: "highpass=f=200", human: { time: 0.006, vel: 8 } });
        const pizz = s.part("pizzicato", { program: 45, gain: -11, pan: 0.35, reverb: 65 });
        const brass = s.part("brass", { program: 61, gain: -9, pan: 0.15, reverb: 75, filter: "highpass=f=90", human: { time: 0.01, vel: 5 } });
        const horns = s.part("horns", { program: 60, gain: -8, pan: -0.25, reverb: 85 });
        const choir = s.part("choir", { program: 52, gain: -14, reverb: 90 });
        const timpani = s.part("timpani", { program: 47, gain: -5, reverb: 70, filter: "highpass=f=35", human: { time: 0.01, vel: 6 } });
        const perc = s.part("percussion", { program: 48, drums: true, gain: -8, reverb: 75, human: { time: 0.01, vel: 6 } });
        s.filterSweep(1600, 800);
        s.riser([[s.plan.end - 4, s.plan.end]], -24);
        s.boom([s.plan.snap, s.plan.end], -9);
        const tuned = (bass: number) => 36 + ((((bass - 36) % 12) + 12) % 12);

        // The intro: a low D swelling, a high A held over it, pizzicato notes as the windows open, and a timpani roll into the hit.
        contrabass.note(0, 26, s.snap, 80).ramp(0, s.snap, 11, 50, 120);
        cello.note(0, 38, s.snap, 76).ramp(0, s.snap, 11, 50, 120);
        violins.note(0, 81, s.snap, 54).ramp(0, s.snap, 11, 40, 110);
        [62, 65, 69, 74].forEach((k, n) => pizz.note(n + 1, k, 0.5, 70 + n * 6));
        for (const t of beats(3, s.snap - 0.1, 0.125)) timpani.note(t, 38, 0.125, 30 + ((t - 3) / (s.snap - 3)) * 75);
        for (const p of [contrabass, cello, violins]) p.cc(s.snap, 11, 127);
        // The hit.
        perc.note(s.snap, 35, 2, 127).note(s.snap, 49, 4, 118);
        timpani.note(s.snap, 38, 2, 127);
        brass.chord(s.snap, [50, 57, 62, 65], 1.5, 116);
        strings.chord(s.snap, [...dm.voicing, 74], 4 - (s.snap % 4), 100);
        contrabass.note(s.snap, 26, 2, 110);
        cello.note(s.snap, 38, 1, 110);
        for (const t of accents(s)) {
            perc.note(t, 49, 4, t === s.title ? 104 : 96);
            timpani.note(t, tuned(chordAt(t / 4).bass), 1, 112);
        }
        horns.note(s.title, chordAt(s.title / 4).tones[0]!, 1, 92).note(s.title + 1, chordAt(s.title / 4).tones[1]!, 1, 96).note(s.title + 2, chordAt(s.title / 4).tones[3]!, 2, 100);
        for (const [bar, t0] of bars(s)) {
            if (t0 < s.groove - 1) continue;
            const ch = chordAt(bar), b = s.sectionB(bar), build = s.inBuild(t0);
            strings.chord(t0, ch.voicing, 3.95, b || build ? 84 : 72);
            contrabass.note(t0, ch.bass - 12 >= 24 ? ch.bass - 12 : ch.bass, 3.95, 86);
            if (b || build) choir.chord(t0, ch.voicing.map((k) => k + 12), 3.95, 60);
            if (b) for (const [d, key, len] of theme.get(ch) ?? []) horns.note(t0 + d, key, len, 98);
            if (b) for (const [d, len] of [[0, 1], [1.5, 0.45], [2, 1.9]] as const) if (s.grooving(t0 + d)) brass.chord(t0 + d, ch.voicing.map((k) => k - 12), len, 96);
        }
        for (const t of beats(s.groove, s.end)) {
            const bar = Math.floor(t / 4), beat = t % 4, ch = chordAt(bar), b = s.sectionB(bar);
            if (!s.grooving(t)) continue;
            for (const half of [0, 0.5]) cello.note(t + half, [ch.bass, ch.bass, ch.bass + 12, ch.bass][(beat * 2 + half * 2) % 4]!, 0.42, half ? 70 : 90);
            for (let k = 0; k < 4; k++) ostinato.note(t + k / 4, ch.tones[ARP[(beat * 4 + k) % 16]! % ch.tones.length]!, 0.2, [92, 60, 74, 60][k]!);
            if (!b && !s.inBuild(t)) pizz.note(t, ch.tones[beat % ch.tones.length]! - 12, 0.5, 72);
            if (s.inBuild(t)) continue;
            if (beat === 0) timpani.note(t, tuned(ch.bass), 1, 100);
            if (b && beat === 1) timpani.note(t + 0.5, tuned(ch.bass), 0.5, 84);
            if (b && beat === 2) timpani.note(t, tuned(ch.bass), 0.5, 84);
            if (b && (beat === 0 || beat === 2)) perc.note(t + (beat === 2 ? 0.5 : 0), 35, 1, 96);
        }
        // The build: a timpani roll and a snare roll growing, the violins climbing, the brass swelling.
        for (const t of beats(s.end - 8, s.end, 0.25)) timpani.note(t, tuned(chordAt(Math.floor(t / 4)).bass), 0.25, 60 + (t - s.end + 8) * 7);
        for (const t of beats(s.end - 4, s.end, 0.125)) perc.note(t, 38, 0.125, 40 + (t - s.end + 4) * 18);
        for (const [n, t] of [...beats(s.end - 8, s.end, 0.5)].entries()) {
            const ch = chordAt(Math.floor(t / 4));
            violins.note(t, ch.tones[n % 6]! + (n >= 6 ? 12 : 0), 0.5, 70 + n * 3);
        }
        brass.chord(s.end - 8, bb.voicing.map((k) => k - 12), 3.95, 90).chord(s.end - 4, a.voicing.map((k) => k - 12), 3.95, 100);
        brass.ramp(s.end - 8, s.end - 0.25, 11, 60, 127);
        horns.note(s.end - 8, 77, 2, 96).note(s.end - 6, 74, 2, 96).note(s.end - 4, 76, 2, 100).note(s.end - 2, 73, 2, 104);
        // The end: D major, the whole orchestra, then dying away.
        const e = s.end;
        perc.note(e, 35, 2, 127).note(e, 49, 6, 124).note(e, 57, 6, 116);
        timpani.note(e, 38, 3, 127);
        contrabass.note(e, 26, 7.5, 110);
        cello.note(e, 38, 7.5, 108);
        strings.chord(e, [...dMajor.voicing, 74, 78], 7.6, 104);
        violins.chord(e, [81, 86, 90], 7.6, 96);
        brass.chord(e, [50, 57, 62, 66], 7, 112);
        horns.chord(e, [66, 69, 74], 7, 104);
        choir.chord(e, [62, 66, 69, 74], 7.6, 84);
        // Faded out half a second before the video ends, so the hall's reverb dies away with it.
        for (const p of [contrabass, cello, strings, violins, brass, horns, choir]) p.ramp(e + 2.5, e + 7, 11, 127, 0);
    },
};

export const STYLES: Style[] = [electronic, lofi, rock, cinematic];

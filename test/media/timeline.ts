// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// A clip's segments (stage.ts) as frames to show and for how long: holds
// as they are, recordings at normal speed (their real times divided by
// the slowdown they were filmed at) sampled every STEP_MS from their first
// change to just after their last, and runs of the same frame merged. And the clip's fingerprint, which stays the same from
// one run to the next while the UI does: what a recording catches between
// two settled frames depends on timing, so only the settled frames (the
// holds, and where each recording ends) and the clip's shape count, with
// the sources that decide how things move.

import { createHash } from "node:crypto";
import type { RecordedFrame } from "../harness/recorder.js";

/** What a cue shows (cue.qml): keys as keycaps ("Meta+Shift+Left"), pressed `times` times if more than once, or words ("Click"). */
export type Cue = { keys: string; times?: number } | { text: string };

/**
 * One part of a clip: a frame shown for `ms`, a recording played back at
 * normal speed, or a cue shown from here on, until the next (null: none).
 */
export type Segment =
    | { kind: "hold"; hash: string; ms: number }
    | { kind: "motion"; frames: RecordedFrame[] }
    | { kind: "cue"; cue: Cue | null };

/** A cue over the clip from `start` to `end` ms of playback, which make.ts fades in and out within. */
export interface ShownCue { cue: Cue; start: number; end: number; }

/** Playback frame interval during motion, ms: 25 frames a second (GIF delays are in hundredths), smooth enough while keeping GIFs small (AGENTS.md, The docs' media). */
export const STEP_MS = 40;

/**
 * How long a motion goes on after its last change, ms of playback: long
 * enough for a step to show its final frame. The pause after it is the
 * scenario's hold; the stillness a recording waits for before it stops
 * (stage.ts) isn't played back, nor the time before anything changed.
 */
export const TAIL_MS = 100;

export interface Shown { hash: string; ms: number; }

/** What to show, frame by frame; `slowdown` is the animation factor the recordings were made at. */
export function timeline(segments: Segment[], slowdown: number): Shown[] {
    return timelineWithCues(segments, slowdown).frames;
}

/** The frames to show, and the cues over them, each until the next or the clip's end; recordings sampled every `stepMs`. */
export function timelineWithCues(segments: Segment[], slowdown: number, stepMs = STEP_MS): { frames: Shown[]; cues: ShownCue[] } {
    const out: Shown[] = [];
    const cues: ShownCue[] = [];
    let now = 0;
    let open: ShownCue | null = null;
    const show = (hash: string, ms: number) => {
        const last = out.at(-1);
        if (last?.hash === hash) last.ms += ms;
        else out.push({ hash, ms });
        now += ms;
    };
    for (const s of segments) {
        if (s.kind === "cue") {
            if (open) open.end = now;
            open = s.cue && { cue: s.cue, start: now, end: now };
            if (open) cues.push(open);
            continue;
        }
        if (s.kind === "hold") {
            show(s.hash, s.ms);
            continue;
        }
        for (const f of motionFrames(s.frames, slowdown, stepMs)) show(f.hash, f.ms);
    }
    if (open) open.end = now;
    return { frames: out.filter((f) => f.ms > 0), cues: cues.filter((c) => c.end > c.start) };
}

/** The hashes of a clip's settled frames, in order: each hold, and where each recording ends; repeats once. */
export function settledFrames(segments: Segment[]): string[] {
    const out: string[] = [];
    for (const s of segments) {
        const hash = s.kind === "hold" ? s.hash : s.kind === "motion" ? s.frames.at(-1)?.hash : undefined;
        if (hash !== undefined && out.at(-1) !== hash) out.push(hash);
    }
    return out;
}

/**
 * A clip's shape, as a hex digest: how long each hold is, its cues, and how
 * many settled frames it has, with `context` (what else decides the result:
 * sources, settings). The settled frames' pixels are compared apart, with
 * a tolerance (likeness.ts): from one run to the next a few pixels differ
 * by a level or two.
 */
export function fingerprint(segments: Segment[], context: string): string {
    const shape = segments.map((s) => (s.kind === "hold" ? s.ms : s.kind === "cue" ? s.cue : "motion"));
    return createHash("sha256").update(JSON.stringify({ shape, settled: settledFrames(segments).length, context })).digest("hex");
}

/**
 * The recorder's frame rate a motion needs, in frames a second of
 * recording: one frame for each STEP_MS of playback, which is `slowdown`
 * times as long in the recording.
 */
export function neededRate(slowdown: number): number {
    return 1000 / (STEP_MS * slowdown);
}

/**
 * The frames a second a motion was recorded at, if under neededRate: most
 * of its steps would show the frame before again, and the clip would
 * stutter. null if fast enough, or too short to tell.
 */
export function tooSlow(frames: RecordedFrame[], slowdown: number): number | null {
    if (frames.length < 2) return null;
    const rate = ((frames.length - 1) * 1000) / (frames.at(-1)!.ms - frames[0]!.ms);
    return rate < neededRate(slowdown) ? rate : null;
}

/**
 * A motion segment's frames at normal speed, a frame every `stepMs` (repeats
 * not merged), from its first change to TAIL_MS after its last; one frame
 * if nothing changed.
 */
function motionFrames(frames: RecordedFrame[], slowdown: number, stepMs = STEP_MS): Shown[] {
    const at = frames.map((f) => ({ hash: f.hash, at: (f.ms - frames[0]!.ms) / slowdown }));
    const changes = at.filter((f, i) => i > 0 && f.hash !== at[i - 1]!.hash);
    const start = changes[0]?.at ?? 0;
    const end = changes.length > 0 ? changes.at(-1)!.at + TAIL_MS : 0;
    const out: Shown[] = [];
    for (let t = start, i = 0; t <= end; t += stepMs) {
        while (i + 1 < at.length && at[i + 1]!.at <= t) i++;
        out.push({ hash: at[i]!.hash, ms: stepMs });
    }
    return out;
}

/**
 * Two clips of the same scenario (the same segments, filmed twice) step by
 * step in time, for showing side by side: each segment lasts as long as
 * the longer of the two, the shorter holding its last frame. `replay`
 * plays recordings that many times slower than normal speed. The cues
 * are the first clip's.
 */
export function alignedTimelines(a: Segment[], b: Segment[], slowA: number, slowB: number, replay = 1): { a: Shown[]; b: Shown[]; cues: ShownCue[] } {
    if (a.length !== b.length || a.some((s, i) => s.kind !== b[i]!.kind)) throw new Error("the two clips don't have the same steps");
    const out = { a: [] as Shown[], b: [] as Shown[], cues: [] as ShownCue[] };
    let now = 0;
    let open: ShownCue | null = null;
    for (const [i, s] of a.entries()) {
        const t = b[i]!;
        if (s.kind === "cue") {
            if (open) open.end = now;
            open = s.cue && { cue: s.cue, start: now, end: now };
            if (open) out.cues.push(open);
            continue;
        }
        const part = (seg: Segment, slow: number): Shown[] => seg.kind === "hold" ? [{ hash: seg.hash, ms: seg.ms }]
            : seg.kind === "motion" ? motionFrames(seg.frames, slow / replay) : [];
        const [x, y] = [part(s, slowA), part(t, slowB)];
        const length = (p: Shown[]) => p.reduce((sum, f) => sum + f.ms, 0);
        const ms = Math.max(length(x), length(y));
        for (const p of [x, y]) if (p.length > 0) p.at(-1)!.ms += ms - length(p);
        out.a.push(...x);
        out.b.push(...y);
        now += ms;
    }
    if (open) open.end = now;
    return out;
}

// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// A clip's segments (stage.ts) as frames to show and for how long: holds
// as they are, recordings at normal speed (their real times divided by
// the slowdown they were filmed at) sampled every STEP_MS, and runs of the
// same frame merged. And the clip's fingerprint, which stays the same from
// one run to the next while the UI does: what a recording catches between
// two settled frames depends on timing, so only the settled frames (the
// holds, and where each recording ends) and the clip's shape count, with
// the sources that decide how things move.

import { createHash } from "node:crypto";
import type { RecordedFrame } from "../harness/recorder.js";

/** What a cue shows (cue.qml): keys as keycaps ("Meta+Shift+Left"), or words ("Click"). */
export type Cue = { keys: string } | { text: string };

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

/** Playback frame interval during motion, ms: 25 frames a second (GIF delays are in hundredths), smooth enough while keeping GIFs to 1-2 MB. */
export const STEP_MS = 40;

export interface Shown { hash: string; ms: number; }

/** What to show, frame by frame; `slowdown` is the animation factor the recordings were made at. */
export function timeline(segments: Segment[], slowdown: number): Shown[] {
    return timelineWithCues(segments, slowdown).frames;
}

/** The frames to show, and the cues over them, each until the next or the clip's end. */
export function timelineWithCues(segments: Segment[], slowdown: number): { frames: Shown[]; cues: ShownCue[] } {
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
        const frames = s.frames.map((f) => ({ hash: f.hash, at: (f.ms - s.frames[0]!.ms) / slowdown }));
        const end = frames.at(-1)?.at ?? 0;
        for (let t = 0, i = 0; t <= end; t += STEP_MS) {
            while (i + 1 < frames.length && frames[i + 1]!.at <= t) i++;
            show(frames[i]!.hash, STEP_MS);
        }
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

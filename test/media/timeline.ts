// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// A clip's segments (stage.ts) as frames to show and for how long: holds
// as they are, recordings at normal speed (their real times divided by
// the slowdown they were filmed at) sampled every STEP_MS, and runs of the
// same frame merged. And the clip's fingerprint, which stays the same from
// one run to the next while the UI does: what a recording catches between
// two settled frames depends on timing, so only the settled frames (the
// holds, and where each recording ends) count, with the sources that
// decide how things move.

import { createHash } from "node:crypto";
import type { RecordedFrame } from "../harness/recorder.js";

/** One part of a clip: a frame shown for `ms`, or a recording played back at normal speed. */
export type Segment = { kind: "hold"; hash: string; ms: number } | { kind: "motion"; frames: RecordedFrame[] };

/** Playback frame interval during motion, ms: 25 frames a second (GIF delays are in hundredths), smooth enough while keeping GIFs to 1-2 MB. */
export const STEP_MS = 40;

export interface Shown { hash: string; ms: number; }

/** What to show, frame by frame; `slowdown` is the animation factor the recordings were made at. */
export function timeline(segments: Segment[], slowdown: number): Shown[] {
    const out: Shown[] = [];
    const show = (hash: string, ms: number) => {
        const last = out.at(-1);
        if (last?.hash === hash) last.ms += ms;
        else out.push({ hash, ms });
    };
    for (const s of segments) {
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
    return out.filter((f) => f.ms > 0);
}

/**
 * The settled frames of a clip and how long each is held, with `context`
 * (what else decides the result: sources, settings), as a hex digest.
 */
export function fingerprint(segments: Segment[], context: string): string {
    const settled = segments.map((s) => (s.kind === "hold" ? [s.hash, s.ms] : [s.frames.at(-1)?.hash ?? ""]));
    return createHash("sha256").update(JSON.stringify({ settled, context })).digest("hex");
}

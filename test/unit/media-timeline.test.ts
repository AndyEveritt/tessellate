// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later

import { describe, expect, it } from "vitest";
import { alignedTimelines, fingerprint, neededRate, settledFrames, STEP_MS, TAIL_MS, timeline, timelineWithCues, tooSlow, type Segment } from "../media/timeline.js";

/** How long a motion shows its last frame: TAIL_MS after its last change, in whole steps, sampled from a change. */
const tail = (Math.floor(TAIL_MS / STEP_MS) + 1) * STEP_MS;
const motion = (...frames: [number, string][]): Segment => ({ kind: "motion", frames: frames.map(([ms, hash]) => ({ ms, hash })) });

describe("a clip's timeline", () => {
    it("plays recordings back at normal speed, a frame every STEP_MS, and merges repeats into holds", () => {
        // Filmed 3 times slower: 0-180 ms real is 0-60 ms of playback.
        const shown = timeline([
            { kind: "hold", hash: "a", ms: 500 },
            motion([0, "a"], [3 * STEP_MS, "b"], [6 * STEP_MS, "c"], [9 * STEP_MS, "c"]),
            { kind: "hold", hash: "c", ms: 700 },
        ], 3);
        expect(shown).toEqual([
            { hash: "a", ms: 500 },
            { hash: "b", ms: STEP_MS },
            { hash: "c", ms: tail + 700 },
        ]);
    });

    it("shows the last frame caught at each step, so frames between two steps are skipped", () => {
        expect(timeline([motion([0, "a"], [10, "b"], [20, "c"], [10 + STEP_MS, "d"])], 1)).toEqual([{ hash: "b", ms: STEP_MS }, { hash: "d", ms: tail }]);
    });

    it("plays recordings from their first change to TAIL_MS after their last: not the wait for input, nor the stillness that ends them", () => {
        const still = Array.from({ length: 30 }, (_, i): [number, string] => [3000 + i * STEP_MS, "c"]);
        expect(timeline([motion([1000, "a"], [1500, "a"], [2000, "b"], [2000 + STEP_MS, "c"], ...still)], 1))
            .toEqual([{ hash: "b", ms: STEP_MS }, { hash: "c", ms: tail }]);
    });

    it("shows one step of a recording in which nothing changed", () => {
        expect(timeline([motion([0, "a"], [500, "a"], [900, "a"])], 1)).toEqual([{ hash: "a", ms: STEP_MS }]);
    });
});

describe("the recorder's rate a clip needs", () => {
    const frames = (n: number, everyMs: number) => Array.from({ length: n }, (_, i) => ({ ms: 500 + i * everyMs, hash: String(i) }));

    it("is a frame for each playback step, filmed slowdown times as long", () => {
        expect(neededRate(1)).toBe(1000 / STEP_MS);
        expect(neededRate(3)).toBeCloseTo(1000 / (3 * STEP_MS), 9);
    });

    it("is met by a motion with a frame every step or more often, whatever its first frame's time", () => {
        expect(tooSlow(frames(20, 3 * STEP_MS), 3)).toBeNull();
        expect(tooSlow(frames(20, 16), 3)).toBeNull();
    });

    it("isn't by one with fewer frames: says its rate", () => {
        expect(tooSlow(frames(11, 200), 3)).toBeCloseTo(5, 9);
    });

    it("can't be told from fewer than two frames", () => {
        expect(tooSlow(frames(1, 0), 3)).toBeNull();
        expect(tooSlow([], 3)).toBeNull();
    });
});

describe("a clip's cues", () => {
    it("each shows from where it is given until the next, or the clip's end", () => {
        const { frames, cues } = timelineWithCues([
            { kind: "hold", hash: "a", ms: 500 },
            { kind: "cue", cue: { keys: "Meta+M" } },
            { kind: "hold", hash: "a", ms: 400 },
            motion([0, "a"], [STEP_MS, "b"]),
            { kind: "cue", cue: { text: "Click" } },
            { kind: "hold", hash: "b", ms: 300 },
            { kind: "cue", cue: null },
            { kind: "hold", hash: "b", ms: 200 },
            { kind: "cue", cue: { text: "Drag" } },
        ], 1);
        expect(frames).toEqual([{ hash: "a", ms: 900 }, { hash: "b", ms: tail + 500 }]);
        expect(cues).toEqual([
            { cue: { keys: "Meta+M" }, start: 500, end: 900 + tail },
            { cue: { text: "Click" }, start: 900 + tail, end: 1200 + tail },
        ]);
    });
});

describe("a clip's fingerprint", () => {
    const clip = (between: string, end = "c"): Segment[] => [
        { kind: "hold", hash: "a", ms: 500 },
        { kind: "cue", cue: { keys: "Meta+M" } },
        motion([0, "a"], [40, between], [80, end]),
        { kind: "hold", hash: end, ms: 900 },
    ];

    it("has the settled frames, each once, not what a recording caught between them", () => {
        expect(settledFrames(clip("x"))).toEqual(["a", "c"]);
    });

    it("depends on the clip's shape: holds, cues and how many settled frames, not their pixels", () => {
        expect(fingerprint(clip("x"), "ctx")).toBe(fingerprint(clip("y", "d"), "ctx"));
        expect(fingerprint(clip("x"), "ctx")).not.toBe(fingerprint([...clip("x").slice(0, 3), { kind: "hold", hash: "c", ms: 800 }], "ctx"));
        expect(fingerprint(clip("x"), "ctx")).not.toBe(fingerprint([clip("x")[0]!, { kind: "cue", cue: { keys: "Meta+F" } }, ...clip("x").slice(2)], "ctx"));
    });

    it("depends on its context: sources and settings", () => {
        expect(fingerprint(clip("x"), "one")).not.toBe(fingerprint(clip("x"), "two"));
    });
});

describe("two clips side by side", () => {
    it("keep step: each step as long as the longer one's, the other holding its last frame", () => {
        const a: Segment[] = [{ kind: "hold", hash: "a", ms: 500 }, { kind: "cue", cue: { text: "Click" } }, motion([0, "a"], [STEP_MS, "b"])];
        const b: Segment[] = [{ kind: "hold", hash: "x", ms: 500 }, { kind: "cue", cue: { text: "Click" } }, motion([0, "x"], [STEP_MS, "y"], [3 * STEP_MS, "z"])];
        const out = alignedTimelines(a, b, 1, 1);
        // b's motion: from its first change to TAIL_MS after its last, 2 steps later.
        const longer = 2 * STEP_MS + tail;
        expect(out.a).toEqual([{ hash: "a", ms: 500 }, { hash: "b", ms: STEP_MS }, { hash: "b", ms: STEP_MS }, { hash: "b", ms: longer - 2 * STEP_MS }]);
        expect(out.b.reduce((n, f) => n + f.ms, 0)).toBe(500 + longer);
        expect(out.cues).toEqual([{ cue: { text: "Click" }, start: 500, end: 500 + longer }]);
    });

    it("replays recordings slower", () => {
        const a: Segment[] = [motion([0, "a"], [STEP_MS, "b"], [2 * STEP_MS, "c"])];
        const length = (replay: number) => alignedTimelines(a, a, 1, 1, replay).a.reduce((n, f) => n + f.ms, 0);
        // One step between the changes at normal speed, four replayed 4 times slower.
        expect(length(4) - length(1)).toBe(3 * STEP_MS);
    });

    it("refuses clips whose steps differ", () => {
        expect(() => alignedTimelines([{ kind: "hold", hash: "a", ms: 1 }], [], 1, 1)).toThrow();
    });
});

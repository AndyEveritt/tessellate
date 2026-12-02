// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later

import { describe, expect, it } from "vitest";
import { fingerprint, STEP_MS, timeline, type Segment } from "../media/timeline.js";

const motion = (...frames: [number, string][]): Segment => ({ kind: "motion", frames: frames.map(([ms, hash]) => ({ ms, hash })) });

describe("a clip's timeline", () => {
    it("plays recordings back at normal speed, a frame every STEP_MS, and merges repeats into holds", () => {
        // Filmed 3 times slower: 0-90 ms real is 0-30 ms of playback.
        const shown = timeline([
            { kind: "hold", hash: "a", ms: 500 },
            motion([0, "a"], [3 * STEP_MS, "b"], [6 * STEP_MS, "c"], [9 * STEP_MS, "c"]),
            { kind: "hold", hash: "c", ms: 700 },
        ], 3);
        expect(shown).toEqual([
            { hash: "a", ms: 500 + STEP_MS },
            { hash: "b", ms: STEP_MS },
            { hash: "c", ms: 2 * STEP_MS + 700 },
        ]);
    });

    it("shows the last frame caught at each step, so frames between two steps are skipped", () => {
        expect(timeline([motion([0, "a"], [10, "b"], [20, "c"], [STEP_MS, "d"])], 1)).toEqual([{ hash: "a", ms: STEP_MS }, { hash: "d", ms: STEP_MS }]);
    });

    it("counts recordings from their first frame", () => {
        expect(timeline([motion([1000, "a"], [1000 + STEP_MS, "b"])], 1)).toEqual([{ hash: "a", ms: STEP_MS }, { hash: "b", ms: STEP_MS }]);
    });
});

describe("a clip's fingerprint", () => {
    const clip = (between: string): Segment[] => [
        { kind: "hold", hash: "a", ms: 500 },
        motion([0, "a"], [40, between], [80, "c"]),
        { kind: "hold", hash: "c", ms: 900 },
    ];

    it("depends on the settled frames and holds, not on what a recording caught between them", () => {
        expect(fingerprint(clip("x"), "ctx")).toBe(fingerprint(clip("y"), "ctx"));
        expect(fingerprint(clip("x"), "ctx")).not.toBe(fingerprint([...clip("x").slice(0, 2), { kind: "hold", hash: "c", ms: 800 }], "ctx"));
        expect(fingerprint(clip("x"), "ctx")).not.toBe(fingerprint([...clip("x").slice(0, 1), motion([0, "a"], [80, "d"])], "ctx"));
    });

    it("depends on its context: sources and settings", () => {
        expect(fingerprint(clip("x"), "one")).not.toBe(fingerprint(clip("x"), "two"));
    });
});

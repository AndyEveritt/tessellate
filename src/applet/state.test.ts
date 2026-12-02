// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later

import { describe, expect, it } from "vitest";
import { tilingAt, type Place } from "./state.js";

const here: Place = { activity: "act-1", output: "DP-1", desktop: "desk-1" };
const doc = (workspaces: unknown[], version: unknown = 1) => JSON.stringify({ version, workspaces });

describe("tilingAt", () => {
    it("is on where the file has no entry, and with no file at all", () => {
        expect(tilingAt(undefined, true, here)).toBe("on");
        expect(tilingAt("", true, here)).toBe("on");
        expect(tilingAt(doc([{ activity: "act-1", output: "DP-1", desktop: "desk-2", tiling: false }]), true, here)).toBe("on");
        expect(tilingAt(doc([{ activity: "act-1", output: "DP-2", desktop: "desk-1", tiling: false }]), true, here)).toBe("on");
    });

    it("is off where the entry for this activity, screen and desktop says so", () => {
        expect(tilingAt(doc([{ activity: "act-1", output: "DP-1", desktop: "desk-1", tiling: false }]), true, here)).toBe("off");
        expect(tilingAt(doc([{ activity: "act-1", output: "DP-1", desktop: "desk-1", monocle: true }]), true, here)).toBe("on");
    });

    it("takes another activity's entry never, KWin's no-activity entry when there is none of its own", () => {
        expect(tilingAt(doc([{ activity: "act-2", output: "DP-1", desktop: "desk-1", tiling: false }]), true, here)).toBe("on");
        expect(tilingAt(doc([{ activity: "", output: "DP-1", desktop: "desk-1", tiling: false }]), true, here)).toBe("off");
        const both = doc([
            { activity: "", output: "DP-1", desktop: "desk-1", tiling: false },
            { activity: "act-1", output: "DP-1", desktop: "desk-1", monocle: true },
        ]);
        expect(tilingAt(both, true, here)).toBe("on");
    });

    it("is unknown while Tessellate doesn't run, or where it can't tell", () => {
        const off = doc([{ activity: "act-1", output: "DP-1", desktop: "desk-1", tiling: false }]);
        expect(tilingAt(off, false, here)).toBe("unknown");
        expect(tilingAt(off, true, { ...here, output: "" })).toBe("unknown");
        expect(tilingAt(off, true, { ...here, desktop: "" })).toBe("unknown");
    });

    it("is unknown for a file that isn't a document of the version Tessellate writes", () => {
        expect(tilingAt("{\"version\":1,\"worksp", true, here)).toBe("unknown");
        expect(tilingAt(["a", "b"], true, here)).toBe("unknown");
        expect(tilingAt(null, true, here)).toBe("on");
        expect(tilingAt(doc([], 2), true, here)).toBe("unknown");
    });

    it("reads the rest of a document with entries it drops", () => {
        const mixed = doc([{ activity: 1 }, { activity: "act-1", output: "DP-1", desktop: "desk-1", tiling: false }]);
        expect(tilingAt(mixed, true, here)).toBe("off");
    });
});

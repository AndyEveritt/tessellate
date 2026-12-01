// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later

import { describe, expect, it } from "vitest";
import { contains, leaves, parseProbeLine, probeCommandFile, StateStream, type ProbeState, type ProbeTile } from "../harness/probe.js";

function state(seq: number, reason = "change", captions: string[] = []): ProbeState {
    return {
        seq,
        reason,
        screens: [],
        activeScreen: null,
        currentDesktop: null,
        desktops: [],
        currentActivity: "",
        activities: [],
        activeWindow: null,
        cursor: { x: 0, y: 0 },
        windows: captions.map((caption, i) => ({
            id: `{${i}}`, caption, resourceClass: "qml", normal: true, dialog: false, transient: false,
            managed: true, minimized: false, fullScreen: false, output: "Virtual-1", desktops: [], activities: [],
            frame: { x: 0, y: 0, width: 100, height: 100 }, tiled: false, tile: null,
            opacity: 1, skipTaskbar: false, skipSwitcher: false, skipPager: false,
        })),
        stackingOrder: [],
        tiles: {},
        events: {},
        moves: [],
        hiding: [],
        outline: null,
        overlays: {},
        overlayInput: [],
    };
}

describe("parseProbeLine", () => {
    it("finds the marker after any logging prefix", () => {
        const line = `js: TESSELLATE_PROBE ${JSON.stringify(state(3, "start"))}`;
        expect(parseProbeLine(line)?.seq).toBe(3);
    });

    it("ignores other lines and broken JSON", () => {
        expect(parseProbeLine("kwin_core: something else")).toBeNull();
        expect(parseProbeLine("js: TESSELLATE_PROBE {not json")).toBeNull();
    });
});

describe("probeCommandFile", () => {
    it("writes the command's JSON as one quoted INI value, escaping backslashes and quotes", () => {
        const text = probeCommandFile({ id: 1, action: "activate", args: { caption: 'a "b", c\\d; é' } });
        expect(text).toBe('[General]\ncommand="{\\"id\\":1,\\"action\\":\\"activate\\",\\"args\\":{\\"caption\\":\\"a \\\\\\"b\\\\\\", c\\\\\\\\d; é\\"}}"\n');
    });

    it("never has the previous file's length, so QSettings always re-reads it", () => {
        const a = probeCommandFile({ id: 1, action: "tree", args: {} });
        const b = probeCommandFile({ id: 2, action: "tree", args: {} }, Buffer.byteLength(a));
        expect(Buffer.byteLength(b)).toBe(Buffer.byteLength(a) + 1);
        expect(probeCommandFile({ id: 3, action: "tree", args: {} }, Buffer.byteLength(b))).toBe(a.replace(":1,", ":3,"));
    });
});

describe("StateStream.waitFor", () => {
    it("resolves immediately when the latest state already matches", async () => {
        const s = new StateStream();
        s.push(state(1, "start", ["a"]));
        await expect(s.waitFor((x) => x.windows.length === 1)).resolves.toMatchObject({ seq: 1 });
    });

    it("resolves on a later matching state", async () => {
        const s = new StateStream();
        s.push(state(1));
        const pending = s.waitFor((x) => x.windows.some((w) => w.caption === "b"));
        s.push(state(2, "change", ["a"]));
        s.push(state(3, "change", ["a", "b"]));
        await expect(pending).resolves.toMatchObject({ seq: 3 });
    });

    it("times out with the last state in the message", async () => {
        const s = new StateStream();
        s.push(state(7, "change", ["only-this"]));
        await expect(s.waitFor(() => false, { timeoutMs: 20, description: "never" }))
            .rejects.toThrow(/never[\s\S]*only-this/);
    });
});

describe("tile helpers", () => {
    const r = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
    const leaf = (abs: ReturnType<typeof r>): ProbeTile => ({ dir: "f", rel: abs, abs, padding: 4, min: { width: 0.15, height: 0.15 }, windows: [], children: [] });

    it("lists leaves left to right", () => {
        const a = leaf(r(0, 0, 50, 100));
        const b = leaf(r(50, 0, 50, 50));
        const c = leaf(r(50, 50, 50, 50));
        const root: ProbeTile = {
            dir: "h", rel: r(0, 0, 100, 100), abs: r(0, 0, 100, 100), padding: 4, min: { width: 0.15, height: 0.15 }, windows: [],
            children: [a, { dir: "v", rel: r(50, 0, 50, 100), abs: r(50, 0, 50, 100), padding: 4, min: { width: 0.15, height: 0.15 }, windows: [], children: [b, c] }],
        };
        expect(leaves(root)).toEqual([a, b, c]);
    });

    it("checks containment with tolerance", () => {
        expect(contains(r(0, 0, 100, 100), r(4, 4, 92, 92))).toBe(true);
        expect(contains(r(0, 0, 100, 100), r(-0.5, 0, 100.5, 100))).toBe(true);
        expect(contains(r(0, 0, 100, 100), r(10, 10, 100, 10))).toBe(false);
    });
});

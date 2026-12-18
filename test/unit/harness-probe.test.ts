// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later

import { afterEach, describe, expect, it, vi } from "vitest";
import {
    contains, leaves, parseProbeLine, Probe, PROBE_MARKER, probeCommandFile, StateStream, type ProbeState, type ProbeTile,
} from "../harness/probe.js";
import type { KWinSession } from "../harness/session.js";

function state(seq: number, reason = "change", captions: string[] = []): ProbeState {
    return {
        seq,
        reason,
        screens: [],
        activeScreen: null,
        currentDesktop: null,
        desktops: [],
        desktopGrid: { columns: 1, rows: 1 },
        currentActivity: "",
        activities: [],
        activeWindow: null,
        cursor: { x: 0, y: 0 },
        windows: captions.map((caption, i) => ({
            id: `{${i}}`, caption, resourceClass: "qml", normal: true, dialog: false, transient: false,
            managed: true, minimized: false, fullScreen: false, maximizeMode: 0, output: "Virtual-1", desktops: [], activities: [],
            frame: { x: 0, y: 0, width: 100, height: 100 }, buffer: { x: 0, y: 0, width: 100, height: 100 },
            client: { x: 0, y: 0, width: 100, height: 100 }, noBorder: false, tiled: false, tile: null, quickTile: null, keepAbove: false, layer: 2,
            opacity: 1, skipTaskbar: false, skipSwitcher: false, skipPager: false,
        })),
        stackingOrder: [],
        tiles: {},
        events: {},
        moves: [],
        hiding: [],
        frames: [],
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

    it("with since, finds a state pushed after the mark that is no longer the latest", async () => {
        const s = new StateStream();
        s.push(state(1, "keyCheck"));
        const mark = s.mark();
        s.push(state(2, "keyCheck"));
        s.push(state(3, "tile"));
        await expect(s.waitFor((x) => x.reason === "keyCheck", { since: mark })).resolves.toMatchObject({ seq: 2 });
        // Without since, only the latest state and later ones count.
        await expect(s.waitFor((x) => x.reason === "keyCheck", { timeoutMs: 20 })).rejects.toThrow(/Timed out/);
    });

    it("with since, ignores states from before the mark and waits for later ones", async () => {
        const s = new StateStream();
        s.push(state(1, "keyCheck"));
        const pending = s.waitFor((x) => x.reason === "keyCheck", { since: s.mark() });
        s.push(state(2, "tile"));
        s.push(state(3, "keyCheck"));
        await expect(pending).resolves.toMatchObject({ seq: 3 });
    });

    it("with since, rejects a mark whose states are no longer kept", async () => {
        const s = new StateStream();
        s.push(state(0));
        for (let i = 1; i <= 1_001; i++) s.push(state(i));
        await expect(s.waitFor(() => true, { since: 0 })).rejects.toThrow(/older than/);
        await expect(s.waitFor((x) => x.seq === 600, { since: 600 })).resolves.toMatchObject({ seq: 600 });
    });

    it("times out with the last state in the message", async () => {
        const s = new StateStream();
        s.push(state(7, "change", ["only-this"]));
        await expect(s.waitFor(() => false, { timeoutMs: 20, description: "never" }))
            .rejects.toThrow(/never[\s\S]*only-this/);
    });
});

describe("StateStream.waitFor, robustness", () => {
    afterEach(() => { vi.useRealTimers(); });

    const throwsUntil = (caption: string) => (x: ProbeState) => x.windows.find((w) => w.caption === caption)!.frame.width > 0;

    it("treats a throwing predicate as no match, on the latest state and on later ones", async () => {
        const s = new StateStream();
        s.push(state(1, "change", ["a"]));
        const b = s.waitFor(throwsUntil("b"));
        const a = s.waitFor((x) => x.seq === 3);
        s.push(state(2, "change", ["a"]));
        s.push(state(3, "change", ["a", "b"]));
        await expect(a).resolves.toMatchObject({ seq: 3 });
        await expect(b).resolves.toMatchObject({ seq: 3 });
    });

    it("shows the predicate's last error on timeout", async () => {
        const s = new StateStream();
        s.push(state(1));
        await expect(s.waitFor(throwsUntil("b"), { timeoutMs: 20 })).rejects.toThrow(/Last predicate error: TypeError/);
    });

    it("can be cancelled: it rejects with the reason, stops its timer and ignores later states", async () => {
        vi.useFakeTimers();
        const s = new StateStream();
        const cancel = new AbortController();
        const pending = s.waitFor((x) => x.seq === 2, { signal: cancel.signal });
        expect(vi.getTimerCount()).toBe(1);
        cancel.abort(new Error("gave up"));
        await expect(pending).rejects.toThrow("gave up");
        expect(vi.getTimerCount()).toBe(0);
        s.push(state(2));
        await expect(s.waitFor(() => true, { signal: cancel.signal })).resolves.toMatchObject({ seq: 2 });
        await expect(s.waitFor(() => false, { signal: cancel.signal })).rejects.toThrow("gave up");
    });
});

describe("Probe requests", () => {
    afterEach(() => { vi.useRealTimers(); });

    it("cancel their waiter when the shortcut can't be invoked", async () => {
        vi.useFakeTimers();
        let listener: (line: string) => void = () => {};
        const session = {
            onLine: (l: typeof listener) => { listener = l; },
            loadScript: async () => { listener(`js: ${PROBE_MARKER}${JSON.stringify(state(1, "start"))}`); },
            invokeShortcut: async () => { throw new Error("no kglobalaccel"); },
        } as unknown as KWinSession;
        const probe = await Probe.load(session);
        await expect(probe.dump()).rejects.toThrow("no kglobalaccel");
        expect(vi.getTimerCount()).toBe(0);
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

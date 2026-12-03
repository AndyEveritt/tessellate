// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// 20 tiled windows across two screens, and 2 floating ones over each
// (PLAN.md, Testing strategy, Performance): what a headless KWin can say
// of frame times. For each
// keyboard operation: Tessellate's own time per tick (the debug setting
// logs it, Controller.timed), and the time from the shortcut to the last
// configure reaching a client. With 20 windows, an operation still
// configures only the windows it changes, once each. The headless session
// renders in software on a shared CPU, so the time bounds are generous:
// they catch a tick gone quadratic or a layout that never settles, not a
// slow frame; those are for a person on real hardware (PLAN.md). The
// numbers go to test-artifacts/performance-load/load.md.

import { rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
    ConfigureMeter, KWinSession, openTestWindow, Probe, REPO_ROOT, windowByCaption, type ProbeState, type ProbeWindow,
} from "../harness/index.js";
import { installPackage, messagesFromPackage, run, STARTED, until } from "../harness/package.js";
import { describeWithKWin } from "../harness/require-kwin.js";

const PER_SCREEN = 10;
const FLOATING = 2;
const OUTPUTS = ["Virtual-0", "Virtual-1"];
const TICK = /Tessellate debug: tick (\d+) ms$/;

/**
 * Generous bounds, in ms. A tick: the script's own work in one turn of
 * KWin's event loop, internal windows it shows included (the focus frame,
 * the move indicator: KWin makes a window for each, which costs most of a
 * tick here). Settled: the shortcut to the last configure.
 */
const MAX_TICK_MS = 250;
const MAX_SETTLED_MS = 3_000;

describeWithKWin("20 tiled windows on two screens, in a real KWin", () => {
    let session: KWinSession;
    let probe: Probe;
    let meter: ConfigureMeter;
    const table: string[] = [];

    const key = (name: string) => session.invokeShortcut(`Tessellate ${name}`);
    const titles = OUTPUTS.flatMap((_, o) => Array.from({ length: PER_SCREEN }, (_x, i) => `w${o}-${i}`));
    const tiledAll = (s: ProbeState) => titles.every((t) => windowByCaption(s, t)?.tiled);
    const biggest = (s: ProbeState, output: string): ProbeWindow | undefined => s.windows
        .filter((w) => w.output === output && w.tiled && titles.indexOf(w.caption) >= 0)
        .sort((a, b) => b.frame.width * b.frame.height - a.frame.width * a.frame.height)[0];
    const activate = async (caption: string) => {
        await probe.invoke("activate", { caption });
        await meter.quiet((s) => windowByCaption(s, caption)?.id === s.activeWindow);
    };
    /** What a window shows of an operation: its size, tile, focus and minimised state. */
    const look = (s: ProbeState, w: ProbeWindow) => JSON.stringify([w.frame.width, w.frame.height, w.output, w.tile, w.id === s.activeWindow, w.minimized]);

    /**
     * Runs a shortcut and checks it: each window configured at most once,
     * none whose size, tile, focus and minimised state stayed; no tick of
     * Tessellate's over MAX_TICK_MS; settled within MAX_SETTLED_MS.
     */
    async function op(name: string, shortcut: string): Promise<void> {
        await meter.quiet();
        const before = new Map(probe.latest().windows.map((w) => [w.caption, look(probe.latest(), w)]));
        const logged = session.lines.length;
        const { counts, state, lastMs } = await meter.count(() => key(shortcut));
        const ticks = session.lines.slice(logged).map((l) => TICK.exec(l)).filter((m) => m !== null).map((m) => Number(m[1]));
        const changed = [...meter.windows.keys()].filter((t) => {
            const w = windowByCaption(state, t);
            return !!w && before.get(t) !== look(state, w);
        });
        const configured = Object.entries(counts).filter(([, n]) => n > 0).map(([t]) => t);
        const total = ticks.reduce((a, b) => a + b, 0);
        table.push(`| ${name} | ${changed.length} | ${configured.length} | ${ticks.length} | ${total} | ${Math.max(0, ...ticks)} | ${lastMs} |`);
        expect(Object.entries(counts).filter(([, n]) => n > 1), `${name}: windows configured more than once`).toEqual([]);
        expect(configured.filter((t) => changed.indexOf(t) < 0), `${name}: windows configured that didn't change`).toEqual([]);
        expect(Math.max(0, ...ticks), `${name}: longest tick (ms)`).toBeLessThanOrEqual(MAX_TICK_MS);
        expect(lastMs, `${name}: shortcut to the last configure (ms)`).toBeLessThanOrEqual(MAX_SETTLED_MS);
    }

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, "test-artifacts/.build/performance-load-data");
        rmSync(data, { recursive: true, force: true });
        const mainQml = await installPackage(data);
        // Small minimums, so 10 windows fit a screen without the engine refusing a split.
        const kwinrc = ["[Script-tessellate]", "debug=true", "minimumWindowWidth=100", "minimumWindowHeight=100"];
        session = await KWinSession.start({ name: "performance-load", outputs: 2, width: 1920, height: 1080, kwinrc });
        probe = await Probe.load(session);
        meter = new ConfigureMeter(probe);
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => session.lines.some((l) => l.endsWith(STARTED)));
        for (const [o, output] of OUTPUTS.entries()) {
            for (let i = 0; i < PER_SCREEN; i++) {
                // Each new window splits the biggest one there, as a user keeps windows usable.
                const big = biggest(probe.latest(), output);
                if (big) await activate(big.caption);
                const title = `w${o}-${i}`;
                meter.add(await openTestWindow(session, { title, width: 400, height: 300, trace: true }, probe));
                await meter.quiet((s) => !!windowByCaption(s, title)?.tiled);
                // The first on the second screen opens on the first, beside the one focused there.
                if (o > 0 && i === 0) {
                    await key("Move to Screen Right");
                    await meter.quiet((s) => windowByCaption(s, title)?.output === output);
                }
            }
            // Fixed-size windows float, over the tiled ones (layers.ts constrains each pair).
            for (let i = 0; i < FLOATING; i++) {
                const title = `f${o}-${i}`;
                meter.add(await openTestWindow(session, { title, width: 300, height: 200, fixed: true, trace: true }, probe));
                await meter.quiet((s) => windowByCaption(s, title)?.output === output);
            }
        }
        await meter.quiet(tiledAll);
    }, 180_000);

    afterAll(async () => {
        if (session) {
            const head = ["| Operation | Windows changed | Windows configured | Ticks | Tick time, total (ms) | Longest tick (ms) | Shortcut to last configure (ms) |", "| --- | --- | --- | --- | --- | --- | --- |"];
            writeFileSync(path.join(session.artifactsDir, "load.md"), [...head, ...table, ""].join("\n"));
            expect(messagesFromPackage(session)).toEqual([]);
        }
        await session?.stop();
    });

    it("focus moves, rotations, resizes and moves: each changed window configured once, the other windows not at all", async () => {
        await activate(biggest(probe.latest(), "Virtual-0")!.caption);
        for (let i = 0; i < 2; i++) {
            await op("Focus Right", "Focus Right");
            await op("Focus Left", "Focus Left");
        }
        await op("Meta+O (rotate)", "Toggle Orientation");
        await op("Meta+O (rotate again, reversing)", "Toggle Orientation");
        await op("Meta+Shift+O (rotate back)", "Rotate Counterclockwise");
        await op("Meta+Shift+O (rotate back to the start)", "Rotate Counterclockwise");
        await op("Meta+Alt+Shift+Right (resize)", "Resize Right");
        await op("Meta+Alt+Shift+Left (resize back)", "Resize Left");
        await op("Meta+Shift+Left (move)", "Move Left");
        await op("Meta+Shift+Right (move back)", "Move Right");
    });

    it("monocle, Meta+Y and moving to the other screen, with 10 tiled windows on each", async () => {
        await op("Meta+M (monocle on)", "Toggle Monocle");
        await op("Meta+/ (next)", "Next");
        await op("Meta+M (monocle off)", "Toggle Monocle");
        await op("Meta+Y (tiling off)", "Toggle Tiling");
        await op("Meta+Y (tiling on)", "Toggle Tiling");
        await op("Meta+Ctrl+Alt+Right (to the other screen)", "Move to Screen Right");
        await op("Meta+Ctrl+Alt+Left (back)", "Move to Screen Left");
    });

    it("focus moves with no focus frame (highlight Off): what the frame's own window costs a tick", async () => {
        const logged = session.lines.length;
        await run("kwriteconfig6", ["--file", "kwinrc", "--group", "Script-tessellate", "--key", "highlight", "Off"], { XDG_CONFIG_HOME: session.dirs.config });
        await until(session, "highlight Off", () => session.lines.slice(logged).some((l) => l.includes("Tessellate debug: settings") && l.includes(`"highlight":"Off"`)));
        for (let i = 0; i < 2; i++) {
            await op("Focus Right (highlight Off)", "Focus Right");
            await op("Focus Left (highlight Off)", "Focus Left");
        }
    });
});

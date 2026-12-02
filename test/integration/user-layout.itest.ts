// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The user's own custom-tile layout (KWin's Meta+T editor) is theirs:
// whenever Tessellate stops tiling a desktop (Meta+Y, unload, disabled in
// the KWin Scripts settings), the layout the desktop had just before it
// took it over comes back, with any edit the user made meanwhile, and a
// logout, a KWin restart or a crash while Tessellate tiles doesn't lose it,
// though KWin saves Tessellate's tiles to kwinrc (KWIN-NOTES.md 28, 160).
// Each layout is made through the tile API, as the editor does, and every
// assertion is on the tile tree the probe reports.

import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
    KWinSession, openTestWindow, Probe, REPO_ROOT, windowByCaption,
    type ProbeTile, type Rect, type TestWindow,
} from "../harness/index.js";
import { installPackage, messagesFromPackage, run, scripting, STARTED, STOPPED, until } from "../harness/package.js";
import { describeWithKWin } from "../harness/require-kwin.js";

const OUT = "Virtual-0";

/**
 * A root's layout as KWin saves it (KWIN-NOTES.md 160): each group's
 * direction, each tile's relative geometry, the root's padding. With
 * `exact`, also what KWin keeps only while it runs: leaves' directions
 * and minimum sizes.
 */
function layoutOf(t: ProbeTile | null, exact: boolean): unknown {
    const n = (x: number) => Math.round(x * 1e6) / 1e6;
    const tile = (x: ProbeTile): unknown => ({
        ...(x.children.length > 0 || exact ? { dir: x.dir } : {}),
        rel: [x.rel.x, x.rel.y, x.rel.width, x.rel.height].map(n),
        padding: x.padding,
        ...(exact ? { min: [n(x.min.width), n(x.min.height)] } : {}),
        children: x.children.map(tile),
    });
    return t && tile(t);
}

describeWithKWin("the user's custom-tile layout outlives Tessellate's tiling", () => {
    const data = path.join(REPO_ROOT, "test-artifacts/.build/user-layout-data");
    let session: KWinSession;
    let probe: Probe;
    let mainQml = "";
    const windows: TestWindow[] = [];

    /** Whether Tessellate runs (a crash stops it with no word). */
    let running = false;
    const count = (line: string) => session.lines.filter((l) => l.endsWith(line)).length;
    const load = async () => {
        const n = count(STARTED);
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => count(STARTED) > n);
        running = true;
    };
    const unload = async () => {
        const n = count(STOPPED);
        await session.unloadScript("tessellate");
        await until(session, STOPPED, () => count(STOPPED) > n);
        running = false;
    };
    /** As the KWin Scripts settings page does: [Plugins] tessellateEnabled, then Scripting.start. */
    const setEnabled = async (enabled: boolean) => {
        const marker = enabled ? STARTED : STOPPED;
        const n = count(marker);
        await run("kwriteconfig6", ["--file", "kwinrc", "--group", "Plugins", "--key", "tessellateEnabled", String(enabled)], { XDG_CONFIG_HOME: session.dirs.config });
        await scripting(session, "start");
        await until(session, marker, () => count(marker) > n);
        running = enabled;
    };
    const tree = async (desktop: string) => await probe.invoke("tree", { output: OUT, desktop }) as ProbeTile;
    const setDesktop = async (desktop: string) => {
        await probe.invoke("setDesktop", { desktop });
        await probe.waitFor((s) => s.currentDesktop === desktop, { description: `desktop ${desktop} shown` });
    };
    const open = async (title: string) => {
        windows.push(await openTestWindow(session, { title, width: 400, height: 300 }, probe));
    };
    const tiled = (captions: string[]) => probe.waitFor((s) => captions.every((c) => windowByCaption(s, c)?.tiled),
        { description: `${captions.join(", ")} tiled` });
    const untiled = (captions: string[]) => probe.waitFor((s) => captions.every((c) => windowByCaption(s, c)?.tile === null),
        { description: `${captions.join(", ")} untiled` });
    const closeAll = async () => {
        await Promise.all(windows.map((w) => w.close()));
        windows.length = 0;
    };
    const col = (x: number, width: number): Rect => ({ x, y: 0, width, height: 1 });

    /**
     * A layout of the user's, made as the Meta+T editor makes one, unlike
     * any Tessellate builds: `left` wide on the left, a column on the
     * right split at `top`, the root's padding `padding`.
     */
    const edit = async (desktop: string, left: number, top: number, padding: number) => {
        const at = (path: number[]) => ({ output: OUT, desktop, at: path });
        await probe.invoke("reset", { output: OUT, desktop });
        await probe.invoke("split", { ...at([]), dir: "h" });
        await probe.invoke("setGeometry", { ...at([0]), rel: col(0, left) });
        await probe.invoke("split", { ...at([1]), dir: "v" });
        await probe.invoke("setGeometry", { ...at([1, 0]), rel: { x: left, y: 0, width: 1 - left, height: top } });
        await probe.invoke("setPadding", { ...at([]), padding });
        const t = await tree(desktop);
        expect(t.children[0]?.rel.width).toBeCloseTo(left, 6);
        return t;
    };
    /** Waits until KWin has saved the root's tiles to kwinrc (its 2 s timer, KWIN-NOTES.md 160) as `want` says. */
    const kwinSaved = async (desktop: string, what: string, want: (tiles: string) => boolean) => {
        const read = () => {
            const kwinrc = readFileSync(path.join(session.dirs.config, "kwinrc"), "utf8");
            const group = kwinrc.split(/^(?=\[)/m).find((g) => g.startsWith(`[Tiling][${desktop}]`));
            return /^tiles=(.*)$/m.exec(group ?? "")?.[1] ?? "";
        };
        try {
            // Its timer is 2 s; a machine under load can take several times that.
            await until(session, `KWin to save ${what}`, () => want(read()), 20_000);
        } catch {
            throw new Error(`timed out waiting for KWin to save ${what} on desktop ${desktop}; kwinrc has:\n${readFileSync(path.join(session.dirs.config, "kwinrc"), "utf8")}`);
        }
        return read();
    };

    beforeAll(async () => {
        rmSync(data, { recursive: true, force: true });
        mainQml = await installPackage(data);
        session = await KWinSession.start({
            name: "user-layout",
            outputs: 1,
            width: 1600,
            height: 900,
            // KWin finds the installed copy here when it is enabled in kwinrc, as on a desktop.
            extraEnv: { XDG_DATA_DIRS: `${data}:${process.env.XDG_DATA_DIRS ?? "/usr/local/share:/usr/share"}` },
        });
        probe = await Probe.load(session);
    });

    afterAll(async () => {
        await session?.stop();
    });

    it("A: an edit made while Meta+Y has tiling off comes back when tiling goes on and off again", async () => {
        const d = (await probe.dump()).currentDesktop!;
        const before = layoutOf(await edit(d, 0.3, 0.6, 6), true);
        await load();
        try {
            await open("a1");
            await open("a2");
            await tiled(["a1", "a2"]);
            await session.invokeShortcut("Tessellate Toggle Tiling");
            await untiled(["a1", "a2"]);
            expect(layoutOf(await tree(d), true)).toEqual(before);
            // With tiling off, the user edits the layout.
            const edited = layoutOf(await edit(d, 0.62, 0.25, 10), true);
            await session.invokeShortcut("Tessellate Toggle Tiling");
            await tiled(["a1", "a2"]);
            expect(layoutOf(await tree(d), true)).not.toEqual(edited);
            await session.invokeShortcut("Tessellate Toggle Tiling");
            await untiled(["a1", "a2"]);
            expect(layoutOf(await tree(d), true)).toEqual(edited);
            // Back on, for the next case's load.
            await session.invokeShortcut("Tessellate Toggle Tiling");
            await tiled(["a1", "a2"]);
            expect(messagesFromPackage(session)).toEqual([]);
        } finally {
            await unload();
            await closeAll();
        }
    });

    it("B: a layout made while Tessellate isn't loaded comes back when it is unloaded, and when it is disabled in the settings", async () => {
        const d = (await probe.dump()).currentDesktop!;
        await open("b1");
        await open("b2");
        try {
            const made = layoutOf(await edit(d, 0.4, 0.7, 5), true);
            await load();
            await tiled(["b1", "b2"]);
            await unload();
            await untiled(["b1", "b2"]);
            expect(layoutOf(await tree(d), true)).toEqual(made);

            const again = layoutOf(await edit(d, 0.55, 0.35, 7), true);
            await setEnabled(true);
            await tiled(["b1", "b2"]);
            await setEnabled(false);
            await untiled(["b1", "b2"]);
            expect(layoutOf(await tree(d), true)).toEqual(again);
            expect(messagesFromPackage(session)).toEqual([]);
        } finally {
            await run("kwriteconfig6", ["--file", "kwinrc", "--group", "Plugins", "--key", "tessellateEnabled", "--delete"], { XDG_CONFIG_HOME: session.dirs.config });
            if (running) await unload();
            await closeAll();
        }
    });

    /**
     * On two desktops, each with a layout of its own: Tessellate tiles
     * both, KWin saves its tiles, and KWin stops while it tiles, cleanly
     * (a logout: the windows close first) or not (a crash). After the
     * restart, unloading Tessellate gives each desktop its own layout back.
     */
    const restartCase = async (crash: boolean) => {
        const d1 = (await probe.dump()).currentDesktop!;
        const d2 = await probe.invoke("createDesktop", { name: crash ? "crash" : "logout" }) as string;
        try {
            const mine = {
                [d1]: layoutOf(await edit(d1, 0.35, 0.45, 9), false),
                [d2]: layoutOf(await edit(d2, 0.7, 0.2, 3), false),
            };
            await load();
            for (const d of [d2, d1]) {
                await setDesktop(d);
                await open(`${d}-x`);
                await open(`${d}-y`);
                await tiled([`${d}-x`, `${d}-y`]);
            }
            if (crash) {
                // A stack on d2: its tab bar's tile is below KWin's minimum tile size, which KWin enlarges as it reads it back.
                await setDesktop(d2);
                await probe.invoke("activate", { caption: `${d2}-y` });
                await probe.waitFor((s) => windowByCaption(s, `${d2}-y`)?.id === s.activeWindow, { description: "y active" });
                await session.invokeShortcut("Tessellate Toggle Stack");
                await open(`${d2}-z`);
                await probe.waitFor((s) => (s.tiles[OUT]?.children[1]?.children.length ?? 0) === 2 && !!windowByCaption(s, `${d2}-z`)?.tiled,
                    { description: "y and z stacked on d2" });
                await setDesktop(d1);
            }
            // KWin has saved Tessellate's tiles (two columns, padding 8) over the user's, for both desktops.
            await kwinSaved(d1, "Tessellate's tiles", (t) => t.includes('"width":0.5'));
            await kwinSaved(d2, "Tessellate's tiles", (t) => t.includes('"width":0.5') && (!crash || t.includes('"vertical"')));
            if (!crash) {
                // A logout: every app's windows close first (Tessellate empties the shown desktop's root), then KWin stops.
                await closeAll();
                await probe.waitFor((s) => s.currentDesktop === d1 && s.tiles[OUT]?.children.length === 0, { description: "d1's root empty" });
                // Taking out a root's last tile isn't saved (KWIN-NOTES.md 170): KWin saved the root empty if the
                // windows closed within its 2 s, as at a quick logout, else with the one tile Tessellate had left.
                await kwinSaved(d1, "Tessellate's last tiles", (t) => t.endsWith('"tiles":[]}') || t.endsWith('"tiles":[{"width":1}]}'));
            }
            await session.restart({ crash });
            running = false;
            windows.length = 0;
            probe = await Probe.load(session);
            // KWin has built Tessellate's tiles from kwinrc, not the user's layouts.
            for (const d of [d1, d2]) expect(layoutOf(await tree(d), false), `desktop ${d}`).not.toEqual(mine[d]);
            await load();
            await unload();
            for (const d of [d1, d2]) expect(layoutOf(await tree(d), false), `desktop ${d}`).toEqual(mine[d]);
            // And KWin saves them so, for the next login.
            for (const d of [d1, d2]) await kwinSaved(d, "the user's layout", (t) => t.includes('"layoutDirection":"vertical"'));
            expect(messagesFromPackage(session)).toEqual([]);
        } finally {
            if (running) await unload();
            await closeAll();
            await setDesktop(d1);
            await probe.invoke("removeDesktop", { desktop: d2 });
        }
    };

    it("a logout while Tessellate tiles two desktops keeps each one's layout", async () => {
        await restartCase(false);
    }, 60_000);

    it("a KWin crash while Tessellate tiles two desktops keeps each one's layout", async () => {
        await restartCase(true);
    }, 60_000);

    it("B after a restart: a layout made while Tessellate isn't loaded, kept over a logout, comes back when it is unloaded", async () => {
        const d = (await probe.dump()).currentDesktop!;
        const made = layoutOf(await edit(d, 0.45, 0.55, 2), false);
        await kwinSaved(d, "the user's layout", (t) => t.includes('"width":0.45'));
        await session.restart();
        probe = await Probe.load(session);
        expect(layoutOf(await tree(d), false)).toEqual(made);
        await open("r1");
        await open("r2");
        try {
            await load();
            await tiled(["r1", "r2"]);
            await unload();
            await untiled(["r1", "r2"]);
            expect(layoutOf(await tree(d), false)).toEqual(made);
        } finally {
            if (running) await unload();
            await closeAll();
        }
    });
});

// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// What Tessellate remembers across logouts (PLAN.md, Saved state): tiling
// off, monocle and a tree by app id, in $XDG_STATE_HOME/tessellate/state.ini.
// A KWin restart stands for a logout and login, with fresh windows of the
// same apps opened in another order; then a script reload, a damaged file
// and a lock left by a crash. Everything is asserted on what the probe
// reports of KWin's tiles and windows.

import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
    KWinSession, openTestWindow, Probe, REPO_ROOT, windowByCaption,
    type ProbeState, type ProbeTile, type TestWindowOptions,
} from "../harness/index.js";
import { installPackage, messagesFromPackage, STARTED, STOPPED, until } from "../harness/package.js";
import { describeWithKWin } from "../harness/require-kwin.js";

const OUT = "Virtual-0";

/** The root's tree with captions: row[...], column[...], a leaf's captions sorted and joined by "+", "_" for none. */
function treeOf(s: ProbeState): string {
    const captions = new Map(s.windows.map((w) => [w.id, w.caption]));
    const show = (t: ProbeTile): string => {
        if (t.children.length === 0) return t.windows.length > 0 ? t.windows.map((id) => captions.get(id) ?? id).sort().join("+") : "_";
        return `${t.dir === "v" ? "column" : "row"}[${t.children.map(show).join(", ")}]`;
    };
    const root = s.tiles[OUT];
    if (!root || root.children.length === 0) return "empty";
    if (root.children.length === 1 && root.children[0]!.children.length === 0) return show(root.children[0]!);
    return show(root);
}

describeWithKWin("Tessellate remembers tiling, monocle and trees across logouts", () => {
    let session: KWinSession;
    let probe: Probe;
    let mainQml = "";
    let file = "";
    const desktops: string[] = [];

    const count = (line: string) => session.lines.filter((l) => l.endsWith(line)).length;
    const load = async () => {
        const n = count(STARTED);
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => count(STARTED) > n);
    };
    const unload = async () => {
        const n = count(STOPPED);
        await session.unloadScript("tessellate");
        await until(session, STOPPED, () => count(STOPPED) > n);
        // Every window untiled and none hidden, monocle's on d3 too, which isn't shown (KWIN-NOTES.md 153).
        await probe.waitFor((s) => ["a2", "b2", "c2", "loose", "m1", "m2"].every((c) => {
            const w = windowByCaption(s, c);
            return !!w && w.tile === null && !w.minimized;
        }), { description: "every window untiled and unminimised" });
    };
    const open = (title: string, app: string, opts: Partial<TestWindowOptions> = {}) =>
        openTestWindow(session, { title, app, width: 400, height: 300, ...opts }, probe);
    const tree = (want: string) => probe.waitFor((s) => treeOf(s) === want, { description: want });
    const shortcut = async (caption: string, name: string) => {
        await probe.invoke("activate", { caption });
        await probe.waitFor((s) => windowByCaption(s, caption)?.id === s.activeWindow, { description: `${caption} active` });
        await session.invokeShortcut(name);
    };
    /** The state document Tessellate saved last, or null. QSettings quotes the value as a JSON string literal would. */
    const saved = (): { version: number; workspaces: Record<string, unknown>[] } | null => {
        if (!existsSync(file)) return null;
        const line = readFileSync(file, "utf8").split("\n").find((l) => l.startsWith("state="));
        return line ? JSON.parse(JSON.parse(line.slice("state=".length)) as string) as { version: number; workspaces: Record<string, unknown>[] } : null;
    };
    const savedFor = (desktop: string) => saved()?.workspaces.find((w) => w.desktop === desktop && w.output === OUT);
    const waitSaved = (what: string, done: () => boolean) => until(session, `saved: ${what}`, () => {
        try {
            return done();
        } catch {
            return false;
        }
    });

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, "test-artifacts/.build/persistence-data");
        rmSync(data, { recursive: true, force: true });
        mainQml = await installPackage(data);
        session = await KWinSession.start({ name: "persistence", outputs: 1, width: 1600, height: 900 });
        file = path.join(session.dirs.state, "tessellate/state.ini");
        probe = await Probe.load(session);
        desktops.push((await probe.dump()).currentDesktop!);
        for (const name of ["two", "three"]) desktops.push(await probe.invoke("createDesktop", { name }) as string);
        await load();
    });

    afterAll(async () => {
        await session?.stop();
    });

    it("saves a tree by app id, tiling off and monocle, and after a KWin restart puts them back with fresh windows in another order", async () => {
        const [d1, d2, d3] = desktops as [string, string, string];
        await open("a", "a.test");
        await open("b", "b.test");
        await open("c", "b.test");
        await tree("row[a, column[b, c]]");
        await shortcut("c", "Tessellate Grow Selection");
        await session.invokeShortcut("Tessellate Toggle Stack");
        await tree("row[a, column[_, b+c]]");
        // The user drags the edge (as the Meta+T editor or a drag writes the tile): a gets 0.3.
        await probe.invoke("setGeometry", { output: OUT, at: [0], rel: { x: 0, y: 0, width: 0.3, height: 1 } });
        await waitSaved("the tree", () => {
            const layout = savedFor(d1)?.layout as { weights: number[]; children: unknown[] } | undefined;
            return Math.abs((layout?.weights[0] ?? 0) - 0.3) < 0.01
                && JSON.stringify(layout?.children) === JSON.stringify([{ app: "test.a.qml" }, { stack: ["test.b.qml", "test.b.qml"], active: 0 }]);
        });
        await probe.invoke("setDesktop", { desktop: d2 });
        await session.invokeShortcut("Tessellate Toggle Tiling");
        await probe.invoke("setDesktop", { desktop: d3 });
        await session.invokeShortcut("Tessellate Toggle Monocle");
        await waitSaved("the flags", () => savedFor(d2)?.tiling === false && savedFor(d3)?.monocle === true);

        await session.restart();
        probe = await Probe.load(session);
        await load();
        expect((await probe.dump()).desktops.map((d) => d.id)).toEqual(desktops);
        await probe.invoke("setDesktop", { desktop: d1 });
        await open("c2", "b.test");
        await open("a2", "a.test");
        await tree("row[c2, a2]");
        await open("b2", "b.test");
        const s = await tree("row[a2, column[_, b2+c2]]");
        expect(s.tiles[OUT]!.children[0]!.rel.width).toBeCloseTo(0.3, 2);

        await probe.invoke("setDesktop", { desktop: d2 });
        await open("loose", "x.test");
        const loose = await probe.waitFor((x) => windowByCaption(x, "loose")?.desktops[0] === d2, { description: "loose on d2" });
        expect(windowByCaption(loose, "loose")?.tiled).toBe(false);

        await probe.invoke("setDesktop", { desktop: d3 });
        await open("m1", "m.test");
        await open("m2", "m.test");
        await probe.waitFor((x) => {
            const [m1, m2] = [windowByCaption(x, "m1"), windowByCaption(x, "m2")];
            return !!m1 && !!m2 && m1.minimized && !m2.minimized && m2.frame.width === 1600 - 16;
        }, { description: "m2 alone on screen, full width, m1 minimised: monocle" });
        await probe.invoke("setDesktop", { desktop: d1 });
    });

    it("puts the tree back when the script is unloaded and loaded again, with the windows that are open", async () => {
        await unload();
        await load();
        const s = await tree("row[a2, column[_, b2+c2]]");
        expect(s.tiles[OUT]!.children[0]!.rel.width).toBeCloseTo(0.3, 2);
    });

    it("starts afresh from a damaged file, saying so, and writes a whole one on the next change", async () => {
        await unload();
        writeFileSync(file, '[General]\nstate="{\\"version\\":1,\\"worksp\n');
        await load();
        await until(session, "the warning", () => session.lines.some((l) => l.includes("Tessellate: saved state: not JSON")));
        const tiled = await probe.waitFor((x) => ["a2", "b2", "c2"].every((c) => windowByCaption(x, c)?.tiled), { description: "a2, b2 and c2 tiled" });
        const before = treeOf(tiled);
        await shortcut("a2", "Tessellate Toggle Orientation");
        await probe.waitFor((x) => treeOf(x) !== before, { description: "flipped" });
        await waitSaved("a new file", () => saved()?.version === 1 && !!savedFor(desktops[0]!)?.layout);
        expect(messagesFromPackage(session)).toEqual([]);
    });

    it("waits to write until a lock left by a crash can be taken over, with KWin never blocked", async () => {
        await unload();
        const before = readFileSync(file, "utf8");
        const lock = `${file}.lock`;
        // Empty, as a crash while it was being made leaves it: Settings waits until it is 30 s old (KWIN-NOTES.md 148).
        writeFileSync(lock, "");
        const t0 = Date.now();
        await load();
        const tiled = await probe.waitFor((x) => ["a2", "b2", "c2"].every((c) => windowByCaption(x, c)?.tiled), { description: "a2, b2 and c2 tiled" });
        await shortcut("a2", "Tessellate Toggle Orientation");
        await probe.waitFor((x) => treeOf(x) !== treeOf(tiled), { description: "flipped" });
        // KWin answers at once: the write was put off, not blocked.
        const t1 = Date.now();
        await probe.dump();
        expect(Date.now() - t1).toBeLessThan(2_000);
        expect(readFileSync(file, "utf8")).toBe(before);
        await until(session, "the deferred write", () => readFileSync(file, "utf8") !== before, 45_000);
        expect(Date.now() - t0).toBeGreaterThan(30_000);
        expect(existsSync(lock)).toBe(false);
        expect(messagesFromPackage(session)).toEqual([]);
    }, 70_000);
});

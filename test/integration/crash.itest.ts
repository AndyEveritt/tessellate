// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Environment matrix (PLAN.md, Testing strategy): KWin crash recovery, and
// a plain restart (a logout and login). KWin is killed (SIGKILL: nothing
// saved on the way out) or stopped, started again on the same folders,
// and Tessellate loaded again, as KWin loads an enabled script at its
// start. Clients lose their connection and go, so the apps are opened
// again, in another order. Asserted on what the probe reports: the tree
// comes back, and stopping Tessellate afterwards gives back the user's own
// custom-tile layout from before it first ran, not the layout Tessellate
// left in KWin's tiles (which KWin saves to kwinrc and reads back,
// KWIN-NOTES.md 28, 160; user-layout.itest.ts tries every way that layout
// can go).

import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
    KWinSession, openTestWindow, Probe, REPO_ROOT, settled, tessellateErrors, windowByCaption,
    type ProbeState, type ProbeTile,
} from "../harness/index.js";
import { installPackage, STARTED, STOPPED, until } from "../harness/package.js";
import { describeWithKWin } from "../harness/require-kwin.js";

const OUT = "Virtual-0";

/** The root's shape without windows: each group's direction and its children's extents along it, to 1/1000. */
function shape(t: ProbeTile | null | undefined): string {
    if (!t || t.children.length === 0) return "x";
    const along = (c: ProbeTile) => Math.round((t.dir === "v" ? c.rel.height : c.rel.width) * 1000);
    return `${t.dir}(${t.children.map((c) => `${along(c)}:${shape(c)}`).join(",")})`;
}

describeWithKWin("Tessellate after a KWin crash and a restart", () => {
    let session: KWinSession;
    let probe: Probe;
    let mainQml = "";
    /** KWin's own layout of a new output: three columns, 0.25/0.5/0.25. */
    let user = "";

    const count = (line: string) => session.lines.filter((l) => l.endsWith(line)).length;
    const load = async () => {
        const n = count(STARTED);
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => count(STARTED) > n);
    };
    const open = async (titles: string[]) => {
        for (const title of titles) await openTestWindow(session, { title, app: `${title.charAt(0)}.test`, width: 400, height: 300 }, probe);
    };
    const tiles = (s: ProbeState) => shape(s.tiles[OUT]);
    /** What KWin has saved of the output's layout in kwinrc (it waits a moment after each change), as shape() prints it. */
    const kwinrc = (): string => {
        const line = readFileSync(path.join(session.dirs.config, "kwinrc"), "utf8").split("\n").find((l) => l.startsWith("tiles="));
        type Saved = { layoutDirection?: string; tiles?: Saved[]; width?: number; height?: number };
        const print = (t: Saved): string => {
            if (!t.tiles || t.tiles.length === 0) return "x";
            const v = t.layoutDirection === "vertical";
            return `${v ? "v" : "h"}(${t.tiles.map((c) => `${Math.round(((v ? c.height : c.width) ?? 1) * 1000)}:${print(c)}`).join(",")})`;
        };
        return line ? print(JSON.parse(line.slice("tiles=".length)) as Saved) : "";
    };
    /** Waits until Tessellate has saved this tree and KWin its layout, so that the next stop finds both on disk. */
    const saved = async (tree: string) => {
        const s = await settled(probe, [], { trees: `${OUT}: ${tree}` });
        const file = path.join(session.dirs.state, "tessellate/state.ini");
        await until(session, "Tessellate's saved state", () => {
            try {
                return readFileSync(file, "utf8").includes("app");
            } catch {
                return false;
            }
        });
        await until(session, `KWin's saved layout ${tiles(s)}`, () => kwinrc() === tiles(s));
    };
    const restart = async (crash: boolean) => {
        await session.restart({ crash });
        probe = await Probe.load(session);
        await load();
    };
    const unloaded = async () => {
        const n = count(STOPPED);
        await session.unloadScript("tessellate");
        await until(session, STOPPED, () => count(STOPPED) > n);
    };

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, "test-artifacts/.build/crash-data");
        rmSync(data, { recursive: true, force: true });
        mainQml = await installPackage(data);
        session = await KWinSession.start({ name: "crash", outputs: 1, width: 1600, height: 900 });
        probe = await Probe.load(session);
        user = tiles(await probe.dump());
        expect(user).toBe("h(250:x,500:x,250:x)");
        await load();
    });

    afterAll(async () => {
        await session?.stop();
    });

    it("after a crash, Tessellate starts again, the tree comes back as the apps reopen, and stopping it gives back the user's layout", async () => {
        await open(["a1", "b1", "c1"]);
        await saved("row[a1, column[b1, c1]]");
        await restart(true);
        // KWin read back Tessellate's last layout.
        expect(tiles(await probe.dump())).not.toBe(user);
        await open(["c2", "b2", "a2"]);
        await settled(probe, ["a2", "b2", "c2"], { trees: `${OUT}: row[a2, column[b2, c2]]` });
        await unloaded();
        const s = await probe.waitFor((x) => tiles(x) === user, { description: `the user's layout, ${user}` });
        expect(["a2", "b2", "c2"].map((c) => windowByCaption(s, c)?.tile)).toEqual([null, null, null]);
        expect(tessellateErrors(session)).toEqual([]);
    });

    it("after a plain restart (a logout and login) too", async () => {
        await load();
        await settled(probe, ["a2", "b2", "c2"], { trees: `${OUT}: row[a2, column[b2, c2]]` });
        await saved("row[a2, column[b2, c2]]");
        await restart(false);
        await open(["a3", "b3"]);
        await settled(probe, ["a3", "b3"], { trees: `${OUT}: row[a3, b3]` });
        await unloaded();
        await probe.waitFor((x) => tiles(x) === user, { description: `the user's layout, ${user}` });
        expect(tessellateErrors(session)).toEqual([]);
    });
});

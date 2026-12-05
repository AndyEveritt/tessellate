// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Environment matrix (PLAN.md, Testing strategy): monitors unplugged and
// plugged in again, and scale and rotation changed, while Tessellate runs.
// A landscape screen (Virtual-0) and a portrait one right of it (Virtual-1).
// An output disabled through KWin's output management (kscreen-doctor, as
// System Settings' Display page does) leaves `workspace.screens` exactly as
// one unplugged does: KWin moves its windows to another output, and back
// when it returns (KWIN-NOTES.md 163). Every step checks, on what the probe
// reports, that each window is tiled, on screen, in a tile of its own
// output, exactly once, and that Tessellate logged nothing; the tests share
// the session and run in order. KWin 6.6 plugs the first monitor back in at
// 0,0, over the other (KWIN-NOTES.md 203), so the tests from that one on
// are KWin 6.7's.

import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
    kscreen, KWinSession, openOn, Probe, REPO_ROOT, screenshot, settled, tessellateErrors, treeOf, windowByCaption,
    type OutputLayout, type ProbeState,
} from "../harness/index.js";
import { installPackage, STARTED, STOPPED, until } from "../harness/package.js";
import { describeWithKWin, itSinceKWin } from "../harness/require-kwin.js";

const LAYOUT: OutputLayout[] = [
    { x: 0, y: 0, width: 1600, height: 900 },
    { x: 1600, y: 0, width: 896, height: 1600 },
];
const [WIDE, TALL] = ["Virtual-0", "Virtual-1"] as const;

describeWithKWin("Tessellate through monitor hotplug, scale and rotation changes", () => {
    let session: KWinSession;
    let probe: Probe;
    const open: string[] = [];

    /** Opens a window of its own app on output and waits until it is tiled there. */
    const openWindow = async (title: string, output: string) => {
        await openOn(session, probe, output, { title, app: `${title}.test` });
        open.push(title);
    };
    const key = (name: string) => session.invokeShortcut(`Tessellate ${name}`);

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, "test-artifacts/.build/hotplug-data");
        rmSync(data, { recursive: true, force: true });
        const mainQml = await installPackage(data);
        session = await KWinSession.start({ name: "hotplug", layout: LAYOUT });
        probe = await Probe.load(session);
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => session.lines.some((l) => l.endsWith(STARTED)));
    });

    afterAll(async () => {
        await session?.stop();
    });

    it("tiles a portrait screen's windows one above the other", async () => {
        await openWindow("a", WIDE);
        await openWindow("b", WIDE);
        await openWindow("c", TALL);
        await openWindow("d", TALL);
        await openWindow("e", TALL);
        await settled(probe, open, { trees: `${WIDE}: row[a, b] | ${TALL}: column[c, row[d, e]]` });
        await screenshot(session, "1-start");
    });

    it("an unplugged monitor's windows are tiled on the one left, and go back with their layout when it is plugged in again", async () => {
        await kscreen(session, `output.${TALL}.disable`);
        const s = await settled(probe, open, { screens: [WIDE], description: "every window tiled on the landscape screen" });
        expect(treeOf(s, WIDE)).toMatch(/^row\[a, /);
        await screenshot(session, "2-unplugged");
        await kscreen(session, `output.${TALL}.enable`);
        await settled(probe, open, { trees: `${WIDE}: row[a, b] | ${TALL}: column[c, row[d, e]]` });
        await screenshot(session, "3-plugged-in");
        // Still tiling there (Polonium #190: after a monitor came back, new windows opened over the old ones).
        await openWindow("f", TALL);
        await settled(probe, open, { trees: `${WIDE}: row[a, b] | ${TALL}: column[column[c, row[d, e]], f]` });
    });

    itSinceKWin([6, 7, 0], "unplugging the monitor with the active window and the selection on it, then the other way round", async () => {
        await probe.invoke("activate", { caption: "e" });
        await probe.waitFor((s) => windowByCaption(s, "e")?.id === s.activeWindow, { description: "e active" });
        await key("Grow Selection");
        await probe.waitFor((s) => !!windowByCaption(s, "Tessellate selection"), { description: "a selection" });
        await kscreen(session, `output.${TALL}.disable`);
        await settled(probe, open, { screens: [WIDE], description: "every window tiled on the landscape screen" });
        await kscreen(session, `output.${TALL}.enable`);
        await settled(probe, open, { trees: `${WIDE}: row[a, b] | ${TALL}: column[column[c, row[d, e]], f]` });
        await key("Shrink Selection");
        // The first screen goes: its windows join the portrait one's, and come back.
        await kscreen(session, `output.${WIDE}.disable`);
        const s = await settled(probe, open, { screens: [TALL], description: "every window tiled on the portrait screen" });
        expect(treeOf(s, TALL)).toContain("column[c, row[d, e]]");
        await kscreen(session, `output.${WIDE}.enable`);
        await settled(probe, open, { trees: `${WIDE}: row[a, b] | ${TALL}: column[column[c, row[d, e]], f]` });
    });

    itSinceKWin([6, 7, 0], "scale changes at runtime (1.5 and 2) keep every layout, each window filling its tile", async () => {
        const trees = `${WIDE}: row[a, b] | ${TALL}: column[column[c, row[d, e]], f]`;
        await kscreen(session, `output.${WIDE}.scale.1.5`, `output.${TALL}.scale.2`);
        await probe.waitFor((s) => s.screens.map((o) => o.scale).join() === "1.5,2", { description: "scales 1.5 and 2" });
        await settled(probe, open, { trees, description: "every window in its tile at scales 1.5 and 2" });
        await screenshot(session, "4-scaled");
        await kscreen(session, `output.${WIDE}.scale.1`, `output.${TALL}.scale.1`);
        await probe.waitFor((s) => s.screens.map((o) => o.scale).join() === "1,1", { description: "scale 1" });
        await settled(probe, open, { trees, description: "back at scale 1" });
    });

    itSinceKWin([6, 7, 0], "rotation at runtime keeps each tree, every window filling its tile on the turned screen", async () => {
        const trees = `${WIDE}: row[a, b] | ${TALL}: column[column[c, row[d, e]], f]`;
        const turned = (s: ProbeState) => s.screens[0]!.geometry.height > s.screens[0]!.geometry.width;
        await kscreen(session, `output.${WIDE}.rotation.left`);
        await probe.waitFor(turned, { description: "the landscape screen turned" });
        await settled(probe, open, { trees, description: "every window in its tile on the turned screen" });
        await screenshot(session, "5-rotated");
        await kscreen(session, `output.${WIDE}.rotation.normal`);
        await probe.waitFor((s) => !turned(s), { description: "turned back" });
        await settled(probe, open, { trees, description: "turned back" });
    });

    itSinceKWin([6, 7, 0], "a stack on the monitor unplugged and monocle on the one left: nothing lost or shown that was hidden, and both as they were after", async () => {
        const activate = async (caption: string) => {
            await probe.invoke("activate", { caption });
            await probe.waitFor((s) => windowByCaption(s, caption)?.id === s.activeWindow, { description: `${caption} active` });
        };
        await activate("d");
        await key("Grow Selection");
        await key("Toggle Stack");
        await activate("a");
        await key("Toggle Monocle");
        const trees = `${WIDE}: a+b | ${TALL}: column[column[c, column[_, d+e]], f]`;
        await settled(probe, open, { trees, hidden: ["b", "e"] });
        await kscreen(session, `output.${TALL}.disable`);
        // Monocle there: one tile, the window arriving last shown (as a new one is), the others hidden.
        const s = await settled(probe, open, { screens: [WIDE], trees: `${WIDE}: a+b+c+d+e+f`, hidden: open, description: "every window in monocle on the screen left" });
        expect(open.filter((c) => !windowByCaption(s, c)?.minimized)).toHaveLength(1);
        await kscreen(session, `output.${TALL}.enable`);
        await settled(probe, open, { trees, hidden: ["b", "e"] });
    });

    it("Tessellate kept running through it all, with nothing in KWin's log", () => {
        expect(session.lines.some((l) => l.endsWith(STOPPED))).toBe(false);
        expect(tessellateErrors(session)).toEqual([]);
    });
});

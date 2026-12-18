// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Tessellate's OSD messages (Osd.qml; PLAN.md, Visual integration) on
// Plasma's real OSD service: the installed package, plasmashell running in
// the session, the keys pressed with emulated input. plasmashell's
// org.kde.osdService emits osdText(icon, text) for every text it shows
// (KWIN-NOTES.md 121), which the test collects. First, without plasmashell,
// the same keys still work and nothing is logged. Screenshots go to
// test-artifacts/osd/.

import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
    gvString, inputFor, KWinSession, openTestWindow, Probe, REPO_ROOT, screenshot, sleep, windowByCaption,
    type InputClient, type Modifier, type SignalMonitor,
} from "../harness/index.js";
import { installPackage, messagesFromPackage, STARTED, until } from "../harness/package.js";
import { describeWithKWin } from "../harness/require-kwin.js";

const OSD_SERVICE = "org.kde.plasmashell";
const OSD_PATH = "/org/kde/osdService";
/** Evdev KEY_SLASH: Meta+/ is Next. */
const SLASH = 53;

describeWithKWin("OSD messages on Plasma's OSD", () => {
    let session: KWinSession;
    let probe: Probe;
    let input: InputClient;
    let osd: SignalMonitor | undefined;

    const press = (key: string | number, modifiers: Modifier[]) => input.keyPress(key, modifiers);
    /** Presses the key, then waits for plasmashell to show [icon, text]. */
    const shows = async (key: string | number, modifiers: Modifier[], icon: string, text: string) => {
        const since = osd!.signals.length;
        await press(key, modifiers);
        await osd!.waitFor((s) => s.member === "org.kde.osdService.osdText" && s.args[0] === icon && s.args[1] === text, { since, timeoutMs: 30_000, description: `osdText ${icon} "${text}"` });
    };
    const tiled = (n: number) => probe.waitFor((s) => s.windows.filter((w) => w.tile).length === n, { description: `${n} windows tiled` });

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, "test-artifacts/.build/osd-data");
        rmSync(data, { recursive: true, force: true });
        const mainQml = await installPackage(data);
        session = await KWinSession.start({ name: "osd", outputs: 1, width: 1600, height: 900 });
        probe = await Probe.load(session);
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => session.lines.some((l) => l.endsWith(STARTED)));
        input = await inputFor(session);
    });

    afterAll(async () => {
        osd?.stop();
        await session?.stop();
    });

    it("without plasmashell, the keys work and nothing is logged", async () => {
        expect(await session.bus.nameHasOwner(OSD_SERVICE)).toBe(false);
        await openTestWindow(session, { title: "a", width: 400, height: 300 }, probe);
        await tiled(1);
        await press("Y", ["Meta"]);
        await tiled(0);
        await press("Y", ["Meta"]);
        await tiled(1);
        // The failed calls' replies have come back by now (a D-Bus error is immediate without the name).
        await probe.dump();
        expect(messagesFromPackage(session)).toEqual([]);
    });

    it("with plasmashell, shows tiling on and off, monocle's place, the selection's size, and the desktop swapped with", { timeout: 240_000 }, async () => {
        await session.startActivityManager();
        session.spawnClient("plasmashell", []);
        const deadline = Date.now() + 60_000;
        while (!(await session.bus.introspect(OSD_SERVICE, OSD_PATH))?.includes("showText")) {
            if (Date.now() > deadline) throw new Error(`plasmashell's OSD service did not appear\n${session.tail()}`);
            await sleep(200);
        }
        osd = await session.bus.monitor(OSD_SERVICE, OSD_PATH);
        // plasmashell exports the service early and goes on loading its desktop and panel, which on a
        // loaded host can keep it from answering for many seconds: one text of the test's own, answered,
        // first (it also loads the OSD's QML).
        await session.bus.call(OSD_SERVICE, OSD_PATH, "org.kde.osdService.showText", [gvString("dialog-information"), gvString("ready")], 90_000);
        await osd.waitFor((s) => s.args[1] === "ready", { timeoutMs: 30_000, description: "osdText for the test's own text" });
        for (const title of ["b", "c"]) await openTestWindow(session, { title, width: 400, height: 300 }, probe);
        await tiled(3);
        await probe.waitFor((s) => windowByCaption(s, "c")?.id === s.activeWindow, { description: "c active" });

        await shows("Y", ["Meta"], "window-duplicate", "Tiling off");
        await screenshot(session, "1-tiling-off");
        await shows("Y", ["Meta"], "view-grid", "Tiling on");
        await tiled(3);
        // c is in row[a, column[b, c]]: its column, then everything.
        await shows("U", ["Meta"], "edit-select", "2 windows selected");
        await shows("U", ["Meta"], "edit-select", "3 windows selected");
        await screenshot(session, "2-three-selected");
        await shows("U", ["Meta", "Shift"], "edit-select", "2 windows selected");
        await shows("U", ["Meta", "Shift"], "edit-select", "1 window selected");
        await shows("M", ["Meta"], "view-fullscreen", "Monocle 3 of 3");
        await shows(SLASH, ["Meta"], "view-fullscreen", "Monocle 1 of 3");
        await screenshot(session, "3-monocle-1-of-3");
        await shows("M", ["Meta"], "view-restore", "Monocle off");
        // Swap Desktop has no key: triggered as KGlobalAccel would, it names the desktop it swapped with.
        await probe.invoke("createDesktop", { name: "Desktop 2" });
        await probe.waitFor((s) => s.desktops.length === 2, { description: "two desktops" });
        const since = osd.signals.length;
        await session.invokeShortcut("Tessellate Swap Desktop Right");
        await osd.waitFor((s) => s.member === "org.kde.osdService.osdText" && s.args[0] === "virtual-desktops" && s.args[1] === "Swapped with Desktop 2", { since, timeoutMs: 30_000, description: 'osdText virtual-desktops "Swapped with Desktop 2"' });
        expect(messagesFromPackage(session)).toEqual([]);
    });
});

// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The hideTitleBars setting in a real KWin with Tessellate installed:
// tiled windows lose their title bars (Window.noBorder, KWIN-NOTES.md 193)
// and fill their tiles; a floated window, the windows of a desktop whose
// tiling goes off, every window as the setting goes off and as Tessellate
// is unloaded get theirs back; a window whose title bar was hidden before
// Tessellate came, and one that draws its own, are never touched; after a
// KWin crash nothing of it is left; a window that comes back without its
// title bar, of an app Tessellate hid last (driver/hiders.ts, kept in the
// state file across its restarts), gets it back as it floats and as
// Tessellate stops. The tests share the session and run in order. Every
// assertion is on what the probe reports.

import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { KWinSession, openTestWindow, Probe, readPng, REPO_ROOT, screenshot, tilesFilled, windowByCaption, type ProbeState, type Rect } from "../harness/index.js";
import { installPackage, messagesFromPackage, run, STARTED, STOPPED, until } from "../harness/package.js";
import { describeWithKWin, itWithOpenGL } from "../harness/require-kwin.js";

/** Decorated by KWin (Breeze). */
const TILED = ["tb-a", "tb-b"];
/** Its title bar hidden before Tessellate came (as the window menu or a rule would), and one drawing its own; each of an app of its own, which Tessellate never hides a title bar of. */
const BARE = "tb-bare";
const OWN = "tb-own";
const FOCUS = "Tessellate focus frame";
const BORDER = 3;
const GREY = "#4d4d4d";
const KIRIGAMI_HIGHLIGHT = "import QtQuick\nimport org.kde.kirigami as K\nQtObject { property var value: K.Theme.highlightColor }";

const grow = (r: Rect, d: number): Rect => ({ x: r.x - d, y: r.y - d, width: r.width + 2 * d, height: r.height + 2 * d });

/** Whether the window shows a title bar KWin draws: its frame is taller than its client area. */
function titled(s: ProbeState, caption: string): boolean {
    const w = windowByCaption(s, caption);
    return !!w && w.frame.height > w.client.height;
}

/** Each window's noBorder and whether it has a title bar KWin draws, as `caption:noBorder/titled`. */
function bars(s: ProbeState): string[] {
    return [...TILED, BARE, OWN].map((c) => `${c}:${windowByCaption(s, c)?.noBorder ? "noBorder" : "border"}/${titled(s, c) ? "titled" : "bare"}`);
}

describeWithKWin("hiding the title bars of tiled windows in a real KWin", () => {
    let session: KWinSession;
    let probe: Probe;
    let mainQml = "";

    /** Waits until each window of TILED is `tiled` (tiled and bare, or untiled and titled), and the others are as they started. */
    const state = (hidden: boolean, tiled: boolean, description: string) => probe.waitFor((s) => {
        const want = [...TILED.map((c) => `${c}:${hidden ? "noBorder/bare" : "border/titled"}`), `${BARE}:noBorder/bare`, `${OWN}:border/bare`];
        return JSON.stringify(bars(s)) === JSON.stringify(want) && TILED.every((c) => !!windowByCaption(s, c)?.tile === tiled) && tilesFilled(s);
    }, { description });

    const setting = async (value: boolean) => {
        await run("kwriteconfig6", ["--file", "kwinrc", "--group", "Script-tessellate", "--key", "hideTitleBars", String(value)], { XDG_CONFIG_HOME: session.dirs.config });
    };

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, "test-artifacts/.build/title-bars-data");
        rmSync(data, { recursive: true, force: true });
        mainQml = await installPackage(data);
        session = await KWinSession.start({ name: "title-bars", outputs: 1, width: 1280, height: 800, kwinrc: ["[Script-tessellate]", "hideTitleBars=true"] });
        probe = await Probe.load(session);
        await openTestWindow(session, { title: BARE, width: 400, height: 300, color: GREY, app: "bare.test" }, probe);
        await probe.invoke("setProps", { caption: BARE, props: { noBorder: true } });
        await probe.waitFor((s) => !titled(s, BARE), { description: `${BARE} without its title bar` });
        await openTestWindow(session, { title: OWN, width: 400, height: 300, color: GREY, csd: true, app: "own.test" }, probe);
        for (const title of TILED) await openTestWindow(session, { title, width: 400, height: 300, color: GREY }, probe);
        expect(bars(probe.latest())).toEqual(["tb-a:border/titled", "tb-b:border/titled", "tb-bare:noBorder/bare", "tb-own:border/bare"]);
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => session.lines.some((l) => l.endsWith(STARTED)));
    });

    afterAll(async () => {
        if (session) expect(messagesFromPackage(session)).toEqual([]);
        await session?.stop();
    });

    itWithOpenGL("hides the title bars of the tiled windows, which fill their tiles; not of one that draws its own", async () => {
        const s = await state(true, true, "tiled, without title bars");
        for (const c of TILED) expect(windowByCaption(s, c)!.client).toEqual(windowByCaption(s, c)!.frame);
        // KWin squares a window it doesn't decorate (KWIN-NOTES.md 145), and the focus frame goes round it square (corners.ts).
        const accent = String(await probe.invoke("evalQml", { qml: KIRIGAMI_HIGHLIGHT }));
        await probe.invoke("activate", { caption: "tb-a" });
        const f = await probe.waitFor((st) => JSON.stringify(windowByCaption(st, FOCUS)?.frame) === JSON.stringify(grow(windowByCaption(st, "tb-a")!.frame, BORDER)), { description: "the frame round tb-a" });
        const a = windowByCaption(f, "tb-a")!.frame;
        const g = grow(a, BORDER);
        const png = readPng(await screenshot(session, "1-hidden"));
        expect([png.pixel(a.x, a.y), png.pixel(g.x, g.y), png.pixel(g.x + g.width - 1, g.y + g.height - 1)]).toEqual([GREY, accent, accent]);
    });

    it("gives a floated window its title bar back, and hides it again as it is tiled", async () => {
        await probe.invoke("activate", { caption: "tb-b" });
        await session.invokeShortcut("Tessellate Toggle Float");
        await probe.waitFor((s) => !windowByCaption(s, "tb-b")!.tile && !windowByCaption(s, "tb-b")!.noBorder && titled(s, "tb-b")
            && windowByCaption(s, "tb-a")!.noBorder, { description: "tb-b floating, with its title bar" });
        await screenshot(session, "2-floating");
        await session.invokeShortcut("Tessellate Toggle Float");
        await state(true, true, "tb-b tiled again, without its title bar");
    });

    it("gives them back as tiling goes off on the desktop (Meta+Y), and hides them as it comes back on", async () => {
        await session.invokeShortcut("Tessellate Toggle Tiling");
        await state(false, false, "tiling off: title bars back");
        await session.invokeShortcut("Tessellate Toggle Tiling");
        await state(true, true, "tiling on: title bars hidden");
    });

    it("gives them back as the setting goes off, and hides them as it comes back on", async () => {
        await setting(false);
        await state(false, true, "setting off: title bars back");
        await setting(true);
        await state(true, true, "setting on: title bars hidden");
    });

    it("gives every window the title bar it had as Tessellate is unloaded", async () => {
        await session.unloadScript("tessellate");
        await until(session, STOPPED, () => session.lines.some((l) => l.endsWith(STOPPED)));
        await state(false, false, "unloaded: title bars back, tb-bare still without");
    });

    it("leaves nothing behind when KWin crashes: windows come back with their title bars, and Tessellate hides them again", async () => {
        const started = () => session.lines.filter((l) => l.endsWith(STARTED)).length;
        let n = started();
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => started() > n);
        await state(true, true, "loaded again: title bars hidden");
        // The clients go with KWin; KWin keeps no window's decoration policy outside session data (KWIN-NOTES.md 195).
        await session.restart({ crash: true });
        probe = await Probe.load(session);
        await openTestWindow(session, { title: "tb-after", width: 400, height: 300, color: GREY }, probe);
        expect([windowByCaption(probe.latest(), "tb-after")!.noBorder, titled(probe.latest(), "tb-after")]).toEqual([false, true]);
        n = started();
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => started() > n);
        await probe.waitFor((s) => windowByCaption(s, "tb-after")!.noBorder && !titled(s, "tb-after") && tilesFilled(s), { description: "tb-after tiled, without its title bar" });
    });

    it("gives a window that comes back without its title bar, of an app it hid last, its title bar back as it floats and as it is unloaded", async () => {
        const stopped = () => session.lines.filter((l) => l.endsWith(STOPPED)).length;
        const started = () => session.lines.filter((l) => l.endsWith(STARTED)).length;
        let n = stopped();
        await session.unloadScript("tessellate");
        await until(session, STOPPED, () => stopped() > n);
        // As KWin restores them from session data (KWIN-NOTES.md 195): tb-back of the app whose title bars Tessellate hid,
        // tb-other of an app it never hid one of. A new Tessellate reads who hid them from the state file.
        await openTestWindow(session, { title: "tb-back", width: 400, height: 300, color: GREY }, probe);
        await openTestWindow(session, { title: "tb-other", width: 400, height: 300, color: GREY, app: "other.test" }, probe);
        for (const caption of ["tb-back", "tb-other"]) await probe.invoke("setProps", { caption, props: { noBorder: true } });
        await probe.waitFor((s) => !titled(s, "tb-back") && !titled(s, "tb-other"), { description: "tb-back and tb-other without their title bars" });
        n = started();
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => started() > n);
        const back = (s: ProbeState) => windowByCaption(s, "tb-back")!;
        await probe.waitFor((s) => !!back(s).tile && back(s).noBorder && tilesFilled(s), { description: "tb-back tiled, still without its title bar" });
        await probe.invoke("activate", { caption: "tb-back" });
        await session.invokeShortcut("Tessellate Toggle Float");
        await probe.waitFor((s) => !back(s).tile && !back(s).noBorder && titled(s, "tb-back") && windowByCaption(s, "tb-other")!.noBorder,
            { description: "tb-back floating, with its title bar; tb-other still without" });
        await session.invokeShortcut("Tessellate Toggle Float");
        await probe.waitFor((s) => !!back(s).tile && back(s).noBorder && tilesFilled(s), { description: "tb-back tiled again, without its title bar" });
        n = stopped();
        await session.unloadScript("tessellate");
        await until(session, STOPPED, () => stopped() > n);
        const s = await probe.waitFor((st) => !back(st).noBorder && titled(st, "tb-back"), { description: "unloaded: tb-back with its title bar" });
        expect([windowByCaption(s, "tb-other")!.noBorder, titled(s, "tb-other")]).toEqual([true, false]);
    });
});

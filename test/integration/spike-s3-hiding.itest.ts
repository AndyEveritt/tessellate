// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Phase 0 spike S3 (hiding the inactive members of a stack, and every window
// but one in monocle). Members share one tile (KWIN-NOTES.md, entry 25). The
// probe's stack hooks act like the controller: when a member is activated
// they show it and hide the others, by approach A (opacity 0, kept below),
// B (minimise) or C (A plus skipSwitcher/skipTaskbar/skipPager). Overview
// and Alt+Tab screenshots go to test-artifacts/spike-s3/. Findings:
// KWIN-NOTES.md, entries 47-55.

import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import {
    inputFor, KWinSession, openTestWindow, Probe, screenshot, sleep, windowByCaption,
    type HideMode, type InputClient, type ProbeHidingEvent, type ProbeState, type TestWindow,
} from "../harness/index.js";
import { describeWithKWin, itSinceKWin, itWithOpenGL } from "../harness/require-kwin.js";

const MODES: HideMode[] = ["opacity", "minimize", "skip"];
const COLORS = ["#c0392b", "#27ae60", "#2980b9", "#8e44ad", "#d35400", "#16a085"];

/** The member is hidden the way `mode` hides it. */
function hidden(s: ProbeState, caption: string, mode: HideMode): boolean {
    const w = windowByCaption(s, caption);
    if (!w) return false;
    if (mode === "minimize") return w.minimized && w.opacity === 1;
    return !w.minimized && w.opacity === 0 && (mode === "opacity" || (w.skipSwitcher && w.skipTaskbar && w.skipPager));
}

/** Only `visible` shows: it is active, opaque, unminimised and above every other member. */
function showing(s: ProbeState, members: string[], visible: string, mode: HideMode): boolean {
    const v = windowByCaption(s, visible);
    if (!v || s.activeWindow !== v.id || v.minimized || v.opacity !== 1 || v.skipSwitcher) return false;
    const ids = members.map((c) => windowByCaption(s, c)?.id);
    const order = s.stackingOrder.filter((id) => ids.includes(id));
    return order.at(-1) === v.id && members.every((c) => c === visible || hidden(s, c, mode));
}

/** The signals logged since `from`, without stacking changes, as "sig caption". */
const signals = (log: ProbeHidingEvent[], from: number) => log
    .filter((e) => e.n > from && e.sig !== "stackingOrderChanged")
    .map((e) => `${e.sig} ${e.caption}`);

describeWithKWin("spike S3: hiding stack and monocle members", () => {
    let session: KWinSession;
    let probe: Probe;
    let input: InputClient;
    let windows: TestWindow[] = [];

    beforeAll(async () => {
        session = await KWinSession.start({ name: "spike-s3", outputs: 1, width: 1280, height: 800 });
        probe = await Probe.load(session);
        input = await inputFor(session);
    });

    beforeEach(async () => {
        await probe.invoke("reset");
        await probe.invoke("clearEvents");
    });

    afterEach(async () => {
        await probe.invoke("setStackHooks", {});
        await Promise.all(windows.map((w) => w.close()));
        windows = [];
    });

    afterAll(async () => {
        await session?.stop();
    });

    /** Open `n` windows, put them all in the root tile and show the first. */
    async function stack(mode: HideMode, prefix: string, n = 3): Promise<string[]> {
        const members = Array.from({ length: n }, (_, i) => `${prefix}-${mode}-${i}`);
        for (const [i, title] of members.entries()) {
            windows.push(await openTestWindow(session, { title, color: COLORS[i % COLORS.length] }, probe));
            expect(await probe.invoke("manage", { at: [], caption: title })).toBe(true);
            // Sized to the tile before anything hides it.
            await probe.waitFor((s) => {
                const root = s.tiles[s.activeScreen!]!;
                return windowByCaption(s, title)!.frame.width === root.abs.width - 2 * root.padding;
            }, { description: `${title} fills the tile` });
        }
        await probe.invoke("setStackHooks", { members, mode });
        await select(members, members[0]!, mode);
        return members;
    }

    /** Activate a member as the task manager would, and wait until the hooks show only it. */
    async function select(members: string[], caption: string, mode: HideMode): Promise<ProbeState> {
        await probe.invoke("activate", { caption });
        return probe.waitFor((s) => showing(s, members, caption, mode), { description: `${caption} shown` });
    }

    const lastEvent = () => probe.latest().hiding.at(-1)?.n ?? 0;

    /** Poll KWin's active effects over D-Bus (effects are invisible to scripts). */
    async function effectActive(name: string, active = true): Promise<void> {
        for (const deadline = Date.now() + 10_000; Date.now() < deadline; await sleep(50)) {
            const [effects] = await session.bus.call("org.kde.KWin", "/Effects", "org.freedesktop.DBus.Properties.Get", ["'org.kde.kwin.Effects'", "'activeEffects'"]);
            if ((effects as string[]).includes(name) === active) return;
        }
        throw new Error(`effect ${name} did not become ${active ? "active" : "inactive"}`);
    }

    for (const mode of MODES) {
        it(`${mode}: only the visible member is drawn, and activating a hidden one selects it`, async () => {
            const members = await stack(mode, "act", 3);
            await screenshot(session, `stack-${mode}`);
            const from = lastEvent();
            // KWin raises it, unminimises it (B), then activates it; the hooks
            // run in windowActivated. KWin leaves opacity alone (A, C).
            await select(members, members[2]!, mode);
            const log = probe.latest().hiding.filter((e) => e.n > from);
            const raised = log.findIndex((e) => e.sig === "stackingOrderChanged" && e.caption === members[2]);
            expect(raised).toBeGreaterThanOrEqual(0);
            expect(raised).toBeLessThan(log.findIndex((e) => e.sig === "activeChanged"));
            const head = [`activeChanged ${members[0]}`, `activeChanged ${members[2]}`, `windowActivated ${members[2]}`];
            expect(signals(log, 0).slice(0, mode === "minimize" ? 4 : 3))
                .toEqual(mode === "minimize" ? [`minimizedChanged ${members[2]}`, ...head] : head);
            expect(log.find((e) => e.sig === "windowActivated")).toMatchObject({ opacity: mode === "minimize" ? 1 : 0, minimized: false });
        });
    }

    it("opacity: a hidden member still takes clicks when it is on top; minimised members never do", async () => {
        const members = await stack("opacity", "click", 2);
        windows.push(await openTestWindow(session, { title: "click-other", width: 200, height: 150 }, probe));
        const clickTile = async (expected: string) => {
            await probe.invoke("activate", { caption: "click-other" });
            await input.click({ x: 1000, y: 600 }); // in the tile, away from click-other
            await probe.waitFor((s) => s.activeWindow === windowByCaption(s, expected)?.id, { description: `${expected} clicked` });
        };
        await probe.invoke("setStackHooks", {});
        await clickTile(members[0]!);
        // Raised above the visible member, the invisible one gets the click.
        await probe.invoke("raise", { caption: members[1]! });
        await clickTile(members[1]!);
        expect(windowByCaption(probe.latest(), members[1]!)!.opacity).toBe(0);
        // Minimised, it doesn't, even on top.
        await probe.invoke("setMinimized", { caption: members[1]!, minimized: true });
        await clickTile(members[0]!);
    });

    it("opacity: KWin leaves opacity 0 alone across activation, desktop switches and tile changes", async () => {
        const members = await stack("opacity", "keep", 2);
        await probe.invoke("setStackHooks", {});
        const zero = (s: ProbeState) => windowByCaption(s, members[1]!)!.opacity === 0;
        await probe.invoke("activate", { caption: members[1]! });
        expect(zero(await probe.waitFor((s) => s.activeWindow === windowByCaption(s, members[1]!)!.id))).toBe(true);
        const home = probe.latest().currentDesktop!;
        await probe.invoke("createDesktop", { position: 1, name: "S3 other" });
        const other = (await probe.waitFor((s) => s.desktops.length === 2)).desktops[1]!.id;
        for (const desktop of [other, home]) {
            await probe.invoke("setDesktop", { desktop });
            expect(zero(await probe.waitFor((s) => s.currentDesktop === desktop))).toBe(true);
        }
        // Splitting the root re-manages both members into its first child.
        await probe.invoke("split", { dir: "h" });
        const split = await probe.waitFor((s) => members.every((c) => windowByCaption(s, c)!.frame.width < 700), { description: "members resized" });
        expect(members.map((c) => windowByCaption(split, c)!.tile)).toEqual([[0], [0]]);
        expect(zero(split)).toBe(true);
    });

    // KWin before 6.8 resizes a minimised window with its tile (KWIN-NOTES.md 51).
    itSinceKWin([6, 8, 0], "minimize: a member hidden while its tile changes keeps its old size when shown; unmanage + manage fixes it", async () => {
        const members = await stack("minimize", "size", 2);
        const width = (s: ProbeState, i: number) => windowByCaption(s, members[i]!)!.frame.width;
        await probe.invoke("split", { dir: "h" });
        const split = await probe.waitFor((s) => width(s, 0) < 700, { description: "visible member resized" });
        expect(windowByCaption(split, members[1]!)).toMatchObject({ tile: [0], minimized: true, frame: { width: 1272 } });
        // Shown (by activation), it is still full width. manage() into the
        // tile it is already in is a no-op; unmanage() then manage() resizes it.
        await select(members, members[1]!, "minimize");
        await probe.invoke("manage", { at: [0], caption: members[1]! });
        expect(width(await probe.dump(), 1)).toBe(1272);
        await probe.invoke("unmanage", { at: [0], caption: members[1]! });
        await probe.invoke("manage", { at: [0], caption: members[1]! });
        await probe.waitFor((s) => width(s, 1) === width(s, 0), { description: "shown member resized" });
    });

    for (const mode of ["opacity", "minimize"] as const) {
        it(`${mode}: closing the visible member ${mode === "opacity" ? "activates a hidden one" : "activates nothing"}`, async () => {
            const members = await stack(mode, "close", 3);
            await windows.shift()!.close();
            // A: KWin activates the most recently active member, so the hooks
            // show it. B: minimised members are never activated, so the
            // controller must show one itself.
            if (mode === "opacity") {
                await probe.waitFor((s) => showing(s, members.slice(1), members[2]!, mode), { description: "next member shown" });
            } else {
                const s = await probe.dump();
                expect(s.activeWindow).toBeNull();
                expect(members.slice(1).every((c) => windowByCaption(s, c)!.minimized)).toBe(true);
            }
        });
    }

    for (const mode of MODES) {
        itWithOpenGL(`${mode}: Overview and Alt+Tab`, async () => {
            const members = await stack(mode, "fx", 3);
            await session.invokeShortcut("Overview");
            await effectActive("overview");
            await screenshot(session, `overview-${mode}`);
            await session.invokeShortcut("Overview");
            await effectActive("overview", false);

            // Hold Alt, press Tab once: the switcher opens on the next window
            // in the focus chain; releasing Alt activates it.
            await input.key("Alt", true);
            await input.keyPress("Tab");
            await effectActive("highlightwindow");
            await screenshot(session, `alttab-${mode}`);
            await input.key("Alt", false);
            await effectActive("highlightwindow", false);
            // A and B list every member; C lists only the visible one, so
            // nothing changes.
            const expected = mode === "skip" ? members[0]! : members.at(-1)!;
            await probe.waitFor((s) => showing(s, members, expected, mode), { description: `${expected} selected by Alt+Tab` });
        });
    }

    it("skip: scripts can set skipSwitcher, skipTaskbar and skipPager", async () => {
        windows.push(await openTestWindow(session, { title: "skip-flags" }, probe));
        const skip = { skipSwitcher: true, skipTaskbar: true, skipPager: true };
        await probe.invoke("setSkip", { caption: "skip-flags", skip });
        expect(windowByCaption(await probe.dump(), "skip-flags")).toMatchObject(skip);
    });

    for (const mode of ["opacity", "minimize"] as const) {
        it(`${mode}: monocle with 6 windows in one full-area tile cycles cleanly`, async () => {
            const members = await stack(mode, "mono", 6);
            const times: number[] = [];
            for (const caption of [...members.slice(1), members[0]!]) {
                const from = lastEvent();
                const t0 = Date.now();
                await select(members, caption, mode);
                times.push(Date.now() - t0);
                // One switch touches only the two members involved.
                const touched = new Set(probe.latest().hiding.filter((e) => e.n > from && e.sig !== "stackingOrderChanged").map((e) => e.caption));
                expect(touched.size).toBeLessThanOrEqual(2);
            }
            await screenshot(session, `monocle-${mode}`);
            console.log(`monocle ${mode}: switch times (ms, incl. probe round trips)`, times);
        });
    }
});

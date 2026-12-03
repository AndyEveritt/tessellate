// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Environment matrix (PLAN.md, Testing strategy): lock and unlock, and a
// suspend and resume as far as KWin sees one. KWin's screen locker runs
// (`lockscreen: true`) and takes its orders from a stand-in logind
// (test/harness/logind.ts): Lock and Unlock as `loginctl lock-session` and
// `unlock-session` send them, and PrepareForSleep, before which it locks.
// What a real resume does to the outputs (an external monitor that wakes
// late) is played by disabling one and enabling it again. Two screens;
// the tests share the session and run in order.

import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
    contains, kscreen, KWinSession, Logind, openOn, Probe, REPO_ROOT, settled, tessellateErrors, windowByCaption,
    type ProbeState,
} from "../harness/index.js";
import { installPackage, STARTED, STOPPED, until } from "../harness/package.js";
import { describeWithKWin } from "../harness/require-kwin.js";

const [LEFT, RIGHT] = ["Virtual-0", "Virtual-1"] as const;
const TREES = `${LEFT}: row[a, b] | ${RIGHT}: c`;

/**
 * What Tessellate did to the lock screen's windows, as the probe sees it:
 * its focus frame round one (the frame follows the active window it
 * manages, floating ones included), or put on every desktop to follow one.
 */
function untouched(s: ProbeState): string[] {
    const frame = s.windows.find((w) => w.caption === "Tessellate focus frame");
    return greeters(s).flatMap((g) => (frame && contains(frame.frame, g.frame, 4) ? [`the focus frame is round the greeter on ${g.output}`] : []))
        .concat(frame && frame.desktops.length === 0 ? ["the focus frame is on every desktop, as a greeter is"] : []);
}

/** The lock screen's windows, one per output: the greeter's, which has no caption. */
const greeters = (s: ProbeState) => s.windows.filter((w) => w.caption === "" && w.normal && w.managed);
const locked = (s: ProbeState) => greeters(s).length === s.screens.length;

describeWithKWin("Tessellate through lock, unlock, suspend and resume", () => {
    let session: KWinSession;
    let probe: Probe;
    let logind: Logind;
    const open = ["a", "b", "c"];

    /** The focus frame is round caption, or with none, round the active window, whichever KWin activated. */
    const framed = (caption?: string) => probe.waitFor((s) => {
        const w = caption ? windowByCaption(s, caption) : s.windows.find((x) => x.id === s.activeWindow);
        const frame = windowByCaption(s, "Tessellate focus frame");
        return !!w && open.indexOf(w.caption) >= 0 && s.activeWindow === w.id && !!frame && contains(frame.frame, w.frame, 0) && !contains(w.frame, frame.frame, 0);
    }, { description: `the focus frame round ${caption ?? "the active window"}` });

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, "test-artifacts/.build/lock-suspend-data");
        rmSync(data, { recursive: true, force: true });
        const mainQml = await installPackage(data);
        session = await KWinSession.start({ name: "lock-suspend", outputs: 2, width: 1280, height: 800, lockscreen: true, logind: true });
        logind = await Logind.start(session);
        probe = await Probe.load(session);
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => session.lines.some((l) => l.endsWith(STARTED)));
        await openOn(session, probe, LEFT, { title: "a" });
        await openOn(session, probe, LEFT, { title: "b" });
        await openOn(session, probe, RIGHT, { title: "c" });
        await probe.invoke("activate", { caption: "b" });
        await settled(probe, open, { trees: TREES });
        await framed("b");
    });

    afterAll(async () => {
        await session?.stop();
    });

    it("locking leaves every window where it was and tiles nothing of the lock screen; unlocking gives focus and the frame back", async () => {
        await logind.lock();
        const s = await probe.waitFor(locked, { description: "the lock screen on both outputs" });
        expect(greeters(s).every((w) => w.tile === null)).toBe(true);
        // Tessellate ignores the greeters (rules.ts, KWIN-NOTES.md 164): no focus frame round one, nothing kept above them.
        await settled(probe, open, { trees: TREES, frames: false, description: "the layout while locked" });
        expect(untouched(probe.latest())).toEqual([]);
        await logind.unlock();
        await probe.waitFor((x) => greeters(x).length === 0, { description: "unlocked" });
        await settled(probe, open, { trees: TREES, description: "the layout after unlocking" });
        // KWin activates a window of the output it last activated a greeter on, not always the one active before (KWIN-NOTES.md 164).
        await framed();
        await probe.invoke("activate", { caption: "b" });
        // Still tiling.
        await openOn(session, probe, LEFT, { title: "d" });
        open.push("d");
        await settled(probe, open, { trees: `${LEFT}: row[a, column[b, d]] | ${RIGHT}: c` });
    });

    it("a suspend locks first; a monitor that wakes late gets its windows back; unlocking finds the layout as it was", async () => {
        const trees = `${LEFT}: row[a, column[b, d]] | ${RIGHT}: c`;
        await probe.invoke("activate", { caption: "c" });
        await framed("c");
        await logind.sleep();
        await probe.waitFor(locked, { description: "locked before sleeping" });
        expect(untouched(probe.latest())).toEqual([]);
        // Resumed: the external monitor isn't back yet, then it is.
        await kscreen(session, `output.${RIGHT}.disable`);
        await logind.wake();
        // Clients aren't drawn while locked, so they take their tiles' sizes once unlocked (frames: false).
        await settled(probe, open, { screens: [LEFT], frames: false, description: "every window tiled on the screen that woke" });
        await kscreen(session, `output.${RIGHT}.enable`);
        await probe.waitFor(locked, { description: "the lock screen on both outputs again" });
        await settled(probe, open, { trees, frames: false, description: "the windows back on their screens, still locked" });
        await logind.unlock();
        await probe.waitFor((x) => greeters(x).length === 0, { description: "unlocked" });
        await settled(probe, open, { trees });
        await framed();
    });

    it("a monitor back while locked: windows that drew at other sizes before the lock fill their tiles once unlocked", async () => {
        const trees = `${LEFT}: row[a, column[b, d]] | ${RIGHT}: c`;
        // Unlocked, the external monitor goes: c is tiled on LEFT and draws at its tile's size there.
        await kscreen(session, `output.${RIGHT}.disable`);
        await settled(probe, open, { screens: [LEFT], description: "every window tiled and drawn on LEFT" });
        await logind.sleep();
        await probe.waitFor(locked, { description: "locked before sleeping" });
        await logind.wake();
        // It comes back while locked: every window gets its old tile, but no client draws, so each keeps the size it drew at.
        await kscreen(session, `output.${RIGHT}.enable`);
        await probe.waitFor(locked, { description: "the lock screen on both outputs again" });
        await settled(probe, open, { trees, frames: false, description: "the windows back on their screens, still locked" });
        await logind.unlock();
        await probe.waitFor((x) => greeters(x).length === 0, { description: "unlocked" });
        await settled(probe, open, { trees, description: "every window filling its tile after unlocking" });
    });

    it("Tessellate kept running through it all, with nothing in KWin's log", () => {
        expect(session.lines.some((l) => l.endsWith(STOPPED))).toBe(false);
        expect(tessellateErrors(session)).toEqual([]);
    });
});

// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Stopping Tessellate undoes everything it did to windows (PLAN.md, UX
// principles 4 and 5), on every desktop and activity, not just the one
// shown: every window it tiled is untiled, every window it hid (stack
// members and monocle's other windows, minimised) is unminimised, every
// floating window it kept above the tiled ones is let go of, and each
// desktop gets back the custom-tile layout it had. What the user did
// stays: a window they minimised or maximised is left so. Each case sets
// up a stack desktop and a monocle desktop, one of them shown, then
// unloads the script: with every client stopped (SIGSTOP), as busy apps
// are, and on an activity that isn't current. Every assertion is on what
// the probe reports.

import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
    contains, gvString, KWinSession, openTestWindow, Probe, REPO_ROOT, windowByCaption,
    type ProbeState, type ProbeWindow, type TestWindow,
} from "../harness/index.js";
import { installPackage, messagesFromPackage, STARTED, STOPPED, until } from "../harness/package.js";
import { describeWithKWin } from "../harness/require-kwin.js";

const OUT = "Virtual-0";

/** What a window should be once Tessellate has stopped: on its desktop, untiled, and as the user left it. */
interface Expected {
    desktop: string;
    minimised: boolean;
    maximised: boolean;
}

describeWithKWin("stopping Tessellate undoes its tiling and hiding on every desktop and activity", () => {
    let session: KWinSession;
    let probe: Probe;
    let mainQml = "";
    const windows = new Map<string, TestWindow>();
    const expected = new Map<string, Expected>();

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
    };
    const open = async (title: string, desktop: string) => {
        windows.set(title, await openTestWindow(session, { title, width: 400, height: 300 }, probe));
        expected.set(title, { desktop, minimised: false, maximised: false });
    };
    const win = (s: ProbeState, caption: string): ProbeWindow | undefined => windowByCaption(s, caption);
    const tiled = (caption: string) => probe.waitFor((s) => !!win(s, caption)?.tiled, { description: `${caption} tiled` });
    const shortcut = async (caption: string, name: string) => {
        await probe.invoke("activate", { caption });
        await probe.waitFor((s) => win(s, caption)?.id === s.activeWindow, { description: `${caption} active` });
        await session.invokeShortcut(name);
    };
    const tree = (desktop: string) => probe.invoke("tree", { output: OUT, desktop });
    const setDesktop = async (desktop: string) => {
        await probe.invoke("setDesktop", { desktop });
        await probe.waitFor((s) => s.currentDesktop === desktop, { description: `desktop ${desktop} shown` });
    };
    const setActivity = async (activity: string) => {
        await probe.invoke("setActivity", { activity });
        await probe.waitFor((s) => s.currentActivity === activity, { description: `activity ${activity}` });
    };

    /**
     * On desktop d: t tiled, p parked by the user minimising it and z by
     * maximising it, a stack of s1 and s2 (s1 hidden), and f floating, kept
     * above the tiled ones.
     */
    const stackDesktop = async (d: string, x: string) => {
        await setDesktop(d);
        await open(`${x}t`, d);
        await open(`${x}p`, d);
        await tiled(`${x}p`);
        await probe.invoke("setMinimized", { caption: `${x}p`, minimized: true });
        Object.assign(expected.get(`${x}p`)!, { minimised: true });
        await probe.waitFor((s) => !win(s, `${x}p`)?.tiled, { description: `${x}p parked` });
        await open(`${x}s1`, d);
        await shortcut(`${x}s1`, "Tessellate Toggle Stack");
        await open(`${x}s2`, d);
        await open(`${x}f`, d);
        await shortcut(`${x}f`, "Tessellate Toggle Float");
        // Last: a new window unmaximises the maximised ones (PLAN.md, Window placement).
        await open(`${x}z`, d);
        await tiled(`${x}z`);
        await probe.invoke("setMaximize", { caption: `${x}z`, vertical: true, horizontal: true });
        Object.assign(expected.get(`${x}z`)!, { maximised: true });
        await probe.waitFor((s) => {
            const [t, s1, s2, f, z] = ["t", "s1", "s2", "f", "z"].map((c) => win(s, `${x}${c}`));
            return !!t?.tiled && !!s1?.tiled && !!s2?.tiled && s1.minimized && !s2.minimized && !!f && !f.tiled && z?.maximizeMode === 3;
        }, { description: `${x}: t and the stack s1+s2 tiled, s1 hidden, f floating, z still maximised` });
    };

    /** On desktop d: monocle, with m3 shown and m1 and m2 hidden, and q parked by the user minimising it. */
    const monocleDesktop = async (d: string, x: string) => {
        await setDesktop(d);
        await open(`${x}q`, d);
        await tiled(`${x}q`);
        await probe.invoke("setMinimized", { caption: `${x}q`, minimized: true });
        Object.assign(expected.get(`${x}q`)!, { minimised: true });
        await open(`${x}m1`, d);
        await open(`${x}m2`, d);
        await open(`${x}m3`, d);
        await shortcut(`${x}m3`, "Tessellate Toggle Monocle");
        await probe.waitFor((s) => {
            const [m1, m2, m3] = ["m1", "m2", "m3"].map((c) => win(s, `${x}${c}`));
            return [m1, m2, m3].every((m) => !!m?.tiled) && !!m1?.minimized && !!m2?.minimized && !m3?.minimized;
        }, { description: `${x}: monocle, m3 shown, m1 and m2 hidden` });
    };

    /**
     * Every window untiled, minimised and maximised only as the user left
     * it, on its own desktop. With `onScreen`, also its top-left corner (its
     * title bar) on the screen: one untiled on a desktop not shown keeps
     * its tile's size, which can reach past the screen (KWIN-NOTES.md 81).
     */
    const wrong = (s: ProbeState, onScreen: boolean) => [...expected].filter(([caption, e]) => {
        const w = win(s, caption);
        return !w || w.tiled || w.minimized !== e.minimised || (w.maximizeMode === 3) !== e.maximised
            || w.desktops.length !== 1 || w.desktops[0] !== e.desktop
            || (onScreen && !contains(s.screens[0]!.geometry, { x: w.frame.x, y: w.frame.y, width: 1, height: 1 }, 0));
    }).map(([caption]) => caption);
    const waitUndone = async (onScreen: boolean) => {
        let last: ProbeState | null = null;
        try {
            await probe.waitFor((s) => {
                last = s;
                return wrong(s, onScreen).length === 0;
            }, { description: `every window untiled, unhidden, on its desktop${onScreen ? " and screen" : ""}` });
        } catch (err) {
            // Only the windows that are wrong, one per line.
            throw new Error(`${String(err).split("\n")[0]}\nwrong: ${(last ? wrong(last, onScreen) : []).map((c) => {
                const w = last && win(last, c);
                return w ? `${c} tile ${JSON.stringify(w.tile)} minimised ${w.minimized} maximizeMode ${w.maximizeMode} frame ${JSON.stringify(w.frame)}` : `${c} gone`;
            }).join("\n       ")}`);
        }
    };

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, "test-artifacts/.build/unload-data");
        rmSync(data, { recursive: true, force: true });
        mainQml = await installPackage(data);
        session = await KWinSession.start({ name: "unload", outputs: 1, width: 1600, height: 900 });
        probe = await Probe.load(session);
    });

    afterAll(async () => {
        await session?.stop();
    });

    /**
     * Sets up a stack desktop and a monocle desktop, made for the case (the
     * one `shown` last), unloads Tessellate and checks every window and
     * both layouts. `stopped`: every client is stopped from before the
     * unload until the windows are checked. `activity`: they are set up on
     * that activity, and the unload comes after switching back.
     */
    const scenario = async (x: string, shown: "stack" | "monocle", opts: { stopped?: boolean; activity?: string } = {}) => {
        const start = await probe.dump();
        const stack = await probe.invoke("createDesktop", { name: `${x} stack` }) as string;
        const monocle = await probe.invoke("createDesktop", { name: `${x} monocle` }) as string;
        const before = { stack: await tree(stack), monocle: await tree(monocle) };
        await load();
        try {
            if (opts.activity) await setActivity(opts.activity);
            if (shown === "stack") {
                await monocleDesktop(monocle, `${x}-`);
                await stackDesktop(stack, `${x}-`);
            } else {
                await stackDesktop(stack, `${x}-`);
                await monocleDesktop(monocle, `${x}-`);
            }
            if (opts.activity) await setActivity(start.currentActivity);
            if (opts.stopped) windows.forEach((w) => w.process.kill("SIGSTOP"));
            try {
                await unload();
                // Tiles and minimised states are KWin's, whatever the clients do.
                await waitUndone(false);
            } finally {
                if (opts.stopped) windows.forEach((w) => w.process.kill("SIGCONT"));
            }
            await waitUndone(true);
            // The user's layout is back on both desktops.
            expect(await tree(stack)).toEqual(before.stack);
            expect(await tree(monocle)).toEqual(before.monocle);
            // f is let go of: a tiled window raised now goes over it.
            if (opts.activity) await setActivity(opts.activity);
            await setDesktop(stack);
            await probe.invoke("raise", { caption: `${x}-t` });
            await probe.waitFor((s) => {
                const [t, f] = [win(s, `${x}-t`), win(s, `${x}-f`)];
                return !!t && !!f && s.stackingOrder.indexOf(t.id) > s.stackingOrder.indexOf(f.id);
            }, { description: `${x}-t raised over ${x}-f` });
            expect(messagesFromPackage(session)).toEqual([]);
        } finally {
            // Whatever failed, the next case starts with Tessellate stopped, on the first activity and desktop, with no window.
            if (count(STARTED) > count(STOPPED)) await unload();
            if (opts.activity) await setActivity(start.currentActivity);
            await setDesktop(start.currentDesktop!);
            await Promise.all([...windows.values()].map((w) => w.close()));
            windows.clear();
            expected.clear();
        }
    };

    it("with the stack desktop shown and the monocle one not", async () => {
        await scenario("a", "stack");
    });

    it("with the monocle desktop shown and the stack one not", async () => {
        await scenario("b", "monocle");
    });

    it("with every client stopped, as busy apps are", async () => {
        await scenario("c", "stack", { stopped: true });
        await scenario("d", "monocle", { stopped: true });
    });

    // Last: it starts the activity manager.
    it("on an activity that isn't current", async () => {
        await session.startActivityManager();
        await probe.waitFor((s) => s.currentActivity !== "", { description: "an activity" });
        const [other] = await session.bus.call(
            "org.kde.ActivityManager", "/ActivityManager/Activities",
            "org.kde.ActivityManager.Activities.AddActivity", [gvString("Unload Other")],
        );
        await probe.waitFor((s) => s.activities.includes(String(other)), { description: "the other activity" });
        await scenario("e", "stack", { activity: String(other) });
    });
});

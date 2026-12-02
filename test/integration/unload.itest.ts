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
// the probe reports. Windows the user snapped (KWin's quick tiles, at an
// edge or corner) or maximised before Tessellate tiled them come back so,
// when it stops (on any desktop and activity) and when Meta+Y turns
// tiling off.

import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
    contains, gvString, KWinSession, openTestWindow, pointerDrag, Probe, REPO_ROOT, windowByCaption,
    type ProbeState, type ProbeWindow, type Rect, type TestWindow,
} from "../harness/index.js";
import { installPackage, messagesFromPackage, STARTED, STOPPED, until } from "../harness/package.js";
import { describeWithKWin } from "../harness/require-kwin.js";

const OUT = "Virtual-0";
/**
 * A case's timeout: each opens 5 to 16 windows, about 3 s alone and 15
 * or more under the whole suite's load. One that times out goes on
 * running into the next cases, which then fail on its windows and
 * desktop switches.
 */
const SLOW = 60_000;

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
    }, SLOW);

    it("with the monocle desktop shown and the stack one not", async () => {
        await scenario("b", "monocle");
    }, SLOW);

    it("with every client stopped, as busy apps are, and the stack desktop shown", async () => {
        await scenario("c", "stack", { stopped: true });
    }, SLOW);

    it("with every client stopped, as busy apps are, and the monocle desktop shown", async () => {
        await scenario("d", "monocle", { stopped: true });
    }, SLOW);

    /** Each snap the tests make: KWin's shortcut and the quick tile's relative geometry it gives (QuickRootTile). */
    const SNAPS = {
        l: { shortcut: "Window Quick Tile Left", quick: { x: 0, y: 0, width: 0.5, height: 1 } },
        r: { shortcut: "Window Quick Tile Right", quick: { x: 0.5, y: 0, width: 0.5, height: 1 } },
        c: { shortcut: "Window Quick Tile Top Right", quick: { x: 0.5, y: 0, width: 0.5, height: 0.5 } },
        b: { shortcut: "Window Quick Tile Bottom", quick: { x: 0, y: 0.5, width: 1, height: 0.5 } },
    } as const;
    /** What each snapped window was before Tessellate tiled it, by caption. */
    const snapped = new Map<string, { desktop: string; quick: Rect | null; frame: Rect; maximised: boolean }>();

    /**
     * On desktop d, with no tiling there: l and r snapped side by side, c
     * to the top right corner, b to the bottom half, the split between the
     * halves moved by a drag of l's edge, and m maximised.
     */
    const snapDesktop = async (d: string, x: string) => {
        await setDesktop(d);
        for (const [k, snap] of Object.entries(SNAPS)) {
            await open(`${x}${k}`, d);
            await probe.waitFor((s) => win(s, `${x}${k}`)?.id === s.activeWindow, { description: `${x}${k} active` });
            await session.invokeShortcut(snap.shortcut);
            await probe.waitFor((s) => JSON.stringify(win(s, `${x}${k}`)?.quickTile) === JSON.stringify(snap.quick), { description: `${x}${k} snapped` });
        }
        // The user drags l's right edge 160 px right: KWin moves the snaps' split to 0.6 (relayoutToFit).
        await probe.invoke("activate", { caption: `${x}l` });
        await probe.waitFor((y) => win(y, `${x}l`)?.id === y.activeWindow, { description: `${x}l active` });
        await pointerDrag(session, { x: 800, y: 450 }, { x: 960, y: 450 }, { steps: 16 });
        await probe.waitFor((y) => win(y, `${x}l`)?.quickTile?.width === 0.6 && win(y, `${x}r`)?.quickTile?.x === 0.6, { description: `${x}: the split at 0.6` });
        await open(`${x}m`, d);
        await probe.invoke("setMaximize", { caption: `${x}m`, vertical: true, horizontal: true });
        Object.assign(expected.get(`${x}m`)!, { maximised: true });
        // Snapped and maximised as KWin draws them, each client having acked its frame.
        const s = await probe.waitFor((y) => win(y, `${x}m`)?.frame.width === 1600 && win(y, `${x}l`)?.frame.width === 960
            && win(y, `${x}r`)?.frame.width === 640 && win(y, `${x}c`)?.frame.width === 640, { description: `${x}: every window at its snapped or maximised frame` });
        for (const k of [...Object.keys(SNAPS), "m"]) {
            const w = win(s, `${x}${k}`)!;
            snapped.set(w.caption, { desktop: d, quick: w.quickTile, frame: w.frame, maximised: w.maximizeMode === 3 });
        }
    };
    /** Every window of desktop d (shown) as the user left it: in the same quick tile with the same frame, or maximised. */
    const snappedAgain = async (d: string) => {
        await setDesktop(d);
        const mine = [...snapped].filter(([, v]) => v.desktop === d);
        const same = (w: ProbeWindow | undefined, v: (typeof mine)[number][1]) => !!w && !w.minimized && (w.maximizeMode === 3) === v.maximised
            && JSON.stringify(w.quickTile) === JSON.stringify(v.quick) && JSON.stringify(w.frame) === JSON.stringify(v.frame);
        await probe.waitFor((s) => mine.every(([c, v]) => same(win(s, c), v)), { description: `desktop ${d}: every window snapped or maximised as before` });
    };
    /** Tiled by Tessellate, in its custom tiles: no window of desktop d (shown) is snapped any longer, and m is still maximised. */
    const tiledAll = async (d: string, x: string) => {
        await setDesktop(d);
        await probe.waitFor((s) => Object.keys(SNAPS).every((k) => {
            const w = win(s, `${x}${k}`);
            return !!w?.tiled && w.quickTile === null;
        }) && win(s, `${x}m`)?.maximizeMode === 3, { description: `${x}: tiled by Tessellate, m maximised` });
    };
    /** Dragging l by its title bar takes it out of its quick tile at its size from before the snap, as KWin does. */
    const unsnap = async (x: string) => {
        // Over m, which is maximised.
        await probe.invoke("activate", { caption: `${x}l` });
        const f = win(await probe.waitFor((s) => win(s, `${x}l`)?.id === s.activeWindow, { description: `${x}l active` }), `${x}l`)!.frame;
        await pointerDrag(session, { x: f.x + 100, y: f.y + 12 }, { x: f.x + 300, y: f.y + 200 }, { steps: 10 });
        await probe.waitFor((s) => {
            const w = win(s, `${x}l`);
            return !!w && w.quickTile === null && !w.tiled && Math.round(w.frame.width) === 400 && Math.round(w.frame.height) === 336;
        }, { description: `${x}l unsnapped at 400x336, its size from before the snap` });
    };
    const closeAll = async () => {
        await Promise.all([...windows.values()].map((w) => w.close()));
        windows.clear();
        expected.clear();
        snapped.clear();
    };

    it("snapped and maximised windows come back so when Tessellate stops, on the desktop shown and one that isn't", async () => {
        const home = (await probe.dump()).currentDesktop!;
        const [shown, hidden] = [await probe.invoke("createDesktop", { name: "snap shown" }) as string, await probe.invoke("createDesktop", { name: "snap hidden" }) as string];
        try {
            await snapDesktop(hidden, "u-");
            await snapDesktop(shown, "v-");
            await load();
            // Tessellate tiles a desktop when it is shown.
            await tiledAll(hidden, "u-");
            await tiledAll(shown, "v-");
            await unload();
            await snappedAgain(shown);
            await unsnap("v-");
            await snappedAgain(hidden);
            expect(messagesFromPackage(session)).toEqual([]);
        } finally {
            if (count(STARTED) > count(STOPPED)) await unload();
            await setDesktop(home);
            await closeAll();
        }
    }, SLOW);

    it("snapped and maximised windows come back so when Meta+Y turns tiling off", async () => {
        const home = (await probe.dump()).currentDesktop!;
        const d = await probe.invoke("createDesktop", { name: "snap toggled" }) as string;
        await load();
        try {
            await setDesktop(d);
            await session.invokeShortcut("Tessellate Toggle Tiling");
            await snapDesktop(d, "y-");
            await session.invokeShortcut("Tessellate Toggle Tiling");
            await tiledAll(d, "y-");
            await session.invokeShortcut("Tessellate Toggle Tiling");
            await snappedAgain(d);
            await unsnap("y-");
            expect(messagesFromPackage(session)).toEqual([]);
        } finally {
            if (count(STARTED) > count(STOPPED)) await unload();
            await setDesktop(home);
            await closeAll();
        }
    }, SLOW);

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

        // Snapped on the other activity, tiled while it is shown; Tessellate stops on the first one.
        const first = (await probe.dump()).currentActivity;
        const home = (await probe.dump()).currentDesktop!;
        const d = await probe.invoke("createDesktop", { name: "snap other activity" }) as string;
        try {
            await setActivity(String(other));
            await snapDesktop(d, "w-");
            await load();
            await tiledAll(d, "w-");
            // The first activity's layout takes the root (KWIN-NOTES.md 27): a window opens there.
            await setActivity(first);
            await open("w-first", d);
            await tiled("w-first");
            await unload();
            await setActivity(String(other));
            await snappedAgain(d);
            expect(messagesFromPackage(session)).toEqual([]);
        } finally {
            if (count(STARTED) > count(STOPPED)) await unload();
            await setActivity(first);
            await setDesktop(home);
            await closeAll();
        }
    }, 2 * SLOW);
});

// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// tessellate-anim (src/effect, package-anim/) in a real KWin: both packages
// installed as `make package` builds them, KWin's effects forced on with the
// software renderer (KWIN-NOTES.md 61), and the effect's Debug setting on,
// so it logs every decision as "TESSELLATE_ANIM <json>". Tessellate loads
// the effect itself; the tests drive Tessellate and check what the effect
// animated, from and to which frames (the probe's), what it left alone, and
// what the screen shows mid-animation. Screenshots go to
// test-artifacts/anim-effect/.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
    gvString, inputFor, KWinSession, openTestWindow, Probe, readPng, REPO_ROOT, screenshot, sleep, tilesFilled, windowByCaption,
    type InputClient, type Rect, type TestWindow,
} from "../harness/index.js";
import { installPackage, messagesFromPackage, run, STARTED, until } from "../harness/package.js";
import { describeWithKWin } from "../harness/require-kwin.js";

const MARKER = "TESSELLATE_ANIM ";
const LOADED = "Tessellate loaded its animation effect";
/** Frames with Tessellate's 8 px gap on a 1600x900 output. */
const WHOLE = { x: 8, y: 8, width: 1584, height: 884 };
const LEFT = { x: 8, y: 8, width: 788, height: 884 };
const RIGHT = { x: 804, y: 8, width: 788, height: 884 };
const TOP = { x: 8, y: 8, width: 1584, height: 438 };
const BOTTOM = { x: 8, y: 454, width: 1584, height: 438 };
const COLOR = "#c0392b";
/** A screenshot pixel within a few levels of COLOR in each channel. */
const isColor = (hex: string) => [1, 3, 5].every((i) => Math.abs(parseInt(hex.slice(i, i + 2), 16) - parseInt(COLOR.slice(i, i + 2), 16)) <= 6);

/** One line the effect logged; n is its position, from 1. */
interface AnimEvent {
    n: number;
    ev: string;
    window?: string;
    reason?: string;
    from?: Rect;
    to?: Rect;
    duration?: number;
}

describeWithKWin("tessellate-anim, the animation effect", () => {
    let session: KWinSession;
    let probe: Probe;
    let input: InputClient;
    const events: AnimEvent[] = [];
    const windows = new Map<string, TestWindow>();

    const open = async (title: string, color?: string) => {
        windows.set(title, await openTestWindow(session, { title, width: 400, height: 300, color }, probe));
        await probe.waitFor((s) => !!windowByCaption(s, title)?.tile && tilesFilled(s), { description: `${title} tiled` });
    };
    const close = async (title: string) => {
        await windows.get(title)?.close();
        windows.delete(title);
    };
    const frames = (want: Record<string, Rect>) => probe.waitFor((s) => Object.entries(want).every(([caption, f]) =>
        JSON.stringify(windowByCaption(s, caption)?.frame) === JSON.stringify(f)), { description: `frames ${JSON.stringify(want)}` });
    const shortcut = async (caption: string, name: string) => {
        await probe.invoke("activate", { caption });
        await probe.waitFor((s) => windowByCaption(s, caption)?.id === s.activeWindow, { description: `${caption} active` });
        await session.invokeShortcut(name);
    };
    /** The first event after the `since`-th that matches. */
    async function event(pred: (e: AnimEvent) => boolean, description: string, since = 0, timeoutMs = 10_000): Promise<AnimEvent> {
        await until(session, description, () => events.some((e) => e.n > since && pred(e)), timeoutMs);
        return events.find((e) => e.n > since && pred(e))!;
    }
    /** What the effect did with `caption`'s changes after the `since`-th event: "start", "retarget", or a skip's reason. */
    const decisions = (caption: string, since: number) => events.filter((e) => e.n > since && e.window === caption && e.ev !== "end")
        .map((e) => (e.ev === "skip" || e.ev === "cancel" ? `${e.ev} ${e.reason}` : e.ev));
    const started = (caption: string, from: Rect, to: Rect, since: number) =>
        event((e) => e.ev === "start" && e.window === caption && JSON.stringify([e.from, e.to]) === JSON.stringify([from, to]),
            `${caption} animated from ${JSON.stringify(from)} to ${JSON.stringify(to)}`, since);
    const sameRect = (a: Rect | undefined, b: Rect) => JSON.stringify(a) === JSON.stringify(b);
    /** Waits until the effect animates no window: each one's last animation has ended or been cancelled. */
    const idle = () => until(session, "no animation running", () => {
        const last = new Map(events.filter((e) => ["start", "retarget", "end", "cancel", "closed"].includes(e.ev)).map((e) => [e.window, e.ev]));
        return ![...last.values()].some((ev) => ev === "start" || ev === "retarget");
    }, 15_000);
    const effects = async (method: string, name: string) =>
        (await session.bus.call("org.kde.KWin", "/Effects", `org.kde.kwin.Effects.${method}`, [gvString(name)]))[0];
    /** Sets the global animation speed as System Settings does (KWin watches kdeglobals), and waits until the effect has it. */
    async function speed(factor: number): Promise<void> {
        const mark = events.length;
        const env = { XDG_CONFIG_HOME: session.dirs.config, DBUS_SESSION_BUS_ADDRESS: session.clientEnv.DBUS_SESSION_BUS_ADDRESS! };
        await run("kwriteconfig6", ["--file", "kdeglobals", "--group", "KDE", "--key", "AnimationDurationFactor", String(factor)], env);
        // The change notification `kwriteconfig6 --notify` would send, which it can exit before sending: gdbus flushes it.
        const key = [...Buffer.from("AnimationDurationFactor")].join(", ");
        await run("gdbus", ["emit", "--session", "--object-path", "/kdeglobals", "--signal", "org.kde.kconfig.notify.ConfigChanged", `{'KDE': [[byte ${key}]]}`], env);
        await event((e) => e.ev === "config" && e.duration === 250 * factor, `animation speed ${factor} applied`, mark);
    }

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, "test-artifacts/.build/anim-effect-data");
        rmSync(data, { recursive: true, force: true });
        const mainQml = await installPackage(data, { effect: true });
        session = await KWinSession.start({
            name: "anim-effect", outputs: 1, width: 1600, height: 900, animations: 1,
            kwinrc: ["[Effect-tessellate-anim]", "Debug=true"],
            // Installed packages are listed when KWin starts (KWIN-NOTES.md 61), as a distro package would be.
            extraEnv: { XDG_DATA_DIRS: `${data}:${process.env.XDG_DATA_DIRS ?? "/usr/local/share:/usr/share"}` },
        });
        session.onLine((line) => {
            const i = line.indexOf(MARKER);
            if (i >= 0) events.push({ ...(JSON.parse(line.slice(i + MARKER.length)) as Omit<AnimEvent, "n">), n: events.length + 1 });
        });
        probe = await Probe.load(session);
        input = await inputFor(session);
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => session.lines.some((l) => l.endsWith(STARTED)));
    });

    afterAll(async () => {
        if (session) {
            expect(messagesFromPackage(session)).toEqual([]);
            // A script error in the effect names its file.
            expect(session.lines.filter((l) => l.includes("contents/code/main.js"))).toEqual([]);
        }
        await session?.stop();
    });

    it("is loaded by Tessellate when it starts, and runs at the global animation speed", async () => {
        await until(session, LOADED, () => session.lines.some((l) => l.endsWith(LOADED)));
        expect(await effects("isEffectLoaded", "tessellate-anim")).toBe(true);
        expect((await event((e) => e.ev === "loaded", "the effect loaded")).duration).toBe(250);
    });

    it("animates tile changes from the old frame to the new one: a window opening, a flip, a resize", async () => {
        await open("a");
        await frames({ a: WHOLE });
        await idle();
        let mark = events.length;
        await open("b");
        await frames({ a: LEFT, b: RIGHT });
        await started("a", WHOLE, LEFT, mark);
        // The new window's first tile is the window-opening animation's to show.
        await event((e) => e.window === "b" && e.reason === "added", "b's first frame skipped", mark);
        expect(decisions("b", mark)).not.toContain("start");
        // controller.itest.ts's first scenario, with the effect: the frames end exactly where they did without it.
        await idle();
        mark = events.length;
        await open("c");
        await frames({ a: LEFT, b: { x: 804, y: 8, width: 788, height: 438 }, c: { x: 804, y: 454, width: 788, height: 438 } });
        await started("b", RIGHT, { x: 804, y: 8, width: 788, height: 438 }, mark);
        expect(decisions("a", mark)).toEqual([]);
        await close("c");
        await frames({ a: LEFT, b: RIGHT });

        await idle();
        mark = events.length;
        await shortcut("a", "Tessellate Toggle Orientation");
        await frames({ a: TOP, b: BOTTOM });
        await started("a", LEFT, TOP, mark);
        await started("b", RIGHT, BOTTOM, mark);

        await idle();
        mark = events.length;
        await shortcut("a", "Tessellate Resize Down");
        const s = await probe.waitFor((x) => windowByCaption(x, "a")!.frame.height > TOP.height && tilesFilled(x), { description: "a taller" });
        await started("a", TOP, windowByCaption(s, "a")!.frame, mark);
        await started("b", BOTTOM, windowByCaption(s, "b")!.frame, mark);
        await close("b");
        await frames({ a: WHOLE });
    });

    it("follows the animation speed; a change mid-animation retargets it, and the screen shows the window in between", async () => {
        await open("c", COLOR);
        await frames({ a: LEFT, c: RIGHT });
        await idle();
        // 250 ms × 40: long enough to take a screenshot in the middle.
        await speed(40);
        let mark = events.length;
        await shortcut("c", "Tessellate Toggle Orientation");
        await frames({ a: TOP, c: BOTTOM });
        expect((await started("a", LEFT, TOP, mark)).duration).toBe(10_000);
        await started("c", RIGHT, BOTTOM, mark);
        // c (above a) shows its left edge going from x 804 to 8 on row 800, which it covers throughout:
        // somewhere in between mid-animation (OutCubic: 97% of the way after 7 of the 10 s).
        const shot = readPng(await screenshot(session, "1-mid-animation"));
        let x = 0;
        while (x < 1600 && !isColor(shot.pixel(x, 800))) x++;
        expect(x, "c's left edge on row 800, mid-animation").toBeGreaterThan(8 + 20);
        expect(x).toBeLessThan(804 - 20);

        mark = events.length;
        await shortcut("c", "Tessellate Toggle Orientation");
        await frames({ a: LEFT, c: RIGHT });
        await event((e) => e.ev === "retarget" && e.window === "a" && sameRect(e.to, LEFT), "a retargeted", mark);
        await event((e) => e.ev === "retarget" && e.window === "c" && sameRect(e.to, RIGHT), "c retargeted", mark);
        expect(decisions("a", mark)).toEqual(["retarget"]);
        await screenshot(session, "2-retargeted");
        // Closing a window mid-animation is fine; a retargets to fill the screen, at normal speed again.
        await speed(1);
        mark = events.length;
        await close("c");
        await frames({ a: WHOLE });
        expect((await event((e) => e.ev === "retarget" && e.window === "a", "a retargeted", mark)).duration).toBe(250);
        await idle();
        mark = events.length;
        await open("d");
        expect((await started("a", WHOLE, LEFT, mark)).duration).toBe(250);
    });

    it("leaves a window alone while the user moves it, and animates the drop into its tile", async () => {
        await frames({ a: LEFT, d: RIGHT });
        await idle();
        const mark = events.length;
        const f = RIGHT;
        await input.move({ x: f.x + f.width / 2, y: f.y + 12 });
        await input.button("left", true);
        for (const step of [30, 60, 90]) await input.move({ x: f.x + f.width / 2 + step, y: f.y + 12 + step });
        await probe.waitFor((s) => !windowByCaption(s, "d")!.tiled, { description: "d untiled by the move" });
        const moving = events.length;
        await input.button("left", false);
        await frames({ a: LEFT, d: RIGHT });
        await event((e) => e.ev === "interactiveFinished" && e.window === "d", "the move ended", mark);
        const during = events.filter((e) => e.n > mark && e.n <= moving);
        expect(during.filter((e) => e.ev === "start" || e.ev === "retarget")).toEqual([]);
        expect(decisions("d", mark)).toContain("skip interactive");
        // Back in its slot: from where it was dropped.
        await event((e) => e.ev === "start" && e.window === "d" && JSON.stringify(e.to) === JSON.stringify(RIGHT), "d animated into its tile", moving);
    });

    it("leaves maximising to KWin's maximise effect, and animates the neighbours", async () => {
        await idle();
        let mark = events.length;
        await shortcut("a", "Window Maximize");
        await probe.waitFor((s) => windowByCaption(s, "a")?.maximizeMode === 3 && windowByCaption(s, "a")!.frame.width === 1600, { description: "a maximised" });
        await frames({ d: WHOLE });
        await started("d", RIGHT, WHOLE, mark);
        await event((e) => e.window === "a" && e.reason === "maximize", "a's maximise skipped", mark);
        expect(decisions("a", mark).filter((d) => d === "start" || d === "retarget")).toEqual([]);
        await screenshot(session, "3-maximised");
        mark = events.length;
        await shortcut("a", "Window Maximize");
        await frames({ a: LEFT, d: RIGHT });
        await event((e) => e.window === "a" && e.reason === "maximize", "a's restore skipped", mark);
        await idle();
        expect(decisions("a", mark).filter((d) => d === "start" || d === "retarget")).toEqual([]);
    });

    it("is unloaded and loaded again as the animations setting turns off and on, while Tessellate runs", async () => {
        const env = { XDG_CONFIG_HOME: session.dirs.config };
        /** Sets [Script-tessellate] animations as the settings page does (Config.qml rereads kwinrc), and waits until KWin has the effect loaded or not. */
        async function animations(on: boolean): Promise<void> {
            await run("kwriteconfig6", ["--file", "kwinrc", "--group", "Script-tessellate", "--key", "animations", String(on)], env);
            for (let i = 0; (await effects("isEffectLoaded", "tessellate-anim")) !== on; i++) {
                if (i > 100) throw new Error(`the effect still ${on ? "not " : ""}loaded\n${session.tail()}`);
                await sleep(100);
            }
        }
        await animations(false);
        await animations(true);
        await run("kwriteconfig6", ["--file", "kwinrc", "--group", "Script-tessellate", "--key", "animations", "--delete"], env);
        expect(session.lines.filter((l) => l.endsWith(STARTED))).toHaveLength(1);
    });

    it("goes when Tessellate goes, if Tessellate loaded it; `make dev` loads a development copy instead", async () => {
        await close("a");
        await close("d");
        expect(await session.unloadScript("tessellate")).toBe(true);
        for (let i = 0; await effects("isEffectLoaded", "tessellate-anim"); i++) {
            if (i > 50) throw new Error("Tessellate didn't unload its effect");
            await sleep(100);
        }

        const dir = mkdtempSync(path.join(session.dirs.root, "dev-"));
        const sessionFile = path.join(dir, "session.json");
        writeFileSync(sessionFile, JSON.stringify({ env: session.clientEnv, log: path.join(session.artifactsDir, "kwin.log") }));
        expect(await run("python3", ["tools/kwinscript.py", "dev", "--session", sessionFile])).toContain("Loaded the effect from");
        expect(await effects("isEffectLoaded", "tessellate-anim-dev")).toBe(true);
        expect(await effects("isEffectLoaded", "tessellate-anim")).toBe(false);
        expect(await run("python3", ["tools/kwinscript.py", "unload"], session.clientEnv)).toContain("Unloaded Tessellate");
        expect(await effects("isEffectLoaded", "tessellate-anim-dev")).toBe(false);
        expect(await effects("isEffectLoaded", "tessellate-anim")).toBe(false);
    });
});

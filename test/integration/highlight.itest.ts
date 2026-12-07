// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The active-window highlight setting (kwinrc [Script-tessellate] highlight
// and borderWidth; src/controller/highlight.ts) with Tessellate loaded in a
// real KWin: what each mode draws (the focus frame, as the probe and a
// screenshot see it) and loads (KWin's Dim Inactive effect, as
// org.kde.kwin.Effects reports it over D-Bus), and that unloading
// Tessellate leaves the effect as the user had it. The tests share the
// session and its two windows, and reload Tessellate with each setting;
// screenshots go to test-artifacts/highlight/.

import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
    gvString, KWinSession, openTestWindow, Probe, readPng, rendersWithOpenGL, REPO_ROOT, screenshot, sleep, windowByCaption,
    type ProbeState, type Rect, type TestWindow,
} from "../harness/index.js";
import { installPackage, messagesFromPackage, run, scripting, STARTED, STOPPED, until } from "../harness/package.js";
import { describeWithKWin, itWithOpenGL } from "../harness/require-kwin.js";

const FOCUS_FRAME = "Tessellate focus frame";
const SELECTION = "Tessellate selection";
/** The test windows' colour, and Breeze's highlight (KWIN-NOTES.md 75). */
const SILVER = "#c0c0c0";
const ACCENT = "#3daee9";

const grow = (r: Rect, d: number): Rect => ({ x: r.x - d, y: r.y - d, width: r.width + 2 * d, height: r.height + 2 * d });
const idOf = (s: ProbeState, caption: string) => windowByCaption(s, caption)?.id;
const frameOf = (s: ProbeState, caption: string) => windowByCaption(s, caption)?.frame;
const brightness = (hex: string) => parseInt(hex.slice(1, 3), 16);

describeWithKWin("the highlight setting", () => {
    let session: KWinSession;
    let probe: Probe;
    let mainQml = "";
    const windows: TestWindow[] = [];

    const effects = (method: string) =>
        session.bus.call("org.kde.KWin", "/Effects", `org.kde.kwin.Effects.${method}`, [gvString("diminactive")]);
    const dimLoaded = async () => (await effects("isEffectLoaded"))[0] === true;
    const loadedEffects = async () => (await session.bus.property("org.kde.KWin", "/Effects", "org.kde.kwin.Effects", "loadedEffects")) as string[];
    /** Waits until Dim Inactive is loaded (or not). */
    async function dimmed(want: boolean): Promise<void> {
        const deadline = Date.now() + 10_000;
        while ((await dimLoaded()) !== want) {
            if (Date.now() > deadline) throw new Error(`Dim Inactive still ${want ? "not " : ""}loaded\n${session.tail()}`);
            await sleep(50);
        }
    }
    /**
     * Writes a kwinrc key (null: deletes it); with notify, then tells KWin, as System Settings does
     * (KWIN-NOTES.md 129): KConfig's ConfigChanged signal, sent with gdbus, not kwriteconfig6 --notify,
     * which under load can exit before its signal leaves (none reached the bus in 9 of 80 writes).
     */
    async function kwriteconfig(group: string, key: string, value: string | null, notify = false): Promise<void> {
        const env = { XDG_CONFIG_HOME: session.dirs.config, DBUS_SESSION_BUS_ADDRESS: session.bus.address };
        await run("kwriteconfig6", ["--file", "kwinrc", "--group", group, "--key", key, ...(value === null ? ["--delete"] : [value])], env);
        if (!notify) return;
        // The key as a byte array with no trailing NUL (gdbus's b'...' adds one, and KWin then doesn't match "…Enabled").
        const bytes = [...Buffer.from(key)].map((b) => `0x${b.toString(16)}`).join(", ");
        await run("gdbus", ["emit", "--session", "--object-path", "/kwinrc", "--signal", "org.kde.kconfig.notify.ConfigChanged",
            `{${gvString(group)}: [[byte ${bytes}]]}`], env);
    }
    const count = (line: string) => session.lines.filter((l) => l.endsWith(line)).length;

    /** Loads Tessellate with these [Script-tessellate] settings (null: unset), once KWin has reread kwinrc. */
    async function start(settings: Record<string, string | null>): Promise<void> {
        // A failed test leaves it loaded.
        if ((await scripting(session, "isScriptLoaded", "tessellate")) === true) await stop();
        // Tessellate reads kwinrc itself (Config.qml; KWIN-NOTES.md 132).
        for (const [key, value] of Object.entries(settings)) await kwriteconfig("Script-tessellate", key, value);
        const started = count(STARTED);
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => count(STARTED) > started);
    }
    async function stop(): Promise<void> {
        const stopped = count(STOPPED);
        await session.unloadScript("tessellate");
        await until(session, STOPPED, () => count(STOPPED) > stopped);
        while ((await scripting(session, "isScriptLoaded", "tessellate")) === true) await sleep(50);
    }

    /** Both windows tiled side by side with the gap, `active` focused. */
    const tiled = (active: string, gap = 8) => probe.waitFor((s) => {
        const a = frameOf(s, "hl-a");
        const b = frameOf(s, "hl-b");
        return !!a && !!b && windowByCaption(s, "hl-a")!.tiled && windowByCaption(s, "hl-b")!.tiled && a.x === gap && a.y === gap
            && b.x + b.width === 1280 - gap && s.activeWindow === idOf(s, active);
    }, { description: `hl-a and hl-b tiled with a ${gap} px gap, ${active} active` });
    /** KWin has the focus frame `width` px around `caption`'s frame. */
    const framed = (caption: string, width = 3) => probe.waitFor((s) => {
        const f = windowByCaption(s, FOCUS_FRAME)?.frame;
        const w = frameOf(s, caption);
        // To a rounding error: KWin before 6.8 reports a frame 784.0000000000001 px high.
        const g = w && grow(w, width);
        return !!f && !!g && (["x", "y", "width", "height"] as const).every((k) => Math.abs(f[k] - g[k]) < 1e-6);
    }, { description: `the focus frame ${width} px around ${caption}` });
    async function activate(caption: string): Promise<void> {
        await probe.invoke("activate", { caption });
        await probe.waitFor((s) => s.activeWindow === idOf(s, caption), { description: `${caption} active` });
    }

    /** The colours left of the active window's frame (its gap) and inside both windows, in a screenshot. */
    async function look(name: string): Promise<{ gap: string; active: string; inactive: string; frame: boolean }> {
        const s = probe.latest();
        const active = s.windows.find((w) => w.id === s.activeWindow)!;
        const inactive = windowByCaption(s, active.caption === "hl-a" ? "hl-b" : "hl-a")!;
        const png = readPng(await screenshot(session, name));
        const mid = (r: Rect) => png.pixel(Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2));
        const y = Math.round(active.frame.y + active.frame.height / 2);
        // After the screenshot: KWin drew whatever internal windows it has by then.
        const frame = !!windowByCaption(await probe.dump(), FOCUS_FRAME);
        return { gap: png.pixel(active.frame.x - 2, y), active: mid(active.frame), inactive: mid(inactive.frame), frame };
    }

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, "test-artifacts/.build/highlight-data");
        rmSync(data, { recursive: true, force: true });
        mainQml = await installPackage(data);
        session = await KWinSession.start({ name: "highlight", outputs: 1, width: 1280, height: 800 });
        probe = await Probe.load(session);
        for (const title of ["hl-a", "hl-b"]) windows.push(await openTestWindow(session, { title, width: 400, height: 300, color: SILVER }, probe));
    });

    afterAll(async () => {
        await session?.stop();
    });

    it("Border, the default: the focus frame round the active window, and Dim Inactive left unloaded", async () => {
        await start({ highlight: null, borderWidth: null });
        await tiled("hl-b");
        await framed("hl-b");
        // Its colour, with a screenshot to read (none from a KWin compositing with QPainter).
        if (rendersWithOpenGL()) expect(await look("1-border")).toEqual({ gap: ACCENT, active: SILVER, inactive: SILVER, frame: true });
        expect(await dimLoaded()).toBe(false);
        await stop();
        expect(await dimLoaded()).toBe(false);
    });

    itWithOpenGL("DimInactive: loads KWin's Dim Inactive and draws no frame, the selection still shows, and unloading Tessellate unloads it", async () => {
        expect(await loadedEffects()).not.toContain("diminactive");
        await start({ highlight: "DimInactive" });
        await dimmed(true);
        expect(await loadedEffects()).toContain("diminactive");
        await activate("hl-a");
        await tiled("hl-a");
        const seen = await look("2-dim-inactive");
        expect(seen).toMatchObject({ active: SILVER, frame: false });
        expect(seen.gap).not.toBe(ACCENT);
        // Dimmed by the effect's default strength.
        expect(brightness(seen.inactive)).toBeLessThan(brightness(SILVER) - 16);
        await session.invokeShortcut("Tessellate Grow Selection");
        const sel = (await probe.waitFor((s) => !!windowByCaption(s, SELECTION), { description: "the selection highlight" })).windows.find((w) => w.caption === SELECTION)!.frame;
        // The effect doesn't dim Tessellate's highlights (KWIN-NOTES.md 128): the band keeps the accent colour.
        const png = readPng(await screenshot(session, "2-dim-inactive-selection"));
        expect(png.pixel(sel.x + 1, Math.round(sel.y + sel.height / 2))).toBe(ACCENT);
        await session.invokeShortcut("Tessellate Shrink Selection");
        await probe.waitFor((s) => !windowByCaption(s, SELECTION), { description: "no selection" });
        await stop();
        expect(await dimLoaded()).toBe(false);
        expect(messagesFromPackage(session)).toEqual([]);
    });

    itWithOpenGL("Both: the focus frame and Dim Inactive", async () => {
        await start({ highlight: "Both" });
        await dimmed(true);
        await tiled("hl-a");
        await framed("hl-a");
        const seen = await look("3-both");
        expect(seen).toMatchObject({ gap: ACCENT, active: SILVER, frame: true });
        expect(brightness(seen.inactive)).toBeLessThan(brightness(SILVER) - 16);
        await stop();
        expect(await dimLoaded()).toBe(false);
    });

    itWithOpenGL("Off: no frame and nothing dimmed, but the selection still shows", async () => {
        await start({ highlight: "Off" });
        await tiled("hl-a");
        await activate("hl-b");
        await tiled("hl-b");
        expect(await look("4-off")).toEqual({ gap: "#000000", active: SILVER, inactive: SILVER, frame: false });
        expect(await dimLoaded()).toBe(false);
        await session.invokeShortcut("Tessellate Grow Selection");
        await probe.waitFor((s) => !!windowByCaption(s, SELECTION), { description: "the selection highlight" });
        await screenshot(session, "4-off-selection");
        await session.invokeShortcut("Tessellate Shrink Selection");
        await probe.waitFor((s) => !windowByCaption(s, SELECTION), { description: "no selection" });
        await stop();
    });

    it("leaves a Dim Inactive the user had loaded, or enabled in System Settings meanwhile, loaded", async () => {
        // Loaded before Tessellate starts: the user's.
        await effects("loadEffect");
        await start({ highlight: "DimInactive" });
        await tiled("hl-b");
        await stop();
        expect(await dimLoaded()).toBe(true);
        await effects("unloadEffect");

        // Loaded by Tessellate, then turned on in System Settings, which writes kwinrc and tells KWin.
        await start({ highlight: "DimInactive" });
        await dimmed(true);
        await kwriteconfig("Plugins", "diminactiveEnabled", "true", true);
        await stop();
        expect(await dimLoaded()).toBe(true);
        // Turned off there again: KWin unloads it (KWIN-NOTES.md 129).
        await kwriteconfig("Plugins", "diminactiveEnabled", null, true);
        await dimmed(false);
    });

    it("borderWidth sets the frame's width, and the gap leaves room for it", async () => {
        await start({ highlight: "Border", borderWidth: "10" });
        // The gap: at least the border plus 2 px.
        await tiled("hl-b", 12);
        await framed("hl-b", 10);
        if (rendersWithOpenGL()) await look("5-border-width-10");
        await stop();
        await start({ borderWidth: null });
        await tiled("hl-b");
        await framed("hl-b", 3);
        await stop();
        expect(messagesFromPackage(session)).toEqual([]);
        expect(session.lines.filter((l) => l.includes("Tessellate:") && (l.includes("failed") || l.includes("Dim Inactive")))).toEqual([]);
    });

    itWithOpenGL("DimInactive leaves the active stack's tab bar undimmed, and dims an inactive stack's with its window", async () => {
        await start({ highlight: "DimInactive", borderWidth: null });
        await dimmed(true);
        await activate("hl-b");
        await session.invokeShortcut("Tessellate Toggle Stack");
        await probe.waitFor((s) => !!windowByCaption(s, "Tabs"), { description: "hl-b's tab bar" });
        // A QtObject's Kirigami.Theme: the Header colours the bar is drawn in (theme.itest.ts).
        const header = String(await probe.invoke("evalQml", {
            qml: "import QtQuick\nimport org.kde.kirigami as K\nQtObject { K.Theme.colorSet: K.Theme.Header; K.Theme.inherit: false; property var value: K.Theme.backgroundColor }",
        }));
        /** The bar's background (past its one tab's title, at its trailing end), once KWin keeps it above or not. */
        async function bar(name: string, active: boolean): Promise<string> {
            const s = await probe.waitFor((st) => windowByCaption(st, "Tabs")?.keepAbove === active && windowByCaption(st, "Tabs")?.layer === 2
                && st.activeWindow === idOf(st, active ? "hl-b" : "hl-a"), { description: `the bar kept above: ${active}` });
            const f = windowByCaption(s, "Tabs")!.frame;
            return readPng(await screenshot(session, name)).pixel(Math.round(f.x + f.width - 40), Math.round(f.y + f.height / 2));
        }
        expect(await bar("6-dim-stack-active", true)).toBe(header);
        await activate("hl-a");
        expect(brightness(await bar("6-dim-stack-inactive", false))).toBeLessThan(brightness(header) - 16);
        await activate("hl-b");
        expect(await bar("6-dim-stack-active-again", true)).toBe(header);
        await stop();
        expect(messagesFromPackage(session)).toEqual([]);
    });
});

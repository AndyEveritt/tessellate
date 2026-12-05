// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The focus frame round the active floating window (PLAN.md, Visual
// integration: the focus frame), in a real KWin with KWin's effects on and
// Tessellate running with Geometry Change (test/harness/geometry-change.ts): it goes round a floating window where
// it opens and never anywhere else (KWIN-NOTES.md 144), right above it and
// so above the tiled windows and the floating windows under it; it follows
// a nudge, hides while the window is dragged and comes back where it is
// dropped; its corners are the window's; and back on a tiled window it sits
// right above that one, under the floating windows. Every assertion is on
// what the probe reports. Screenshots in test-artifacts/frame-floating/.
// Its tests run in order, the first opening the floating window, and all
// need KWin's effects, so a QPainter KWin skips them all.

import path from "node:path";
import { rmSync } from "node:fs";
import { afterAll, beforeAll, expect } from "vitest";
import {
    GEOMETRY_CHANGE_ENABLED, geometryChangeLoaded, installGeometryChange, inputFor, KWinSession, openTestWindow, Probe, readPng, REPO_ROOT, screenshot, tilesFilled, windowByCaption,
    type InputClient, type ProbeState, type Rect,
} from "../harness/index.js";
import { installPackage, messagesFromPackage, STARTED, until } from "../harness/package.js";
import { describeWithKWin, itWithOpenGL } from "../harness/require-kwin.js";

const FOCUS = "Tessellate focus frame";
const BORDER = 3;
const KIRIGAMI_HIGHLIGHT = "import QtQuick\nimport org.kde.kirigami as K\nQtObject { property var value: K.Theme.highlightColor }";

/** r grown by d on each side, rounded outwards to whole logical px, as FocusFrame.qml places the frame round it. */
function grow(r: Rect, d: number): Rect {
    const x = Math.floor(r.x) - d;
    const y = Math.floor(r.y) - d;
    return { x, y, width: Math.ceil(r.x + r.width) + d - x, height: Math.ceil(r.y + r.height) + d - y };
}
const same = (a: Rect | undefined, b: Rect) => JSON.stringify(a) === JSON.stringify(b);

/** Captions of the windows stacked right below and above `caption`. */
function neighbours(s: ProbeState, caption: string): { below?: string; above?: string } {
    const order = s.stackingOrder.map((id) => s.windows.find((w) => w.id === id)?.caption);
    const i = order.indexOf(caption);
    return { below: order[i - 1], above: order[i + 1] };
}

/** Whether every window of `over` is stacked above every window of `under`. */
function above(s: ProbeState, over: string[], under: string[]): boolean {
    const at = (caption: string) => s.stackingOrder.indexOf(windowByCaption(s, caption)?.id ?? "");
    return over.every((o) => under.every((u) => at(o) > at(u) && at(u) >= 0));
}

describeWithKWin("the focus frame round a floating window", () => {
    let session: KWinSession;
    let probe: Probe;
    let input: InputClient;
    let accent = "";
    const frameOf = (s: ProbeState, caption: string) => windowByCaption(s, caption)!.frame;
    /** Waits until the frame goes round `caption`, right above it, and returns that state. */
    const framed = (caption: string) => probe.waitFor((s) => s.activeWindow === windowByCaption(s, caption)?.id
        && same(windowByCaption(s, FOCUS)?.frame, grow(frameOf(s, caption), BORDER)) && neighbours(s, FOCUS).below === caption, { description: `the frame right above ${caption}` });

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, "test-artifacts/.build/frame-floating-data");
        rmSync(data, { recursive: true, force: true });
        const mainQml = await installPackage(data);
        await installGeometryChange(data);
        session = await KWinSession.start({
            name: "frame-floating", outputs: 1, width: 1280, height: 800, animations: 1, kwinrc: GEOMETRY_CHANGE_ENABLED,
            extraEnv: { XDG_DATA_DIRS: `${data}:${process.env.XDG_DATA_DIRS ?? "/usr/local/share:/usr/share"}` },
        });
        probe = await Probe.load(session);
        input = await inputFor(session);
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => session.lines.some((l) => l.endsWith(STARTED)));
        expect(await geometryChangeLoaded(session)).toBe(true);
        for (const title of ["ff-a", "ff-b"]) {
            await openTestWindow(session, { title, width: 400, height: 300, color: "#4d4d4d" }, probe);
            await probe.waitFor((s) => !!windowByCaption(s, title)?.tile && tilesFilled(s), { description: `${title} tiled` });
        }
        accent = String(await probe.invoke("evalQml", { qml: KIRIGAMI_HIGHLIGHT }));
    });

    afterAll(async () => {
        if (session) expect(messagesFromPackage(session)).toEqual([]);
        await session?.stop();
    });

    itWithOpenGL("goes round a floating window where it opens, never anywhere else, right above it and over the tiled windows", async () => {
        await probe.invoke("watchFrames", { prefix: "Tessellate " });
        // Fixed-size windows float (rules.ts).
        await openTestWindow(session, { title: "ff-float", width: 400, height: 300, fixed: true, color: "#2e7d32" }, probe);
        const s = await framed("ff-float");
        expect(windowByCaption(s, "ff-float")!.tile).toBeNull();
        const target = grow(frameOf(s, "ff-float"), BORDER);
        // Since the window opened, KWin had the frame only there: added there, and never moved.
        const frames = s.frames.filter((f) => f.caption === FOCUS && f.sig !== "removed");
        expect(frames.length).toBeGreaterThan(0);
        expect(frames.map((f) => f.frame)).toEqual(frames.map(() => target));
        expect(above(s, ["ff-float", FOCUS], ["ff-a", "ff-b"])).toBe(true);
        // Breeze rounds the floating window's corners, and the band fills them: its top left pixel is the accent colour.
        const w = frameOf(s, "ff-float");
        const png = readPng(await screenshot(session, "1-floating-framed"));
        expect(png.pixel(w.x, w.y)).toBe(accent);
    });

    itWithOpenGL("follows a nudge at once, and hides while the window is dragged, back where it is dropped", async () => {
        const before = frameOf(probe.latest(), "ff-float");
        await session.invokeShortcut("Tessellate Move Right");
        await probe.waitFor((s) => frameOf(s, "ff-float").x === before.x + 48, { description: "ff-float nudged" });
        await framed("ff-float");

        const f = frameOf(probe.latest(), "ff-float");
        const grip = { x: f.x + f.width / 2, y: f.y + 12 };
        await input.move(grip);
        await input.button("left", true);
        for (let i = 1; i <= 10; i++) await input.move({ x: grip.x - 12 * i, y: grip.y + 8 * i });
        await probe.waitFor((s) => !windowByCaption(s, FOCUS), { description: "no frame while ff-float is dragged" });
        await input.button("left", false);
        const s = await framed("ff-float");
        expect(frameOf(s, "ff-float")).toMatchObject({ x: f.x - 120, y: f.y + 80 });
    });

    itWithOpenGL("stays above its window and under nothing below it: another floating window under it, the tiled ones; back on a tiled window, under the floating ones", async () => {
        await openTestWindow(session, { title: "ff-other", width: 300, height: 200, fixed: true, color: "#6a1b9a" }, probe);
        await framed("ff-other");
        await probe.invoke("activate", { caption: "ff-float" });
        let s = await framed("ff-float");
        expect(above(s, [FOCUS], ["ff-other", "ff-a", "ff-b"])).toBe(true);
        await probe.invoke("activate", { caption: "ff-a" });
        s = await framed("ff-a");
        expect(above(s, ["ff-float", "ff-other"], [FOCUS, "ff-a", "ff-b"])).toBe(true);
        await screenshot(session, "2-tiled-framed-under-floating");
        await probe.invoke("activate", { caption: "ff-float" });
        await framed("ff-float");
        // A tiled window raised: the floating window and its frame come back over it in the same restack (KWIN-NOTES.md 152).
        await probe.invoke("raise", { caption: "ff-b" });
        s = await framed("ff-float");
        expect(above(s, ["ff-float", FOCUS], ["ff-a", "ff-b"])).toBe(true);
        await screenshot(session, "3-floating-framed-above-tiled");
    });

    itWithOpenGL("is square round a floating window that draws its own title bar", async () => {
        await openTestWindow(session, { title: "ff-own", width: 300, height: 200, fixed: true, csd: true, color: "#6a1b9a" }, probe);
        const s = await framed("ff-own");
        const g = grow(frameOf(s, "ff-own"), BORDER);
        const png = readPng(await screenshot(session, "4-floating-own-title-bar"));
        expect([png.pixel(g.x, g.y), png.pixel(g.x + g.width - 1, g.y + g.height - 1)]).toEqual([accent, accent]);
    });
});

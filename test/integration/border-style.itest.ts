// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The frames' corners with the default matchWindowCorners, "match the windows"
// (src/controller/corners.ts, KWIN-NOTES.md 145, 146), in Tessellate as
// installed: Breeze rounds the corners of the windows it decorates, tiled
// ones too, and the focus frame goes round them; a window that draws its
// own title bar gets square corners; a selection's corners are each its
// window's. Checked on screenshots (test-artifacts/border-style/).

import path from "node:path";
import { rmSync } from "node:fs";
import { afterAll, beforeAll, expect } from "vitest";
import {
    KWinSession, openTestWindow, Probe, readPng, REPO_ROOT, screenshot, tilesFilled, windowByCaption, type ProbeState, type Rect,
} from "../harness/index.js";
import { installPackage, messagesFromPackage, STARTED, until } from "../harness/package.js";
import { describeWithKWin, itWithOpenGL } from "../harness/require-kwin.js";

const FOCUS = "Tessellate focus frame";
const SELECTION = "Tessellate selection";
const KIRIGAMI_HIGHLIGHT = "import QtQuick\nimport org.kde.kirigami as K\nQtObject { property var value: K.Theme.highlightColor }";
/** The screen behind the windows. */
const BLACK = "#000000";
const BORDER = 3;

const grow = (r: Rect, d: number): Rect => ({ x: r.x - d, y: r.y - d, width: r.width + 2 * d, height: r.height + 2 * d });
const same = (a: Rect | undefined, b: Rect) => JSON.stringify(a) === JSON.stringify(b);

describeWithKWin("the frames' corners matching the windows", () => {
    let session: KWinSession;
    let probe: Probe;
    let accent = "";
    const frameOf = (s: ProbeState, caption: string) => windowByCaption(s, caption)!.frame;

    /** Activates `caption` and waits for the focus frame round it. */
    async function focus(caption: string): Promise<Rect> {
        await probe.invoke("activate", { caption });
        const s = await probe.waitFor((st) => same(windowByCaption(st, FOCUS)?.frame, grow(frameOf(st, caption), BORDER)), { description: `the frame round ${caption}` });
        return frameOf(s, caption);
    }

    /** The colours of a screenshot's pixels. */
    async function pixels(name: string, at: [number, number][]): Promise<string[]> {
        const png = readPng(await screenshot(session, name));
        return at.map(([x, y]) => png.pixel(x, y));
    }

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, "test-artifacts/.build/border-style-data");
        rmSync(data, { recursive: true, force: true });
        const mainQml = await installPackage(data);
        session = await KWinSession.start({ name: "border-style", outputs: 1, width: 1280, height: 800 });
        probe = await Probe.load(session);
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => session.lines.some((l) => l.endsWith(STARTED)));
        // Server-side decorated (Breeze) on the left, its own title bar (client-side) on the right.
        await openTestWindow(session, { title: "bs-breeze", width: 400, height: 300, color: "#4d4d4d" }, probe);
        await openTestWindow(session, { title: "bs-own", width: 400, height: 300, color: "#4d4d4d", csd: true }, probe);
        await probe.waitFor((s) => !!windowByCaption(s, "bs-own")?.tile && !!windowByCaption(s, "bs-breeze")?.tile && tilesFilled(s), { description: "both tiled" });
        accent = String(await probe.invoke("evalQml", { qml: KIRIGAMI_HIGHLIGHT }));
    });

    afterAll(async () => {
        if (session) expect(messagesFromPackage(session)).toEqual([]);
        await session?.stop();
    });

    itWithOpenGL("goes round the rounded corners Breeze gives a tiled window, and is square round one that draws its own title bar", async () => {
        const own = await focus("bs-own");
        const breeze = frameOf(probe.latest(), "bs-breeze");
        const f = grow(own, BORDER);
        // The tiled Breeze window's top left corner is round (the screen shows there, KWIN-NOTES.md 146);
        // the frame round bs-own is square: its outer corner is the band's.
        expect(await pixels("1-square-own", [[breeze.x, breeze.y], [f.x, f.y], [f.x + f.width - 1, f.y + f.height - 1]])).toEqual([BLACK, accent, accent]);

        const b = await focus("bs-breeze");
        const g = grow(b, BORDER);
        // Round: the band fills the window's corner, and the frame's outer corner shows the screen.
        expect(await pixels("2-round-breeze", [[b.x, b.y], [g.x, g.y], [b.x + b.width - 1, b.y + b.height - 1], [g.x + g.width - 1, g.y + g.height - 1]]))
            .toEqual([accent, BLACK, accent, BLACK]);
    });

    itWithOpenGL("rounds each corner of a selection as its window's", async () => {
        await focus("bs-breeze");
        // Meta+U selects the active window's parent: both.
        await session.invokeShortcut("Tessellate Grow Selection");
        const s = await probe.waitFor((st) => !!windowByCaption(st, SELECTION) && !windowByCaption(st, FOCUS), { description: "the selection" });
        const r = frameOf(s, SELECTION);
        expect(r).toEqual(grow({ x: frameOf(s, "bs-breeze").x, y: frameOf(s, "bs-breeze").y, width: 1264, height: 784 }, BORDER));
        // Round at bs-breeze's corners (left), square at bs-own's (right).
        expect(await pixels("3-selection", [[r.x, r.y], [r.x + r.width - 1, r.y], [r.x, r.y + r.height - 1], [r.x + r.width - 1, r.y + r.height - 1]]))
            .toEqual([BLACK, accent, BLACK, accent]);
        await session.invokeShortcut("Tessellate Shrink Selection");
        await probe.waitFor((st) => !windowByCaption(st, SELECTION), { description: "no selection" });
    });
});

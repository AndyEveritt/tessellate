// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// A frame drawn at its new size each time it changes size (KWIN-NOTES.md
// 180): test/fixtures/frame-check.qml shows FocusFrame.qml's selection
// look round one rectangle after another, alone in KWin, and the
// screenshot after each must have the band at every edge of the window
// KWin has for it. A frame resized after a frame Qt drew without showing
// it went out in a buffer of the old size, stretched into the new one.

import path from "node:path";
import { afterAll, beforeAll, expect } from "vitest";
import { KWinSession, Probe, readPng, REPO_ROOT, screenshot, windowByCaption, type Rect } from "../harness/index.js";
import { describeWithKWin, itWithOpenGL } from "../harness/require-kwin.js";

const SELECTION = "Tessellate selection";
const KIRIGAMI_HIGHLIGHT = "import QtQuick\nimport org.kde.kirigami as K\nQtObject { property var value: K.Theme.highlightColor }";
/** The default border width; the selection's band is twice it. */
const BORDER = 3;
const grow = (r: Rect, d: number): Rect => ({ x: r.x - d, y: r.y - d, width: r.width + 2 * d, height: r.height + 2 * d });

describeWithKWin("a frame drawn at its new size", () => {
    let session: KWinSession;
    let probe: Probe;
    let accent = "";

    beforeAll(async () => {
        session = await KWinSession.start({ name: "frame-buffer", outputs: 1, width: 1280, height: 800 });
        probe = await Probe.load(session);
        accent = String(await probe.invoke("evalQml", { qml: KIRIGAMI_HIGHLIGHT }));
        await session.loadScript(path.join(REPO_ROOT, "test/fixtures/frame-check.qml"), "frame-check");
    });

    afterAll(async () => {
        await session?.stop();
    });

    /** Waits until KWin has the frame round `rect`, and returns the colours of the band's middle at each edge on screen. */
    async function bandAround(name: string, rect: Rect): Promise<string[]> {
        const want = grow(rect, BORDER);
        await probe.waitFor((s) => JSON.stringify(windowByCaption(s, SELECTION)?.frame) === JSON.stringify(want), { description: `the frame at ${JSON.stringify(want)}` });
        const png = readPng(await screenshot(session, name));
        const midX = want.x + Math.floor(want.width / 2);
        const midY = want.y + Math.floor(want.height / 2);
        return [[want.x + 1, midY], [want.x + want.width - 2, midY], [midX, want.y + 1], [midX, want.y + want.height - 2]].map(([x, y]) => png.pixel(x!, y!));
    }

    itWithOpenGL("is drawn at its new size when it changes size again right after Qt's next frame", async () => {
        const at = (width: number, height: number): Rect => ({ x: 200, y: 150, width, height });
        const band = [accent, accent, accent, accent];
        await session.invokeShortcut("Frame Check Show");
        expect(await bandAround("1-shown", at(400, 300))).toEqual(band);
        await session.invokeShortcut("Frame Check Show");
        expect(await bandAround("2-larger", at(800, 600))).toEqual(band);
        // 800x300, then at once 400x300: narrower.
        await session.invokeShortcut("Frame Check Pair");
        expect(await bandAround("3-pair-narrower", at(400, 300))).toEqual(band);
        // 400x500, then at once 400x300: lower.
        await session.invokeShortcut("Frame Check Pair");
        expect(await bandAround("4-pair-lower", at(400, 300))).toEqual(band);
    });
});

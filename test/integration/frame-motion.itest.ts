// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The focus frame and the selection highlight never travel (FocusFrame.qml,
// KWIN-NOTES.md 144): with KWin's effects on (animations: 1, as on a real
// desktop) and Tessellate running with Geometry Change, the animation
// effect it recommends (test/harness/geometry-change.ts), the probe logs every
// frame KWin gives their internal windows, change by change (watchFrames),
// and each focus change, by a click or a key, and each change of the
// selection shows them only where they end up: never at a place, or a size,
// in between. Screenshots in test-artifacts/frame-motion/.

import path from "node:path";
import { rmSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
    GEOMETRY_CHANGE_ENABLED, geometryChangeLoaded, installGeometryChange, inputFor, KWinSession, openTestWindow, Probe, REPO_ROOT, screenshot, tilesFilled, windowByCaption,
    type InputClient, type ProbeState, type Rect,
} from "../harness/index.js";
import { installPackage, messagesFromPackage, STARTED, until } from "../harness/package.js";
import { describeWithKWin } from "../harness/require-kwin.js";

const FOCUS = "Tessellate focus frame";
const SELECTION = "Tessellate selection";
/** The default border width. */
const BORDER = 3;

const grow = (r: Rect, d: number): Rect => ({ x: r.x - d, y: r.y - d, width: r.width + 2 * d, height: r.height + 2 * d });
const same = (a: Rect | undefined, b: Rect) => JSON.stringify(a) === JSON.stringify(b);

describeWithKWin("the focus frame and the selection highlight with KWin's effects on", () => {
    let session: KWinSession;
    let probe: Probe;
    let input: InputClient;
    const frameOf = (s: ProbeState, caption: string) => windowByCaption(s, caption)!.frame;

    /** Starts logging; after `act`, waits until `caption` is shown at want(state) and returns what KWin gave it meanwhile. */
    async function framesDuring(caption: string, act: () => Promise<void>, want: (s: ProbeState) => Rect | null) {
        await probe.invoke("watchFrames", { prefix: "Tessellate " });
        await act();
        const s = await probe.waitFor((st) => {
            const target = want(st);
            return !!target && same(windowByCaption(st, caption)?.frame, target) && st.frames.some((f) => f.caption === caption && same(f.frame, target));
        }, { description: `${caption} in place` });
        return { target: want(s)!, frames: s.frames.filter((f) => f.sig !== "removed") };
    }

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, "test-artifacts/.build/frame-motion-data");
        rmSync(data, { recursive: true, force: true });
        const mainQml = await installPackage(data);
        await installGeometryChange(data);
        session = await KWinSession.start({
            name: "frame-motion", outputs: 1, width: 1280, height: 800, animations: 1, kwinrc: GEOMETRY_CHANGE_ENABLED,
            extraEnv: { XDG_DATA_DIRS: `${data}:${process.env.XDG_DATA_DIRS ?? "/usr/local/share:/usr/share"}` },
        });
        probe = await Probe.load(session);
        input = await inputFor(session);
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => session.lines.some((l) => l.endsWith(STARTED)));
        expect(await geometryChangeLoaded(session)).toBe(true);
        for (const title of ["fm-a", "fm-b", "fm-c"]) {
            await openTestWindow(session, { title, width: 400, height: 300, color: "#4d4d4d" }, probe);
            await probe.waitFor((s) => !!windowByCaption(s, title)?.tile && tilesFilled(s), { description: `${title} tiled` });
        }
        // fm-a on the left, fm-b over fm-c on the right; fm-c, the last opened, is active.
        await probe.waitFor((s) => same(windowByCaption(s, FOCUS)?.frame, grow(frameOf(s, "fm-c"), BORDER)), { description: "the frame round fm-c" });
    });

    afterAll(async () => {
        if (session) expect(messagesFromPackage(session)).toEqual([]);
        await session?.stop();
    });

    it("goes to a clicked window directly: KWin never has it anywhere in between", async () => {
        const a = frameOf(probe.latest(), "fm-a");
        const { target, frames } = await framesDuring(FOCUS, () => input.click({ x: a.x + 100, y: a.y + 200 }), (s) =>
            s.activeWindow === windowByCaption(s, "fm-a")!.id ? grow(frameOf(s, "fm-a"), BORDER) : null);
        expect(frames.map((f) => f.frame)).toEqual(frames.map(() => target));
        expect(frames.length).toBeGreaterThan(0);
        await screenshot(session, "1-clicked");
    });

    it("goes to the window a key focuses directly", async () => {
        const { target, frames } = await framesDuring(FOCUS, () => session.invokeShortcut("Tessellate Focus Right"), (s) => {
            const active = s.windows.find((w) => w.id === s.activeWindow);
            return active && active.caption !== "fm-a" ? grow(active.frame, BORDER) : null;
        });
        expect(frames.map((f) => f.frame)).toEqual(frames.map(() => target));
        await screenshot(session, "2-key");
    });

    it("the selection highlight shows where the selection is, each time it grows", async () => {
        const around = (s: ProbeState, captions: string[]) => {
            const rs = captions.map((c) => frameOf(s, c));
            const x = Math.min(...rs.map((r) => r.x));
            const y = Math.min(...rs.map((r) => r.y));
            return grow({ x, y, width: Math.max(...rs.map((r) => r.x + r.width)) - x, height: Math.max(...rs.map((r) => r.y + r.height)) - y }, BORDER);
        };
        const only = (step: { target: Rect; frames: ProbeState["frames"] }) => step.frames.filter((f) => f.caption === SELECTION).map((f) => f.frame);
        // fm-b is active: its column first, then everything.
        let step = await framesDuring(SELECTION, () => session.invokeShortcut("Tessellate Grow Selection"), (s) => around(s, ["fm-b", "fm-c"]));
        expect(only(step)).toEqual(only(step).map(() => step.target));
        step = await framesDuring(SELECTION, () => session.invokeShortcut("Tessellate Grow Selection"), (s) => around(s, ["fm-a", "fm-b", "fm-c"]));
        expect(only(step)).toEqual(only(step).map(() => step.target));
        await screenshot(session, "3-selection");
        await session.invokeShortcut("Tessellate Shrink Selection");
        await session.invokeShortcut("Tessellate Shrink Selection");
        await probe.waitFor((s) => !windowByCaption(s, SELECTION) && !!windowByCaption(s, FOCUS), { description: "no selection, the focus frame back" });
    });
});

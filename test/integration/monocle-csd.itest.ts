// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Monocle with windows that draw their own decorations (client-side, as
// GTK and Chromium apps, Vivaldi's web apps among them) next to ones KWin
// decorates. Every member shares the one tile, and the driver minimises
// all but the one shown (PLAN.md, "Window stacks"), which must be the
// active one, whatever raises another. Assertions are on what the probe
// reports; screenshots go to test-artifacts/monocle-csd/.

import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
    contains, KWinSession, openTestWindow, Probe, REPO_ROOT, screenshot, windowByCaption,
    type ProbeState, type TestWindow,
} from "../harness/index.js";
import { installPackage, messagesFromPackage, STARTED, until } from "../harness/package.js";
import { describeWithKWin } from "../harness/require-kwin.js";

const MEMBERS = ["kde1", "csd1", "csd2", "kde2"];

describeWithKWin("Monocle with client-side decorated windows", () => {
    let session: KWinSession;
    let probe: Probe;
    const windows = new Map<string, TestWindow>();

    /** The caption of the topmost of the given windows in KWin's stacking order that isn't minimised: the one on screen. */
    const top = (s: ProbeState, captions: string[]): string | undefined => {
        const ids = captions.filter((c) => windowByCaption(s, c)?.minimized === false).map((c) => windowByCaption(s, c)?.id);
        const id = s.stackingOrder.filter((x) => ids.includes(x)).pop();
        return s.windows.find((w) => w.id === id)?.caption;
    };
    const caption = (s: ProbeState) => s.windows.find((w) => w.id === s.activeWindow)?.caption;
    /** Waits until `want` is active and fills the work area, and every other member is in the tile, minimised; returns that state. */
    const shown = (want: string, members = MEMBERS) => probe.waitFor((s) => caption(s) === want && members.every((c) => {
        const w = windowByCaption(s, c);
        if (!w || w.tile === null) return false;
        return c === want ? !w.minimized && w.frame.width === s.screens[0]!.geometry.width - 16 : w.minimized;
    }), { description: `${want} active and alone on screen, every member in the monocle tile` });
    const open = async (title: string, csd: boolean) => {
        windows.set(title, await openTestWindow(session, { title, width: 400, height: 300, csd }, probe));
    };

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, "test-artifacts/.build/monocle-csd-data");
        rmSync(data, { recursive: true, force: true });
        const mainQml = await installPackage(data);
        session = await KWinSession.start({ name: "monocle-csd", outputs: 1, width: 1600, height: 900 });
        probe = await Probe.load(session);
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => session.lines.some((l) => l.endsWith(STARTED)));
    });

    afterAll(async () => {
        await session?.stop();
    });

    it("tiles client-side decorated windows as it tiles the others: their own title bar inside the tile, shadows outside", async () => {
        await open("kde1", false);
        await open("csd1", true);
        await open("csd2", true);
        await open("kde2", false);
        const s = await probe.waitFor((x) => MEMBERS.every((c) => windowByCaption(x, c)?.tile !== null), { description: "every window tiled" });
        for (const c of ["csd1", "csd2"]) {
            const w = windowByCaption(s, c)!;
            // Shadows drawn by the client: the buffer is bigger than the frame KWin tiles (KWIN-NOTES.md 95).
            expect(contains(w.buffer, w.frame, 0) && w.buffer.width > w.frame.width).toBe(true);
        }
        // KWin's title bar is part of the frame, above the client's buffer.
        const kde = windowByCaption(s, "kde1")!;
        expect(contains(kde.frame, kde.buffer, 0) && kde.buffer.y > kde.frame.y).toBe(true);
    });

    it("shows the active window on top through Meta+M, Next, Previous and the arrows, whatever its decorations", async () => {
        await session.invokeShortcut("Tessellate Toggle Monocle");
        let s = await shown("kde2");
        expect(top(s, MEMBERS)).toBe("kde2");
        // Tree order is kde1, csd1, csd2, kde2.
        for (const [key, want] of [["Next", "kde1"], ["Next", "csd1"], ["Next", "csd2"], ["Previous", "csd1"], ["Focus Right", "csd2"], ["Focus Left", "csd1"]] as const) {
            await session.invokeShortcut(`Tessellate ${key}`);
            s = await shown(want);
            expect(top(s, MEMBERS), `${key} to ${want}`).toBe(want);
        }
        await screenshot(session, "1-monocle-csd-shown");
    });

    it("shows a new client-side decorated window, then the one focused before it when the shown one closes", async () => {
        await open("csd3", true);
        let s = await shown("csd3", [...MEMBERS, "csd3"]);
        expect(top(s, [...MEMBERS, "csd3"])).toBe("csd3");
        await windows.get("csd3")!.close();
        s = await shown("csd1");
        expect(top(s, MEMBERS)).toBe("csd1");
    });

    // Activation and stacking can part (KWIN-NOTES.md 96): an X11 app may
    // raise its own window without activating it, and when the shown one
    // closes KWin activates the next without raising it. Before members
    // were hidden, either left a member other than the active one on top.
    // Now the others are minimised, so a raise shows nothing, and the
    // controller activates (and so raises) the next one itself.
    it("keeps the active window the only one shown when a member is raised without activation, and when the shown one closes", async () => {
        await probe.invoke("activate", { caption: "csd2" });
        await shown("csd2");
        await probe.invoke("raise", { caption: "kde1" });
        let s = await probe.dump();
        expect(windowByCaption(s, "kde1")!.minimized).toBe(true);
        expect(top(s, MEMBERS)).toBe("csd2");
        await probe.invoke("activate", { caption: "kde2" });
        await shown("kde2");
        await windows.get("kde2")!.close();
        const left = MEMBERS.filter((c) => c !== "kde2");
        s = await shown("csd2", left);
        expect(top(s, left)).toBe("csd2");
        await screenshot(session, "2-monocle-csd-next");
        await open("kde2", false);
        await shown("kde2");
    });

    it("leaves monocle with every window back in its tile, and no errors", async () => {
        await session.invokeShortcut("Tessellate Toggle Monocle");
        await probe.waitFor((s) => MEMBERS.every((c) => (windowByCaption(s, c)?.frame.width ?? 0) < 1000), { description: "the tiles back" });
        expect(messagesFromPackage(session)).toEqual([]);
        expect(session.lines.filter((l) => l.includes("Tessellate:") && l.includes("failed"))).toEqual([]);
    });
});

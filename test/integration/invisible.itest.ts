// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Invisible windows in a real KWin with Tessellate loaded: an X11 window
// mapped at opacity 0, as Xwayland Video Bridge keeps one the whole time
// it runs, is left alone, as the desktop and panels are (rules.ts; PLAN.md,
// Floating exceptions); one that becomes visible later tiles then
// (KWIN-NOTES.md 171). Every assertion is on what the probe reports.

import { spawn } from "node:child_process";
import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { KWinSession, openTestWindow, Probe, REPO_ROOT, screenshot, settled, treeOf, windowByCaption } from "../harness/index.js";
import { installPackage, STARTED, until } from "../harness/package.js";
import { describeWithKWin } from "../harness/require-kwin.js";

/** _NET_WM_WINDOW_OPACITY's value for fully opaque (CARDINAL, 0xffffffff). */
const OPAQUE = "4294967295";

describeWithKWin("invisible windows with Tessellate in a real KWin", () => {
    let session: KWinSession;
    let probe: Probe;

    /** Sets an X11 window's _NET_WM_WINDOW_OPACITY from another client, as an app fading its window in does. */
    const setOpacity = async (title: string, value: string) => {
        const child = spawn("xprop", ["-display", session.x11Display(), "-name", title, "-f", "_NET_WM_WINDOW_OPACITY", "32c", "-set", "_NET_WM_WINDOW_OPACITY", value], { stdio: "inherit" });
        const code = await new Promise<number | null>((resolve) => child.once("exit", resolve));
        if (code !== 0) throw new Error(`xprop exited with ${code}`);
    };

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, "test-artifacts/.build/invisible-data");
        rmSync(data, { recursive: true, force: true });
        const mainQml = await installPackage(data);
        session = await KWinSession.start({ name: "invisible", width: 1600, height: 900, xwayland: true });
        probe = await Probe.load(session);
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => session.lines.some((l) => l.endsWith(STARTED)));
    });

    afterAll(async () => {
        await session?.stop();
    });

    it("leaves an X11 window at opacity 0 alone: not tiled, not focused by Meta+arrows", async () => {
        await openTestWindow(session, { title: "a" }, probe);
        await settled(probe, ["a"], { trees: "Virtual-0: a" });
        await openTestWindow(session, { title: "bridge", x11: true, opacity: 0 }, probe);
        // KWin has its opacity from the start (KWIN-NOTES.md 171).
        expect(windowByCaption(probe.latest(), "bridge")?.opacity).toBe(0);
        // Tessellate handles windows in the order KWin adds them: once c is tiled, it has been past the bridge.
        await openTestWindow(session, { title: "c" }, probe);
        const s = await settled(probe, ["a", "c"], { trees: "Virtual-0: row[a, c]" });
        expect(windowByCaption(s, "bridge")).toMatchObject({ opacity: 0, tiled: false });
        // Meta+arrows go between a and c, never to the window nobody sees.
        for (const [dir, to] of [["Left", "a"], ["Right", "c"], ["Left", "a"]] as const) {
            await session.invokeShortcut(`Tessellate Focus ${dir}`);
            await probe.waitFor((x) => x.activeWindow === windowByCaption(x, to)?.id, { description: `${to} active` });
        }
        await screenshot(session, "1-invisible-left-alone");
        expect(treeOf(probe.latest(), "Virtual-0")).toBe("row[a, c]");
    });

    it("tiles the window once it becomes visible", async () => {
        await setOpacity("bridge", OPAQUE);
        await probe.waitFor((s) => windowByCaption(s, "bridge")?.opacity === 1, { description: "bridge opaque" });
        const s = await settled(probe, ["a", "c", "bridge"]);
        expect(treeOf(s, "Virtual-0")).toMatch(/bridge/);
        await screenshot(session, "2-visible-tiled");
    });
});

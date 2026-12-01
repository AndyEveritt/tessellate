// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Harness smoke test: proves the headless session, probe, test windows and
// shortcut invocation all work. If this file fails, fix the environment
// before trusting any other integration test.

import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { KWinSession, openTestWindow, Probe, PROBE_RESULT_FILE, screenshot, windowByCaption } from "../harness/index.js";
import { describeWithKWin } from "../harness/require-kwin.js";

describeWithKWin("headless KWin harness", () => {
    let session: KWinSession;
    let probe: Probe;

    beforeAll(async () => {
        session = await KWinSession.start({ name: "smoke", outputs: 2, width: 1280, height: 800 });
        probe = await Probe.load(session);
    });

    afterAll(async () => {
        await session?.stop();
    });

    it("reports two side-by-side virtual outputs", async () => {
        const state = await probe.dump();
        expect(state.screens).toHaveLength(2);
        const [a, b] = state.screens;
        expect(a?.geometry).toMatchObject({ width: 1280, height: 800 });
        expect(b?.geometry.x).toBe((a?.geometry.x ?? 0) + 1280);
    });

    it("has a root tile per output for the current desktop", async () => {
        const state = await probe.dump();
        for (const screen of state.screens) {
            expect(state.tiles[screen.name], screen.name).not.toBeNull();
        }
    });

    it("sees a Wayland test window appear, activate and close", async () => {
        const w = await openTestWindow(session, { title: "smoke-a", width: 500, height: 400 }, probe);
        const state = await probe.waitFor((s) => s.activeWindow === windowByCaption(s, "smoke-a")?.id, {
            description: "smoke-a to become active",
        });
        const info = windowByCaption(state, "smoke-a");
        expect(info).toMatchObject({ normal: true, managed: true, minimized: false });
        await w.close();
    });

    // KWin gives Wayland toplevels no Dialog window type, so floating rules
    // must use `transient` (KWIN-NOTES.md, entry 18).
    it("sees a Wayland dialog as transient, not dialog-type", async () => {
        const w = await openTestWindow(session, { title: "smoke-dlg", dialog: true }, probe);
        const state = probe.latest();
        expect(windowByCaption(state, "smoke-dlg (dialog)")).toMatchObject({ dialog: false, transient: true });
        await w.close();
    });

    it("passes any text to a command, and also writes the result to the result file", async () => {
        const caption = 'no "such", \\window; x=1 [é]';
        await expect(probe.invoke("activate", { caption })).rejects.toThrow(`no window ${caption}`);
        await probe.invoke("tree");
        const result = readFileSync(path.join(session.dirs.runtime, PROBE_RESULT_FILE), "utf8");
        expect(result).toMatch(/^\[General\]\nresult="\{\\"id\\":\d+,\\"ok\\":true,\\"value\\":\{/);
    });

    it("captures a screenshot", async () => {
        const w = await openTestWindow(session, { title: "smoke-shot" }, probe);
        const file = await screenshot(session, "smoke-shot");
        expect(file).toMatch(/smoke-shot\.png$/);
        await w.close();
    });
});

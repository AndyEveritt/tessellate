// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Tessellate's settings page (package/contents/config/main.xml and
// contents/ui/config.ui) opened by KWin's own page for scripts,
// kcm_kwin4_genericscripted, in a KCMultiDialog as System Settings opens it
// (test/fixtures/kcm-check, KWIN-NOTES.md 131): it loads with every setting
// and its default, and pressing Apply writes kwinrc and tells KWin nothing,
// yet Tessellate, running meanwhile, takes each change at once
// (contents/ui/Config.qml), with no restart.

import path from "node:path";
import { rmSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { KWinSession, openTestWindow, Probe, REPO_ROOT, settingsPage, windowByCaption, type ProbeState } from "../harness/index.js";
import { installPackage, messagesFromPackage, STARTED, STOPPED, until } from "../harness/package.js";
import { describeWithKWin } from "../harness/require-kwin.js";
import { SETTINGS } from "../../src/controller/settings.js";

const FOCUS_FRAME = "Tessellate focus frame";

describeWithKWin("the settings page", () => {
    let session: KWinSession;
    let probe: Probe;
    const data = path.join(REPO_ROOT, "test-artifacts/.build/settings-data");
    const count = (line: string) => session.lines.filter((l) => l.endsWith(line)).length;
    const page = (set: Record<string, string> = {}) => settingsPage(session, data, "tessellate", set);

    /** st-a and st-b tiled side by side with this gap on the 1280 px output. */
    const tiled = (gap: number) => probe.waitFor((s) => {
        const a = windowByCaption(s, "st-a");
        const b = windowByCaption(s, "st-b");
        return !!a?.tiled && !!b?.tiled && a.frame.x === gap && a.frame.y === gap && b.frame.x + b.frame.width === 1280 - gap;
    }, { description: `st-a and st-b tiled with a ${gap} px gap` });
    const frame = (s: ProbeState) => windowByCaption(s, FOCUS_FRAME)?.frame;

    beforeAll(async () => {
        rmSync(data, { recursive: true, force: true });
        const mainQml = await installPackage(data);
        session = await KWinSession.start({ name: "settings", outputs: 1, width: 1280, height: 800 });
        probe = await Probe.load(session);
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => count(STARTED) === 1);
        for (const title of ["st-a", "st-b"]) await openTestWindow(session, { title, width: 400, height: 300 }, probe);
        await tiled(8);
    });

    afterAll(async () => {
        await session?.stop();
    });

    it("loads Tessellate's form with a widget for every setting, showing its default", async () => {
        const { loaded, applied, stderr } = await page();
        expect(applied).toBeNull();
        expect(loaded.form).toBe(true);
        // What the KCM shows instead of the form when a file is missing or broken.
        expect(loaded.labels.filter((l) => /does not|Could not|Error loading/.test(l))).toEqual([]);
        expect(Object.keys(loaded.widgets).sort()).toEqual(Object.keys(SETTINGS).sort());
        const values = Object.fromEntries(Object.entries(loaded.widgets).map(([k, w]) => [k, w.value]));
        expect(values).toEqual({
            gap: 8, highlight: 0, borderWidth: 3, animations: true, joinActiveStack: true, moveCrossesScreens: false,
            floatingClasses: "", keyboardResizeStep: 48, minimumWindowWidth: 360, minimumWindowHeight: 240, debug: false,
        });
        // QUiLoader names a widget class it can't make; KConfigDialogManager, a widget with no setting.
        expect(stderr).not.toMatch(/QFormBuilder|unable to create|kcfg_/);
    });

    it("Apply writes kwinrc, and Tessellate takes the new gap, border and highlight at once, without restarting", async () => {
        const { applied } = await page({ gap: "20", borderWidth: "6" });
        expect(applied?.widgets.gap?.value).toBe(20);
        await tiled(20);
        await probe.waitFor((s) => {
            const w = windowByCaption(s, "st-b")?.frame;
            const f = frame(s);
            return !!w && !!f && f.x === w.x - 6 && f.width === w.width + 12;
        }, { description: "a 6 px focus frame round st-b" });
        // Highlight: None (Off).
        await page({ highlight: "3" });
        await probe.waitFor((s) => !frame(s), { description: "no focus frame" });
        await page({ highlight: "0", gap: "8", borderWidth: "3" });
        await tiled(8);
        await probe.waitFor((s) => !!frame(s), { description: "the focus frame back" });
        expect([count(STARTED), count(STOPPED)]).toEqual([1, 0]);
        // The page reads back what it saved.
        expect((await page()).loaded.widgets.borderWidth?.value).toBe(3);
    });

    it("floats the windows of a class put in the list, and tiles them again when it is taken out", async () => {
        const cls = windowByCaption(probe.latest(), "st-a")!.resourceClass;
        await page({ floatingClasses: `steam\\n${cls.toUpperCase()}` });
        await probe.waitFor((s) => !windowByCaption(s, "st-a")!.tiled && !windowByCaption(s, "st-b")!.tiled, { description: "both floating" });
        expect((await page()).loaded.widgets.floatingClasses?.value).toBe(`steam\n${cls.toUpperCase()}`);
        await page({ floatingClasses: "steam" });
        await tiled(8);
        expect([count(STARTED), count(STOPPED)]).toEqual([1, 0]);
        expect(messagesFromPackage(session)).toEqual([]);
    });
});

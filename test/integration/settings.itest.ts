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
import {
    KWinSession, openTestWindow, Probe, readPng, REPO_ROOT, screenshot, settingsPage, windowByCaption, type ProbeState, type Rect,
} from "../harness/index.js";
import { installPackage, messagesFromPackage, run, STARTED, STOPPED, until } from "../harness/package.js";
import { describeWithKWin, itWithOpenGL } from "../harness/require-kwin.js";
import { SETTINGS } from "../../src/controller/settings.js";

const FOCUS_FRAME = "Tessellate focus frame";
const KIRIGAMI_HIGHLIGHT = "import QtQuick\nimport org.kde.kirigami as K\nQtObject { property var value: K.Theme.highlightColor }";
const grow = (r: Rect, d: number): Rect => ({ x: r.x - d, y: r.y - d, width: r.width + 2 * d, height: r.height + 2 * d });

describeWithKWin("the settings page", () => {
    let session: KWinSession;
    let probe: Probe;
    const data = path.join(REPO_ROOT, "test-artifacts/.build/settings-data");
    const count = (line: string) => session.lines.filter((l) => l.endsWith(line)).length;
    const page = (set: Record<string, string> = {}) => settingsPage(session, data, "tessellate", set);
    /** Writes a setting to kwinrc as kwriteconfig6 does, without the page (null: deletes it); kreadconfig6 reads one. */
    const kwinrc = (key: string, value: string | null) => run("kwriteconfig6", [
        "--file", "kwinrc", "--group", "Script-tessellate", "--key", key, ...(value === null ? ["--delete"] : ["--", value]),
    ], { XDG_CONFIG_HOME: session.dirs.config });
    const readKwinrc = async (key: string) =>
        (await run("kreadconfig6", ["--file", "kwinrc", "--group", "Script-tessellate", "--key", key], { XDG_CONFIG_HOME: session.dirs.config })).trim();

    /** st-a and st-b tiled side by side with this gap on the 1280 px output. */
    const tiled = (gap: number) => probe.waitFor((s) => {
        const a = windowByCaption(s, "st-a");
        const b = windowByCaption(s, "st-b");
        return !!a?.tiled && !!b?.tiled && a.frame.x === gap && a.frame.y === gap && b.frame.x + b.frame.width === 1280 - gap;
    }, { description: `st-a and st-b tiled with a ${gap} px gap` });
    const frame = (s: ProbeState) => windowByCaption(s, FOCUS_FRAME)?.frame;
    /** Screenshots until each [x, y, colour] matches (Config.qml rereads kwinrc within a second), at most 5 s. */
    async function expectPixels(name: string, want: [number, number, string][]): Promise<void> {
        let got: string[] = [];
        for (const deadline = Date.now() + 5000; ;) {
            const png = readPng(await screenshot(session, name));
            got = want.map(([x, y]) => png.pixel(x, y));
            if (got.every((c, i) => c === want[i]![2]) || Date.now() > deadline) break;
        }
        expect(got).toEqual(want.map((w) => w[2]));
    }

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
            gap: 8, highlight: 0, borderWidth: 3, useAccentColor: true, borderColor: "#3daee9", matchWindowCorners: true,
            borderRadius: 8, hideTitleBars: false, joinActiveStack: true, moveCrossesScreens: false, dynamicDesktops: false, pointerFollowsFocus: false, floatingClasses: "", keyboardResizeStep: 48,
            minimumWindowWidth: 360, minimumWindowWidthUnit: 0, minimumWindowWidthPercent: 25, minimumWindowHeight: 240, minimumWindowHeightUnit: 0, minimumWindowHeightPercent: 25,
            limitWindowWidth: false, maxWindowWidth: 1600, maxWindowWidthUnit: 0, maxWindowWidthPercent: 50,
            limitWindowHeight: false, maxWindowHeight: 1200, maxWindowHeightUnit: 0, maxWindowHeightPercent: 100, debug: false,
        });
        // The colour field is off while the accent colour is used, the radius while the windows' corners are matched,
        // and each largest size while it isn't limited (config.ui's connections).
        const enabled = ["borderColor", "borderRadius", "maxWindowWidth", "maxWindowWidthUnit", "maxWindowHeight", "maxWindowHeightUnit"].map((k) => loaded.widgets[k]?.enabled);
        expect(enabled).toEqual([false, false, false, false, false, false]);
        // Each size shows the spin box of its unit, px by default; the other is on a hidden page of its stack.
        const sizes = ["minimumWindowWidth", "minimumWindowHeight", "maxWindowWidth", "maxWindowHeight"];
        expect(sizes.map((k) => [loaded.widgets[k]?.visible, loaded.widgets[`${k}Percent`]?.visible])).toEqual(sizes.map(() => [true, false]));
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

    it("limits the largest width with its checkbox, and Tessellate lays the windows out at it, never below the smallest", async () => {
        /** Waits until st-a and st-b are each `width` wide, centred together. */
        const capped = (width: number) => probe.waitFor((x) => {
            const a = windowByCaption(x, "st-a")?.frame;
            const b = windowByCaption(x, "st-b")?.frame;
            return !!a && !!b && a.width === width && b.width === width && Math.abs(a.x + (b.x + b.width - a.x) / 2 - 640) <= 1;
        }, { description: `st-a and st-b ${width} px wide, centred` });
        // The checkbox turns its spin box on (config.ui's connection). The page saves any value the spin box
        // takes, whatever the smallest width is (a spin box's minimum can't follow another's there; config.ui says so).
        let { applied } = await page({ limitWindowWidth: "true", maxWindowWidth: "200" });
        expect(applied?.widgets.maxWindowWidth).toMatchObject({ value: 200, enabled: true });
        expect(applied?.widgets.maxWindowHeight?.enabled).toBe(false);
        // Tessellate raises it to the smallest, 360: each window 360 wide, the two centred.
        await capped(360);
        // Likewise for a value written without the page, below a smallest width written meanwhile.
        await kwinrc("minimumWindowWidth", "500");
        await kwinrc("maxWindowWidth", "400");
        await capped(500);
        expect((await page()).loaded.widgets.maxWindowWidth).toMatchObject({ value: 400, enabled: true });
        await kwinrc("minimumWindowWidth", "360");
        ({ applied } = await page({ limitWindowWidth: "false" }));
        expect(applied?.widgets.maxWindowWidth?.enabled).toBe(false);
        await tiled(8);
    });

    it("sizes in % of the screen with each size's unit, keeping each unit's value, and shows the unit saved", async () => {
        /** Waits until st-a and st-b are each `width` wide, centred together. */
        const capped = (width: number) => probe.waitFor((x) => {
            const a = windowByCaption(x, "st-a")?.frame;
            const b = windowByCaption(x, "st-b")?.frame;
            return !!a && !!b && a.width === width && b.width === width && Math.abs(a.x + (b.x + b.width - a.x) / 2 - 640) <= 1;
        }, { description: `st-a and st-b ${width} px wide, centred` });
        // The page saves the unit and the percentage, leaving the px value as it was (what the test before left).
        const px = (await page()).loaded.widgets.maxWindowWidth?.value;
        let { applied } = await page({ limitWindowWidth: "true", maxWindowWidthUnit: "1", maxWindowWidthPercent: "30" });
        expect(applied?.widgets.maxWindowWidthPercent).toMatchObject({ value: 30, enabled: true });
        expect(applied?.widgets.maxWindowWidth?.value).toBe(px);
        expect([await readKwinrc("maxWindowWidthUnit"), await readKwinrc("maxWindowWidthPercent")]).toEqual(["Percent", "30"]);
        // 30% of 1280 px is a 384 px tile each, gap included: frames of 376, centred.
        await capped(376);
        // Opened again, the page shows the percentage's spin box, enabled: the unit's combo box sets its stack's
        // page as the page loads (config.ui's connection), and the checkbox enables the two.
        const { loaded } = await page();
        expect([loaded.widgets.maxWindowWidthUnit?.value, loaded.widgets.maxWindowWidthPercent, loaded.widgets.maxWindowWidth?.visible])
            .toEqual([1, { class: "QSpinBox", value: 30, enabled: true, visible: true }, false]);
        // A % smallest width too: at least 40% (512 px tiles) raises the 30% largest to it, on this screen.
        ({ applied } = await page({ minimumWindowWidthUnit: "1", minimumWindowWidthPercent: "40" }));
        expect(applied?.widgets.minimumWindowWidthPercent?.value).toBe(40);
        await capped(504);
        // Back to px: each unit kept its own value.
        ({ applied } = await page({ minimumWindowWidthUnit: "0", maxWindowWidthUnit: "0" }));
        expect([applied?.widgets.minimumWindowWidth?.value, applied?.widgets.maxWindowWidth?.value]).toEqual([360, px]);
        expect((await page()).loaded.widgets.maxWindowWidth).toMatchObject({ value: px, enabled: true, visible: true });
        expect(await readKwinrc("maxWindowWidthPercent")).toBe("30");
        await page({ limitWindowWidth: "false" });
        await tiled(8);
    });

    itWithOpenGL("Apply changes the frame's colour and corners at once: a custom colour, a radius, then the accent colour matching the windows", async () => {
        const accent = String(await probe.invoke("evalQml", { qml: KIRIGAMI_HIGHLIGHT }));
        const { applied } = await page({ useAccentColor: "false", borderColor: "#e91e63", matchWindowCorners: "false", borderRadius: "12" });
        expect(applied?.widgets.borderColor).toMatchObject({ value: "#e91e63", enabled: true });
        expect(applied?.widgets.borderRadius).toMatchObject({ value: 12, enabled: true });
        // st-b is active: its frame is 3 px round it, 5 px from the screen's top and right edges.
        const b = windowByCaption(probe.latest(), "st-b")!.frame;
        const f = grow(b, 3);
        // The band in the new colour; its outer corner, 15 px round (12 + 3), shows the screen behind it.
        await expectPixels("custom-12", [[f.x + 1, b.y + 200, "#e91e63"], [f.x + 5, f.y + 5, "#e91e63"], [f.x, f.y, "#000000"]]);
        await page({ useAccentColor: "true", borderRadius: "0" });
        await expectPixels("accent-square", [[f.x + 1, b.y + 200, accent], [f.x, f.y, accent]]);
        // Matching the windows: Breeze rounds st-b's corners, and the band follows them round, filling the
        // window's own transparent corner, the frame's outer corner the screen behind it.
        const match: [number, number, string][] = [[f.x + 1, b.y + 200, accent], [b.x, b.y, accent], [f.x, f.y, "#000000"]];
        await page({ matchWindowCorners: "true" });
        await expectPixels("accent-match", match);
        const { loaded } = await page();
        expect(loaded.widgets.borderColor).toMatchObject({ value: "#e91e63", enabled: false });
        expect(loaded.widgets.borderRadius).toMatchObject({ value: 0, enabled: false });
        // Before the checkbox, borderRadius=-1 matched: it still does, as the page shows it (checked, the default; -1 shown as 0).
        await kwinrc("matchWindowCorners", null);
        await kwinrc("borderRadius", "-1");
        const old = (await page()).loaded.widgets;
        expect([old.matchWindowCorners?.value, old.borderRadius]).toEqual([true, { class: "QSpinBox", value: 0, enabled: false, visible: true }]);
        await expectPixels("old-match", match);
        // Unchecked, the page writes the 0 it showed, and Tessellate draws square corners.
        await page({ matchWindowCorners: "false" });
        expect([await readKwinrc("matchWindowCorners"), await readKwinrc("borderRadius")]).toEqual(["false", "0"]);
        await expectPixels("old-unmatched", [[f.x + 1, b.y + 200, accent], [f.x, f.y, accent]]);
        await page({ matchWindowCorners: "true", borderRadius: "8", borderColor: "#3daee9" });
    });

    it("floats the windows of a class put in the list, Meta+F tiling one, and tiles them again when it is taken out", async () => {
        const cls = windowByCaption(probe.latest(), "st-a")!.resourceClass;
        await page({ floatingClasses: `steam\\n${cls.toUpperCase()}` });
        await probe.waitFor((s) => !windowByCaption(s, "st-a")!.tiled && !windowByCaption(s, "st-b")!.tiled, { description: "both floating" });
        expect((await page()).loaded.widgets.floatingClasses?.value).toBe(`steam\n${cls.toUpperCase()}`);
        // They float by default only: Meta+F tiles one.
        await probe.invoke("activate", { caption: "st-a" });
        await session.invokeShortcut("Tessellate Toggle Float");
        await probe.waitFor((s) => !!windowByCaption(s, "st-a")!.tiled && !windowByCaption(s, "st-b")!.tiled, { description: "st-a tiled, st-b floating" });
        await page({ floatingClasses: "steam" });
        await tiled(8);
        expect([count(STARTED), count(STOPPED)]).toEqual([1, 0]);
        expect(messagesFromPackage(session)).toEqual([]);
    });
});

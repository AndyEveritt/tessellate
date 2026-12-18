// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The dynamicDesktops setting in a real KWin: Move to Desktop past the
// edge of Plasma's desktop grid adds a column or row of desktops on that
// side, every desktop keeping its place in the grid, and the window goes
// to the new desktop in its own row or column. A column or row at the
// grid's edge goes again once each of its desktops is empty, shown on no
// screen, and was added by Tessellate or held a window since it started.
// Two sessions: one screen, growing from one desktop; and two screens with
// a desktop each (KWin's per-output desktops) and Activities, from three
// desktops. In each, the tests share the session and run in order.

import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { DesktopOrder, gvString, KWinSession, openTestWindow, Probe, REPO_ROOT, tessellateErrors, treeOf, windowByCaption, type ProbeState } from "../harness/index.js";
import { installPackage, run, STARTED, until } from "../harness/package.js";
import { describeWithKWin } from "../harness/require-kwin.js";

const OUT = "Virtual-0";

/**
 * A session with Tessellate running (debug on, so each tick is logged) and
 * windows a and b tiled on the first screen, and what the tests use in it.
 */
function stage(name: string, outputs: number, kwinrc: string[], activities = false) {
    const t = { session: null as unknown as KWinSession, probe: null as unknown as Probe, order: null as unknown as DesktopOrder };
    /** A short name for each desktop the tests have seen, by id. */
    const labels = new Map<string, string>();
    /** The id of the desktop labelled `label` last: new desktops take the labels of removed ones. */
    const id = (label: string) => [...labels].reverse().find(([, l]) => l === label)![0];

    /** The grid row by row ("a b / c d"): each desktop by its label, "+" for a new one, the one b is on marked "*". */
    const grid = (s: ProbeState): string => {
        const b = windowByCaption(s, "b");
        const names = s.desktops.map((d) => (labels.get(d.id) ?? "+") + (b?.desktops.includes(d.id) ? "*" : ""));
        const { columns, rows } = s.desktopGrid;
        return Array.from({ length: rows }, (_, r) => names.slice(r * columns, (r + 1) * columns).join(" ")).join(" / ");
    };
    /** b's desktop is shown, b active and tiled there (or floating). */
    const shown = (s: ProbeState, floating = false): boolean => {
        const b = windowByCaption(s, "b");
        return !!b && b.id === s.activeWindow && b.desktops.length === 1 && s.currentDesktop === b.desktops[0] && (floating ? b.tile === null : b.tiled && b.tile !== null);
    };
    /**
     * Waits until the grid is `want`, with b's desktop shown; then labels the
     * new desktops, in order. Each desktop has a name of its own, and Plasma
     * has the desktops in KWin's order: libtaskmanager, which its pager
     * draws from, once it knows each (KWIN-NOTES.md 209).
     */
    const until_ = async (want: string, fresh: string[] = [], floating = false): Promise<ProbeState> => {
        const s = await t.probe.waitFor((x) => grid(x) === want && shown(x, floating), { description: want });
        s.desktops.filter((d) => !labels.has(d.id)).forEach((d, i) => labels.set(d.id, fresh[i] ?? "?"));
        expect(new Set(s.desktops.map((d) => d.name)).size).toBe(s.desktops.length);
        const plasma = await t.order.settled(s.desktops.length);
        expect(plasma.ids.map((d) => labels.get(d) ?? d), `Plasma's order at ${want}`).toEqual(s.desktops.map((d) => labels.get(d.id) ?? d.id));
        return s;
    };
    /** Triggers Move to Desktop that way and waits as until_ does. */
    const move = async (dir: "Left" | "Right" | "Up" | "Down", want: string, fresh: string[] = [], floating = false): Promise<ProbeState> => {
        await t.session.invokeShortcut(`Tessellate Move to Desktop ${dir}`);
        return until_(want, fresh, floating);
    };
    /**
     * Shows the desktop labelled `label` on screen, then waits for
     * Tessellate's tick after it, which checks the desktops: the probe
     * reports the command's result as it runs, so a tick logged after that
     * ran after it.
     */
    const show = async (screen: string, label: string): Promise<ProbeState> => {
        await t.probe.invoke("setDesktopForScreen", { desktop: id(label), screen });
        const lines = t.session.lines;
        let at = lines.length - 1;
        while (at >= 0 && !(lines[at]!.includes("TESSELLATE_PROBE") && lines[at]!.includes('"reason":"result"'))) at--;
        await until(t.session, "Tessellate's tick", () => lines.slice(at + 1).some((l) => l.includes("Tessellate debug: tick")));
        return t.probe.dump();
    };
    const kwinrcValue = async (group: string, key: string) =>
        (await run("kreadconfig6", ["--file", "kwinrc", "--group", group, "--key", key], { XDG_CONFIG_HOME: t.session.dirs.config })).trim();
    /** Writes a setting as the settings page does; Tessellate rereads kwinrc within a second and logs its settings. */
    const setting = async (key: string, value: boolean) => {
        const logged = t.session.lines.length;
        await run("kwriteconfig6", ["--file", "kwinrc", "--group", "Script-tessellate", "--key", key, String(value)], { XDG_CONFIG_HOME: t.session.dirs.config });
        const read = `"${key}":${value}`;
        await until(t.session, `settings with ${read}`, () => t.session.lines.slice(logged).some((l) => l.includes("Tessellate debug: settings") && l.includes(read)));
    };

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, `test-artifacts/.build/${name}-data`);
        rmSync(data, { recursive: true, force: true });
        const mainQml = await installPackage(data);
        t.session = await KWinSession.start({ name, outputs, width: 1280, height: 800, kwinrc: ["[Script-tessellate]", "debug=true", ...kwinrc] });
        // First, as in a Plasma session: windows then belong to the activity they open on.
        if (activities) await t.session.startActivityManager();
        t.probe = await Probe.load(t.session);
        if (activities) await t.probe.waitFor((s) => s.currentActivity !== "", { description: "an activity" });
        await t.session.loadScript(mainQml, "tessellate");
        await until(t.session, STARTED, () => t.session.lines.some((l) => l.endsWith(STARTED)));
        t.order = await DesktopOrder.start(t.session);
        (await t.probe.dump()).desktops.forEach((d, i) => labels.set(d.id, String(i + 1)));
        for (const title of ["a", "b"]) await openTestWindow(t.session, { title, app: `${title}.test`, width: 400, height: 300 }, t.probe);
        await t.probe.waitFor((x) => treeOf(x, OUT) === "row[a, b]" && windowByCaption(x, "b")?.id === x.activeWindow, { description: "row[a, b], b active" });
    });

    afterAll(async () => {
        await t.session?.stop();
    });

    return { t, labels, id, grid, until: until_, move, show, kwinrc: kwinrcValue, setting };
}

describeWithKWin("dynamic desktops: one screen, growing from one desktop", () => {
    const { t, labels, move, until: reach, grid, kwinrc, setting } = stage("dynamic-desktops", 1, []);

    it("with the setting off, adds nothing", async () => {
        expect(grid(await t.probe.dump())).toBe("1*");
        await t.session.invokeShortcut("Tessellate Move to Desktop Down");
        // Actions run in order: once focus has moved, the move before it has been done.
        await t.session.invokeShortcut("Tessellate Focus Left");
        const s = await t.probe.waitFor((x) => windowByCaption(x, "a")?.id === x.activeWindow, { description: "a active" });
        expect([grid(s), treeOf(s, OUT)]).toEqual(["1*", "row[a, b]"]);
        await t.session.invokeShortcut("Tessellate Focus Right");
        await t.probe.waitFor((x) => windowByCaption(x, "b")?.id === x.activeWindow, { description: "b active" });
    });

    it("one desktop: down adds a row, and KWin saves the grid's rows", async () => {
        await setting("dynamicDesktops", true);
        const s = await move("Down", "1 / +*", ["D"]);
        expect([treeOf(s, OUT), s.desktops[1]!.name]).toEqual(["b", "Desktop 2"]);
        expect(await kwinrc("Desktops", "Rows")).toBe("2");
    });

    it("KWin lays the grid out again at once when a script sets its rows, but doesn't save them (KWIN-NOTES.md 210)", async () => {
        await t.probe.invoke("setDesktopRows", { rows: 1 });
        await t.probe.waitFor((x) => grid(x) === "1 D*", { description: "one row" });
        expect(await kwinrc("Desktops", "Rows")).toBe("2");
    });

    it("a script can rename a desktop, and KWin then saves its desktops, the rows a script set included (KWIN-NOTES.md 216, 217)", async () => {
        const rename = (name: string) => t.probe.invoke("evalQml", {
            qml: `import QtQuick\nimport org.kde.kwin as KWin\nQtObject { property var value: (function () { const d = KWin.Workspace.desktops[1]; d.name = ${JSON.stringify(name)}; return d.name; })() }`,
        });
        expect(await rename("Renamed")).toBe("Renamed");
        expect([await kwinrc("Desktops", "Name_2"), await kwinrc("Desktops", "Rows")]).toEqual(["Renamed", "1"]);
        expect(await rename("Desktop 2")).toBe("Desktop 2");
        expect((await t.probe.dump()).desktops.map((d) => d.name)).toEqual(["Desktop 1", "Desktop 2"]);
    });

    it("i18nd(\"kwin\", \"Desktop %1\", n) in a script's QML is the name KWin gives a new desktop at place n - 1 (KWIN-NOTES.md 218)", async () => {
        const value = await t.probe.invoke("evalQml", {
            qml: "import QtQuick\nimport org.kde.kwin as KWin\nQtObject { property var value: (function () { const ws = KWin.Workspace; ws.createDesktop(ws.desktops.length, \"\"); "
                + "const d = ws.desktops[ws.desktops.length - 1]; const names = [d.name, i18nd(\"kwin\", \"Desktop %1\", ws.desktops.length)]; ws.removeDesktop(d); return JSON.stringify(names); })() }",
        });
        expect(JSON.parse(String(value))).toEqual(["Desktop 3", "Desktop 3"]);
        await reach("1 D*");
    });

    it("right adds a column, down a row; left from the new row and up again remove them, and KWin saves the rows", async () => {
        await move("Right", "1 D +*", ["C"]);
        await move("Right", "1 D C +*", ["X"]);
        await move("Down", "1 D C X / + + + +*", ["E", "F", "G", "H"]);
        expect(await kwinrc("Desktops", "Rows")).toBe("2");
        await move("Left", "1 D C / E F G*");
        expect(await kwinrc("Desktops", "Rows")).toBe("2");
        await move("Up", "1 D C*");
        expect(await kwinrc("Desktops", "Rows")).toBe("1");
    });

    it("removes the column at the start and the row at the top too", async () => {
        await move("Left", "1 D*");
        await move("Left", "1*");
        await move("Left", "+* 1", ["L"]);
        await move("Right", "1*");
        await move("Up", "+* / 1", ["U"]);
        expect(await kwinrc("Desktops", "Rows")).toBe("2");
        const s = await move("Down", "1*");
        expect([treeOf(s, OUT), await kwinrc("Desktops", "Rows")]).toEqual(["row[a, b]", "1"]);
    });

    it("adds a column to a grid of two rows, and a row at the top, each desktop created in its place: Plasma has them in order at once", async () => {
        await move("Down", "1 / +*", ["N"]);
        await move("Right", "1 + / N +*", ["R", "S"]);
        await move("Up", "1 R*");
        await move("Up", "+ +* / 1 R", ["T", "U"]);
        expect(await kwinrc("Desktops", "Rows")).toBe("2");
        await move("Down", "1 R*");
        await move("Left", "1*");
        expect(await kwinrc("Desktops", "Rows")).toBe("1");
    });

    it("leaves a grid that isn't full alone, until it is full again", async () => {
        await move("Down", "1 / +*", ["N"]);
        const x = (await t.probe.invoke("createDesktop", { name: "X" })) as string;
        labels.set(x, "X");
        await move("Left", "1* N / X");
        expect(grid(await t.probe.dump())).toBe("1* N / X");
        await t.probe.invoke("removeDesktop", { desktop: x });
        await reach("1*");
        expect(await kwinrc("Desktops", "Rows")).toBe("1");
    });

    it("a window Tessellate doesn't tile goes to the new desktop with Plasma's own action, and back; tiled again, it is the window the keys move", async () => {
        await t.session.invokeShortcut("Tessellate Toggle Float");
        await t.probe.waitFor((s) => windowByCaption(s, "b")?.tile === null, { description: "b floating" });
        await move("Right", "1 +*", ["R"], true);
        await move("Left", "1*", [], true);
        // Tiled again, it is still the window the keys act on, though KWin kept it active all along (KWIN-NOTES.md 88, 89).
        await t.session.invokeShortcut("Tessellate Toggle Float");
        await reach("1*");
        await move("Right", "1 +*", ["R"]);
        await move("Left", "1*");
    });

    it("adds nothing past KWin's 25 desktops", async () => {
        for (let i = 1; i <= 23; i++) await t.probe.invoke("createDesktop", { name: `P${i}` });
        await t.probe.invoke("setDesktopRows", { rows: 4 });
        await reach("1* + + + + + / + + + + + + / + + + + + + / + + + + + +", Array.from({ length: 23 }, (_, i) => `P${i + 1}`));
        // A column would take 4 more.
        await t.session.invokeShortcut("Tessellate Move to Desktop Left");
        await move("Right", "1 P1* P2 P3 P4 P5 / P6 P7 P8 P9 P10 P11 / P12 P13 P14 P15 P16 P17 / P18 P19 P20 P21 P22 P23");
        expect(tessellateErrors(t.session)).toEqual([]);
    });
});

describeWithKWin("dynamic desktops: two screens with a desktop each, and Activities, from three desktops", () => {
    const kwinrc = ["dynamicDesktops=true", "[Windows]", "PerOutputVirtualDesktops=true", "[Desktops]", "Number=3", "Rows=1"];
    const { t, id, move, until: reach, show, kwinrc: kwinrcValue, setting, grid } = stage("dynamic-desktops-screens", 2, kwinrc, true);
    const OTHER = "Virtual-1";

    it("removes the row it added once the window has left it; desktops empty since before Tessellate started stay", async () => {
        // The other screen shows desktop 2, which is never removed: it has held no window.
        expect(grid(await show(OTHER, "2"))).toBe("1* 2 3");
        await move("Down", "1 2 3 / +* + +", ["4", "5", "6"]);
        expect(await kwinrcValue("Desktops", "Rows")).toBe("2");
        await move("Up", "1* 2 3");
        expect(await kwinrcValue("Desktops", "Rows")).toBe("1");
    });

    it("with the setting off, removes nothing; turned on, it removes", async () => {
        await move("Down", "1 2 3 / +* + +", ["4", "5", "6"]);
        await setting("dynamicDesktops", false);
        await move("Up", "1* 2 3 / 4 5 6");
        expect(grid(await show(OTHER, "3"))).toBe("1* 2 3 / 4 5 6");
        await setting("dynamicDesktops", true);
        await reach("1* 2 3");
    });

    it("keeps a desktop shown on the other screen until it isn't", async () => {
        await move("Down", "1 2 3 / +* + +", ["4", "5", "6"]);
        await show(OTHER, "6");
        await move("Up", "1* 2 3 / 4 5 6");
        expect(grid(await show(OTHER, "5"))).toBe("1* 2 3 / 4 5 6");
        await show(OTHER, "2");
        await reach("1* 2 3");
    });

    it("keeps a desktop that holds a minimised window", async () => {
        await move("Down", "1 2 3 / +* + +", ["4", "5", "6"]);
        await t.probe.invoke("setMinimized", { caption: "b", minimized: true });
        await t.probe.waitFor((s) => windowByCaption(s, "b")?.minimized === true, { description: "b minimised" });
        expect(grid(await show(OUT, "1"))).toBe("1 2 3 / 4* 5 6");
        await t.probe.invoke("setWindowDesktops", { caption: "b", desktops: [id("1")] });
        // Minimised, b lost focus to a: the user restores it, which activates it.
        await t.probe.invoke("activate", { caption: "b" });
        await reach("1* 2 3");
    });

    it("keeps a desktop that holds a window of another activity", async () => {
        const first = (await t.probe.dump()).currentActivity;
        const [second] = await t.session.bus.call("org.kde.ActivityManager", "/ActivityManager/Activities", "org.kde.ActivityManager.Activities.AddActivity", [gvString("Second")]);
        await t.probe.waitFor((s) => s.activities.includes(String(second)), { description: "the second activity" });
        await move("Down", "1 2 3 / +* + +", ["4", "5", "6"]);
        await t.probe.invoke("setProps", { caption: "b", props: { activities: [String(second)] } });
        await t.probe.waitFor((s) => windowByCaption(s, "b")?.activities.join() === String(second), { description: "b on the second activity" });
        expect(grid(await show(OUT, "1"))).toBe("1 2 3 / 4* 5 6");
        await t.probe.invoke("setProps", { caption: "b", props: { activities: [first] } });
        await t.probe.invoke("setWindowDesktops", { caption: "b", desktops: [id("1")] });
        // b lost focus to a as it left the activity: the user activates it again.
        await t.probe.invoke("activate", { caption: "b" });
        await reach("1* 2 3");
    });

    it("a window closed on an added desktop: the desktop goes once another is shown", async () => {
        await move("Down", "1 2 3 / +* + +", ["4", "5", "6"]);
        const c = await openTestWindow(t.session, { title: "c", app: "c.test", width: 400, height: 300 }, t.probe);
        await t.probe.waitFor((s) => windowByCaption(s, "c")?.tile !== null, { description: "c tiled" });
        // c took focus as it opened: the user activates b again.
        await t.probe.invoke("activate", { caption: "b" });
        await reach("1 2 3 / 4* 5 6");
        await move("Up", "1* 2 3 / 4 5 6");
        await show(OUT, "4");
        await c.close();
        await t.probe.waitFor((s) => !windowByCaption(s, "c"), { description: "c closed" });
        expect(grid(await show(OTHER, "3"))).toBe("1* 2 3 / 4 5 6");
        await show(OUT, "1");
        await reach("1* 2 3");
        expect([await kwinrcValue("Desktops", "Rows"), tessellateErrors(t.session)]).toEqual(["1", []]);
    });
});

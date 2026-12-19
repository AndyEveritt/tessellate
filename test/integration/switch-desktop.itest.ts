// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Switch Desktop in a real KWin: Plasma's Switch One Desktop, and, with
// the dynamicDesktops setting on and KWin's "Navigation wraps around" off,
// past the edge of Plasma's desktop grid a new column or row of desktops
// first, unless the edge holds no window already. Left empty, the new
// desktops go again (dynamic-desktops.itest.ts has the rest of adding and
// removing). Two screens with a desktop each (KWin's per-output desktops),
// so the switch is seen to be the active screen's alone. The tests share
// the session and run in order.

import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { KWinSession, openTestWindow, Probe, REPO_ROOT, tessellateErrors, treeOf, windowByCaption, type ProbeState } from "../harness/index.js";
import { installPackage, run, STARTED, until } from "../harness/package.js";
import { describeWithKWin } from "../harness/require-kwin.js";

const OUT = "Virtual-0";
const OTHER = "Virtual-1";

describeWithKWin("Switch Desktop", () => {
    let session: KWinSession;
    let probe: Probe;
    /** The desktop tests start on and return to, where a and b are. */
    let home: string;

    /** The grid row by row ("1 + / + *"): the first desktop as 1, others as +, the active screen's marked "*". */
    const grid = (s: ProbeState): string => {
        const names = s.desktops.map((d) => (d.id === home ? "1" : "+") + (d.id === s.currentDesktop ? "*" : ""));
        const { columns, rows } = s.desktopGrid;
        return Array.from({ length: rows }, (_, r) => names.slice(r * columns, (r + 1) * columns).join(" ")).join(" / ");
    };
    const reach = (want: string) => probe.waitFor((s) => grid(s) === want, { description: want });
    const trigger = (dir: "Left" | "Right" | "Up" | "Down") => session.invokeShortcut(`Tessellate Switch Desktop ${dir}`);
    const go = async (dir: "Left" | "Right" | "Up" | "Down", want: string): Promise<ProbeState> => {
        await trigger(dir);
        return reach(want);
    };
    /** Triggers Switch Desktop that way, then an action whose result shows, as actions run in order: the grid must be `want` still. */
    const stays = async (dir: "Left" | "Right" | "Up" | "Down", want: string): Promise<void> => {
        const osd = session.lines.length;
        await trigger(dir);
        await session.invokeShortcut("Tessellate Toggle Tiling");
        await until(session, "tiling toggled", () => session.lines.slice(osd).some((l) => l.includes('"toggleTiling"')));
        await session.invokeShortcut("Tessellate Toggle Tiling");
        expect(grid(await probe.dump())).toBe(want);
    };
    /** Runs `body` in KWin's script engine, with `ws` KWin's workspace, and returns what it returns. */
    const inKWin = (body: string) => probe.invoke("evalQml", {
        qml: `import QtQuick\nimport org.kde.kwin as KWin\nQtObject { property var value: (function () { const ws = KWin.Workspace; ${body} })() }`,
    });
    const currentOn = (screen: string) => inKWin(`return ws.currentDesktopForScreen(ws.screens.find(s => s.name === ${JSON.stringify(screen)})).id;`);
    /** Writes a setting as the settings page does, and waits until Tessellate has read it. */
    const setting = async (key: string, value: boolean) => {
        const logged = session.lines.length;
        await run("kwriteconfig6", ["--file", "kwinrc", "--group", "Script-tessellate", "--key", key, String(value)], { XDG_CONFIG_HOME: session.dirs.config });
        const read = `"${key}":${value}`;
        await until(session, `settings with ${read}`, () => session.lines.slice(logged).some((l) => l.includes("Tessellate debug: settings") && l.includes(read)));
    };

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, "test-artifacts/.build/switch-desktop-data");
        rmSync(data, { recursive: true, force: true });
        const mainQml = await installPackage(data);
        session = await KWinSession.start({
            name: "switch-desktop", outputs: 2, width: 1280, height: 800,
            kwinrc: ["[Script-tessellate]", "debug=true", "dynamicDesktops=true", "[Windows]", "PerOutputVirtualDesktops=true"],
        });
        probe = await Probe.load(session);
        home = (await probe.dump()).desktops[0]!.id;
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => session.lines.some((l) => l.endsWith(STARTED)));
        for (const title of ["a", "b"]) await openTestWindow(session, { title, width: 400, height: 300 }, probe);
        await probe.waitFor((s) => treeOf(s, OUT) === "row[a, b]" && windowByCaption(s, "b")?.id === s.activeWindow, { description: "row[a, b], b active" });
    });

    afterAll(async () => {
        await session?.stop();
    });

    it("KWin's own switch past the edge without wrapping changes nothing and emits no currentDesktopChanged (KWIN-NOTES.md 221)", async () => {
        const result = await inKWin(
            "let n = 0; const f = () => { n++; }; ws.currentDesktopChanged.connect(f); const was = ws.currentDesktop.id; "
            + "ws.slotSwitchDesktopRight(); ws.slotSwitchDesktopUp(); ws.currentDesktopChanged.disconnect(f); return n + \" \" + (ws.currentDesktop.id === was);",
        );
        expect(result).toBe("0 true");
    });

    it("past the edge of a desktop with windows adds a desktop that way and shows it on the active screen alone; back, it is removed", async () => {
        for (const [there, back, want] of [["Right", "Left", "1 +*"], ["Left", "Right", "+* 1"], ["Down", "Up", "1 / +*"], ["Up", "Down", "+* / 1"]] as const) {
            const s = await go(there, want);
            expect(["a", "b"].map((c) => windowByCaption(s, c)?.desktops)).toEqual([[home], [home]]);
            expect(await currentOn(OTHER)).toBe(home);
            const r = await go(back, "1*");
            expect(treeOf(r, OUT)).toBe("row[a, b]");
            await probe.waitFor((x) => windowByCaption(x, "b")?.id === x.activeWindow, { description: "b active" });
        }
    });

    it("stops at an edge that holds no window, until one opens there", async () => {
        await go("Right", "1 +*");
        await stays("Right", "1 +*");
        const c = await openTestWindow(session, { title: "c", width: 400, height: 300 }, probe);
        await go("Right", "1 + +*");
        // An ordinary switch, to a desktop that is there; the empty one it leaves goes.
        await go("Left", "1 +*");
        await go("Left", "1* +");
        await go("Right", "1 +*");
        await c.close();
        await probe.waitFor((s) => !windowByCaption(s, "c"), { description: "c closed" });
        await go("Left", "1*");
    });

    it("adds nothing with the setting off", async () => {
        await setting("dynamicDesktops", false);
        await stays("Right", "1*");
        await setting("dynamicDesktops", true);
        await go("Right", "1 +*");
        await go("Left", "1*");
    });

    it("with Navigation wraps around, goes to the other end and adds nothing", async () => {
        await probe.invoke("createDesktop", { name: "Desktop 2" });
        await reach("1* +");
        await inKWin("KWin.Options.rollOverDesktops = true; return \"\";");
        await go("Left", "1 +*");
        await openTestWindow(session, { title: "d", width: 400, height: 300 }, probe);
        await go("Right", "1* +");
        await inKWin("KWin.Options.rollOverDesktops = false; return \"\";");
        await go("Left", "+* 1 +");
        await go("Right", "1* +");
        expect(tessellateErrors(session)).toEqual([]);
    });
});

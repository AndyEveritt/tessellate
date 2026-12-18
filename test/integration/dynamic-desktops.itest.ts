// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The dynamicDesktops setting in a real KWin: Move to Desktop past the
// edge of Plasma's desktop grid adds a column or row of desktops on that
// side, every desktop keeping its place in the grid, and the window goes
// to the new desktop in its own row or column. The grid grows from one
// desktop, one step at a time, as the probe reports it. One screen; the
// tests share the session and run in order.

import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { KWinSession, openTestWindow, Probe, REPO_ROOT, tessellateErrors, treeOf, windowByCaption, type ProbeState } from "../harness/index.js";
import { installPackage, run, STARTED, until } from "../harness/package.js";
import { describeWithKWin } from "../harness/require-kwin.js";

const OUT = "Virtual-0";

describeWithKWin("dynamic desktops: Move to Desktop past the grid's edge adds desktops", () => {
    let session: KWinSession;
    let probe: Probe;
    /** A short name for each desktop the tests have seen, by id. */
    const labels = new Map<string, string>();

    /** The grid row by row ("a b / c d"): each desktop by its label, "+" for a new one, the one b is on marked "*". */
    const grid = (s: ProbeState): string => {
        const b = windowByCaption(s, "b");
        const names = s.desktops.map((d) => (labels.get(d.id) ?? "+") + (b?.desktops.includes(d.id) ? "*" : ""));
        const { columns, rows } = s.desktopGrid;
        return Array.from({ length: rows }, (_, r) => names.slice(r * columns, (r + 1) * columns).join(" ")).join(" / ");
    };
    /** b's desktop is shown, b tiled there (or floating). */
    const shown = (s: ProbeState, floating = false): boolean => {
        const b = windowByCaption(s, "b");
        return !!b && b.desktops.length === 1 && s.currentDesktop === b.desktops[0] && (floating ? b.tile === null : b.tiled && b.tile !== null);
    };
    /**
     * Triggers Move to Desktop that way and waits until the grid is `want`
     * with b's desktop shown; then labels the new desktops, in order.
     */
    const move = async (dir: "Left" | "Right" | "Up" | "Down", want: string, fresh: string[] = [], floating = false): Promise<ProbeState> => {
        await session.invokeShortcut(`Tessellate Move to Desktop ${dir}`);
        const s = await probe.waitFor((x) => grid(x) === want && shown(x, floating), { description: `${dir}: ${want}` });
        s.desktops.filter((d) => !labels.has(d.id)).forEach((d, i) => labels.set(d.id, fresh[i] ?? "?"));
        // Each new desktop has a name of its own (KWIN-NOTES.md 209).
        expect(new Set(s.desktops.map((d) => d.name)).size).toBe(s.desktops.length);
        return s;
    };
    const kwinrc = async (group: string, key: string) =>
        (await run("kreadconfig6", ["--file", "kwinrc", "--group", group, "--key", key], { XDG_CONFIG_HOME: session.dirs.config })).trim();
    /** Writes a setting as the settings page does; Tessellate rereads kwinrc within a second and logs its settings (debug is on). */
    const setting = async (key: string, value: boolean) => {
        const logged = session.lines.length;
        await run("kwriteconfig6", ["--file", "kwinrc", "--group", "Script-tessellate", "--key", key, String(value)], { XDG_CONFIG_HOME: session.dirs.config });
        const read = `"${key}":${value}`;
        await until(session, `settings with ${read}`, () => session.lines.slice(logged).some((l) => l.includes("Tessellate debug: settings") && l.includes(read)));
    };

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, "test-artifacts/.build/dynamic-desktops-data");
        rmSync(data, { recursive: true, force: true });
        const mainQml = await installPackage(data);
        session = await KWinSession.start({ name: "dynamic-desktops", outputs: 1, width: 1280, height: 800, kwinrc: ["[Script-tessellate]", "debug=true"] });
        probe = await Probe.load(session);
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => session.lines.some((l) => l.endsWith(STARTED)));
        const s = await probe.dump();
        expect([s.desktops.length, s.desktopGrid]).toEqual([1, { columns: 1, rows: 1 }]);
        labels.set(s.desktops[0]!.id, "1");
        for (const title of ["a", "b"]) await openTestWindow(session, { title, app: `${title}.test`, width: 400, height: 300 }, probe);
        await probe.waitFor((x) => treeOf(x, OUT) === "row[a, b]" && windowByCaption(x, "b")?.id === x.activeWindow, { description: "row[a, b], b active" });
    });

    afterAll(async () => {
        await session?.stop();
    });

    it("with the setting off, adds nothing", async () => {
        await session.invokeShortcut("Tessellate Move to Desktop Down");
        // Actions run in order: once focus has moved, the move before it has been done.
        await session.invokeShortcut("Tessellate Focus Left");
        const s = await probe.waitFor((x) => windowByCaption(x, "a")?.id === x.activeWindow, { description: "a active" });
        expect([grid(s), treeOf(s, OUT)]).toEqual(["1*", "row[a, b]"]);
        await session.invokeShortcut("Tessellate Focus Right");
        await probe.waitFor((x) => windowByCaption(x, "b")?.id === x.activeWindow, { description: "b active" });
    });

    it("one desktop: down adds a row, and KWin saves the grid's rows", async () => {
        await setting("dynamicDesktops", true);
        const s = await move("Down", "1 / +*", ["D"]);
        expect([treeOf(s, OUT), s.desktops[1]!.name]).toEqual(["b", "Desktop 2"]);
        expect(await kwinrc("Desktops", "Rows")).toBe("2");
    });

    it("KWin lays the grid out again at once when a script sets its rows, but doesn't save them (KWIN-NOTES.md 210)", async () => {
        await probe.invoke("setDesktopRows", { rows: 1 });
        await probe.waitFor((x) => grid(x) === "1 D*", { description: "one row" });
        expect(await kwinrc("Desktops", "Rows")).toBe("2");
    });

    it("one row: right adds a desktop at its end; then down a row below it", async () => {
        await move("Right", "1 D +*", ["R"]);
        await move("Down", "1 D R / + + +*", ["E1", "E2", "E3"]);
        expect(await kwinrc("Desktops", "Rows")).toBe("2");
    });

    it("two rows: right adds a desktop at the end of each row, the window going to its own row's", async () => {
        await move("Right", "1 D R + / E1 E2 E3 +*", ["R1", "R2"]);
    });

    it("left and up add a column and a row at the start, every desktop keeping its place", async () => {
        await move("Left", "1 D R R1 / E1 E2 E3* R2");
        await move("Left", "1 D R R1 / E1 E2* E3 R2");
        await move("Left", "1 D R R1 / E1* E2 E3 R2");
        await move("Left", "+ 1 D R R1 / +* E1 E2 E3 R2", ["L1", "L2"]);
        await move("Up", "L1* 1 D R R1 / L2 E1 E2 E3 R2");
        await move("Up", "+* + + + + / L1 1 D R R1 / L2 E1 E2 E3 R2", ["U1", "U2", "U3", "U4", "U5"]);
        expect(await kwinrc("Desktops", "Rows")).toBe("3");
    });

    it("adds nothing to a grid that isn't full", async () => {
        const x = (await probe.invoke("createDesktop", { name: "X" })) as string;
        labels.set(x, "X");
        await probe.waitFor((s) => grid(s) === "U1* U2 U3 U4 U5 L1 / 1 D R R1 L2 E1 / E2 E3 R2 X", { description: "16 desktops in 3 rows" });
        await session.invokeShortcut("Tessellate Move to Desktop Up");
        await move("Down", "U1 U2 U3 U4 U5 L1 / 1* D R R1 L2 E1 / E2 E3 R2 X");
        await probe.invoke("removeDesktop", { desktop: x });
        await probe.waitFor((s) => grid(s) === "U1 U2 U3 U4 U5 / L1 1* D R R1 / L2 E1 E2 E3 R2", { description: "15 desktops in 3 rows" });
    });

    it("a window Tessellate doesn't tile goes to the new desktop with Plasma's own action", async () => {
        await session.invokeShortcut("Tessellate Toggle Float");
        await probe.waitFor((s) => shown(s, true), { description: "b floating" });
        await move("Left", "U1 U2 U3 U4 U5 / L1* 1 D R R1 / L2 E1 E2 E3 R2", [], true);
        await move("Left", "+ U1 U2 U3 U4 U5 / +* L1 1 D R R1 / + L2 E1 E2 E3 R2", ["V1", "V2", "V3"], true);
    });

    it("adds nothing past KWin's 25 desktops", async () => {
        await move("Down", "V1 U1 U2 U3 U4 U5 / V2 L1 1 D R R1 / V3* L2 E1 E2 E3 R2", [], true);
        await move("Down", "V1 U1 U2 U3 U4 U5 / V2 L1 1 D R R1 / V3 L2 E1 E2 E3 R2 / +* + + + + +", ["W1", "W2", "W3", "W4", "W5", "W6"], true);
        // 24 desktops: a column would take 4 more.
        await session.invokeShortcut("Tessellate Move to Desktop Left");
        await move("Right", "V1 U1 U2 U3 U4 U5 / V2 L1 1 D R R1 / V3 L2 E1 E2 E3 R2 / W1 W2* W3 W4 W5 W6", [], true);
        expect(tessellateErrors(session)).toEqual([]);
    });
});

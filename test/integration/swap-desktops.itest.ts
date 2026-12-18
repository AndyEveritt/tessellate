// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Swap Desktop in a real KWin: the current desktop trades places in
// Plasma's 2x2 desktop grid with the desktop that way, through
// workspace.moveDesktop (KWIN-NOTES.md 209). Each desktop keeps its id, its
// windows and its tiles, the current desktop stays current, and default
// names follow the places. Plasma's pager draws the desktops in the order
// libtaskmanager has them (test/harness/taskmanager.ts), which must be
// KWin's new order without waiting for another batch of desktop changes,
// such as a desktop switch. The tests share the session and run in order.

import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { DesktopOrder, globalShortcuts, inputFor, KWinSession, openTestWindow, Probe, REPO_ROOT, tessellateErrors, treeOf, windowByCaption, type ProbeState } from "../harness/index.js";
import { installPackage, STARTED, until } from "../harness/package.js";
import { describeWithKWin } from "../harness/require-kwin.js";

const OUT = "Virtual-0";
const DEFAULT_NAMES = ["Desktop 1", "Desktop 2", "Desktop 3", "Desktop 4"];
/** Evdev codes: the keypad's 4 and 6, and NumLock. */
const KP4 = 75;
const KP6 = 77;
const NUMLOCK = 69;

describeWithKWin("Swap Desktop", () => {
    let session: KWinSession;
    let probe: Probe;
    let order: DesktopOrder;
    /** The desktops' ids as they were at the start: d[0] is the first desktop. */
    let d: string[] = [];

    /** Each desktop's place, as the index in `d` of the desktop there. */
    const places = (s: ProbeState) => s.desktops.map((x) => d.indexOf(x.id));
    /** Runs `body` in KWin's script engine, with `ws` KWin's workspace. */
    const inKWin = (body: string) => probe.invoke("evalQml", {
        qml: `import QtQuick\nimport org.kde.kwin as KWin\nQtObject { property var value: (function () { const ws = KWin.Workspace; ${body} return ""; })() }`,
    });
    /**
     * Triggers Swap Desktop that way, waits until KWin has the desktops in
     * `want` places (indexes in `d`) with `names`, then until Plasma's
     * libtaskmanager has the same, with nothing else changing the desktops
     * meanwhile. Returns KWin's state.
     */
    const swap = async (dir: "Left" | "Right" | "Up" | "Down", want: number[], names: string[]): Promise<ProbeState> => {
        await session.invokeShortcut(`Tessellate Swap Desktop ${dir}`);
        return swapped(want, names);
    };
    /** Waits as swap does, after a swap made some other way. */
    const swapped = async (want: number[], names: string[]): Promise<ProbeState> => {
        const s = await probe.waitFor((x) => places(x).join() === want.join() && x.desktops.map((y) => y.name).join() === names.join(), {
            description: `desktops ${want.join(" ")} named ${names.join(", ")}`,
        });
        const plasma = { ids: s.desktops.map((x) => x.id), names };
        await expect.poll(() => order.latest(), { timeout: 10_000 }).toEqual(plasma);
        return s;
    };

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, "test-artifacts/.build/swap-desktops-data");
        rmSync(data, { recursive: true, force: true });
        const mainQml = await installPackage(data);
        session = await KWinSession.start({ name: "swap-desktops", outputs: 1, width: 1280, height: 800 });
        probe = await Probe.load(session);
        for (const n of [2, 3, 4]) await probe.invoke("createDesktop", { name: `Desktop ${n}` });
        await probe.invoke("setDesktopRows", { rows: 2 });
        const s = await probe.waitFor((x) => x.desktops.length === 4 && x.desktopGrid.rows === 2, { description: "2x2 desktops" });
        d = s.desktops.map((x) => x.id);
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => session.lines.some((l) => l.endsWith(STARTED)));
        order = await DesktopOrder.start(session);
        await order.settled(4);
        for (const title of ["a", "b"]) await openTestWindow(session, { title, width: 400, height: 300 }, probe);
        await probe.waitFor((x) => treeOf(x, OUT) === "row[a, b]", { description: "row[a, b] on the first desktop" });
        await probe.invoke("setDesktop", { desktop: d[1]! });
        await probe.waitFor((x) => x.currentDesktop === d[1], { description: "the second desktop shown" });
        for (const title of ["c", "d"]) await openTestWindow(session, { title, width: 400, height: 300 }, probe);
        await probe.waitFor((x) => treeOf(x, OUT) === "row[c, d]", { description: "row[c, d] on the second desktop" });
        await probe.invoke("setDesktop", { desktop: d[0]! });
        await probe.waitFor((x) => x.currentDesktop === d[0] && treeOf(x, OUT) === "row[a, b]", { description: "the first desktop shown" });
    });

    afterAll(async () => {
        await session?.stop();
    });

    it("Right swaps the first desktop with the second: it stays shown with its windows and tiles, the names follow the places, and Plasma has the new order at once", async () => {
        await expect.poll(() => order.latest(), { timeout: 10_000 }).toEqual({ ids: d, names: DEFAULT_NAMES });
        const s = await swap("Right", [1, 0, 2, 3], DEFAULT_NAMES);
        expect(s.currentDesktop).toBe(d[0]);
        expect(["a", "b", "c", "d"].map((c) => windowByCaption(s, c)?.desktops)).toEqual([[d[0]], [d[0]], [d[1]], [d[1]]]);
        expect(treeOf(s, OUT)).toBe("row[a, b]");
        // The other desktop has its own tiles still.
        await probe.invoke("setDesktop", { desktop: d[1]! });
        await probe.waitFor((x) => x.currentDesktop === d[1] && treeOf(x, OUT) === "row[c, d]", { description: "row[c, d] on the second desktop" });
        await probe.invoke("setDesktop", { desktop: d[0]! });
        await probe.waitFor((x) => x.currentDesktop === d[0] && treeOf(x, OUT) === "row[a, b]", { description: "row[a, b] on the first desktop" });
    });

    it("Down and Up, two moves in one turn each, are in Plasma's order at once too; the opposite arrow swaps back", async () => {
        // [2 1 / 3 4]: down from the first desktop's place, the second column, is the fourth.
        const s = await swap("Down", [1, 3, 2, 0], DEFAULT_NAMES);
        expect([s.currentDesktop, treeOf(s, OUT)]).toEqual([d[0], "row[a, b]"]);
        await swap("Up", [1, 0, 2, 3], DEFAULT_NAMES);
    });

    it("past the grid's edge wraps round to the other end of the row", async () => {
        await swap("Right", [0, 1, 2, 3], DEFAULT_NAMES);
        await swap("Left", [1, 0, 2, 3], DEFAULT_NAMES);
    });

    it("a custom name stays with its desktop, and the default names then stay too", async () => {
        await inKWin(`ws.desktops[0].name = "Mail";`);
        await probe.waitFor((x) => x.desktops[0]?.name === "Mail", { description: "the second desktop named Mail" });
        const s = await swap("Left", [0, 1, 2, 3], ["Desktop 2", "Mail", "Desktop 3", "Desktop 4"]);
        expect([s.currentDesktop, treeOf(s, OUT), tessellateErrors(session)]).toEqual([d[0], "row[a, b]", []]);
    });

    it("the default keys are Meta+Ctrl+Shift and the keypad's arrows, which fire with NumLock off, not with it on (KWIN-NOTES.md 220)", async () => {
        const keys = (await globalShortcuts(session.bus)).filter((s) => s.action.startsWith("Tessellate Swap Desktop ")).map((s) => [s.action, s.keys]);
        expect(Object.fromEntries(keys)).toEqual(Object.fromEntries(["Left", "Right", "Up", "Down"].map((dir) => [`Tessellate Swap Desktop ${dir}`, [`Meta+Ctrl+Shift+Num+${dir}`]])));
        const input = await inputFor(session);
        // KWin starts with NumLock off when nothing says otherwise, as Plasma by default.
        await input.keyPress(KP6, ["Meta", "Ctrl", "Shift"]);
        await swapped([1, 0, 2, 3], ["Mail", "Desktop 2", "Desktop 3", "Desktop 4"]);
        // With NumLock on, the key is Meta+Ctrl+Shift+Num+6 and nothing fires. Had it fired, it would have swapped
        // the two desktops back, and the Left after it would have swapped them again.
        await input.keyPress(NUMLOCK, []);
        await input.keyPress(KP6, ["Meta", "Ctrl", "Shift"]);
        await input.keyPress(NUMLOCK, []);
        await input.keyPress(KP4, ["Meta", "Ctrl", "Shift"]);
        await swapped([0, 1, 2, 3], ["Desktop 2", "Mail", "Desktop 3", "Desktop 4"]);
    });
});

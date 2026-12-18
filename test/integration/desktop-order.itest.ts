// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Where Plasma has a desktop a script creates or moves (KWIN-NOTES.md 209):
// libtaskmanager's VirtualDesktopInfo, which Plasma's pager draws its
// desktops from, in a client of its own (test/harness/taskmanager.ts). It
// sorts its desktops only when KWin ends a batch of desktop changes, and
// learns where a new desktop is only once it has bound it, after that batch
// has ended. So a desktop created at the end and moved in the same turn
// stays at the end in Plasma until the next batch ends, such as at a
// desktop switch, while one created in its place is in order at once.
// These tests record that; they fail once Plasma or KWin is fixed. No
// Tessellate here.

import { afterAll, beforeAll, expect, it } from "vitest";
import { DesktopOrder, KWinSession, Probe } from "../harness/index.js";
import { describeWithKWin } from "../harness/require-kwin.js";

describeWithKWin("where Plasma has the desktops a script creates and moves", () => {
    let session: KWinSession;
    let probe: Probe;
    let order: DesktopOrder;

    const kwinIds = async () => (await probe.dump()).desktops.map((d) => d.id);
    const names = async (ids: string[]) => {
        const desktops = (await probe.dump()).desktops;
        return ids.map((id) => desktops.find((d) => d.id === id)?.name ?? id);
    };
    /** Runs `body` in KWin's script engine, with `ws` KWin's workspace, in one turn. */
    const inKWin = (body: string) => probe.invoke("evalQml", {
        qml: `import QtQuick\nimport org.kde.kwin as KWin\nQtObject { property var value: (function () { const ws = KWin.Workspace; ${body} return ""; })() }`,
    });

    beforeAll(async () => {
        session = await KWinSession.start({ name: "desktop-order", outputs: 1, width: 1280, height: 800 });
        probe = await Probe.load(session);
        for (const n of [2, 3, 4]) await probe.invoke("createDesktop", { name: `Desktop ${n}` });
        await probe.invoke("setDesktopRows", { rows: 2 });
        await probe.waitFor((s) => s.desktops.length === 4 && s.desktopGrid.rows === 2, { description: "2x2 desktops" });
        order = await DesktopOrder.start(session);
        await order.settled(4);
    });

    afterAll(async () => {
        await session?.stop();
    });

    it("a desktop created at the end and moved in the same turn stays at the end in Plasma until KWin's next done, such as at a desktop switch", async () => {
        // A column on the right of [1 2 / 3 4], as Tessellate made it before: [1 2 N1 / 3 4 N2].
        await inKWin(`ws.createDesktop(ws.desktops.length, "N1"); ws.moveDesktop(ws.desktops[4], 2); ws.createDesktop(ws.desktops.length, "N2");`);
        const plasma = await order.settled(6);
        const want = await kwinIds();
        expect(await names(want)).toEqual(["Desktop 1", "Desktop 2", "N1", "Desktop 3", "Desktop 4", "N2"]);
        expect(await names(plasma.ids)).toEqual(["Desktop 1", "Desktop 2", "Desktop 3", "Desktop 4", "N1", "N2"]);
        await probe.invoke("setDesktop", { desktop: want[1]! });
        await probe.waitFor((s) => s.currentDesktop === want[1], { description: "desktop 2 shown" });
        await expect.poll(() => order.latest()?.ids, { timeout: 10_000 }).toEqual(want);
    });

    it("a client that binds after a desktop was moved gets them in the order they were created, until KWin's next done", async () => {
        const late = await DesktopOrder.start(session);
        const plasma = await late.settled(6);
        const want = await kwinIds();
        expect(await names(plasma.ids)).toEqual(["Desktop 1", "Desktop 2", "Desktop 3", "Desktop 4", "N1", "N2"]);
        await probe.invoke("setDesktop", { desktop: want[0]! });
        await expect.poll(() => late.latest()?.ids, { timeout: 10_000 }).toEqual(want);
    });

    it("desktops created in their places, in ascending order, in one turn, are in KWin's order in Plasma at once", async () => {
        await inKWin(`ws.removeDesktop(ws.desktops[5]); ws.removeDesktop(ws.desktops[2]);`);
        await order.settled(4);
        // A column on the left of [1 2 / 3 4]: [L1 1 2 / L2 3 4].
        await inKWin(`ws.createDesktop(0, "L1"); ws.createDesktop(3, "L2");`);
        const plasma = await order.settled(6);
        const want = await kwinIds();
        expect(await names(want)).toEqual(["L1", "Desktop 1", "Desktop 2", "L2", "Desktop 3", "Desktop 4"]);
        expect(plasma.ids).toEqual(want);
    });
});

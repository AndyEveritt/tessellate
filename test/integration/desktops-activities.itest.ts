// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Environment matrix (PLAN.md, Testing strategy): 1 to 20 virtual
// desktops, made and removed while windows are on them, and Activities
// (kactivitymanagerd in the session). Every layout must be as it was when
// its desktop or activity shows again, a desktop's windows tiled on the
// desktop KWin moves them to when it goes, nothing lost or duplicated, and
// nothing in kwin.log. Also two Polonium bugs: #182 (switching from an
// empty desktop left the other desktop's window at 0x0) and #172 (a
// minimised window of another desktop showed up in this one's tiles), and
// #222 (a window on all activities was never tiled). One screen; the tests
// share the session and run in order.

import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
    gvString, KWinSession, openTestWindow, Probe, REPO_ROOT, settled, tessellateErrors, treeOf, windowByCaption,
    type ProbeState,
} from "../harness/index.js";
import { installPackage, STARTED, STOPPED, until } from "../harness/package.js";
import { describeWithKWin } from "../harness/require-kwin.js";

const OUT = "Virtual-0";

describeWithKWin("Tessellate across 1 to 20 virtual desktops and across Activities", () => {
    let session: KWinSession;
    let probe: Probe;
    let desktops: string[] = [];
    /** The windows on each desktop, by desktop id, and each desktop's tree. */
    const on = new Map<string, { windows: string[]; tree: string }>();

    const show = async (desktop: string) => {
        await probe.invoke("setDesktop", { desktop });
        await probe.waitFor((s) => s.currentDesktop === desktop, { description: `desktop ${desktops.indexOf(desktop) + 1}` });
    };
    /** Opens windows on the current desktop, each of its own app. */
    const open = async (titles: string[]) => {
        for (const title of titles) {
            await openTestWindow(session, { title, app: `${title}.test`, width: 400, height: 300 }, probe);
            await probe.waitFor((s) => windowByCaption(s, title)?.tile !== null, { description: `${title} tiled` });
        }
    };
    /** Shows desktop and waits until its windows are tiled as `tree`. */
    const check = async (desktop: string) => {
        const want = on.get(desktop);
        await show(desktop);
        await settled(probe, want?.windows ?? [], { trees: `${OUT}: ${want?.tree ?? "empty"}`, description: `desktop ${desktops.indexOf(desktop) + 1}: ${want?.tree ?? "empty"}` });
    };

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, "test-artifacts/.build/desktops-activities-data");
        rmSync(data, { recursive: true, force: true });
        const mainQml = await installPackage(data);
        session = await KWinSession.start({ name: "desktops-activities", outputs: 1, width: 1600, height: 900 });
        // First, as in a Plasma session: windows then belong to the activity they open on.
        await session.startActivityManager();
        probe = await Probe.load(session);
        await probe.waitFor((s) => s.currentActivity !== "", { description: "an activity" });
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => session.lines.some((l) => l.endsWith(STARTED)));
        desktops = (await probe.dump()).desktops.map((d) => d.id);
    });

    afterAll(async () => {
        await session?.stop();
    });

    it("twenty desktops: each keeps its layout through switching to every one of them", async () => {
        for (let i = 2; i <= 20; i++) desktops.push(await probe.invoke("createDesktop", { name: `Desktop ${i}` }) as string);
        await probe.waitFor((s) => s.desktops.length === 20, { description: "20 desktops" });
        const fill: [number, string[], string][] = [[1, ["a", "b"], "row[a, b]"], [10, ["c", "d", "e"], "row[c, column[d, e]]"], [20, ["f"], "f"]];
        for (const [n, windows, tree] of fill) {
            const d = desktops[n - 1]!;
            await show(d);
            await open(windows);
            on.set(d, { windows, tree });
            await settled(probe, windows, { trees: `${OUT}: ${tree}` });
        }
        // Every desktop in turn, then back down; empty ones are empty.
        for (const d of [...desktops, ...desktops.slice().reverse()]) await check(d);
    });

    it("switching from an empty desktop shows the other desktop's windows in their tiles (Polonium #182)", async () => {
        for (const d of [desktops[1]!, desktops[0]!, desktops[2]!, desktops[9]!, desktops[3]!, desktops[19]!]) await check(d);
    });

    it("a minimised window of another desktop never shows in this desktop's tiles (Polonium #172)", async () => {
        const [one, two] = [desktops[0]!, desktops[1]!];
        await show(two);
        await open(["m"]);
        await probe.invoke("setMinimized", { caption: "m", minimized: true });
        await probe.waitFor((s) => windowByCaption(s, "m")?.minimized === true, { description: "m minimised" });
        await check(one);
        await show(two);
        const s = await probe.waitFor((x) => treeOf(x, OUT) === "empty", { description: "nothing tiled on desktop 2" });
        expect(windowByCaption(s, "m")?.minimized).toBe(true);
        await probe.invoke("setMinimized", { caption: "m", minimized: false });
        on.set(two, { windows: ["m"], tree: "m" });
        await check(two);
        await check(one);
    });

    it("a desktop removed with windows on it: KWin moves them to another, where they are tiled; down to one desktop, nothing lost", async () => {
        const all = [...on.values()].flatMap((x) => x.windows);
        // The last first, as Plasma's pager removes them; then the rest from the top.
        for (const d of desktops.slice(1).reverse()) {
            await show(desktops[0]!);
            await probe.invoke("removeDesktop", { desktop: d });
            await probe.waitFor((s) => !s.desktops.some((x) => x.id === d), { description: "desktop removed" });
        }
        desktops = [desktops[0]!];
        const s = await probe.waitFor((x) => x.desktops.length === 1 && all.every((c) => windowByCaption(x, c)?.desktops[0] === desktops[0]), { description: "every window on the one desktop left" });
        expect(s.windows.filter((w) => all.indexOf(w.caption) >= 0)).toHaveLength(all.length);
        await settled(probe, all, { description: "every window tiled on the one desktop left" });
    });

    it("Activities: each keeps its own layout, a window on all activities is tiled in each (Polonium #222)", async () => {
        const first = (await probe.dump()).currentActivity;
        const [second] = await session.bus.call("org.kde.ActivityManager", "/ActivityManager/Activities", "org.kde.ActivityManager.Activities.AddActivity", [gvString("Matrix Second")]);
        await probe.waitFor((s) => s.activities.includes(String(second)), { description: "the second activity" });
        const setActivity = async (activity: string) => {
            await probe.invoke("setActivity", { activity });
            await probe.waitFor((s) => s.currentActivity === activity, { description: `activity ${activity}` });
        };
        const here = (s: ProbeState) => treeOf(s, OUT);
        const before = here(await settled(probe, [...on.values()].flatMap((x) => x.windows)));
        await setActivity(String(second));
        await probe.waitFor((s) => here(s) === "empty", { description: "nothing tiled on the second activity" });
        await open(["p", "q"]);
        await settled(probe, ["p", "q"], { trees: `${OUT}: row[p, q]` });
        await setActivity(first);
        await settled(probe, [], { trees: `${OUT}: ${before}`, description: "the first activity's layout" });
        // On every activity: an empty list (KWin's "all").
        await probe.invoke("setProps", { caption: "p", props: { activities: [] } });
        await probe.waitFor((s) => windowByCaption(s, "p")?.activities.length === 0, { description: "p on all activities" });
        const s = await probe.waitFor((x) => here(x).includes("p"), { description: "p tiled on the first activity" });
        expect(windowByCaption(s, "p")?.tile).not.toBeNull();
        await setActivity(String(second));
        await settled(probe, ["p", "q"], { trees: `${OUT}: row[p, q]`, description: "p and q on the second activity" });
        await setActivity(first);
        await settled(probe, ["p"], { description: "p tiled on the first activity again" });
    });

    it("Tessellate kept running through it all, with nothing in KWin's log", () => {
        expect(session.lines.some((l) => l.endsWith(STOPPED))).toBe(false);
        expect(tessellateErrors(session)).toEqual([]);
    });
});

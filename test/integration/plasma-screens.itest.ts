// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The keys across the user's three screens with plasmashell running, as on
// their desktop: each screen has plasmashell's desktop window, which KWin
// activates when focus goes to a screen with no window (Switch to Screen,
// KWIN-NOTES.md 94, 170). The wide screen (DP-6, 3440x1440), the laptop
// panel below it (eDP-1, a 2048x1280 mode at scale 1.25: 1638.4x1024
// logical) and the portrait screen right of the wide one (DP-5,
// 1080x1920). Every assertion is on what the probe reports. The tests share
// the session and run in order.

import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
    KWinSession, openTestWindow, Probe, REPO_ROOT, windowByCaption,
    type OutputLayout, type ProbeState, type TestWindow,
} from "../harness/index.js";
import { installPackage, messagesFromPackage, STARTED, until } from "../harness/package.js";
import { describeWithKWin } from "../harness/require-kwin.js";

const LAYOUT: OutputLayout[] = [
    { x: 0, y: 0, width: 3440, height: 1440 },
    { x: 1392, y: 1440, width: 1638.4, height: 1024, scale: 1.25 },
    { x: 3440, y: 175, width: 1080, height: 1920 },
];
const [WIDE, LAPTOP, PORTRAIT] = ["Virtual-0", "Virtual-1", "Virtual-2"] as const;
const OUTPUTS = [WIDE, LAPTOP, PORTRAIT];

/** The outputs of plasmashell's windows (a desktop on each screen, and its panel), sorted. */
const shell = (s: ProbeState): string[] => s.windows.filter((w) => w.resourceClass === "plasmashell").map((w) => w.output ?? "-").sort();

describeWithKWin("the keys across three screens with plasmashell's desktops", () => {
    let session: KWinSession;
    let probe: Probe;
    let shellAtStart: string[] = [];
    const clients: TestWindow[] = [];

    const key = (name: string) => session.invokeShortcut(`Tessellate ${name}`);
    const active = (caption: string) => probe.waitFor((s) => windowByCaption(s, caption)?.id === s.activeWindow, { description: `${caption} active` });
    /** Focus is on a screen with no window: KWin's active screen, with that screen's desktop active. */
    const onEmpty = (output: string) => probe.waitFor((s) => {
        const w = s.windows.find((x) => x.id === s.activeWindow);
        return s.activeScreen === output && w?.resourceClass === "plasmashell" && w.output === output;
    }, { description: `focus on ${output}'s desktop` });
    /** Waits for the key to have run: a tick of the probe after it, then the state. */
    const press = async (name: string) => {
        const mark = probe.mark();
        await key(name);
        await probe.waitFor(() => true, { since: mark, timeoutMs: 2_000 }).catch(() => undefined);
    };

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, "test-artifacts/.build/plasma-screens-data");
        rmSync(data, { recursive: true, force: true });
        const mainQml = await installPackage(data);
        session = await KWinSession.start({ name: "plasma-screens", layout: LAYOUT });
        probe = await Probe.load(session);
        await session.startActivityManager();
        session.spawnClient("plasmashell", []);
        // A desktop window on every screen (and the panel on one).
        const s = await probe.waitFor((x) => OUTPUTS.every((o) => shell(x).includes(o)) && shell(x).length > OUTPUTS.length, { timeoutMs: 90_000, description: "plasmashell's desktops and panel" });
        shellAtStart = shell(s);
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => session.lines.some((l) => l.endsWith(STARTED)));
        clients.push(await openTestWindow(session, { title: "a", width: 400, height: 300 }, probe));
        await probe.waitFor((x) => windowByCaption(x, "a")?.tile !== null && windowByCaption(x, "a")?.output === WIDE, { description: "a tiled on the wide screen" });
        await active("a");
    }, 180_000);

    afterAll(async () => {
        await session?.stop();
    });

    it("Meta+arrows go on from a screen with no window, where KWin activated its desktop, to the screen that way", async () => {
        await key("Focus Right");
        await onEmpty(PORTRAIT);
        // Left of the portrait screen is the laptop (KWin's rule), empty too.
        await key("Focus Left");
        await onEmpty(LAPTOP);
        await key("Focus Up");
        await active("a");
        await key("Focus Down");
        await onEmpty(LAPTOP);
        await key("Focus Right");
        await onEmpty(PORTRAIT);
        // Nothing above or below the portrait screen: focus stays.
        await press("Focus Up");
        await press("Focus Down");
        await onEmpty(PORTRAIT);
        await key("Focus Left");
        await onEmpty(LAPTOP);
        await key("Focus Up");
        await active("a");
    });

    it("with a desktop active, the keys that move windows move nothing: no desktop goes to another screen", async () => {
        await key("Focus Right");
        await onEmpty(PORTRAIT);
        for (const name of ["Move to Screen Left", "Move to Screen Up", "Move Left", "Move to Desktop Right", "Toggle Float", "Grow Selection"]) await press(name);
        const s = await probe.dump();
        expect([shell(s), windowByCaption(s, "a")?.output, s.activeScreen]).toEqual([shellAtStart, WIDE, PORTRAIT]);
        await key("Focus Left");
        await onEmpty(LAPTOP);
        await key("Focus Up");
        await active("a");
        expect(messagesFromPackage(session)).toEqual([]);
    });
});

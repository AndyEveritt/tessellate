// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// How the panel applet looks (applet/): its icon in each state and its
// popup, in Breeze's light and dark colour schemes, in a high-contrast one
// (test/fixtures/high-contrast.colors) and right to left (plasmashell with
// Qt's -reverse, as an RTL language lays it out). The icon is drawn in the
// scheme's text colour, checked on the screenshot; right to left, the
// popup's rows are mirrored, checked on the accessibility bus. The
// screenshots, for a person to look at, go to test-artifacts/applet-<case>/.

import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
    A11Y_ENV, a11yApp, a11yBus, addToPanel, eventually, extentsOf, findA11y, inputFor, KWinSession, openTestWindow, plasmaUnfocused, Probe, readPng, refresh, REPO_ROOT,
    screenshot, showing, startPlasmaShell,
    type A11yNode, type InputClient, type SessionBus,
} from "../harness/index.js";
import { APPLET_ID, installApplet, installPackage, STARTED, until } from "../harness/package.js";
import { describeWithKWin, itWithOpenGL } from "../harness/require-kwin.js";

interface Case { name: string; colors?: string; rtl: boolean; text: "dark" | "light" }
const CASES: Case[] = [
    { name: "applet-light", rtl: false, text: "dark" },
    { name: "applet-dark", colors: "/usr/share/color-schemes/BreezeDark.colors", rtl: false, text: "light" },
    { name: "applet-high-contrast", colors: path.join(REPO_ROOT, "test/fixtures/high-contrast.colors"), rtl: false, text: "light" },
    { name: "applet-rtl", rtl: true, text: "dark" },
];

/** Mean of a #rrggbb colour's channels. */
const brightness = (hex: string) => [1, 3, 5].reduce((sum, i) => sum + parseInt(hex.slice(i, i + 2), 16), 0) / 3;

for (const c of CASES) {
    describeWithKWin(`the panel applet's look: ${c.name.replace("applet-", "")}`, () => {
        let session: KWinSession;
        let probe: Probe;
        let input: InputClient;
        let a11y: SessionBus;
        let shell: A11yNode;
        let icon: A11yNode;

        const tiled = (n: number) => probe.waitFor((s) => s.windows.filter((w) => w.tile).length === n, { description: `${n} windows tiled` });
        const iconSays = (text: string) => eventually(`the icon to say "${text}"`, async () => (await refresh(a11y, icon)).name.includes(text), 15_000);
        /** The colour in the middle of the icon's left tile (tiling-on.svg: x 3-10, y 3-19 of 22). */
        async function iconColour(shot: string): Promise<string> {
            const { x, y, width, height } = await extentsOf(a11y, icon);
            return readPng(shot).pixel(Math.round(x + width * 6.5 / 22), Math.round(y + height / 2));
        }

        beforeAll(async () => {
            session = await KWinSession.start({
                name: c.name, outputs: 1, width: 1280, height: 800, extraEnv: A11Y_ENV,
                ...(c.colors ? { kdeglobals: readFileSync(c.colors, "utf8") } : {}),
                ...(c.rtl ? { extraArgs: ["-reverse"] } : {}),
            });
            const mainQml = await installPackage(session.dirs.data);
            await installApplet(session);
            probe = await Probe.load(session);
            await session.loadScript(mainQml, "tessellate");
            await until(session, STARTED, () => session.lines.some((l) => l.endsWith(STARTED)));
            input = await inputFor(session);
            await startPlasmaShell(session, c.rtl ? ["-reverse"] : []);
            await addToPanel(session, APPLET_ID, "Meta+Alt+J");
            a11y = await a11yBus(session);
            await eventually("plasmashell on the accessibility bus", async () => (shell = (await a11yApp(a11y, "plasmashell"))!) !== undefined, 60_000);
            await eventually("the applet's icon", async () => {
                icon = (await findA11y(a11y, shell, (n) => n.role === "push button" && n.name.startsWith("Tessellate Tiling: "), { under: showing }))!;
                return icon !== undefined;
            }, 60_000);
            // Away from the panel, so the icon isn't hovered.
            await input.move({ x: 640, y: 300 });
            await openTestWindow(session, { title: "a", width: 400, height: 300, color: "#808080" }, probe);
            await tiled(1);
        }, 300_000);

        afterAll(async () => {
            await session?.stop();
        });

        itWithOpenGL("draws its icon in the scheme's text colour, in each state", async () => {
            await iconSays("Tiling is on");
            const on = await iconColour(await screenshot(session, "1-icon-on"));
            expect(c.text === "dark" ? brightness(on) < 100 : brightness(on) > 160, `the icon's colour ${on}`).toBe(true);
            if (c.name === "applet-high-contrast") expect(on).toBe("#ffffff");
            await input.keyPress("Y", ["Meta"]);
            await tiled(0);
            await iconSays("Tiling is off");
            await screenshot(session, "2-icon-off");
            await input.keyPress("Y", ["Meta"]);
            await tiled(1);
            await iconSays("Tiling is on");
        });

        it("lays its popup out in the reading direction", { timeout: 60_000 }, async () => {
            await plasmaUnfocused(a11y, shell);
            await input.keyPress("J", ["Meta", "Alt"]);
            let row: A11yNode | undefined;
            await eventually("the shortcut list", async () => {
                // Not in plasmashell's hidden windows: hundreds of nodes, seconds on a loaded host.
                row = await findA11y(a11y, shell, (n) => n.name === "Toggle Tiling on This Desktop: Meta+Y" && showing(n), { under: showing });
                return row !== undefined;
            }, 30_000);
            const text = (await findA11y(a11y, row!, (n) => n.name === "Toggle Tiling on This Desktop"))!;
            const keys = (await findA11y(a11y, row!, (n) => n.name === "Meta+Y"))!;
            const [t, k] = [await extentsOf(a11y, text), await extentsOf(a11y, keys)];
            // The keys at the row's end: right, or left right to left.
            expect(c.rtl ? k.x + k.width <= t.x : k.x >= t.x + t.width).toBe(true);
            await screenshot(session, "3-popup");
        });
    });
}

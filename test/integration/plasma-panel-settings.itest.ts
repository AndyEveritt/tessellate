// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Plasma's panel settings (right-click a panel, Show Panel Configuration)
// with Tessellate running: a normal toplevel KWin knows no parent of, which
// plasmashell places over its panel and keeps out of the taskbar and the
// window switcher (KWIN-NOTES.md 208). It floats where Plasma put it, and
// the tiled windows keep their tiles (GitHub issue 5). Every assertion is
// on what the probe reports.

import { expect, it } from "vitest";
import { evaluatePlasmaScript, KWinSession, openTestWindow, Probe, startPlasmaShell, tilesFilled, windowByCaption, type ProbeState, type ProbeWindow, type Rect } from "../harness/index.js";
import { installPackage, messagesFromPackage, STARTED, until } from "../harness/package.js";
import { describeWithKWin } from "../harness/require-kwin.js";

/** The panel settings window: plasmashell's normal window kept out of the taskbar and the switcher (its desktop and panel are neither normal nor kept out of both). */
const panelSettings = (s: ProbeState): ProbeWindow | undefined =>
    s.windows.find((w) => w.resourceClass === "org.kde.plasmashell" && w.normal && w.skipTaskbar && w.skipSwitcher && w.frame.width > 0);

const FOCUS = "Tessellate focus frame";
const BORDER = 3;
const grow = (r: Rect, d: number): Rect => ({ x: r.x - d, y: r.y - d, width: r.width + 2 * d, height: r.height + 2 * d });

describeWithKWin("Plasma's panel settings with Tessellate running", () => {
    it("floats it where Plasma put it, and leaves the tiled windows in their tiles", async () => {
        const session = await KWinSession.start({ name: "plasma-panel-settings", outputs: 1, width: 1600, height: 900 });
        try {
            const mainQml = await installPackage(session.dirs.data);
            const probe = await Probe.load(session);
            await session.loadScript(mainQml, "tessellate");
            await until(session, STARTED, () => session.lines.some((l) => l.endsWith(STARTED)));
            await startPlasmaShell(session);
            await probe.waitFor((s) => s.windows.some((w) => w.resourceClass === "plasmashell" && !w.normal && w.frame.height < 100), { timeoutMs: 30_000, description: "plasmashell's panel" });
            await openTestWindow(session, { title: "ps-a", width: 400, height: 300 }, probe);
            await probe.waitFor((s) => !!windowByCaption(s, "ps-a")?.tile && tilesFilled(s), { description: "ps-a tiled" });

            // Every state from here on is checked: the settings window is never tiled, nor moved once Plasma has placed it.
            const seen: string[] = [];
            const watch = (s: ProbeState): ProbeWindow | undefined => {
                const w = panelSettings(s);
                if (w) seen.push(JSON.stringify({ tile: w.tile, frame: w.frame }));
                return w;
            };
            const mark = probe.mark();
            await evaluatePlasmaScript(session, "panels()[0].showConfigurationInterface()");
            const shown = await probe.waitFor((s) => !!watch(s), { since: mark, timeoutMs: 30_000, description: "the panel settings window" });
            const frame = panelSettings(shown)!.frame;
            // Tessellate has handled it once its focus frame is round it, the active window; ps-a still fills the screen's tile.
            // (It hides itself when it loses the focus, as an applet's popup does: no other window is opened meanwhile.)
            const after = await probe.waitFor((s) => {
                const w = watch(s);
                return !!w && w.id === s.activeWindow && JSON.stringify(windowByCaption(s, FOCUS)?.frame) === JSON.stringify(grow(w.frame, BORDER))
                    && !!windowByCaption(s, "ps-a")?.tile && tilesFilled(s);
            }, { since: mark, description: "the focus frame round the panel settings window, ps-a in its tile" });
            expect([...new Set(seen)]).toEqual([JSON.stringify({ tile: null, frame })]);
            expect(windowByCaption(after, "ps-a")!.frame).toEqual({ x: 8, y: 8, width: 1584, height: 844 });
            expect(messagesFromPackage(session)).toEqual([]);
        } finally {
            await session.stop();
        }
    }, 240_000);
});

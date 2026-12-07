// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Tessellate refuses to start in KWin before 6.7 (src/controller/support.ts;
// docs/kde-versions.md): the installed package, enabled as System Settings
// does, loads, logs why it doesn't start, shows it on Plasma's OSD and
// registers no shortcut. It runs only in the older Plasmas' roots (`make
// itest PLASMA=6.6`; CI's `refused-plasma` jobs run it in 6.6 and 6.3), and
// is skipped in the image's KWin, where package.itest.ts checks the start.

import { rmSync } from "node:fs";
import path from "node:path";
import { expect } from "vitest";
import { globalShortcuts, gvString, KWinSession, REPO_ROOT, startPlasmaShell } from "../harness/index.js";
import { installPackage, messagesFromPackage, run, scripting, STARTED, until } from "../harness/package.js";
import { describeWithKWin, itBeforeKWin } from "../harness/require-kwin.js";

const REASON = "Tessellate needs Plasma 6.7 or later";
const REFUSED = `Tessellate not started: ${REASON}`;
const OSD_SERVICE = "org.kde.plasmashell";
const OSD_PATH = "/org/kde/osdService";

describeWithKWin("Tessellate in a KWin it doesn't support", () => {
    itBeforeKWin([6, 7, 0], "loads, says why it doesn't start, on the OSD too, and registers no shortcut", async () => {
        // Installed packages are listed once when KWin starts (KWIN-NOTES.md 61), as in package.itest.ts.
        const data = path.join(REPO_ROOT, "test-artifacts/.build/refusal-data");
        rmSync(data, { recursive: true, force: true });
        await installPackage(data);
        const session = await KWinSession.start({
            name: "refusal",
            extraEnv: { XDG_DATA_DIRS: `${data}:${process.env.XDG_DATA_DIRS ?? "/usr/local/share:/usr/share"}` },
        });
        try {
            // The refusal shows once, as Tessellate loads: plasmashell's OSD must be there first.
            await startPlasmaShell(session);
            const osd = await session.bus.monitor(OSD_SERVICE, OSD_PATH);
            try {
                await session.bus.call(OSD_SERVICE, OSD_PATH, "org.kde.osdService.showText", [gvString("dialog-information"), gvString("ready")], 90_000);
                await osd.waitFor((s) => s.args[1] === "ready", { timeoutMs: 30_000, description: "osdText for the test's own text" });

                // Enabled as the KWin Scripts settings page does it (package.itest.ts).
                await run("kwriteconfig6", ["--file", "kwinrc", "--group", "Plugins", "--key", "tessellateEnabled", "true"], { XDG_CONFIG_HOME: session.dirs.config });
                await scripting(session, "start");
                await until(session, REFUSED, () => session.lines.some((l) => l.endsWith(REFUSED)), 30_000);
                await osd.waitFor((s) => s.member === "org.kde.osdService.osdText" && s.args[1] === REASON, { timeoutMs: 30_000, description: `osdText "${REASON}"` });
            } finally {
                osd.stop();
            }

            expect(await scripting(session, "isScriptLoaded", "tessellate")).toBe(true);
            expect((await globalShortcuts(session.bus)).filter((s) => s.action.startsWith("Tessellate "))).toEqual([]);
            expect(session.lines.filter((l) => l.endsWith(STARTED))).toEqual([]);
            // No QML or script warning from the package but the refusal itself.
            expect(messagesFromPackage(session).filter((l) => !l.endsWith(REFUSED))).toEqual([]);
        } finally {
            await session.stop();
        }
    }, 300_000);
});

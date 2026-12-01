// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Screenshots of a headless session. KWin only lets authorised apps use its
// screenshot D-Bus interface; Spectacle is authorised, so the harness drives
// Spectacle's command-line mode. Confirm in Phase 0 (spike S6) that this works
// in the container; if not, the fallback is a small helper whose .desktop file
// declares X-KDE-DBUS-Restricted-Interfaces=org.kde.KWin.ScreenShot2.

import { existsSync, statSync } from "node:fs";
import path from "node:path";
import type { KWinSession } from "./session.js";

/** Capture all outputs to `<artifactsDir>/<name>.png`; returns the file path. */
export async function screenshot(session: KWinSession, name: string, timeoutMs = 20_000): Promise<string> {
    const file = path.join(session.artifactsDir, `${name.replace(/[^A-Za-z0-9_.-]/g, "_")}.png`);
    const child = session.spawnClient("spectacle", ["--background", "--nonotify", "--fullscreen", "--output", file]);
    const code = await new Promise<number | null>((resolve, reject) => {
        const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error(`spectacle timed out after ${timeoutMs} ms`)); }, timeoutMs);
        child.once("exit", (c) => { clearTimeout(timer); resolve(c); });
        // A failed spawn (e.g. ENOENT) emits "error" and never "exit".
        child.once("error", (err) => { clearTimeout(timer); reject(new Error(`could not run spectacle: ${err.message}`)); });
    });
    if (code !== 0 || !existsSync(file) || statSync(file).size === 0) {
        throw new Error(`screenshot failed (spectacle exit ${code}); see ${path.join(session.artifactsDir, "kwin.log")}`);
    }
    return file;
}

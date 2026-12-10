// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Plasma's shell in a test session: plasmashell with its default desktop
// and panel (Breeze's layout), and applets added to the panel with its
// scripting console's evaluateScript, as a layout script does
// (KWIN-NOTES.md 157). The panel applet's tests (applet.itest.ts) use it.

import type { ChildProcess } from "node:child_process";
import { ACTIVE, refresh, type A11yNode } from "./a11y.js";
import { gvString, type SessionBus } from "./dbus.js";
import { sleep, type KWinSession } from "./session.js";
import { eventually } from "./state.js";

const SHELL = "org.kde.plasmashell";

/** Runs a Plasma layout script in the session's plasmashell; returns what it print()s, one line each. */
export async function evaluatePlasmaScript(session: KWinSession, script: string, timeoutMs = 30_000): Promise<string> {
    const [out] = await session.bus.call(SHELL, "/PlasmaShell", "org.kde.PlasmaShell.evaluateScript", [gvString(script)], timeoutMs);
    return String(out);
}

/**
 * Starts plasmashell (after kactivitymanagerd, which it needs for its
 * desktops) with Qt arguments such as `-reverse`, and waits until its
 * default panel is there. Killed with the session. It runs in the
 * session's home folder, as in a real session, so the apps it starts and
 * their file dialogs start there too.
 */
export async function startPlasmaShell(session: KWinSession, args: string[] = [], timeoutMs = 120_000): Promise<ChildProcess> {
    if (!(await session.bus.nameHasOwner("org.kde.ActivityManager"))) await session.startActivityManager();
    const shell = session.spawnClient("plasmashell", ["--no-respawn", ...args], {}, { cwd: session.dirs.home });
    const deadline = Date.now() + timeoutMs;
    for (;;) {
        // It answers only once it has loaded its layout, which on a loaded host can take long.
        try {
            if (Number(await evaluatePlasmaScript(session, "print(panels().length)", 10_000)) > 0) return shell;
        } catch { /* not there yet */ }
        if (Date.now() > deadline) throw new Error(`plasmashell's panel did not appear\n${session.tail()}`);
        if (shell.exitCode !== null) throw new Error(`plasmashell exited (${shell.exitCode})\n${session.tail()}`);
        await sleep(500);
    }
}

/** Adds the applet `plugin` (installed where plasmashell finds it) to the first panel; returns its applet id. */
export async function addToPanel(session: KWinSession, plugin: string, globalShortcut = ""): Promise<number> {
    const script = `var w = panels()[0].addWidget(${JSON.stringify(plugin)}); ${globalShortcut ? `w.globalShortcut = ${JSON.stringify(globalShortcut)};` : ""} print(w.id);`;
    const id = Number(await evaluatePlasmaScript(session, script));
    if (!Number.isInteger(id)) throw new Error(`plasmashell did not add ${plugin}\n${session.tail()}`);
    return id;
}

/**
 * Waits until plasmashell (`shell`, its node on the accessibility bus `a11y`)
 * has none of its windows active, as KWin has it once another window took
 * the focus. An applet's popup hides itself when plasmashell's focus window
 * changes to anything else (libplasma's PopupPlasmaWindow, with
 * hideOnWindowDeactivate): opened while plasmashell has yet to hear that a
 * window of its own lost the focus, such as the desktop's to a new window
 * or a popup's just closed, it is hidden again before it maps
 * (KWIN-NOTES.md 205). Call it before opening a popup by its key.
 */
export async function plasmaUnfocused(a11y: SessionBus, shell: A11yNode): Promise<void> {
    await eventually("plasmashell to have no active window", async () => (await refresh(a11y, shell, 1)).children.every((w) => (w.states & ACTIVE) === 0), 30_000);
}

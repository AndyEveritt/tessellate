// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The installable package (`make package`) for integration tests. Test
// files run in parallel, so the package is built and installed under a
// lock, and built only if it is older than the sources; each test file
// installs its own copy from the archive (package.itest.ts later edits
// build/tessellate/, and `make dev` rebuilds it).

import { execFile } from "node:child_process";
import { mkdirSync, readdirSync, rmdirSync, statSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { gvString } from "./dbus.js";
import { REPO_ROOT, sleep, type KWinSession } from "./session.js";

export const PACKAGE_ARCHIVE = path.join(REPO_ROOT, "build/tessellate.kwinscript");
/** Logged by the controller (src/controller/index.ts). */
export const STARTED = "Tessellate started";
export const STOPPED = "Tessellate stopped";

/**
 * Runs a command in the repository and returns its stdout. Not execFileSync:
 * KWin's output reaches the session's listeners only while this process's
 * event loop runs.
 */
export async function run(command: string, args: string[], env: Record<string, string> = {}): Promise<string> {
    return (await promisify(execFile)(command, args, { cwd: REPO_ROOT, env: { ...process.env, ...env } })).stdout;
}

/**
 * `make package`, unless the archive is newer than every source, then
 * installs it with kpackagetool6 into dataHome (an XDG_DATA_HOME); one test
 * file at a time. Returns the installed main.qml.
 */
export async function installPackage(dataHome: string): Promise<string> {
    const lock = path.join(REPO_ROOT, "test-artifacts/.build/package.lock");
    mkdirSync(path.dirname(lock), { recursive: true });
    const deadline = Date.now() + 120_000;
    for (;;) {
        try {
            mkdirSync(lock);
            break;
        } catch {
            if (Date.now() > deadline) throw new Error(`${lock} is still held; remove it if no test is running`);
            await sleep(200);
        }
    }
    try {
        if (!packageIsFresh()) await run("make", ["--no-print-directory", "package"]);
        await run("kpackagetool6", ["--type=KWin/Script", "--install", PACKAGE_ARCHIVE], { XDG_DATA_HOME: dataHome });
    } finally {
        rmdirSync(lock);
    }
    return path.join(dataHome, "kwin/scripts/tessellate/contents/ui/main.qml");
}

function packageIsFresh(): boolean {
    let built: number;
    try {
        built = statSync(PACKAGE_ARCHIVE).mtimeMs;
    } catch {
        return false;
    }
    const newer = (p: string): boolean => {
        const s = statSync(p);
        if (!s.isDirectory()) return s.mtimeMs > built;
        return readdirSync(p).some((name) => newer(path.join(p, name)));
    };
    return !["src", "package", "package.json"].some((p) => newer(path.join(REPO_ROOT, p)));
}

/** Calls org.kde.kwin.Scripting.<method> in the session's KWin. */
export async function scripting(session: KWinSession, method: string, ...args: string[]): Promise<unknown> {
    return (await session.bus.call("org.kde.KWin", "/Scripting", `org.kde.kwin.Scripting.${method}`, args.map(gvString)))[0];
}

/** Waits until done() holds; on timeout the error shows KWin's last output. */
export async function until(session: KWinSession, what: string, done: () => boolean, timeoutMs = 10_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!done()) {
        if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}\n${session.tail()}`);
        await sleep(50);
    }
}

/** QML and JavaScript warnings and errors name the file they come from; these come from the package. */
export function messagesFromPackage(session: KWinSession): string[] {
    return session.lines.filter((l) => l.includes("/tessellate/contents/"));
}

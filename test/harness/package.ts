// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The installable package (`make package`) for integration tests. Test
// files run in parallel, so build/'s package is built, installed, copied
// and edited only under one lock (PACKAGE_LOCK), and built only if it is
// older than the sources; each test file installs its own copy from the
// archive. tools/kwinscript.py also swaps a new package in atomically.

import { execFile } from "node:child_process";
import { mkdirSync, readdirSync, rmdirSync, statSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { gvString } from "./dbus.js";
import { REPO_ROOT, sleep, type KWinSession } from "./session.js";

export const PACKAGE_ARCHIVE = path.join(REPO_ROOT, "build/tessellate.kwinscript");
/** The tessellate-anim effect's package (package-anim/), which `make package` builds too. */
export const EFFECT_ARCHIVE = path.join(REPO_ROOT, "build/tessellate-anim.kwinscript");
/** Logged by the controller (src/controller/index.ts). */
export const STARTED = "Tessellate started";
export const STOPPED = "Tessellate stopped";

/**
 * The lock every test-time reader and writer of build/'s package holds:
 * installPackage here, and tools/kwinscript.py (packaging, and copying
 * build/tessellate/ to load it), which takes it when its environment names
 * it in TESSELLATE_PACKAGE_LOCK (empty: its caller holds it). A directory,
 * made atomically.
 */
export const PACKAGE_LOCK = path.join(REPO_ROOT, "test-artifacts/.build/package.lock");
/** Environment for a child that may run tools/kwinscript.py while this process doesn't hold the lock. */
export const LOCKING_ENV = { TESSELLATE_PACKAGE_LOCK: PACKAGE_LOCK };

/**
 * Runs a command in the repository and returns its stdout, with
 * LOCKING_ENV unless env overrides it. Not execFileSync: KWin's output
 * reaches the session's listeners only while this process's event loop runs.
 */
export async function run(command: string, args: string[], env: Record<string, string> = {}): Promise<string> {
    return (await promisify(execFile)(command, args, { cwd: REPO_ROOT, env: { ...process.env, ...LOCKING_ENV, ...env } })).stdout;
}

/** Runs f holding PACKAGE_LOCK; children it starts with run() must pass TESSELLATE_PACKAGE_LOCK: "". */
export async function withPackageLock<T>(f: () => Promise<T>): Promise<T> {
    mkdirSync(path.dirname(PACKAGE_LOCK), { recursive: true });
    const deadline = Date.now() + 120_000;
    for (;;) {
        try {
            mkdirSync(PACKAGE_LOCK);
            break;
        } catch {
            if (Date.now() > deadline) throw new Error(`${PACKAGE_LOCK} is still held; remove it if no test is running`);
            await sleep(200);
        }
    }
    try {
        return await f();
    } finally {
        rmdirSync(PACKAGE_LOCK);
    }
}

/**
 * `make package`, unless the archive is newer than every source, then
 * installs it with kpackagetool6 into dataHome (an XDG_DATA_HOME), and with
 * `effect` the tessellate-anim effect too; one test file at a time. Returns
 * the installed main.qml.
 */
export async function installPackage(dataHome: string, opts: { effect?: boolean } = {}): Promise<string> {
    await withPackageLock(async () => {
        const held = { TESSELLATE_PACKAGE_LOCK: "" };
        await packageIfStale();
        await run("kpackagetool6", ["--type=KWin/Script", "--install", PACKAGE_ARCHIVE], { ...held, XDG_DATA_HOME: dataHome });
        if (opts.effect) await run("kpackagetool6", ["--type=KWin/Effect", "--install", EFFECT_ARCHIVE], { ...held, XDG_DATA_HOME: dataHome });
    });
    return path.join(dataHome, "kwin/scripts/tessellate/contents/ui/main.qml");
}

/** `make package`, unless build/'s package is newer than every source. Call it holding PACKAGE_LOCK. */
export async function packageIfStale(): Promise<void> {
    if (!packageIsFresh()) await run("make", ["--no-print-directory", "package"], { TESSELLATE_PACKAGE_LOCK: "" });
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
    return !["src", "package", "package-anim", "package.json"].some((p) => newer(path.join(REPO_ROOT, p)));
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

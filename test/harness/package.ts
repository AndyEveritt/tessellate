// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The installable package (`make package`) for integration tests. Test
// files run in parallel, so build/'s package is built, installed, copied
// and edited only under one lock (PACKAGE_LOCK), and built only if it is
// older than the sources; each test file installs its own copy from the
// archive. tools/kwinscript.py also swaps a new package in atomically.

import { execFile } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { gvString } from "./dbus.js";
import { REPO_ROOT, sleep, type KWinSession } from "./session.js";

export const PACKAGE_ARCHIVE = path.join(REPO_ROOT, "build/tessellate.kwinscript");
/** The panel applet's package (applet/), which `make package` builds too, and its id. */
export const APPLET_ARCHIVE = path.join(REPO_ROOT, "build/tessellate-toggle.plasmoid");
export const APPLET_ID = "org.tessellate.toggle";
/** Logged by the controller (src/controller/index.ts). */
export const STARTED = "Tessellate started";
export const STOPPED = "Tessellate stopped";

/**
 * The lock every test-time reader and writer of build/'s package holds:
 * installPackage here, and tools/kwinscript.py (packaging, and copying
 * build/tessellate/ to load it), which takes it when its environment names
 * it in TESSELLATE_PACKAGE_LOCK (empty: its caller holds it). A directory
 * naming its holder (withLock).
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
    return withLock(PACKAGE_LOCK, f);
}

/**
 * Runs f holding the lock directory `lock`, one holder at a time, across
 * processes: tools/kwinscript.py's package_lock takes it the same way. In
 * it, one entry names its holder, `<pid>-<start>` (holderEntry); it is made
 * with that entry and renamed into place, which fails while another holder's
 * entry is in it (rename(2) replaces only an empty directory). A holder that
 * is gone (its pid is no process started then: killed in a hook timeout,
 * say) is removed by whoever waits, entry first, so a holder that took the
 * lock meanwhile keeps it. Waits up to timeoutMs.
 */
export async function withLock<T>(lock: string, f: () => Promise<T>, timeoutMs = 120_000): Promise<T> {
    mkdirSync(path.dirname(lock), { recursive: true });
    const me = holderEntry(process.pid) ?? `${process.pid}-0`;
    const deadline = Date.now() + timeoutMs;
    while (!tryLock(lock, me)) {
        if (Date.now() > deadline) throw new Error(`${lock} is still held, by ${holders(lock).join(", ") || "nobody named"}`);
        await sleep(200);
    }
    try {
        return await f();
    } finally {
        rmSync(path.join(lock, me));
        try {
            rmdirSync(lock);
        } catch {
            // Taken already: it was empty a moment.
        }
    }
}

/** A process's entry in a lock: its pid and start time (clock ticks after boot, /proc/<pid>/stat), which a new process given the same pid doesn't share; null if it is gone. */
export function holderEntry(pid: number): string | null {
    try {
        const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
        // Field 22; the command name (field 2, in parentheses) may hold spaces.
        const start = stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
        return start ? `${pid}-${start}` : null;
    } catch {
        return null;
    }
}

function holders(lock: string): string[] {
    try {
        return readdirSync(lock);
    } catch {
        return [];
    }
}

function tryLock(lock: string, me: string): boolean {
    const made = mkdtempSync(`${lock}.`);
    writeFileSync(path.join(made, me), "");
    try {
        renameSync(made, lock);
        return true;
    } catch {
        rmSync(made, { recursive: true, force: true });
    }
    // Without /proc nobody is known to be gone.
    if (!existsSync("/proc/self/stat")) return false;
    for (const entry of holders(lock)) {
        const pid = /^(\d+)-\d+$/.exec(entry)?.[1];
        if (!pid || holderEntry(Number(pid)) === entry) continue;
        try {
            rmSync(path.join(lock, entry));
            rmdirSync(lock);
        } catch {
            // Removed by another waiter, or taken meanwhile.
        }
    }
    return false;
}

/**
 * `make package`, unless the archive is newer than every source, then
 * installs it with kpackagetool6 into dataHome (an XDG_DATA_HOME); one test
 * file at a time. Returns the installed main.qml.
 */
export async function installPackage(dataHome: string): Promise<string> {
    await withPackageLock(async () => {
        const held = { TESSELLATE_PACKAGE_LOCK: "" };
        await packageIfStale();
        await run("kpackagetool6", ["--type=KWin/Script", "--install", PACKAGE_ARCHIVE], { ...held, XDG_DATA_HOME: dataHome });
    });
    return path.join(dataHome, "kwin/scripts/tessellate/contents/ui/main.qml");
}

/** Copies the script's package (`make package`, unless fresh) into `dir`, as a user's download. */
export async function downloadPackage(dir: string): Promise<void> {
    await withPackageLock(async () => {
        await packageIfStale();
        mkdirSync(dir, { recursive: true });
        copyFileSync(PACKAGE_ARCHIVE, path.join(dir, path.basename(PACKAGE_ARCHIVE)));
    });
}

/**
 * Installs the panel applet (`make package`, unless fresh) with kpackagetool6
 * into the session's own data folder, where its plasmashell finds it.
 */
export async function installApplet(session: KWinSession): Promise<void> {
    await withPackageLock(async () => {
        const held = { TESSELLATE_PACKAGE_LOCK: "" };
        await packageIfStale();
        await run("kpackagetool6", ["--type=Plasma/Applet", "--install", APPLET_ARCHIVE], { ...held, XDG_DATA_HOME: session.dirs.data });
    });
}

/** `make package`, unless build/'s package is newer than every source. Call it holding PACKAGE_LOCK. */
export async function packageIfStale(): Promise<void> {
    if (!packageIsFresh()) await run("make", ["--no-print-directory", "package"], { TESSELLATE_PACKAGE_LOCK: "" });
}

/** Whether build/'s package is newer than every source and has package.json's version (not a nightly's, say). */
function packageIsFresh(): boolean {
    let built: number;
    try {
        built = statSync(PACKAGE_ARCHIVE).mtimeMs;
        const json = (file: string): unknown => JSON.parse(readFileSync(path.join(REPO_ROOT, file), "utf8"));
        const stamped = (json("build/tessellate/metadata.json") as { KPlugin: { Version: string } }).KPlugin.Version;
        if (stamped !== (json("package.json") as { version: string }).version) return false;
    } catch {
        return false;
    }
    const newer = (p: string): boolean => {
        const s = statSync(p);
        if (!s.isDirectory()) return s.mtimeMs > built;
        return readdirSync(p).some((name) => newer(path.join(p, name)));
    };
    return !["src", "package", "applet", "package.json"].some((p) => newer(path.join(REPO_ROOT, p)));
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

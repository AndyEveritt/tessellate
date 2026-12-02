// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later

import { execFile, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { holderEntry, withLock } from "../harness/package.js";
import { REPO_ROOT } from "../harness/session.js";

/** A lock path in a fresh folder, held by `entries` (none: an empty lock, as the harness made before holders were named). */
function heldLock(...entries: string[]): string {
    const lock = path.join(mkdtempSync(path.join(tmpdir(), "tessellate-lock-")), "package.lock");
    mkdirSync(lock);
    for (const entry of entries) writeFileSync(path.join(lock, entry), "");
    return lock;
}

const children: ChildProcess[] = [];
/** A process that runs until killed, and its entry. */
function holder(): { child: ChildProcess; entry: string } {
    const child = spawn("sleep", ["60"]);
    children.push(child);
    return { child, entry: holderEntry(child.pid!)! };
}

afterEach(() => {
    for (const child of children.splice(0)) child.kill();
});

describe("withLock (the package lock)", () => {
    it("takes the lock over from a holder that is gone: died, or its pid now another process's", async () => {
        const { child, entry } = holder();
        await new Promise((resolve) => { child.once("exit", resolve); child.kill("SIGKILL"); });
        for (const lock of [heldLock(entry), heldLock(`${process.pid}-1`), heldLock()]) {
            await expect(withLock(lock, async () => "ran", 5_000)).resolves.toBe("ran");
            expect(existsSync(lock)).toBe(false);
        }
    });

    it("waits for a holder that runs, and doesn't take the lock from it", async () => {
        const { entry } = holder();
        const lock = heldLock(entry);
        let ran = false;
        await expect(withLock(lock, async () => { ran = true; }, 1_000)).rejects.toThrow(`still held, by ${entry}`);
        expect(ran).toBe(false);
    });

    it("lets one holder in at a time", async () => {
        const lock = heldLock();
        let inside = 0, most = 0;
        await Promise.all(Array.from({ length: 4 }, () => withLock(lock, async () => {
            most = Math.max(most, ++inside);
            await new Promise((resolve) => setTimeout(resolve, 50));
            inside--;
        }, 10_000)));
        expect(most).toBe(1);
        expect(existsSync(lock)).toBe(false);
    });

    it("is taken over the same way by tools/kwinscript.py, which names itself in it", async () => {
        const { child, entry } = holder();
        await new Promise((resolve) => { child.once("exit", resolve); child.kill("SIGKILL"); });
        const lock = heldLock(entry);
        const script = "import sys; sys.path.insert(0, 'tools'); import os, kwinscript\n"
            + "with kwinscript.package_lock(): print(os.listdir(sys.argv[1]) == [kwinscript.holder_entry(os.getpid())])";
        const { stdout } = await promisify(execFile)("python3", ["-c", script, lock],
            { cwd: REPO_ROOT, env: { ...process.env, TESSELLATE_PACKAGE_LOCK: lock } });
        expect(stdout.trim()).toBe("True");
        expect(existsSync(lock)).toBe(false);
    });
});

// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// A stand-in logind (test/fixtures/fake-logind, C and GDBus, compiled on
// first use like the ei-client) for sessions started with `logind: true`,
// which gives KWin the session's bus as its system bus. KWin's screen
// locker takes its Lock and Unlock signals as `loginctl lock-session` and
// `unlock-session` (the only way to unlock without typing a password into
// the greeter, which PAM refuses in a container), and PrepareForSleep as a
// suspend and a resume.

import { execFile, type ChildProcess } from "node:child_process";
import { mkdirSync, renameSync, statSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { REPO_ROOT, sleep, type KWinSession } from "./session.js";

const execFileP = promisify(execFile);
const SOURCE = fileURLToPath(new URL("../fixtures/fake-logind/fake-logind.c", import.meta.url));
const BINARY = path.join(REPO_ROOT, "test-artifacts", ".build", "fake-logind");
let built: Promise<string> | undefined;

/** Compiles the helper if the binary is missing or older than its source; to a temporary name, then renamed. */
function buildFakeLogind(): Promise<string> {
    built ??= (async () => {
        const mtime = (f: string) => { try { return statSync(f).mtimeMs; } catch { return -1; } };
        if (mtime(BINARY) >= mtime(SOURCE)) return BINARY;
        mkdirSync(path.dirname(BINARY), { recursive: true });
        const { stdout: flags } = await execFileP("pkg-config", ["--cflags", "--libs", "gio-2.0"]);
        const tmp = `${BINARY}.${process.pid}`;
        await execFileP("cc", ["-std=gnu11", "-O2", "-Wall", "-Wextra", "-o", tmp, SOURCE, ...flags.trim().split(/\s+/)]);
        renameSync(tmp, BINARY);
        return BINARY;
    })();
    built.catch(() => { built = undefined; });
    return built;
}

type Command = "lock" | "unlock" | "sleep" | "wake";

export class Logind {
    private readonly waiting: ((line: string) => void)[] = [];
    private exited: string | null = null;

    private constructor(private readonly proc: ChildProcess, private readonly session: KWinSession) {
        createInterface({ input: proc.stdout! }).on("line", (line) => this.waiting.shift()?.(line));
        proc.once("exit", (code, signal) => {
            this.exited = `fake-logind exited (code ${code}, signal ${signal})`;
            for (const w of this.waiting.splice(0)) w(this.exited);
        });
    }

    /**
     * Starts it in a session started with `logind: true`. A restart stops
     * it with every client: start it again after one.
     */
    static async start(session: KWinSession): Promise<Logind> {
        if (!session.opts.logind) throw new Error("start the session with logind: true, so KWin uses its bus as the system bus");
        const logind = new Logind(session.spawnClient(await buildFakeLogind(), [], {}, { stdin: true }), session);
        await logind.reply("ready", null);
        return logind;
    }

    /**
     * Sends Lock: KWin's screen locker locks the session, as `loginctl
     * lock-session` does. Resolves once it says it is locked: unlocking
     * while its greeter still starts can leave KWin drawing no client.
     */
    async lock(): Promise<void> {
        await this.send("lock");
        await this.locked(true);
    }

    /** Sends Unlock: the screen locker lets go of the session, as `loginctl unlock-session` does; resolves once it has. */
    async unlock(): Promise<void> {
        await this.send("unlock");
        await this.locked(false);
    }

    /** PrepareForSleep(true): the system is about to suspend (the screen locker locks first; resolves once it has). */
    async sleep(): Promise<void> {
        await this.send("sleep");
        await this.locked(true);
    }

    /** Waits until KWin's screen locker reports the session locked or not (org.freedesktop.ScreenSaver.GetActive). */
    private async locked(want: boolean, timeoutMs = 10_000): Promise<void> {
        for (const deadline = Date.now() + timeoutMs; ; await sleep(50)) {
            const [active] = await this.session.bus.call("org.freedesktop.ScreenSaver", "/ScreenSaver", "org.freedesktop.ScreenSaver.GetActive");
            if (active === want) return;
            if (Date.now() > deadline) throw new Error(`the screen locker still says ${want ? "unlocked" : "locked"}\n${this.session.tail(20)}`);
        }
    }

    /** PrepareForSleep(false): it has resumed. */
    wake(): Promise<void> {
        return this.send("wake");
    }

    private send(command: Command): Promise<void> {
        return this.reply(`ok ${command}`, command);
    }

    private reply(want: string, command: Command | null): Promise<void> {
        if (this.exited) return Promise.reject(new Error(this.exited));
        const done = new Promise<void>((resolve, reject) => this.waiting.push((line) => {
            if (line === want) resolve();
            else reject(new Error(`fake-logind: ${line}`));
        }));
        if (command) this.proc.stdin!.write(`${command}\n`);
        return done;
    }
}

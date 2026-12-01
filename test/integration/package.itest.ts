// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The installable package (`make package`): kpackagetool6 installs it, KWin
// starts it when it is enabled in kwinrc and stops it when it is disabled,
// as System Settings' KWin Scripts page does; `make dev`, and `load` and
// `unload` on a desktop, (re)load it over D-Bus without a logout. The
// controller is a placeholder that only logs (src/controller).

import { execFile } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, expect, it } from "vitest";
import { gvString, KWinSession, REPO_ROOT, sleep } from "../harness/index.js";
import { describeWithKWin } from "../harness/require-kwin.js";

const STARTED = "Tessellate started";
const STOPPED = "Tessellate stopped";

describeWithKWin("the installable KWin script", () => {
    // Installed packages are listed once when KWin starts (KWIN-NOTES.md 61),
    // so the package goes on XDG_DATA_DIRS first, as a distro package would.
    const data = path.join(REPO_ROOT, "test-artifacts/.build/package-data");
    let session: KWinSession;
    const log: string[] = [];

    // Not execFileSync: KWin's output, which `make dev` waits for, reaches
    // kwin.log only while this process's event loop runs.
    const run = async (command: string, args: string[], env: Record<string, string> = {}): Promise<string> =>
        (await promisify(execFile)(command, args, { cwd: REPO_ROOT, env: { ...process.env, ...env } })).stdout;

    async function until(what: string, done: () => boolean, timeoutMs = 10_000): Promise<void> {
        const deadline = Date.now() + timeoutMs;
        while (!done()) {
            if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}\n${session.tail()}`);
            await sleep(50);
        }
    }
    const count = (marker: string): number => log.filter((l) => l.endsWith(marker)).length;
    /** QML and JavaScript warnings and errors name the file they come from. */
    const messagesFromPackage = (): string[] => session.lines.filter((l) => l.includes("/tessellate/contents/"));
    const scripting = async (method: string, ...args: string[]): Promise<unknown> =>
        (await session.bus.call("org.kde.KWin", "/Scripting", `org.kde.kwin.Scripting.${method}`, args.map(gvString)))[0];
    /** Sets [Plugins] tessellateEnabled in the session's kwinrc. */
    const writeEnabled = (enabled: boolean): Promise<string> =>
        run("kwriteconfig6", ["--file", "kwinrc", "--group", "Plugins", "--key", "tessellateEnabled", String(enabled)],
            { XDG_CONFIG_HOME: session.dirs.config });
    /** Also asks KWin to reread it, as the KWin Scripts settings page does. */
    async function setEnabled(enabled: boolean): Promise<void> {
        await writeEnabled(enabled);
        await scripting("start");
    }
    /** tools/kwinscript.py as on a desktop: no session file, the session's bus and folders from the environment. */
    const hostTool = (command: "load" | "unload"): Promise<string> => run("python3", ["tools/kwinscript.py", command], session.clientEnv);

    beforeAll(async () => {
        await run("make", ["--no-print-directory", "package"]);
        rmSync(data, { recursive: true, force: true });
        await run("kpackagetool6", ["--type=KWin/Script", "--install", "build/tessellate.kwinscript"], { XDG_DATA_HOME: data });
        session = await KWinSession.start({
            name: "package",
            extraEnv: { XDG_DATA_DIRS: `${data}:${process.env.XDG_DATA_DIRS ?? "/usr/local/share:/usr/share"}` },
        });
        session.onLine((line) => { if (line.includes("Tessellate")) log.push(line); });
    });

    afterAll(async () => {
        await session?.stop();
    });

    it("installs with kpackagetool6 under its id, with the version from package.json", async () => {
        const listed = await run("kpackagetool6", ["--type=KWin/Script", "--list"], { XDG_DATA_HOME: data });
        expect(listed.split("\n")).toContain("tessellate");
        const installed = JSON.parse(readFileSync(path.join(data, "kwin/scripts/tessellate/metadata.json"), "utf8")) as { KPlugin: { Version: string } };
        const pkg = JSON.parse(readFileSync(path.join(REPO_ROOT, "package.json"), "utf8")) as { version: string };
        expect(installed.KPlugin.Version).toBe(pkg.version);
    });

    it("is not running until it is enabled", async () => {
        expect(await scripting("isScriptLoaded", "tessellate")).toBe(false);
        expect(count(STARTED)).toBe(0);
    });

    it("starts the controller when enabled, with no QML or script warnings", async () => {
        await setEnabled(true);
        await until(STARTED, () => count(STARTED) === 1);
        expect(await scripting("isScriptLoaded", "tessellate")).toBe(true);
        expect(messagesFromPackage()).toEqual([]);
    });

    it("stops when disabled", async () => {
        await setEnabled(false);
        await until(STOPPED, () => count(STOPPED) === 1);
        expect(await scripting("isScriptLoaded", "tessellate")).toBe(false);
        expect(messagesFromPackage()).toEqual([]);
    });

    it("`make dev` loads a fresh copy over D-Bus each time, replacing the previous one", async () => {
        const dir = mkdtempSync(path.join(session.dirs.root, "dev-"));
        const sessionFile = path.join(dir, "session.json");
        writeFileSync(sessionFile, JSON.stringify({ env: session.clientEnv, log: path.join(session.artifactsDir, "kwin.log") }));
        for (const n of [2, 3]) {
            await run("python3", ["tools/kwinscript.py", "dev", "--session", sessionFile]);
            await until(`start ${n}`, () => count(STARTED) === n);
        }
        // The second load replaced the first.
        expect(count(STOPPED)).toBe(2);
        expect(await scripting("isScriptLoaded", "tessellate")).toBe(true);
        expect(await scripting("unloadScript", "tessellate")).toBe(true);
        await until(STOPPED, () => count(STOPPED) === 3);
        expect(messagesFromPackage()).toEqual([]);
    });

    it("`load` on a desktop loads the built package in place of the running one, picking up each new build", async () => {
        const bundle = path.join(REPO_ROOT, "build/tessellate/contents/code/main.mjs");
        const original = readFileSync(bundle, "utf8");
        expect(original).toContain(`"${STARTED}"`);
        await setEnabled(true);
        await until("the installed copy to start", () => count(STARTED) === 4);
        try {
            for (const build of [1, 2]) {
                writeFileSync(bundle, original.replace(`"${STARTED}"`, `"${STARTED} (build ${build})"`));
                expect(await hostTool("load")).toContain("Loaded Tessellate");
                await until(`build ${build} to start`, () => log.some((l) => l.endsWith(`${STARTED} (build ${build})`)));
            }
        } finally {
            writeFileSync(bundle, original);
        }
        // The first load stopped the installed copy, the second the first.
        expect(count(STOPPED)).toBe(5);
        // Not setEnabled: KWin would unload a disabled script, whichever copy runs.
        await writeEnabled(false);
        expect(await scripting("isScriptLoaded", "tessellate")).toBe(true);
        expect(messagesFromPackage()).toEqual([]);
    });

    it("`unload` unloads it and removes the copies, and warns if the installed copy will load at login", async () => {
        await writeEnabled(true);
        expect(await hostTool("unload")).toContain("loads it again at the next login");
        await until(STOPPED, () => count(STOPPED) === 6);
        expect(await scripting("isScriptLoaded", "tessellate")).toBe(false);
        expect(readdirSync(session.dirs.runtime).filter((name) => name.startsWith("tessellate-dev-"))).toEqual([]);

        await writeEnabled(false);
        expect(await hostTool("unload")).not.toContain("next login");
        expect(messagesFromPackage()).toEqual([]);
    });
});

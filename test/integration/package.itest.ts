// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The installable package (`make package`): kpackagetool6 installs it, KWin
// starts it when it is enabled in kwinrc and stops it when it is disabled,
// as System Settings' KWin Scripts page does; `make dev`, and `load` and
// `unload` on a desktop, (re)load it over D-Bus without a logout, and keep
// it loaded when KWin reconfigures (KWIN-NOTES.md 158).
// controller.itest.ts checks what it does once loaded.

import { mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { KWinSession, LOGGING_RULES, Probe, REPO_ROOT } from "../harness/index.js";
import { APPLET_ARCHIVE, PACKAGE_ARCHIVE, installPackage, withPackageLock, messagesFromPackage as fromPackage, run, scripting as call, STARTED, STOPPED, until as waitUntil } from "../harness/package.js";
import { describeWithKWin } from "../harness/require-kwin.js";

describeWithKWin("the installable KWin script", () => {
    // Installed packages are listed once when KWin starts (KWIN-NOTES.md 61),
    // so the package goes on XDG_DATA_DIRS first, as a distro package would.
    const data = path.join(REPO_ROOT, "test-artifacts/.build/package-data");
    let session: KWinSession;
    let mainQml: string;
    const log: string[] = [];
    /** Logged (with KWin's core debug messages on) each time KWin reconfigures, which runs Scripting.start(). */
    const RECONFIGURED = "Workspace::slotReconfigure()";
    const reconfigures = (): number => session.lines.filter((l) => l.endsWith(RECONFIGURED)).length;
    /** Asks KWin to reconfigure, as any settings page's Apply does, and waits until it has. */
    async function reconfigure(): Promise<void> {
        const n = reconfigures();
        await session.bus.call("org.kde.KWin", "/KWin", "org.kde.KWin.reconfigure");
        await until("KWin to reconfigure", () => reconfigures() === n + 1);
    }

    const until = (what: string, done: () => boolean): Promise<void> => waitUntil(session, what, done);
    const count = (marker: string): number => log.filter((l) => l.endsWith(marker)).length;
    const messagesFromPackage = (): string[] => fromPackage(session);
    const scripting = (method: string, ...args: string[]): Promise<unknown> => call(session, method, ...args);
    /** Sets [Plugins] tessellateEnabled in the session's kwinrc. */
    const writeEnabled = (enabled: boolean): Promise<string> =>
        run("kwriteconfig6", ["--file", "kwinrc", "--group", "Plugins", "--key", "tessellateEnabled", String(enabled)],
            { XDG_CONFIG_HOME: session.dirs.config });
    const readEnabled = (): Promise<string> =>
        run("kreadconfig6", ["--file", "kwinrc", "--group", "Plugins", "--key", "tessellateEnabled"], { XDG_CONFIG_HOME: session.dirs.config });
    /** Also asks KWin to reread it, as the KWin Scripts settings page does. */
    async function setEnabled(enabled: boolean): Promise<void> {
        await writeEnabled(enabled);
        await scripting("start");
    }
    /** tools/kwinscript.py as on a desktop: no session file, the session's bus and folders from the environment. */
    const hostTool = (command: "load" | "unload", env: Record<string, string> = {}, args: string[] = []): Promise<string> =>
        run("python3", ["tools/kwinscript.py", command, ...args], { ...session.clientEnv, ...env });

    beforeAll(async () => {
        rmSync(data, { recursive: true, force: true });
        mainQml = await installPackage(data);
        session = await KWinSession.start({
            name: "package",
            extraEnv: {
                XDG_DATA_DIRS: `${data}:${process.env.XDG_DATA_DIRS ?? "/usr/local/share:/usr/share"}`,
                QT_LOGGING_RULES: `${LOGGING_RULES};kwin_core.debug=true`,
            },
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

    it("is unloaded when KWin reconfigures while its installed copy is disabled, though it was loaded over D-Bus", async () => {
        await session.loadScript(mainQml, "tessellate");
        await until(STARTED, () => count(STARTED) === 2);
        await reconfigure();
        await until(STOPPED, () => count(STOPPED) === 2);
        // The first time: the session's kwinrc has the [Xwayland] Scale KWin writes as it starts.
        expect(reconfigures()).toBe(1);
    });

    it("KWin reconfigures by itself just after it starts on a kwinrc without [Xwayland] Scale", async () => {
        const first = await KWinSession.start({ name: "package-first-start", firstStart: true, extraEnv: { QT_LOGGING_RULES: `${LOGGING_RULES};kwin_core.debug=true` } });
        try {
            await waitUntil(first, "KWin to reconfigure", () => first.lines.some((l) => l.endsWith(RECONFIGURED)));
            expect(readFileSync(path.join(first.dirs.config, "kwinrc"), "utf8")).toMatch(/^\[Xwayland\]\nScale=1$/m);
        } finally {
            await first.stop();
        }
    });

    it("`make dev` loads a fresh copy over D-Bus each time, replacing the previous one", async () => {
        const dir = mkdtempSync(path.join(session.dirs.root, "dev-"));
        const sessionFile = path.join(dir, "session.json");
        writeFileSync(sessionFile, JSON.stringify({ env: session.clientEnv, log: path.join(session.artifactsDir, "kwin.log") }));
        for (const n of [3, 4]) {
            await run("python3", ["tools/kwinscript.py", "dev", "--session", sessionFile]);
            await until(`start ${n}`, () => count(STARTED) === n);
        }
        // The second load replaced the first.
        expect(count(STOPPED)).toBe(3);
        expect(await scripting("isScriptLoaded", "tessellate")).toBe(true);
        await hostTool("unload");
        await until(STOPPED, () => count(STOPPED) === 4);
        expect(messagesFromPackage()).toEqual([]);
    });

    it("`load` on a desktop loads the built package in place of the running one, picking up each new build", async () => {
        const bundle = path.join(REPO_ROOT, "build/tessellate/contents/code/main.mjs");
        await setEnabled(true);
        await until("the installed copy to start", () => count(STARTED) === 5);
        // Other test files read build/tessellate/: edit it only under the package lock, which `load` then doesn't take.
        await withPackageLock(async () => {
            const original = readFileSync(bundle, "utf8");
            expect(original).toContain(`"${STARTED}"`);
            try {
                for (const build of [1, 2]) {
                    writeFileSync(bundle, original.replace(`"${STARTED}"`, `"${STARTED} (build ${build})"`));
                    expect(await hostTool("load", { TESSELLATE_PACKAGE_LOCK: "" })).toContain("Loaded Tessellate");
                    await until(`build ${build} to start`, () => log.some((l) => l.endsWith(`${STARTED} (build ${build})`)));
                }
            } finally {
                writeFileSync(bundle, original);
            }
        });
        // The first load stopped the installed copy, the second the first.
        expect(count(STOPPED)).toBe(6);
        // Not setEnabled: KWin would unload a disabled script, whichever copy runs.
        await writeEnabled(false);
        expect(await scripting("isScriptLoaded", "tessellate")).toBe(true);
        expect(messagesFromPackage()).toEqual([]);
    });

    it("`unload` unloads it and removes the copies, and warns if the installed copy will load at login", async () => {
        await writeEnabled(true);
        expect(await hostTool("unload")).toContain("loads it again at the next login");
        await until(STOPPED, () => count(STOPPED) === 7);
        expect(await scripting("isScriptLoaded", "tessellate")).toBe(false);
        expect(readdirSync(session.dirs.runtime).filter((name) => name.startsWith("tessellate-dev-"))).toEqual([]);

        await writeEnabled(false);
        expect(await hostTool("unload")).not.toContain("next login");
        expect(messagesFromPackage()).toEqual([]);
    });

    it("`load` enables a disabled installed copy while its copy runs, so KWin's reconfigure keeps it, and `unload` disables it again", async () => {
        // Unset, as a distro package leaves it: disabled by default.
        await run("kwriteconfig6", ["--file", "kwinrc", "--group", "Plugins", "--key", "tessellateEnabled", "--delete"], { XDG_CONFIG_HOME: session.dirs.config });
        expect(await hostTool("load")).toContain("The installed Tessellate was disabled");
        await until(STARTED, () => count(STARTED) === 6);
        expect((await readEnabled()).trim()).toBe("true");
        await reconfigure();
        // KWin deletes a script it unloads when its event loop next runs, before the probe has started.
        await Probe.load(session);
        expect(count(STOPPED)).toBe(7);
        expect(await scripting("isScriptLoaded", "tessellate")).toBe(true);
        expect(await hostTool("unload")).not.toContain("next login");
        await until(STOPPED, () => count(STOPPED) === 8);
        expect((await readEnabled()).trim()).toBe("");
        expect(readFileSync(path.join(session.dirs.config, "kwinrc"), "utf8")).not.toContain("tessellateEnabled");
    });

    it("`load` starts its copy when KWin gives it the number of a script still running", async () => {
        // Tessellate, loaded before the probe, is unloaded: KWin numbers the next script as the probe (KWIN-NOTES.md 159).
        const objects = async (): Promise<string[]> =>
            [...((await session.bus.introspect("org.kde.KWin", "/Scripting")) ?? "").matchAll(/<node name="(Script\d+)"/g)].map((m) => m[1]!);
        expect(await scripting("isScriptLoaded", "tessellate")).toBe(false);
        expect(await scripting("isScriptLoaded", Probe.pluginName)).toBe(true);
        const probeObject = await objects();
        expect(probeObject).toHaveLength(1);
        // The second load unloads the first copy, and takes the probe's number again.
        for (const n of [7, 8]) {
            await hostTool("load");
            await until(`start ${n}`, () => count(STARTED) === n);
            // Two scripts, one object: Tessellate's took the probe's number.
            expect(await objects()).toEqual(probeObject);
        }
        expect(count(STOPPED)).toBe(9);
        await hostTool("unload");
        expect(messagesFromPackage()).toEqual([]);
    });

    it("`load` checks in the journal that Tessellate started, and that KWin didn't unload it after", async () => {
        // A journal of KWin's output: test/fixtures/journalctl.py, as `journalctl` on PATH.
        const bin = mkdtempSync(path.join(session.dirs.root, "bin-"));
        symlinkSync(path.join(REPO_ROOT, "test/fixtures/journalctl.py"), path.join(bin, "journalctl"));
        const journal = (append: string): Record<string, string> => ({
            PATH: `${bin}:${session.clientEnv.PATH}`,
            TESSELLATE_JOURNAL: path.join(session.artifactsDir, "kwin.log"),
            TESSELLATE_JOURNAL_APPEND: append,
        });
        expect(await hostTool("load", journal(""))).toContain("; it started.");
        await expect(hostTool("load", journal(STOPPED))).rejects.toThrow("KWin has unloaded Tessellate since it loaded it");
        await hostTool("unload");
        expect(messagesFromPackage()).toEqual([]);
    });

    it("`load --upgrade` upgrades the script and applet installed in the data home, and only those", async () => {
        const home = mkdtempSync(path.join(session.dirs.root, "data-"));
        const env = { XDG_DATA_HOME: home };
        const script = path.join(home, "kwin/scripts/tessellate");
        const applet = path.join(home, "plasma/plasmoids/org.tessellate.toggle");
        const versionOf = (folder: string): unknown => JSON.parse(readFileSync(path.join(folder, "metadata.json"), "utf8")).KPlugin.Version;
        const built = versionOf(path.join(REPO_ROOT, "build/tessellate"));

        // Nothing installed: it says how to install each, installs nothing, and loads the build.
        const none = await hostTool("load", env, ["--upgrade"]);
        expect(none).toContain("tessellate is not installed");
        expect(none).toContain("org.tessellate.toggle is not installed");
        expect(none).toContain("Loaded Tessellate");
        expect(readdirSync(home)).toEqual([]);

        // An older script installed, and no applet: the script is upgraded to the build, the applet left out.
        await withPackageLock(() => run("kpackagetool6", ["--type=KWin/Script", "--install", PACKAGE_ARCHIVE], { ...env, TESSELLATE_PACKAGE_LOCK: "" }));
        const metadata = path.join(script, "metadata.json");
        writeFileSync(metadata, readFileSync(metadata, "utf8").replace(`"Version": "${built}"`, `"Version": "0.0.1"`));
        expect(versionOf(script)).toBe("0.0.1");
        const upgraded = await hostTool("load", env, ["--upgrade"]);
        expect(upgraded).toContain("Upgraded the installed tessellate");
        expect(upgraded).toContain("org.tessellate.toggle is not installed");
        expect(upgraded).toContain("Loaded Tessellate");
        expect(versionOf(script)).toBe(built);
        expect(readdirSync(home).sort()).toEqual(["kwin"]);

        // Both installed: both are upgraded.
        await withPackageLock(() => run("kpackagetool6", ["--type=Plasma/Applet", "--install", APPLET_ARCHIVE], { ...env, TESSELLATE_PACKAGE_LOCK: "" }));
        const both = await hostTool("load", env, ["--upgrade"]);
        expect(both).toContain("Upgraded the installed tessellate");
        expect(both).toContain("Upgraded the installed org.tessellate.toggle");
        expect(versionOf(applet)).toBe(built);

        // Without --upgrade, nothing installed changes.
        writeFileSync(metadata, readFileSync(metadata, "utf8").replace(`"Version": "${built}"`, `"Version": "0.0.1"`));
        expect(await hostTool("load", env)).not.toContain("Upgraded");
        expect(versionOf(script)).toBe("0.0.1");

        await hostTool("unload", env);
        rmSync(home, { recursive: true, force: true });
        expect(messagesFromPackage()).toEqual([]);
    });
});

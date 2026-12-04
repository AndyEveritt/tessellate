// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Spike S9: can a declarative KWin script keep state across logouts by
// itself, with QtCore's Settings writing an INI file, instead of a companion
// D-Bus service (PLAN.md, Settings, panel toggle and saved state)?
// Each test records one behaviour (KWIN-NOTES.md 136, 148-151). QML runs in
// KWin's own engine through the probe's evalQml; a writer KWin is killed in
// the middle of is one evalQml that loops, never answered. Other processes
// are the Qt `qml` runtime with `-a core`, as an applet's QML would read the
// file. KWinSession.restart stands for a logout and login, or with `crash`
// for a KWin crash.

import { existsSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { KWinSession, Probe, resolveQmlRuntime } from "../harness/index.js";
import { describeWithKWin } from "../harness/require-kwin.js";

/** Runs body (a JavaScript function body) in KWin's QML engine; `parent` is an Item to create objects under. Returns its JSON. */
function snippet(body: string): string {
    return `import QtQuick\nimport QtCore\nItem { id: spike; property var value: JSON.stringify((function (parent) { ${body} })(spike)) }`;
}

/** A Settings on file (a file URL or path, as JS source), made under parent. */
const settings = (file: string) => `Qt.createQmlObject('import QtCore; Settings { location: "' + ${file} + '" }', parent)`;

const STATE_DIR = `StandardPaths.writableLocation(StandardPaths.GenericStateLocation) + "/tessellate-s9"`;

/** A value of n's own: a long string whose length and checksum say whether it is whole. */
const payload = (n: number) => JSON.stringify({ n, pad: "x".repeat(20_000 + (n % 7)), check: n * 7 });

describeWithKWin("spike S9: a script's state in an INI file (QtCore Settings)", () => {
    let session: KWinSession;
    let probe: Probe;
    let stateDir = "";

    const evalJs = async (body: string): Promise<unknown> => JSON.parse(String(await probe.invoke("evalQml", { qml: snippet(body) }))) as unknown;
    const write = (file: string, key: string, value: string) =>
        evalJs(`const s = ${settings(file)}; s.setValue(${JSON.stringify(key)}, ${JSON.stringify(value)}); s.sync(); s.destroy(); return true;`);
    const read = (file: string, key: string) =>
        evalJs(`const s = ${settings(file)}; s.sync(); const v = s.value(${JSON.stringify(key)}, null); s.destroy(); return v === null || v === undefined ? null : typeof v === "string" ? v : { notString: String(v) };`);
    const file = (name: string) => `${JSON.stringify(pathToFileURL(path.join(stateDir, name)).href)}`;

    /** Whether the crash file's value is whole: its n, or a description of what is wrong. */
    const crashValue = () => evalJs(`const s = ${settings(file("crash.ini"))}; s.sync(); const v = s.value("state", null); s.destroy();
        if (typeof v !== "string") return "not a string: " + String(v);
        try { const p = JSON.parse(v); return p.check === p.n * 7 && p.pad.length === 20000 + (p.n % 7) ? p.n : "torn: n " + p.n; } catch (e) { return "not JSON, length " + v.length; }`);

    const waitUntil = async (what: () => boolean, ms: number) => {
        const deadline = Date.now() + ms;
        while (!what() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
    };

    /** Starts the qml runtime on a QML file of its own; resolves its stderr lines as they come to onLine. */
    const client = (name: string, qml: string, onLine: (line: string) => void) => {
        const qmlFile = path.join(session.dirs.root, `${name}.qml`);
        writeFileSync(qmlFile, qml);
        const child = session.spawnClient(resolveQmlRuntime(), ["-a", "core", qmlFile]);
        if (child.stderr) createInterface({ input: child.stderr }).on("line", onLine);
        return child;
    };

    beforeAll(async () => {
        session = await KWinSession.start({ name: "spike-s9", outputs: 1 });
        probe = await Probe.load(session);
        stateDir = path.join(session.dirs.state, "tessellate-s9");
    });

    afterAll(async () => {
        await session?.stop();
    });

    it("a script resolves $XDG_STATE_HOME with StandardPaths.GenericStateLocation", async () => {
        const url = await evalJs("return String(StandardPaths.writableLocation(StandardPaths.GenericStateLocation));");
        expect(url).toBe(pathToFileURL(session.dirs.state).href);
        const data = await evalJs("return String(StandardPaths.writableLocation(StandardPaths.GenericDataLocation));");
        expect(data).toBe(pathToFileURL(session.dirs.data).href);
    });

    it("Settings writes an INI file in a folder it makes, replacing the file whole (a new inode) and leaving nothing beside it", async () => {
        const value = JSON.stringify({ version: 1, text: 'quotes " , commas; = and ünïcode', list: [1, 2] });
        await write(`${STATE_DIR} + "/state.ini"`, "state", value);
        const ini = path.join(stateDir, "state.ini");
        const first = statSync(ini).ino;
        expect(readFileSync(ini, "utf8")).toMatch(/^\[General\]\nstate=/);
        expect(await read(file("state.ini"), "state")).toBe(value);
        await write(file("state.ini"), "state", `${value} `);
        expect(statSync(ini).ino).not.toBe(first);
        // QSaveFile's temporary file and QLockFile's lock are gone.
        expect(readdirSync(stateDir)).toEqual(["state.ini"]);
    });

    it("the file outlives the script: unloaded and loaded again, it reads what it wrote", async () => {
        const value = payload(1).slice(0, 200);
        await write(file("reload.ini"), "state", value);
        await session.unloadScript(Probe.pluginName);
        await new Promise((r) => setTimeout(r, 200));
        probe = await Probe.load(session);
        expect(await read(file("reload.ini"), "state")).toBe(value);
    });

    it("the file outlives KWin: after a restart (as a logout and login) the script reads it", async () => {
        const value = payload(2).slice(0, 200);
        await write(file("restart.ini"), "state", value);
        await session.restart();
        probe = await Probe.load(session);
        expect(await read(file("restart.ini"), "state")).toBe(value);
    });

    it("a KWin killed while writing in a loop leaves a whole file, old or new, never half of one; the next write takes over its lock, unless it was left empty", async () => {
        // One evalQml that writes for up to 30 s, blocking KWin's thread meanwhile, as a write in
        // progress whenever KWin is killed (well before it ends, below).
        const loop = `const s = ${settings(file("crash.ini"))}; const end = Date.now() + 30000;
            for (let n = 1; Date.now() < end; n++) { s.setValue("state", JSON.stringify({ n: n, pad: "x".repeat(20000 + (n % 7)), check: n * 7 })); s.sync(); }
            s.destroy(); return true;`;
        const ini = path.join(stateDir, "crash.ini");
        const lock = `${ini}.lock`;
        const seen: number[] = [];
        const locks: string[] = [];
        const writes: string[] = [];
        for (let round = 0; round < 3; round++) {
            // Never answered: KWin is killed first.
            evalJs(loop).catch(() => {});
            // Let it write for a while: the file changes under us, each write a new file. Counted by
            // inode and change time, as a filesystem may give a new file the inode of one just
            // removed (ext4, on CI). On a loaded machine the loop can start late and write slowly, so
            // it waits up to 15 s, and needs only that the loop writes.
            const start = Date.now();
            const files = new Set<string>();
            while (files.size < 10 + round * 7 && Date.now() - start < 15_000) {
                try {
                    const { ino, ctimeNs } = statSync(ini, { bigint: true });
                    files.add(`${ino}:${ctimeNs}`);
                } catch { /* not there yet */ }
                await new Promise((r) => setTimeout(r, 2));
            }
            writes.push(`${files.size} in ${Date.now() - start} ms`);
            expect(files.size).toBeGreaterThan(2);
            await session.restart({ crash: true });
            probe = await Probe.load(session);
            const n = await crashValue();
            expect(typeof n).toBe("number");
            seen.push(n as number);
            // Killed while it made its lock, KWin leaves it empty, which would block the next write
            // for 30 s (KWIN-NOTES.md 148; seen under load): recorded, and removed here.
            if (existsSync(lock)) {
                const empty = statSync(lock).size === 0;
                locks.push(empty ? "empty" : "whole");
                if (empty) rmSync(lock);
            }
            // A write after the crash works: QLockFile takes over a lock whose process is gone.
            await write(file("crash.ini"), "after", String(round));
            expect(await read(file("crash.ini"), "after")).toBe(String(round));
        }
        // Leftovers of the crash: at most QSaveFile temporaries (crash.ini.XXXXXX); the lock is gone after the next write.
        const left = readdirSync(stateDir).filter((n) => n.startsWith("crash.ini") && n !== "crash.ini");
        expect(left.filter((n) => n.endsWith(".lock"))).toEqual([]);
        console.info(`S9 crash rounds: files seen before the kill ${writes.join(", ")}; values ${seen.join(", ")}; locks left by the crash: ${locks.join(", ") || "none"}; files left beside crash.ini: ${left.join(", ") || "none"}`);
    }, 120_000);

    it("a half-written file (as an editor or a full disk can leave) reads as a cut-off value or nothing: the reader must check it", async () => {
        const whole = `[General]\nstate=${JSON.stringify(JSON.stringify({ version: 1, workspaces: [] }))}\n`;
        writeFileSync(path.join(stateDir, "cut.ini"), whole.slice(0, whole.length - 12));
        const cut = await read(file("cut.ini"), "state");
        writeFileSync(path.join(stateDir, "junk.ini"), "\u0000\u0001garbage\n=[\n");
        const junk = await read(file("junk.ini"), "state");
        // Unquoted commas make a list (QSettings' INI format), not a string.
        writeFileSync(path.join(stateDir, "list.ini"), "[General]\nstate=a, b\n");
        const list = await read(file("list.ini"), "state");
        console.info(`S9 damaged files read as: cut ${JSON.stringify(cut)}, junk ${JSON.stringify(junk)}, list ${JSON.stringify(list)}`);
        expect(() => JSON.parse(String(cut))).toThrow();
        expect(junk).toBeNull();
        expect(list).toEqual({ notString: "a,b" });
    });

    it("two processes writing one file each keep the other's keys (sync() merges under the lock), and a write waits, KWin's thread with it, while another live process holds the lock", async () => {
        await write(file("shared.ini"), "kwin", "1");
        let done = false;
        client("s9-other", [
            "import QtQuick", "import QtCore",
            "QtObject {",
            `    property Settings s: Settings { location: ${file("shared.ini")} }`,
            '    Component.onCompleted: { s.setValue("other", "1"); s.setValue("both", "other"); s.sync(); console.log("other done"); Qt.quit(); }',
            "}",
        ].join("\n"), (line) => {
            if (line.includes("other done")) done = true;
        });
        await waitUntil(() => done, 10_000);
        await write(file("shared.ini"), "kwin", "2");
        expect([await read(file("shared.ini"), "kwin"), await read(file("shared.ini"), "other"), await read(file("shared.ini"), "both")]).toEqual(["2", "1", "other"]);
        // A lock naming a process that runs (this one, by its name): KWin's write waits until it goes.
        const lock = path.join(stateDir, "shared.ini.lock");
        writeFileSync(lock, `${process.pid}\n${path.basename(process.execPath)}\n${hostname()}\n00000000-0000-0000-0000-000000000000\n`);
        setTimeout(() => rmSync(lock, { force: true }), 1_500);
        const t0 = Date.now();
        await write(file("shared.ini"), "kwin", "3");
        const waited = Date.now() - t0;
        console.info(`S9 a write behind a live process's lock waited ${waited} ms`);
        expect(waited).toBeGreaterThan(1_400);
        expect(await read(file("shared.ini"), "kwin")).toBe("3");
    });

    it("reads never take the lock; a write waits for a lock it can't read (empty, as a crash or power loss while locking leaves it) until the lock is 30 s old, and takes over one naming a dead process at once", async () => {
        const lock = path.join(stateDir, "locked.ini.lock");
        await write(file("locked.ini"), "state", "before");
        const timed = async (f: () => Promise<unknown>) => {
            const t0 = Date.now();
            await f();
            return Date.now() - t0;
        };
        writeFileSync(lock, "");
        expect(await timed(() => read(file("locked.ini"), "state"))).toBeLessThan(1_000);
        // 26 s old: the write waits about 4 s more, KWin's thread blocked meanwhile.
        const old = (Date.now() - 26_000) / 1000;
        utimesSync(lock, old, old);
        const waited = await timed(() => write(file("locked.ini"), "state", "after empty lock"));
        expect(waited).toBeGreaterThan(2_500);
        expect(waited).toBeLessThan(12_000);
        expect(existsSync(lock)).toBe(false);
        writeFileSync(lock, `999999\nkwin_wayland\n${hostname()}\n00000000-0000-0000-0000-000000000000\n`);
        expect(await timed(() => write(file("locked.ini"), "state", "after dead lock"))).toBeLessThan(1_000);
        expect(await read(file("locked.ini"), "state")).toBe("after dead lock");
        console.info(`S9 a write behind an empty lock 26 s old waited ${waited} ms`);
    }, 25_000);

    it("another process sees each write: by polling Settings.sync() (a stat), or a FolderListModel's watch of the folder", async () => {
        const polled: string[] = [];
        const watched: string[] = [];
        const watcher = client("s9-watcher", [
            "import QtQuick", "import QtCore", "import Qt.labs.folderlistmodel",
            "QtObject {",
            '    property string last: ""',
            `    property Settings s: Settings { location: ${file("watched.ini")} }`,
            "    property Timer t: Timer { interval: 100; repeat: true; running: true",
            '        onTriggered: { s.sync(); const v = String(s.value("state", "")); if (v !== last) { last = v; console.log("poll " + v); } } }',
            `    property FolderListModel f: FolderListModel { folder: ${JSON.stringify(pathToFileURL(stateDir).href)}; nameFilters: ["watched.ini"]; showDirs: false`,
            '        onDataChanged: console.log("watch changed " + count)',
            '        onRowsInserted: console.log("watch inserted " + count)',
            '        onRowsRemoved: console.log("watch removed " + count)',
            '        onStatusChanged: console.log("watch status " + status) }',
            "}",
        ].join("\n"), (line) => {
            const m = /qml: (poll|watch) (.*)$/.exec(line);
            if (m?.[1] === "poll") polled.push(m[2]!);
            else if (m?.[1] === "watch") watched.push(m[2]!);
        });
        const until = async (what: () => boolean) => {
            const deadline = Date.now() + 5_000;
            while (!what() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
        };
        await until(() => watched.some((w) => w.startsWith("status 2")));
        for (const v of ["one", "two", "thr"]) {
            const before = watched.length;
            await write(file("watched.ini"), "state", v);
            await until(() => polled.includes(v) && watched.length > before);
        }
        console.info(`S9 watcher saw: polled ${JSON.stringify(polled)}, watched ${JSON.stringify(watched)}`);
        expect(polled).toEqual(["one", "two", "thr"]);
        watcher.kill();
    });

    it("a write (setValue and sync of a 20 kB value) takes a few ms on KWin's thread, tens with the disk busy", async () => {
        const ms = await evalJs(`const s = ${settings(file("timing.ini"))}; const t0 = Date.now();
            for (let i = 0; i < 20; i++) { s.setValue("state", "x".repeat(20000 + i)); s.sync(); }
            const t = (Date.now() - t0) / 20; s.destroy(); return t;`);
        console.info(`S9 one write: ${String(ms)} ms`);
        // 3-6 ms here alone, 80 ms with the whole suite running beside it: a recorded measure, loosely bounded.
        expect(ms).toBeLessThan(1_000);
    });

    it("output names and desktop ids are the same after a KWin restart, as Tessellate keys its state by them; so are activity ids (kactivitymanagerd)", async () => {
        await session.startActivityManager();
        const created = await probe.invoke("createDesktop", { name: "s9 second" });
        let s = await probe.dump();
        await probe.waitFor((st) => st.activities.length > 0 && st.currentActivity !== "", { description: "activities" });
        s = await probe.dump();
        const before = { screens: s.screens.map((o) => o.name), desktops: s.desktops.map((d) => d.id), activities: s.activities, current: s.currentActivity };
        expect(before.desktops).toContain(created);
        // kactivitymanagerd saves its activities in kactivitymanagerdrc; a restart before that makes a new one.
        const rc = path.join(session.dirs.config, "kactivitymanagerdrc");
        const deadline = Date.now() + 10_000;
        const saved = () => { try { return readFileSync(rc, "utf8").includes(before.current); } catch { return false; } };
        while (!saved() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
        console.info(`S9 kactivitymanagerdrc after ${10_000 - (deadline - Date.now())} ms: ${saved() ? "has" : "lacks"} the activity`);
        await session.restart();
        await session.startActivityManager();
        probe = await Probe.load(session);
        await probe.waitFor((st) => st.activities.length > 0 && st.currentActivity !== "", { description: "activities after restart" });
        s = await probe.dump();
        expect({ screens: s.screens.map((o) => o.name), desktops: s.desktops.map((d) => d.id), activities: s.activities, current: s.currentActivity }).toEqual(before);
    });
});

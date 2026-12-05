// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// A headless KWin session for tests: its own D-Bus session bus, its own
// XDG directories (fresh config every time), and `kwin_wayland --virtual`
// with any number of virtual outputs. No GPU, DRM, logind or root needed.

import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { chmodSync, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, type WriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { SessionBus, gvString } from "./dbus.js";
import { componentPath } from "./shortcuts.js";

export const REPO_ROOT = fileURLToPath(new URL("../..", import.meta.url));
/** The session's QT_LOGGING_RULES: scripts' output, which the probe reports through. */
export const LOGGING_RULES = "js.debug=true;qml.debug=true;kwin_scripting.debug=true";

/** One output of SessionOptions.layout, in logical pixels. */
export interface OutputLayout {
    /** Top-left corner in the global logical coordinate space. */
    x: number;
    y: number;
    /** Logical size: the mode is width x height times scale. */
    width: number;
    height: number;
    /** Default 1. */
    scale?: number;
}

export interface SessionOptions {
    /** Number of virtual outputs, laid out side by side. Default 1; ignored with layout. */
    outputs?: number;
    /**
     * Each output's position, size and scale (Virtual-0, Virtual-1, ...), as
     * a real multi-monitor setup has them; replaces outputs, width, height
     * and scale. Written to kwinoutputconfig.json as a saved setup with a
     * custom mode per output (KWIN-NOTES.md 92).
     */
    layout?: OutputLayout[];
    /** Size of each output in logical pixels. Default 1920x1080. */
    width?: number;
    height?: number;
    /** Scale factor of every output. Default 1. */
    scale?: number;
    /** Start rootless Xwayland for X11 client tests. Default false. */
    xwayland?: boolean;
    /**
     * Run KWin's screen locker, which registers Lock Session (Meta+L).
     * Default false: tests never want the screen to lock.
     */
    lockscreen?: boolean;
    /**
     * Give KWin the session's bus as its system bus too, where a stand-in
     * logind (logind.ts, `Logind.start`) can lock, unlock and suspend the
     * session as systemd-logind would. Default false: KWin has no system bus.
     */
    logind?: boolean;
    /** Used for the socket and artifacts folder names. */
    name?: string;
    /** Where kwin.log and screenshots go. Default test-artifacts/<name>. */
    artifactsDir?: string;
    /** Default 30 s. */
    startTimeoutMs?: number;
    /** Sets KWIN_COMPOSE. The virtual backend only supports OpenGL ("O2", "O2ES"). */
    compose?: string;
    /** Extra environment for KWin and clients. */
    extraEnv?: Record<string, string>;
    /**
     * Animation speed (kdeglobals AnimationDurationFactor: 1 is normal, larger is slower). Default 0:
     * no animations. Set, KWin also runs its effects with the software renderer (KWIN-NOTES.md 61).
     */
    animations?: number;
    /** Lines appended to the session's kwinrc, e.g. an effect's settings group. */
    kwinrc?: string[];
    /** Extra arguments for kwin_wayland, such as Qt's `-reverse` (right-to-left layout). */
    extraArgs?: string[];
    /** Appended to the session's kdeglobals: a colour scheme's groups, say, as System Settings writes them. */
    kdeglobals?: string;
    /**
     * Let Tessellate open its key preset's consent dialog on start, as on a
     * first run. Default false: the session's tessellaterc says it was
     * answered (KeyPreset.qml), so no test sees it unless it asks.
     */
    keyPresetDialog?: boolean;
    /**
     * Start KWin as for the first time on this kwinrc: without the
     * `[Xwayland] Scale` it writes, so it writes it and reconfigures itself
     * (Scripting.start() included) just after it starts. Default false:
     * kwinrc has the value KWin would write, as on a desktop it ran on
     * before, and KWin doesn't reconfigure until asked (KWIN-NOTES.md 158).
     */
    firstStart?: boolean;
}

export interface SessionDirs {
    root: string;
    runtime: string;
    home: string;
    config: string;
    data: string;
    cache: string;
    state: string;
}

export function kwinArgs(opts: SessionOptions, socket: string): string[] {
    // With a layout the modes come from kwinoutputconfig.json; these only size the outputs until it is applied.
    const args = [
        "--virtual",
        ...(opts.lockscreen ? [] : ["--no-lockscreen"]),
        "--socket", socket,
        "--output-count", String(opts.layout?.length ?? opts.outputs ?? 1),
        "--width", String(opts.layout ? 1920 : (opts.width ?? 1920)),
        "--height", String(opts.layout ? 1080 : (opts.height ?? 1080)),
        "--scale", String(opts.layout ? 1 : (opts.scale ?? 1)),
    ];
    if (opts.xwayland) args.push("--xwayland");
    return [...args, ...(opts.extraArgs ?? [])];
}

/** A KWin version: major, minor, patch. */
export type KWinVersion = readonly [number, number, number];

let installedKWin: KWinVersion | undefined;

/**
 * The version of the kwin_wayland on PATH: the image's, or an older Plasma's
 * in its root (AGENTS.md, Older Plasma versions). The harness adapts to the
 * few places older KWins differ for it.
 */
export function kwinVersion(): KWinVersion {
    if (!installedKWin) {
        const out = execFileSync("kwin_wayland", ["--version"], { encoding: "utf8" });
        const match = /(\d+)\.(\d+)\.(\d+)/.exec(out);
        if (!match) throw new Error(`kwin_wayland --version printed no version: ${out}`);
        installedKWin = [Number(match[1]), Number(match[2]), Number(match[3])];
    }
    return installedKWin;
}

/** Whether a KWin version is at least major.minor.patch. */
export function kwinAtLeast(version: KWinVersion, major: number, minor: number, patch = 0): boolean {
    const [a, b, c] = version;
    return a !== major ? a > major : b !== minor ? b > minor : c >= patch;
}

/**
 * Whether headless KWin composites with OpenGL, as every real desktop does.
 * From 6.8 it renders in software on the udmabuf device (KWIN-NOTES.md);
 * before, with no GPU or vgem device it falls back to QPainter, where it takes
 * no screenshots (ScreenShotManager::takeScreenShot needs an EglBackend,
 * plugins/screenshot/screenshot.cpp, v6.7.5) and runs no Overview, JavaScript
 * effect or Geometry Change. Tests that need any of that are skipped there
 * (`itWithOpenGL`), and `screenshot` writes nothing; the maintainer chose
 * this over a vgem device (AGENTS.md, Older Plasma versions).
 */
export function rendersWithOpenGL(version: KWinVersion = kwinVersion()): boolean {
    return kwinAtLeast(version, 6, 8);
}

/**
 * Environment shared by KWin and test clients. Built from scratch rather than
 * inherited, so a developer's own desktop session can never leak in.
 */
export function sessionEnv(
    dirs: SessionDirs,
    busAddress: string,
    socket: string,
    opts: SessionOptions,
): Record<string, string> {
    const env: Record<string, string> = {
        PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
        LANG: "C.UTF-8",
        HOME: dirs.home,
        XDG_RUNTIME_DIR: dirs.runtime,
        XDG_CONFIG_HOME: dirs.config,
        XDG_DATA_HOME: dirs.data,
        XDG_CACHE_HOME: dirs.cache,
        XDG_STATE_HOME: dirs.state,
        XDG_DATA_DIRS: process.env.XDG_DATA_DIRS ?? "/usr/local/share:/usr/share",
        XDG_CONFIG_DIRS: process.env.XDG_CONFIG_DIRS ?? "/etc/xdg",
        XDG_SESSION_TYPE: "wayland",
        // No XDG_CURRENT_DESKTOP=KDE or KDE_FULL_SESSION: they make Qt use its
        // built-in KDE theme, which crashes KWin at startup when Plasma's
        // platform theme isn't installed (Qt 6.12.1, in QKdeTheme::createKdeTheme).
        DBUS_SESSION_BUS_ADDRESS: busAddress,
        WAYLAND_DISPLAY: socket,
        // Script output (console.log) must reach stderr in a fixed format,
        // because the probe reports state through it.
        QT_FORCE_STDERR_LOGGING: "1",
        QT_LOGGING_RULES: LOGGING_RULES,
        QT_MESSAGE_PATTERN: "%{category}: %{message}",
    };
    if (process.env.LIBGL_ALWAYS_SOFTWARE) env.LIBGL_ALWAYS_SOFTWARE = process.env.LIBGL_ALWAYS_SOFTWARE;
    if (opts.compose) env.KWIN_COMPOSE = opts.compose;
    if (opts.animations) env.KWIN_EFFECTS_FORCE_ANIMATIONS = "1";
    if (opts.logind) env.DBUS_SYSTEM_BUS_ADDRESS = busAddress;
    return { ...env, ...opts.extraEnv };
}

let sessionCounter = 0;

type LineListener = (line: string) => void;

export class KWinSession {
    readonly socket: string;
    readonly bus: SessionBus;
    /** Environment for Wayland clients started against this session. */
    readonly clientEnv: Record<string, string>;
    readonly lines: string[] = [];

    private readonly listeners = new Set<LineListener>();
    private readonly children = new Set<ChildProcess>();
    private stopped = false;

    private constructor(
        readonly opts: SessionOptions,
        readonly dirs: SessionDirs,
        readonly artifactsDir: string,
        private readonly dbusDaemon: ChildProcess,
        private kwin: ChildProcess,
        private readonly log: WriteStream,
        socket: string,
        bus: SessionBus,
        private readonly env: Record<string, string>,
    ) {
        this.socket = socket;
        this.bus = bus;
        this.clientEnv = { ...env, QT_QPA_PLATFORM: "wayland" };
    }

    static async start(opts: SessionOptions = {}): Promise<KWinSession> {
        const name = sanitize(opts.name ?? `session-${process.pid}-${++sessionCounter}`);
        const artifactsDir = opts.artifactsDir ?? path.join(REPO_ROOT, "test-artifacts", name);
        mkdirSync(artifactsDir, { recursive: true });

        const dirs = await makeDirs();
        writeTestConfig(dirs, opts);

        const log = createWriteStream(path.join(artifactsDir, "kwin.log"));
        const socket = `tessellate-${name}`.slice(0, 60);

        const dbusDaemon = spawn("dbus-daemon", ["--session", "--nofork", "--nopidfile", "--print-address=1"], {
            env: { PATH: process.env.PATH ?? "/usr/bin:/bin", XDG_RUNTIME_DIR: dirs.runtime, HOME: dirs.home },
            stdio: ["ignore", "pipe", "pipe"],
        });
        dbusDaemon.on("error", () => { /* reported by firstLine */ });
        // Until the session exists, its stop() can't clean up; do it here.
        // spawn() itself can throw (e.g. EPERM), not only emit "error".
        let busAddress: string;
        let env: Record<string, string>;
        let kwin: ChildProcess;
        try {
            busAddress = await firstLine(dbusDaemon, 10_000, "dbus-daemon address");
            env = sessionEnv(dirs, busAddress, socket, opts);
            // KWin sets its own QPA platform; clients get QT_QPA_PLATFORM=wayland.
            kwin = spawn("kwin_wayland", kwinArgs(opts, socket), { env, stdio: ["ignore", "pipe", "pipe"] });
        } catch (err) {
            await terminate(dbusDaemon, 2_000);
            await new Promise<void>((resolve) => log.end(resolve));
            await rm(dirs.root, { recursive: true, force: true });
            throw err;
        }
        const bus = new SessionBus(busAddress);
        kwin.on("error", () => { /* reported by waitUntilReady */ });

        const session = new KWinSession(opts, dirs, artifactsDir, dbusDaemon, kwin, log, socket, bus, env);
        session.pipe(kwin);
        log.write(`# kwin_wayland ${kwinArgs(opts, socket).join(" ")}\n`);

        try {
            await session.waitUntilReady(opts.startTimeoutMs ?? 30_000, opts.firstStart ? null : xwaylandScale(opts));
            await session.switchToLayoutModes();
        } catch (err) {
            await session.stop();
            throw err;
        }
        return session;
    }

    /**
     * KWin 6.6 applies a saved mode only if the output has it already, and
     * the virtual backend adds the custom modes in that same configuration
     * (setupToConfig in outputconfigurationstore.cpp, virtual_output.cpp,
     * v6.6.5), so a session starts with every output 1920x1080. The modes
     * are there afterwards: kscreen-doctor switches to them, as the user
     * would in System Settings, and puts the outputs where the layout says.
     */
    private async switchToLayoutModes(): Promise<void> {
        const args = layoutModeArgs(this.opts);
        if (args.length === 0) return;
        const child = this.spawnClient("kscreen-doctor", args);
        const code = await new Promise<number | null>((resolve) => child.once("exit", resolve));
        if (code !== 0) throw new Error(`kscreen-doctor ${args.join(" ")} exited with ${code}\n${this.tail(20)}`);
    }

    /** Subscribe to KWin's output, line by line (includes script console.log). */
    onLine(listener: LineListener): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    /**
     * Load a declarative (QML) KWin script and start it. Returns its id.
     * Throws if KWin gave it the number of a script still running, which
     * `run` would reach instead (KWIN-NOTES.md 159). tools/kwinscript.py
     * then runs Scripting.start(), which tests can't: it would unload a
     * Tessellate loaded from a disabled package on XDG_DATA_DIRS.
     */
    async loadScript(mainQml: string, pluginName: string): Promise<number> {
        const before = (await this.bus.introspect("org.kde.KWin", "/Scripting")) ?? "";
        const [id] = await this.bus.call(
            "org.kde.KWin", "/Scripting", "org.kde.kwin.Scripting.loadDeclarativeScript",
            [gvString(mainQml), gvString(pluginName)],
        );
        if (typeof id !== "number" || id < 0) {
            throw new Error(`KWin refused to load ${mainQml} (id ${String(id)})\n${this.tail()}`);
        }
        if (before.includes(`<node name="Script${id}"`)) {
            throw new Error(`KWin numbered ${mainQml} ${id}, as a script still running: unload the scripts loaded after one a test unloads (KWIN-NOTES.md 159)`);
        }
        await this.bus.call("org.kde.KWin", `/Scripting/Script${id}`, "org.kde.kwin.Script.run");
        return id;
    }

    async unloadScript(pluginName: string): Promise<boolean> {
        const [ok] = await this.bus.call("org.kde.KWin", "/Scripting", "org.kde.kwin.Scripting.unloadScript", [gvString(pluginName)]);
        return ok === true;
    }

    /**
     * Trigger a global shortcut by its action name, exactly as a key press
     * would. Script shortcuts live in KWin's "kwin" component.
     */
    async invokeShortcut(actionName: string, component = "kwin"): Promise<void> {
        await this.bus.call(
            "org.kde.kglobalaccel", componentPath(component),
            "org.kde.kglobalaccel.Component.invokeShortcut", [gvString(actionName)],
        );
    }

    /**
     * Start a client process against this session; it is killed on stop().
     * Its output goes to kwin.log, the lines `log` keeps (default: all);
     * `stdin: true` gives it a stdin pipe.
     */
    spawnClient(
        command: string, args: string[], extraEnv: Record<string, string> = {},
        opts: { stdin?: boolean; log?: (line: string) => boolean } = {},
    ): ChildProcess {
        const child = spawn(command, args, {
            env: { ...this.clientEnv, ...extraEnv },
            stdio: [opts.stdin ? "pipe" : "ignore", "pipe", "pipe"],
        });
        this.children.add(child);
        child.once("exit", () => this.children.delete(child));
        child.on("error", (err) => {
            this.children.delete(child);
            this.writeLog(`[${path.basename(command)}] failed to start: ${err.message}\n`);
        });
        const prefix = `[${path.basename(command)} ${child.pid}] `;
        for (const stream of [child.stdout, child.stderr]) {
            if (stream) createInterface({ input: stream }).on("line", (l) => {
                if (!opts.log || opts.log(l)) this.writeLog(prefix + l + "\n");
            });
        }
        return child;
    }

    /**
     * Start kactivitymanagerd, which KWin needs for more than the one
     * built-in activity. Plasma starts it explicitly; D-Bus activation would
     * run it without the session's environment, and it aborts.
     */
    async startActivityManager(timeoutMs = 10_000): Promise<void> {
        this.spawnClient("/usr/lib/kactivitymanagerd", []);
        const deadline = Date.now() + timeoutMs;
        while (!(await this.bus.nameHasOwner("org.kde.ActivityManager"))) {
            if (Date.now() > deadline) throw new Error(`kactivitymanagerd did not start (is it installed?)\n${this.tail()}`);
            await sleep(100);
        }
    }

    /**
     * Stops KWin and starts it again on the same bus, with the same config,
     * data and state folders, as a logout and login (or, with `crash`, a
     * KWin crash: SIGKILL, so nothing is saved on the way out) would leave
     * them. Clients lose their connection and go; scripts, the probe
     * included, must be loaded again.
     */
    async restart(opts: { crash?: boolean } = {}): Promise<void> {
        if (opts.crash) this.kwin.kill("SIGKILL");
        await terminate(this.kwin, 5_000);
        await Promise.all([...this.children].map((child) => terminate(child, 2_000)));
        // KWin's name goes with its connection; wait until the bus has seen it go.
        const deadline = Date.now() + 5_000;
        while (await this.bus.nameHasOwner("org.kde.KWin")) {
            if (Date.now() > deadline) throw new Error("KWin's name stayed on the bus after it exited");
            await sleep(50);
        }
        const scale = this.opts.firstStart ? null : writtenXwaylandScale(this.dirs);
        this.writeLog(`# restart${opts.crash ? " (crash)" : ""}: kwin_wayland ${kwinArgs(this.opts, this.socket).join(" ")}\n`);
        this.kwin = spawn("kwin_wayland", kwinArgs(this.opts, this.socket), { env: this.env, stdio: ["ignore", "pipe", "pipe"] });
        this.kwin.on("error", () => { /* reported by waitUntilReady */ });
        this.pipe(this.kwin);
        await this.waitUntilReady(this.opts.startTimeoutMs ?? 30_000, scale);
        await this.switchToLayoutModes();
    }

    /**
     * The X11 display (`:N`) KWin listens on for X11 clients, with
     * `xwayland`. KWin makes two X11 sockets as it starts, each with a lock
     * file `/tmp/.X<N>-lock` holding its pid: the display it gives clients
     * first, then the one for its own startup scripts, each at the lowest
     * free number (xwaylandlauncher.cpp `enable`), so its display is the
     * lower of the two. Xwayland itself starts when the first client connects.
     */
    x11Display(): string {
        if (!this.opts.xwayland) throw new Error("x11Display: the session wasn't started with xwayland");
        const pid = String(this.kwin.pid);
        const displays = readdirSync("/tmp")
            .map((f) => /^\.X(\d+)-lock$/.exec(f)?.[1])
            .filter((n): n is string => n !== undefined)
            .filter((n) => {
                try {
                    return readFileSync(`/tmp/.X${n}-lock`, "utf8").trim() === pid;
                } catch {
                    return false;
                }
            })
            .map(Number)
            .sort((a, b) => a - b);
        if (displays.length === 0) throw new Error(`x11Display: no /tmp/.X*-lock of KWin (pid ${pid})`);
        return `:${displays[0]}`;
    }

    /** Last lines of KWin's output, for error messages. */
    tail(n = 40): string {
        return this.lines.slice(-n).join("\n");
    }

    async stop(): Promise<void> {
        if (this.stopped) return;
        this.stopped = true;
        await Promise.all([...this.children].map((child) => terminate(child, 2_000)));
        await terminate(this.kwin, 5_000);
        await terminate(this.dbusDaemon, 2_000);
        await new Promise<void>((resolve) => this.log.end(resolve));
        if (process.env.TESSELLATE_KEEP_SESSION !== "1") {
            await rm(this.dirs.root, { recursive: true, force: true });
        }
    }

    /** Notes a line in the session's kwin.log, as `# text`, among KWin's own output. */
    note(text: string): void {
        this.writeLog(`# ${text}\n`);
    }

    /**
     * Output can still arrive after a process exits (its pipes close later),
     * so never write once stop() has ended the log.
     */
    private writeLog(text: string): void {
        if (!this.log.writableEnded && !this.log.destroyed) this.log.write(text);
    }

    private pipe(proc: ChildProcess): void {
        for (const stream of [proc.stdout, proc.stderr]) {
            if (!stream) continue;
            createInterface({ input: stream }).on("line", (line) => {
                this.lines.push(line);
                if (this.lines.length > 20_000) this.lines.splice(0, 10_000);
                this.writeLog(line + "\n");
                for (const l of this.listeners) l(line);
            });
        }
    }

    /** Also checks that KWin left kwinrc's `[Xwayland] Scale` as it was, `scale` (null: don't). */
    private async waitUntilReady(timeoutMs: number, scale: string | null): Promise<void> {
        const deadline = Date.now() + timeoutMs;
        let exited: string | null = null;
        this.kwin.once("exit", (code, signal) => { exited = `kwin_wayland exited (code ${code}, signal ${signal})`; });
        this.kwin.once("error", (err) => { exited = `could not start kwin_wayland: ${err.message}`; });

        const ready = async (): Promise<boolean> => {
            if (!existsSync(path.join(this.dirs.runtime, this.socket))) return false;
            if (!(await this.bus.nameHasOwner("org.kde.KWin"))) return false;
            if (!(await this.bus.nameHasOwner("org.kde.kglobalaccel"))) return false;
            const xml = await this.bus.introspect("org.kde.KWin", "/Scripting");
            return xml !== null && xml.includes("loadDeclarativeScript");
        };

        while (Date.now() < deadline) {
            if (exited) throw new Error(`${exited}\n${this.tail()}`);
            if (await ready()) {
                if (scale !== null) this.checkNoReconfigure(scale);
                return;
            }
            await sleep(100);
        }
        throw new Error(`KWin was not ready after ${timeoutMs} ms\n${this.tail()}`);
    }

    /**
     * KWin writes `[Xwayland] Scale` while it starts, before /Scripting
     * exists, and reconfigures itself if that changed it (KWIN-NOTES.md
     * 158), which would unload a Tessellate loaded meanwhile from a disabled
     * package on XDG_DATA_DIRS.
     */
    private checkNoReconfigure(scale: string): void {
        const written = writtenXwaylandScale(this.dirs);
        if (written !== scale) {
            throw new Error(`KWin changed the session's [Xwayland] Scale=${scale} to ${written}, so it reconfigures itself now (KWIN-NOTES.md 158)`);
        }
    }
}

async function makeDirs(): Promise<SessionDirs> {
    const root = await mkdtemp(path.join(tmpdir(), "tessellate-kwin-"));
    const dirs: SessionDirs = {
        root,
        runtime: path.join(root, "runtime"),
        home: path.join(root, "home"),
        config: path.join(root, "home/.config"),
        data: path.join(root, "home/.local/share"),
        cache: path.join(root, "home/.cache"),
        state: path.join(root, "home/.local/state"),
    };
    for (const d of Object.values(dirs)) mkdirSync(d, { recursive: true });
    // The loop above already made it (with the default mode); Qt ignores an
    // XDG_RUNTIME_DIR that is not 0700 and falls back to /tmp/runtime-$USER.
    chmodSync(dirs.runtime, 0o700);
    return dirs;
}

/** Deterministic defaults: no animations (unless asked for), so geometry settles immediately. */
function writeTestConfig(dirs: SessionDirs, opts: SessionOptions): void {
    writeFileSync(path.join(dirs.config, "kwinoutputconfig.json"), JSON.stringify(outputConfig(opts)));
    writeFileSync(path.join(dirs.config, "kdeglobals"), `[KDE]\nAnimationDurationFactor=${opts.animations ?? 0}\n` + (opts.kdeglobals ? `\n${opts.kdeglobals}\n` : ""));
    writeFileSync(path.join(dirs.config, "kwinrc"), [
        "[Compositing]",
        "AnimationSpeed=0",
        "",
        "[Windows]",
        // New windows take focus, so "the active window" is predictable.
        "FocusStealingPreventionLevel=0",
        "",
        ...(opts.firstStart ? [] : ["[Xwayland]", `Scale=${xwaylandScale(opts)}`, ""]),
        ...(opts.kwinrc ?? []),
        "",
    ].join("\n"));
    if (!opts.keyPresetDialog) writeFileSync(path.join(dirs.config, "tessellaterc"), "[KeyPreset]\nanswered=true\n");
}

/**
 * What KWin writes as kwinrc's `[Xwayland] Scale` (Workspace::updateXwaylandScale):
 * the largest output scale, printed as KConfig prints a double.
 */
export function xwaylandScale(opts: SessionOptions): string {
    return String(Math.max(...(opts.layout?.map((o) => o.scale ?? 1) ?? [opts.scale ?? 1])));
}

/** kwinrc's `[Xwayland] Scale`, or null. */
function writtenXwaylandScale(dirs: SessionDirs): string | null {
    const kwinrc = readFileSync(path.join(dirs.config, "kwinrc"), "utf8");
    return /^\[Xwayland\]\n(?:[^[\n].*\n)*?Scale=(.*)$/m.exec(kwinrc)?.[1] ?? null;
}

/**
 * KWin's saved output configuration. KWin ignores the virtual backend's
 * --scale and picks one from the output's DPI, unless this file sets it
 * (KWIN-NOTES.md 19). A layout adds a custom mode per output (the virtual
 * backend gives every output the same size) and a setup with their
 * positions, which KWin applies when its outputs match (KWIN-NOTES.md 92).
 */
export function outputConfig(opts: SessionOptions, version: KWinVersion = kwinVersion()): unknown {
    if (!opts.layout) {
        const outputs = Array.from({ length: opts.outputs ?? 1 }, (_, i) => ({ connectorName: `Virtual-${i}`, scale: opts.scale ?? 1 }));
        return [{ name: "outputs", data: outputs }, { name: "setups", data: [] }];
    }
    // OutputModeline::Flag Generated | Custom: the flags KWin gives a custom mode, which matching compares.
    const CUSTOM = 0x2 | 0x8;
    const outputs = opts.layout.map((o, i) => {
        const scale = o.scale ?? 1;
        const definition = { width: Math.round(o.width * scale), height: Math.round(o.height * scale), refreshRate: 60000 };
        if (kwinAtLeast(version, 6, 8)) {
            const mode = { basic: definition, flags: CUSTOM };
            return { connectorName: `Virtual-${i}`, scale, mode, customModes: [mode] };
        }
        if (!kwinAtLeast(version, 6, 6)) throw new Error(`KWin ${version.join(".")} has no custom modes: a layout's outputs can't have sizes of their own there`);
        if (!kwinAtLeast(version, 6, 7)) {
            // KWin 6.6 makes a custom mode of its definition as it is (virtual_output.cpp, v6.6.5); layoutModeArgs switches to it.
            const mode = { ...definition, flags: CUSTOM };
            return { connectorName: `Virtual-${i}`, scale, mode, customModes: [mode] };
        }
        // KWin 6.7 keeps the size beside the flags, and applies a
        // saved custom mode only if it equals the one libxcvt makes of its
        // definition, refresh rate included (outputconfigurationstore.cpp,
        // OutputModeline::custom in core/output.cpp, v6.7.5). libxcvt rounds
        // the width down to a multiple of 8, so such a KWin can't make an
        // output 900 px wide: it would keep the virtual backend's size.
        const mode = { ...cvtMode(definition.width, definition.height), flags: CUSTOM };
        if (mode.width !== definition.width || mode.height !== definition.height) {
            throw new Error(`KWin ${version.join(".")} can't make an output ${definition.width}x${definition.height} px (libxcvt makes it ${mode.width}x${mode.height}): use a width that is a multiple of 8`);
        }
        return { connectorName: `Virtual-${i}`, scale, mode, customModes: [{ ...definition, flags: CUSTOM }] };
    });
    const setup = {
        lidClosed: false,
        outputs: opts.layout.map((o, i) => ({ enabled: true, outputIndex: i, position: { x: o.x, y: o.y }, priority: i })),
    };
    return [{ name: "outputs", data: outputs }, { name: "setups", data: [setup] }];
}

/** kscreen-doctor's arguments that give a 6.6 session the layout's modes and positions (switchToLayoutModes); none for other KWins. */
export function layoutModeArgs(opts: SessionOptions, version: KWinVersion = kwinVersion()): string[] {
    if (!opts.layout || kwinAtLeast(version, 6, 7)) return [];
    return opts.layout.flatMap((o, i) => {
        const scale = o.scale ?? 1;
        return [`output.Virtual-${i}.mode.${Math.round(o.width * scale)}x${Math.round(o.height * scale)}@60`, `output.Virtual-${i}.position.${o.x},${o.y}`];
    });
}

/**
 * The mode KWin 6.7 makes of a 60 Hz custom mode with libxcvt: its
 * size (libxcvt rounds the width down to a multiple of 8, and makes 1360x768
 * 1366x768) and its refresh rate in mHz, the pixel clock over the totals,
 * rounded as OutputModeline::custom rounds it (core/output.cpp, v6.7.5).
 * libxcvt's cvt prints the same modeline, but rounds the width up before it
 * asks the library, so it is given the width rounded down.
 */
export function cvtMode(
    width: number,
    height: number,
    modeline = execFileSync("cvt", [String(width - (width % 8)), String(height), "60"], { encoding: "utf8" }),
): { width: number; height: number; refreshRate: number } {
    const fields = /^Modeline "[^"]*"\s+([\d.]+)\s+(\d+) \d+ \d+ (\d+)\s+(\d+) \d+ \d+ (\d+)/m.exec(modeline);
    if (!fields) throw new Error(`cvt gave no modeline for ${width}x${height}: ${modeline}`);
    const clock = BigInt(Math.round(Number(fields[1]) * 1000)); // kHz
    const htotal = BigInt(fields[3] ?? 0);
    const vtotal = BigInt(fields[5] ?? 0);
    return { width: Number(fields[2]), height: Number(fields[4]), refreshRate: Number(((clock * 1000000n) / htotal + vtotal / 2n) / vtotal) };
}

function firstLine(proc: ChildProcess, timeoutMs: number, what: string): Promise<string> {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${what}`)), timeoutMs);
        if (!proc.stdout) { reject(new Error(`${what}: no stdout`)); return; }
        const rl = createInterface({ input: proc.stdout });
        rl.once("line", (line) => { clearTimeout(timer); rl.close(); resolve(line.trim()); });
        proc.once("exit", (code) => { clearTimeout(timer); reject(new Error(`${what}: process exited with ${code}`)); });
        proc.once("error", (err) => { clearTimeout(timer); reject(new Error(`${what}: ${err.message}`)); });
    });
}

function terminate(proc: ChildProcess, graceMs: number): Promise<void> {
    if (proc.exitCode !== null || proc.signalCode !== null || proc.pid === undefined) return Promise.resolve();
    return new Promise((resolve) => {
        const timer = setTimeout(() => proc.kill("SIGKILL"), graceMs);
        proc.once("exit", () => { clearTimeout(timer); resolve(); });
        proc.kill("SIGTERM");
    });
}

function sanitize(name: string): string {
    return name.replace(/[^A-Za-z0-9_.-]/g, "_");
}

export function sleep(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
}

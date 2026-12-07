// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Test windows: one `qml` runtime process per window, configured by
// command-line flags (see test/fixtures/test-window.qml). Identified by
// caption, which tests keep unique.

import { accessSync, constants, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ChildProcess } from "node:child_process";
import type { Probe, ProbeWindow } from "./probe.js";
import type { KWinSession } from "./session.js";

export const TEST_WINDOW_QML = fileURLToPath(new URL("../fixtures/test-window.qml", import.meta.url));

export interface TestWindowOptions {
    /** Window caption; must be unique within a test. */
    title: string;
    width?: number;
    height?: number;
    minWidth?: number;
    minHeight?: number;
    /** Not resizable (min = max = size). Tessellate should float these. */
    fixed?: boolean;
    /** Never smaller than minWidth x minHeight, even when KWin asks for less (as some toolkits behave). */
    stubborn?: boolean;
    /** Never smaller than minWidth x minHeight, taken with the configure that asks for less (as GTK does): KWin keeps the frame's top-left. */
    firm?: boolean;
    /**
     * Client-side decorations, as GTK and Chromium apps have: the client
     * doesn't ask KWin for a title bar and draws its own, with shadows
     * outside its frame (Qt's Adwaita decoration; KWIN-NOTES.md 95).
     */
    csd?: boolean;
    /** Takes this many ms over each new size before drawing it, as a busy app does (TestWindow.busy waits for it). */
    slow?: number;
    /** Also open a dialog transient to the main window, titled "<title> (dialog)". */
    dialog?: boolean;
    color?: string;
    /**
     * Makes its app id (KWin's resourceClass) "<reversed app>.<runtime>", e.g.
     * app "a.test" gives "test.a.qml": windows of different apps.
     */
    app?: string;
    /** An X11 window, on the session's Xwayland (the session needs `xwayland`), instead of a Wayland one. */
    x11?: boolean;
    /** Its opacity from the start, 0 to 1 (on X11, _NET_WM_WINDOW_OPACITY: 0 as Xwayland Video Bridge's window has). */
    opacity?: number;
    /**
     * Logs the client's Wayland traffic (WAYLAND_DEBUG=client) and keeps
     * every configure its window gets in TestWindow.configures: what
     * KWin asked the client for, one entry per round trip.
     */
    trace?: boolean;
}

/**
 * One xdg_toplevel.configure a traced window got (KWin's request, before
 * the client acks it): its size in logical px, 0 for "the client's
 * choice", the order it came in, and when the harness read it (Date.now()).
 */
export interface Configure {
    n: number;
    width: number;
    height: number;
    at: number;
}

/** A line of WAYLAND_DEBUG output: `[13:47:04.918760] {queue} object#id.message(args)` (older libwayland: `[  1234.567]`). */
const WAYLAND_DEBUG_LINE = /^\[\s*[\d:.]+\]/;
/** The main window's toplevel: the first one the client makes. */
const GET_TOPLEVEL = /-> xdg_surface#\d+\.get_toplevel\(new id xdg_toplevel#(\d+)\)/;
const TOPLEVEL_CONFIGURE = /[^>] xdg_toplevel#(\d+)\.configure\((-?\d+), (-?\d+), array/;

export function testWindowArgs(o: TestWindowOptions): string[] {
    const args = [`--tw-title=${o.title}`];
    if (o.width !== undefined) args.push(`--tw-width=${o.width}`);
    if (o.height !== undefined) args.push(`--tw-height=${o.height}`);
    if (o.minWidth !== undefined) args.push(`--tw-min-width=${o.minWidth}`);
    if (o.minHeight !== undefined) args.push(`--tw-min-height=${o.minHeight}`);
    if (o.fixed) args.push("--tw-fixed");
    if (o.stubborn) args.push("--tw-stubborn");
    if (o.firm) args.push("--tw-firm");
    if (o.slow) args.push(`--tw-slow=${o.slow}`);
    if (o.dialog) args.push("--tw-dialog");
    if (o.color) args.push(`--tw-color=${o.color}`);
    if (o.app) args.push(`--tw-app=${o.app}`);
    if (o.opacity !== undefined) args.push(`--tw-opacity=${o.opacity}`);
    return args;
}

/**
 * Qt draws its own decoration when the compositor offers no xdg-decoration
 * (Qt hides the interface from itself here), and the Adwaita one draws
 * shadows outside the window geometry, as GTK does.
 */
const CSD_ENV = { QT_WAYLAND_DISABLED_INTERFACES: "zxdg_decoration_manager_v1", QT_WAYLAND_DECORATION: "adwaita" };

/**
 * The Qt 6 `qml` runtime: $TESSELLATE_QML_BIN, then qml6, qml-qt6 (Fedora) or
 * qml on PATH, then Qt's libexec dir, links resolved: Qt names a window's app
 * id after the file it runs from, and some versions don't resolve a link
 * such as qml6 first (Plasma 6.7's Qt 6.12.0 makes it "test.a.qml6").
 * test/hw-check/probe.py mirrors this.
 */
export function resolveQmlRuntime(): string {
    const fromEnv = process.env.TESSELLATE_QML_BIN;
    if (fromEnv) return fromEnv;
    const dirs = (process.env.PATH ?? "").split(path.delimiter);
    for (const name of ["qml6", "qml-qt6", "qml"]) {
        for (const dir of dirs) {
            const candidate = path.join(dir, name);
            if (isExecutable(candidate)) return realpathSync(candidate);
        }
    }
    for (const candidate of ["/usr/lib/qt6/bin/qml", "/usr/lib64/qt6/bin/qml"]) {
        if (isExecutable(candidate)) return candidate;
    }
    throw new Error("Qt 6 qml runtime not found; install qt6-declarative or set TESSELLATE_QML_BIN");
}

function isExecutable(file: string): boolean {
    try {
        accessSync(file, constants.X_OK);
        return true;
    } catch {
        return false;
    }
}

export class TestWindow {
    /** With `trace`, every configure of the main window so far (its dialog's aren't counted). */
    readonly configures: Configure[] = [];
    private toplevel: string | null = null;

    constructor(readonly title: string, readonly process: ChildProcess, private readonly probe?: Probe) {}

    /** Reads a traced client's WAYLAND_DEBUG lines. */
    trace(line: string): void {
        const made = GET_TOPLEVEL.exec(line);
        if (made && this.toplevel === null) this.toplevel = made[1]!;
        const c = TOPLEVEL_CONFIGURE.exec(line);
        if (c && c[1] === this.toplevel) this.configures.push({ n: this.configures.length + 1, width: Number(c[2]), height: Number(c[3]), at: Date.now() });
    }

    /** KWin's view of this window in the probe's latest report. */
    info(): ProbeWindow | undefined {
        return this.probe?.latest().windows.find((w) => w.caption === this.title);
    }

    /**
     * Resolves when a `slow` window next starts taking its time over a new
     * size: it has the configure, and hasn't drawn it yet.
     */
    busy(timeoutMs = 10_000): Promise<void> {
        const stderr = this.process.stderr;
        if (!stderr) return Promise.reject(new Error(`${this.title}: no stderr`));
        return new Promise((resolve, reject) => {
            const done = (err?: Error) => {
                clearTimeout(timer);
                stderr.off("data", onData);
                if (err) reject(err);
                else resolve();
            };
            const onData = (chunk: Buffer) => {
                if (chunk.toString().includes(`tw-slow ${this.title} `)) done();
            };
            const timer = setTimeout(() => done(new Error(`${this.title} took no new size in ${timeoutMs} ms`)), timeoutMs);
            stderr.on("data", onData);
        });
    }

    /** Close the client and, if a probe is attached, wait until KWin has unmapped it. */
    async close(graceMs = 5_000): Promise<void> {
        const p = this.process;
        if (p.pid !== undefined && p.exitCode === null && p.signalCode === null) {
            await new Promise<void>((resolve) => {
                const timer = setTimeout(() => p.kill("SIGKILL"), graceMs);
                const done = () => { clearTimeout(timer); resolve(); };
                p.once("exit", done);
                p.once("error", done);
                p.kill("SIGTERM");
            });
        }
        await this.probe?.waitFor((s) => !s.windows.some((w) => w.caption === this.title), {
            description: `window "${this.title}" to close`,
        });
    }
}

/**
 * Open a test window. With a probe, resolves once KWin has mapped it (and
 * its dialog, if requested).
 */
export async function openTestWindow(session: KWinSession, opts: TestWindowOptions, probe?: Probe): Promise<TestWindow> {
    const env = {
        ...(opts.csd ? CSD_ENV : {}),
        ...(opts.trace ? { WAYLAND_DEBUG: "client" } : {}),
        ...(opts.x11 ? { QT_QPA_PLATFORM: "xcb", DISPLAY: session.x11Display() } : {}),
    };
    let window: TestWindow | null = null;
    // The trace stays out of kwin.log, but for configures: it is most of what such a client writes.
    const log = opts.trace ? (line: string) => {
        window?.trace(line);
        return !WAYLAND_DEBUG_LINE.test(line) || TOPLEVEL_CONFIGURE.test(line);
    } : undefined;
    const child = session.spawnClient(resolveQmlRuntime(), [TEST_WINDOW_QML, "--", ...testWindowArgs(opts)], env, log ? { log } : {});
    window = new TestWindow(opts.title, child, probe);
    if (probe) {
        const expected = opts.dialog ? [opts.title, `${opts.title} (dialog)`] : [opts.title];
        await probe.waitFor((s) => expected.every((t) => s.windows.some((w) => w.caption === t)), {
            description: `window "${opts.title}" to map`,
        });
    }
    return window;
}

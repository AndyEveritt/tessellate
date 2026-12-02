// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Frames of a headless session, fast: through KWin's ScreenShot2 D-Bus
// interface, called directly on one connection by a small C helper
// (test/fixtures/screen-recorder), compiled on first use into
// test-artifacts/.build/ like the ei-client. A frame takes about 15 ms
// (Spectacle takes 0.5 s or more), so a recording follows KWin's
// animations. The docs' media (test/media) are made with it. Areas are in
// global logical coordinates, as the probe reports them; frames are in
// device pixels.

import { execFile, type ChildProcess } from "node:child_process";
import { mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { Rect } from "./probe.js";
import { REPO_ROOT, sleep, type KWinSession } from "./session.js";

const execFileP = promisify(execFile);
const SOURCE = fileURLToPath(new URL("../fixtures/screen-recorder/screen-recorder.c", import.meta.url));
const BINARY = path.join(REPO_ROOT, "test-artifacts", ".build", "screen-recorder");
let built: Promise<string> | undefined;

/** Compiles the helper if the binary is missing or older than its source; to a temporary name, then renamed. */
export function buildScreenRecorder(): Promise<string> {
    built ??= (async () => {
        const mtime = (f: string) => { try { return statSync(f).mtimeMs; } catch { return -1; } };
        if (mtime(BINARY) >= mtime(SOURCE)) return BINARY;
        mkdirSync(path.dirname(BINARY), { recursive: true });
        const { stdout: flags } = await execFileP("pkg-config", ["--cflags", "--libs", "gio-unix-2.0"]);
        const tmp = `${BINARY}.${process.pid}`;
        await execFileP("cc", ["-std=gnu11", "-O2", "-Wall", "-Wextra", "-o", tmp, SOURCE, ...flags.trim().split(/\s+/)]);
        renameSync(tmp, BINARY);
        return BINARY;
    })();
    built.catch(() => { built = undefined; });
    return built;
}

/** One frame of a recording: when KWin gave it (ms since the recording started) and its pixels' hash, which names its file. */
export interface RecordedFrame { ms: number; hash: string; }

/** One frame saved: its pixels' hash, its size in device pixels, and the QImage format KWin sent. */
export interface Shot { hash: string; width: number; height: number; format: number; }

export interface CaptureOptions {
    /** Draw the pointer into the frames. Default false. */
    cursor?: boolean;
}

/** A recording running: `frames` grows as KWin hands them over. */
export class Recording {
    readonly frames: RecordedFrame[] = [];
    private readonly listeners = new Set<(f: RecordedFrame) => void>();

    constructor(private readonly recorder: ScreenRecorder) {}

    /** Called with each new frame. */
    onFrame(listener: (f: RecordedFrame) => void): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    /** @internal */
    push(f: RecordedFrame): void {
        this.frames.push(f);
        for (const l of this.listeners) l(f);
    }

    /** Ends the recording; resolves with every frame once the helper has written the last. */
    async stop(): Promise<RecordedFrame[]> {
        await this.recorder.stopRecording();
        return this.frames;
    }
}

type Pending = { resolve: (line: string) => void; reject: (err: Error) => void };

/** The session's screen recorder. Get it with `recorderFor(session)`. */
export class ScreenRecorder {
    private readonly pending: Pending[] = [];
    private recording: Recording | null = null;
    private exited: string | null = null;

    private constructor(private readonly proc: ChildProcess) {
        createInterface({ input: proc.stdout! }).on("line", (line) => this.onLine(line));
        proc.once("exit", (code, signal) => {
            this.exited ??= `screen-recorder exited (code ${code}, signal ${signal})`;
            for (const p of this.pending.splice(0)) p.reject(new Error(this.exited));
        });
    }

    static async start(session: KWinSession): Promise<ScreenRecorder> {
        const binary = await buildScreenRecorder();
        return new ScreenRecorder(session.spawnClient(binary, [], {}, { stdin: true }));
    }

    /** Saves the area as a PPM file; resolves with its pixels' hash, its size and the QImage format KWin sent it in. */
    async shot(area: Rect, file: string, opts: CaptureOptions = {}): Promise<Shot> {
        if (this.recording) throw new Error("screen-recorder: a recording is running");
        mkdirSync(path.dirname(file), { recursive: true });
        const reply = await this.request(`shot ${areaArgs(area, opts)} ${file}`);
        const m = /^ok ([0-9a-f]{16}) (\d+)x(\d+) format (\d+)$/.exec(reply);
        if (!m) throw new Error(`screen-recorder: unexpected reply "${reply}"`);
        return { hash: m[1]!, width: Number(m[2]), height: Number(m[3]), format: Number(m[4]) };
    }

    /** Starts recording the area into `dir` (each distinct frame once, as <hash>.ppm); stop it with Recording.stop. */
    record(area: Rect, dir: string, opts: CaptureOptions = {}): Recording {
        if (this.recording) throw new Error("screen-recorder: a recording is running");
        if (this.exited) throw new Error(this.exited);
        mkdirSync(dir, { recursive: true });
        this.recording = new Recording(this);
        this.proc.stdin!.write(`record ${areaArgs(area, opts)} ${dir}\n`);
        return this.recording;
    }

    /**
     * Waits until the area has shown the same picture for `quietMs`: KWin's
     * animations there are over. Records into `dir`, which it removes.
     */
    async settle(area: Rect, dir: string, quietMs: number, timeoutMs = 30_000): Promise<void> {
        const recording = this.record(area, dir);
        try {
            await untilStill(recording.frames, quietMs, timeoutMs);
        } finally {
            await recording.stop();
            rmSync(dir, { recursive: true, force: true });
        }
    }

    /** @internal Recording.stop. */
    async stopRecording(): Promise<void> {
        if (!this.recording) return;
        try {
            await this.request("stop", 30_000);
        } finally {
            this.recording = null;
        }
    }

    private request(command: string, timeoutMs = 20_000): Promise<string> {
        if (this.exited) return Promise.reject(new Error(this.exited));
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.exited = `screen-recorder: no reply to "${command}" after ${timeoutMs} ms`;
                this.proc.kill("SIGKILL");
            }, timeoutMs);
            this.pending.push({
                resolve: (line) => { clearTimeout(timer); resolve(line); },
                reject: (err) => { clearTimeout(timer); reject(err); },
            });
            this.proc.stdin!.write(command + "\n");
        });
    }

    private onLine(line: string): void {
        const frame = /^frame (\S+) ([0-9a-f]{16})$/.exec(line);
        if (frame) {
            this.recording?.push({ ms: Number(frame[1]), hash: frame[2]! });
            return;
        }
        const p = this.pending.shift();
        if (!p) return;
        if (line.startsWith("ok")) p.resolve(line);
        else p.reject(new Error(`screen-recorder: ${line}`));
    }
}

/** Resolves once a recording's last frame has stayed the same for `quietMs` of it (at most `timeoutMs`). */
export async function untilStill(frames: RecordedFrame[], quietMs: number, timeoutMs = 30_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
        const last = frames.at(-1);
        if (last) {
            let i = frames.length - 1;
            while (i > 0 && frames[i - 1]!.hash === last.hash) i--;
            if (last.ms - frames[i]!.ms >= quietMs) return;
        }
        if (Date.now() > deadline) throw new Error(`the screen didn't settle in ${timeoutMs} ms`);
        await sleep(50);
    }
}

function areaArgs(area: Rect, opts: CaptureOptions): string {
    return `${Math.round(area.x)} ${Math.round(area.y)} ${Math.round(area.width)} ${Math.round(area.height)} ${opts.cursor ? 1 : 0}`;
}

const recorders = new WeakMap<KWinSession, Promise<ScreenRecorder>>();

/** The session's screen recorder, started on first use; it goes with the session. */
export function recorderFor(session: KWinSession): Promise<ScreenRecorder> {
    let recorder = recorders.get(session);
    if (!recorder) {
        recorder = ScreenRecorder.start(session);
        recorder.catch(() => recorders.delete(session));
        recorders.set(session, recorder);
    }
    return recorder;
}

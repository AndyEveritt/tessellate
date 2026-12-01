// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Emulated pointer and keyboard input, through KWin's EIS (libei) plugin.
// A small C helper (test/fixtures/ei-client) asks KWin for an EIS socket over
// D-Bus, then takes one command per line on stdin and acks each on stdout once
// KWin has processed it. One helper per session, started on first use and
// killed by session.stop(). Coordinates are global logical compositor
// coordinates, the same space as the probe's screen and frame geometry.

import { execFile, type ChildProcess } from "node:child_process";
import { mkdirSync, renameSync, statSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { REPO_ROOT, type KWinSession } from "./session.js";

const execFileP = promisify(execFile);

export interface Point { x: number; y: number; }

export type Modifier = "Ctrl" | "Shift" | "Alt" | "Meta";

export interface DragOptions {
    /** Hold these modifiers during the drag, e.g. ["Ctrl"] for drop-as-floating. */
    modifiers?: Modifier[];
    /** Intermediate pointer steps between from and to. Default 20. */
    steps?: number;
    /** Default "left". */
    button?: MouseButton;
}

/** Evdev codes (linux/input-event-codes.h). */
const BUTTONS = { left: 0x110, right: 0x111, middle: 0x112 } as const;
export type MouseButton = keyof typeof BUTTONS;

const MODIFIER_KEYS: Record<Modifier, number> = { Ctrl: 29, Shift: 42, Alt: 56, Meta: 125 };
const NAMED_KEYS: Record<string, number> = {
    Escape: 1, Backspace: 14, Tab: 15, Return: 28, Space: 57, Delete: 111,
    Home: 102, Up: 103, PageUp: 104, Left: 105, Right: 106, End: 107, Down: 108, PageDown: 109,
    F11: 87, F12: 88,
};
"1234567890".split("").forEach((c, i) => { NAMED_KEYS[c] = 2 + i; });
for (let i = 1; i <= 10; i++) NAMED_KEYS[`F${i}`] = 58 + i;
for (const [row, first] of [["QWERTYUIOP", 16], ["ASDFGHJKL", 30], ["ZXCVBNM", 44]] as const) {
    row.split("").forEach((c, i) => { NAMED_KEYS[c] = first + i; });
}

/** Evdev key code for a key name ("A", "1", "Return", "F4", "Left", a modifier) or a raw code. */
export function keyCode(key: string | number): number {
    if (typeof key === "number") return key;
    const code = MODIFIER_KEYS[key as Modifier] ?? NAMED_KEYS[key.length === 1 ? key.toUpperCase() : key];
    if (code === undefined) throw new Error(`Unknown key "${key}"; pass an evdev key code instead`);
    return code;
}

const SOURCE = fileURLToPath(new URL("../fixtures/ei-client/ei-client.c", import.meta.url));
const BINARY = path.join(REPO_ROOT, "test-artifacts", ".build", "ei-client");
let built: Promise<string> | undefined;

/**
 * Compile the helper if the binary is missing or older than its source.
 * Builds to a temporary name and renames, so test files running in parallel
 * never see a half-written binary.
 */
export function buildEiClient(): Promise<string> {
    built ??= (async () => {
        const mtime = (f: string) => { try { return statSync(f).mtimeMs; } catch { return -1; } };
        if (mtime(BINARY) >= mtime(SOURCE)) return BINARY;
        mkdirSync(path.dirname(BINARY), { recursive: true });
        const { stdout: flags } = await execFileP("pkg-config", ["--cflags", "--libs", "libei-1.0", "gio-unix-2.0"]);
        const tmp = `${BINARY}.${process.pid}`;
        await execFileP("cc", ["-std=gnu11", "-O2", "-Wall", "-Wextra", "-o", tmp, SOURCE, ...flags.trim().split(/\s+/)]);
        renameSync(tmp, BINARY);
        return BINARY;
    })();
    built.catch(() => { built = undefined; });
    return built;
}

type Pending = { resolve: () => void; reject: (err: Error) => void };

/** Emulated input devices for one session. Get it with `inputFor(session)`. */
export class InputClient {
    private readonly pending: Pending[] = [];
    private exited: string | null = null;

    private constructor(private readonly proc: ChildProcess) {
        createInterface({ input: proc.stdout! }).on("line", (line) => this.onLine(line));
        proc.once("exit", (code, signal) => {
            this.exited ??= `ei-client exited (code ${code}, signal ${signal})`;
            for (const p of this.pending.splice(0)) p.reject(new Error(this.exited));
        });
    }

    static async start(session: KWinSession): Promise<InputClient> {
        const binary = await buildEiClient();
        const client = new InputClient(session.spawnClient(binary, [], {}, { stdin: true }));
        // The first reply is "ready", once KWin has given us the devices.
        await client.request(null).catch((err: Error) => {
            throw new Error(`${err.message}; see kwin.log in ${session.artifactsDir}`);
        });
        return client;
    }

    /** Move the pointer to an absolute position. */
    move(p: Point): Promise<void> {
        return this.request(`move ${p.x} ${p.y}`);
    }

    button(button: MouseButton, down: boolean): Promise<void> {
        return this.request(`button ${BUTTONS[button]} ${down ? 1 : 0}`);
    }

    /** Turn the wheel by `notches` at the pointer position: positive scrolls down, negative up. */
    scroll(notches: number): Promise<void> {
        return this.request(`scroll 0 ${Math.round(notches * 120)}`);
    }

    key(key: string | number, down: boolean): Promise<void> {
        return this.request(`key ${keyCode(key)} ${down ? 1 : 0}`);
    }

    async click(p: Point, button: MouseButton = "left"): Promise<void> {
        await this.move(p);
        await this.button(button, true);
        await this.button(button, false);
    }

    /** Press and release `key` while holding `modifiers`, e.g. keyPress("K", ["Meta", "Ctrl"]). */
    async keyPress(key: string | number, modifiers: Modifier[] = []): Promise<void> {
        await this.withModifiers(modifiers, async () => {
            await this.key(key, true);
            await this.key(key, false);
        });
    }

    /** Press at `from`, move in `steps` steps to `to`, release. Modifiers are held throughout. */
    async drag(from: Point, to: Point, opts: DragOptions = {}): Promise<void> {
        const steps = Math.max(1, opts.steps ?? 20);
        const button = opts.button ?? "left";
        await this.withModifiers(opts.modifiers ?? [], async () => {
            await this.move(from);
            await this.button(button, true);
            for (let i = 1; i <= steps; i++) {
                await this.move({ x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps });
            }
            await this.button(button, false);
        });
    }

    private async withModifiers(modifiers: Modifier[], body: () => Promise<void>): Promise<void> {
        for (const m of modifiers) await this.key(m, true);
        try {
            await body();
        } finally {
            for (const m of [...modifiers].reverse()) await this.key(m, false);
        }
    }

    /** Send a command (null: none, just wait for the next reply) and wait for its ack. */
    private request(command: string | null, timeoutMs = 10_000): Promise<void> {
        if (this.exited) return Promise.reject(new Error(this.exited));
        return new Promise((resolve, reject) => {
            // Replies are matched by order, so a lost one breaks the client for good.
            const timer = setTimeout(() => {
                this.exited = `ei-client: no reply to "${command}" after ${timeoutMs} ms`;
                this.proc.kill("SIGKILL");
            }, timeoutMs);
            this.pending.push({
                resolve: () => { clearTimeout(timer); resolve(); },
                reject: (err) => { clearTimeout(timer); reject(err); },
            });
            if (command !== null) this.proc.stdin!.write(command + "\n");
        });
    }

    private onLine(line: string): void {
        const p = this.pending.shift();
        if (!p) return;
        if (line === "ok" || line === "ready") p.resolve();
        else p.reject(new Error(`ei-client: ${line}`));
    }
}

const clients = new WeakMap<KWinSession, Promise<InputClient>>();

/** The session's input client, started on first use. */
export function inputFor(session: KWinSession): Promise<InputClient> {
    let client = clients.get(session);
    if (!client) {
        client = InputClient.start(session);
        client.catch(() => clients.delete(session));
        clients.set(session, client);
    }
    return client;
}

export async function pointerDrag(session: KWinSession, from: Point, to: Point, opts: DragOptions = {}): Promise<void> {
    await (await inputFor(session)).drag(from, to, opts);
}

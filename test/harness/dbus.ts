// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Minimal D-Bus access for the test harness, via `gdbus` (from glib2).
// Deliberately dependency-free: the harness only needs method calls with
// simple arguments, and gdbus handles marshalling from introspection data,
// and the signals of one object (`gdbus monitor`).

import { execFile, spawn, type ChildProcess } from "node:child_process";
import { createInterface } from "node:readline";
import { promisify } from "node:util";

const execFileP = promisify(execFile);

export type GValue = string | number | boolean | GValue[];

/** Quote a string as GVariant text, for passing as a gdbus argument. */
export function gvString(s: string): string {
    return "'" + s.replace(/\\/g, "\\\\").replace(/'/g, "\\'") + "'";
}

const TYPE_PREFIXES = new Set([
    "byte", "int16", "uint16", "int32", "uint32", "int64", "uint64",
    "double", "handle", "objectpath", "signature",
]);

const SIMPLE_ESCAPES: Record<string, string> = {
    n: "\n", t: "\t", r: "\r", a: "\x07", b: "\b", f: "\f", v: "\v",
};

class GVariantParser {
    private i = 0;
    constructor(private readonly s: string) {}

    parse(): GValue {
        const v = this.value();
        this.ws();
        if (this.i !== this.s.length) {
            throw this.error("trailing characters");
        }
        return v;
    }

    private error(what: string): Error {
        return new Error(`Cannot parse GVariant (${what}) at ${this.i}: ${this.s}`);
    }

    private ws(): void {
        while (this.i < this.s.length && /\s/.test(this.s[this.i]!)) this.i++;
    }

    private value(): GValue {
        this.ws();
        const c = this.s[this.i];
        if (c === "(" || c === "[") return this.seq(c === "(" ? ")" : "]");
        if (c === "'" || c === '"') return this.str(c);
        if (c === "<") return this.variant();
        if (c === "@") {
            // "@as []": explicit type annotation, skip it.
            while (this.i < this.s.length && !/\s/.test(this.s[this.i]!)) this.i++;
            return this.value();
        }
        const rest = this.s.slice(this.i);
        const word = /^[A-Za-z_][A-Za-z0-9_]*/.exec(rest)?.[0];
        if (word === "true") { this.i += 4; return true; }
        if (word === "false") { this.i += 5; return false; }
        if (word !== undefined && TYPE_PREFIXES.has(word)) {
            this.i += word.length;
            return this.value();
        }
        const num = /^([-+]?)(?:(0x[0-9a-fA-F]+)|(inf|nan)|(\d+(?:\.\d*)?(?:[eE][-+]?\d+)?))/.exec(rest);
        if (num) {
            this.i += num[0].length;
            const sign = num[1] === "-" ? -1 : 1;
            if (num[2] !== undefined) return sign * parseInt(num[2], 16);
            if (num[3] !== undefined) return num[3] === "nan" ? NaN : sign * Infinity;
            return sign * Number(num[4]);
        }
        throw this.error("unexpected token");
    }

    /** "<value>": a variant, unwrapped. */
    private variant(): GValue {
        this.i++; // "<"
        const v = this.value();
        this.ws();
        if (this.s[this.i++] !== ">") throw this.error("expected '>'");
        return v;
    }

    private seq(close: string): GValue[] {
        this.i++; // opening bracket
        const out: GValue[] = [];
        for (;;) {
            this.ws();
            if (this.s[this.i] === close) { this.i++; return out; }
            out.push(this.value());
            this.ws();
            if (this.s[this.i] === ",") { this.i++; continue; }
            if (this.s[this.i] === close) { this.i++; return out; }
            throw this.error(`expected ',' or '${close}'`);
        }
    }

    private str(quote: string): string {
        this.i++; // opening quote
        let out = "";
        while (this.i < this.s.length) {
            const c = this.s[this.i++]!;
            if (c === "\\") {
                out += this.escape();
                continue;
            }
            if (c === quote) return out;
            out += c;
        }
        throw this.error("unterminated string");
    }

    /** One escape sequence after a backslash, as GLib's parser reads them. */
    private escape(): string {
        const n = this.s[this.i++] ?? "";
        const simple = SIMPLE_ESCAPES[n];
        if (simple !== undefined) return simple;
        const hexLen = n === "u" ? 4 : n === "U" ? 8 : n === "x" ? 2 : 0;
        if (hexLen > 0) {
            const hex = this.s.slice(this.i, this.i + hexLen);
            if (!/^[0-9a-fA-F]+$/.test(hex) || hex.length !== hexLen) throw this.error(`bad \\${n} escape`);
            this.i += hexLen;
            return String.fromCodePoint(parseInt(hex, 16));
        }
        if (/[0-7]/.test(n)) {
            const oct = n + (/^[0-7]{0,2}/.exec(this.s.slice(this.i))?.[0] ?? "");
            this.i += oct.length - 1;
            return String.fromCharCode(parseInt(oct, 8));
        }
        return n;
    }
}

/** Parse the text gdbus prints for a reply, e.g. "(5,)" or "(true,)". */
export function parseGVariant(text: string): GValue {
    return new GVariantParser(text.trim()).parse();
}

/** A D-Bus signal as `gdbus monitor` prints it. */
export interface BusSignal {
    path: string;
    /** "interface.Member". */
    member: string;
    args: GValue[];
}

/** A `gdbus monitor` line ("/path: interface.Member (args)") as a signal; null for any other line. */
export function parseMonitorLine(line: string): BusSignal | null {
    const m = /^(\/\S*): (\S+) (\(.*\))$/.exec(line.trim());
    if (!m) return null;
    const args = parseGVariant(m[3]!);
    return { path: m[1]!, member: m[2]!, args: Array.isArray(args) ? args : [args] };
}

/** The signals one object sends, collected from `gdbus monitor` (SessionBus.monitor) until stop(). */
export class SignalMonitor {
    readonly signals: BusSignal[] = [];
    private readonly waiters = new Set<() => void>();

    constructor(private readonly child: ChildProcess) {
        if (child.stdout) {
            createInterface({ input: child.stdout }).on("line", (line) => {
                const signal = parseMonitorLine(line);
                if (!signal) return;
                this.signals.push(signal);
                this.waiters.forEach((w) => w());
            });
        }
    }

    /** The first signal from index `since` on that matches; rejects after timeoutMs, listing what came. */
    waitFor(match: (s: BusSignal) => boolean, opts: { since?: number; timeoutMs?: number; description?: string } = {}): Promise<BusSignal> {
        const since = opts.since ?? 0;
        return new Promise((resolve, reject) => {
            const check = () => {
                const found = this.signals.slice(since).find(match);
                if (!found) return;
                this.waiters.delete(check);
                clearTimeout(timer);
                resolve(found);
            };
            const timer = setTimeout(() => {
                this.waiters.delete(check);
                const seen = this.signals.slice(since).map((s) => `${s.member} ${JSON.stringify(s.args)}`).join("\n  ") || "none";
                reject(new Error(`timed out waiting for ${opts.description ?? "a signal"}; signals since:\n  ${seen}`));
            }, opts.timeoutMs ?? 10_000);
            this.waiters.add(check);
            check();
        });
    }

    stop(): void {
        this.child.kill();
    }
}

export class SessionBus {
    constructor(readonly address: string) {}

    /**
     * Call a method. `method` is "Interface.Method"; `args` are GVariant text
     * (use gvString() for strings). Returns the reply tuple's members.
     */
    async call(dest: string, path: string, method: string, args: string[] = [], timeoutMs = 10_000): Promise<GValue[]> {
        const { stdout } = await execFileP(
            "gdbus",
            [
                "call", "--session",
                "--dest", dest,
                "--object-path", path,
                "--method", method,
                "--timeout", String(Math.max(1, Math.ceil(timeoutMs / 1000))),
                ...args,
            ],
            { env: { ...process.env, DBUS_SESSION_BUS_ADDRESS: this.address }, timeout: timeoutMs + 2_000 },
        );
        const v = parseGVariant(stdout);
        return Array.isArray(v) ? v : [v];
    }

    /** Read a D-Bus property. */
    async property(dest: string, path: string, iface: string, name: string): Promise<GValue> {
        const [v] = await this.call(dest, path, "org.freedesktop.DBus.Properties.Get", [gvString(iface), gvString(name)]);
        if (v === undefined) throw new Error(`No value for ${iface}.${name} on ${path}`);
        return v;
    }

    async nameHasOwner(name: string): Promise<boolean> {
        try {
            const [owned] = await this.call(
                "org.freedesktop.DBus", "/org/freedesktop/DBus",
                "org.freedesktop.DBus.NameHasOwner", [gvString(name)], 2_000,
            );
            return owned === true;
        } catch {
            return false;
        }
    }

    /**
     * Collects the signals dest's object at path sends, from when `gdbus
     * monitor` says it is watching (the name need not be owned yet).
     */
    async monitor(dest: string, path: string): Promise<SignalMonitor> {
        const child = spawn("gdbus", ["monitor", "--session", "--dest", dest, "--object-path", path], {
            env: { ...process.env, DBUS_SESSION_BUS_ADDRESS: this.address },
            stdio: ["ignore", "pipe", "ignore"],
        });
        const monitor = new SignalMonitor(child);
        await new Promise<void>((resolve, reject) => {
            child.once("error", reject);
            child.once("exit", (code) => reject(new Error(`gdbus monitor exited (${code})`)));
            createInterface({ input: child.stdout }).once("line", () => resolve());
        });
        return monitor;
    }

    /** Introspection XML of an object, or null if it doesn't exist (yet). */
    async introspect(dest: string, path: string): Promise<string | null> {
        try {
            const { stdout } = await execFileP(
                "gdbus",
                ["introspect", "--session", "--xml", "--dest", dest, "--object-path", path],
                { env: { ...process.env, DBUS_SESSION_BUS_ADDRESS: this.address }, timeout: 5_000 },
            );
            return stdout;
        } catch {
            return null;
        }
    }
}

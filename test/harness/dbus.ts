// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Minimal D-Bus access for the test harness, via `gdbus` (from glib2).
// Deliberately dependency-free: the harness only needs method calls with
// simple arguments, and gdbus handles marshalling from introspection data.

import { execFile } from "node:child_process";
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
        const num = /^[-+]?(?:0x[0-9a-fA-F]+|\d+(?:\.\d+)?(?:[eE][-+]?\d+)?)/.exec(rest)?.[0];
        if (num !== undefined) {
            this.i += num.length;
            return Number(num);
        }
        throw this.error("unexpected token");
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
                const n = this.s[this.i++] ?? "";
                out += n === "n" ? "\n" : n === "t" ? "\t" : n;
                continue;
            }
            if (c === quote) return out;
            out += c;
        }
        throw this.error("unterminated string");
    }
}

/** Parse the text gdbus prints for a reply, e.g. "(5,)" or "(true,)". */
export function parseGVariant(text: string): GValue {
    return new GVariantParser(text.trim()).parse();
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

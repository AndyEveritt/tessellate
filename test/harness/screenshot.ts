// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Screenshots of a headless session. KWin only lets authorised apps use its
// screenshot D-Bus interface; Spectacle is authorised, so the harness drives
// Spectacle's command-line mode. Confirm in Phase 0 (spike S6) that this works
// in the container; if not, the fallback is a small helper whose .desktop file
// declares X-KDE-DBUS-Restricted-Interfaces=org.kde.KWin.ScreenShot2.

import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { inflateSync } from "node:zlib";
import { rendersWithOpenGL, type KWinSession } from "./session.js";

/**
 * Capture all outputs to `<artifactsDir>/<name>.png`; returns the file path.
 * Where headless KWin composites with QPainter (before 6.8) it can't take
 * one: nothing is written, and the session's log says so. A test that reads
 * the picture is skipped there (`itWithOpenGL`).
 */
export async function screenshot(session: KWinSession, name: string, timeoutMs = 20_000): Promise<string> {
    const file = path.join(session.artifactsDir, `${name.replace(/[^A-Za-z0-9_.-]/g, "_")}.png`);
    if (!rendersWithOpenGL()) {
        session.note(`no screenshot ${path.basename(file)}: KWin composites with QPainter`);
        return file;
    }
    const child = session.spawnClient("spectacle", ["--background", "--nonotify", "--fullscreen", "--output", file]);
    const code = await new Promise<number | null>((resolve, reject) => {
        const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error(`spectacle timed out after ${timeoutMs} ms`)); }, timeoutMs);
        child.once("exit", (c) => { clearTimeout(timer); resolve(c); });
        // A failed spawn (e.g. ENOENT) emits "error" and never "exit".
        child.once("error", (err) => { clearTimeout(timer); reject(new Error(`could not run spectacle: ${err.message}`)); });
    });
    if (code !== 0 || !existsSync(file) || statSync(file).size === 0) {
        throw new Error(`screenshot failed (spectacle exit ${code}); see ${path.join(session.artifactsDir, "kwin.log")}`);
    }
    return file;
}

/** A decoded screenshot: `pixel(x, y)` is the colour at device pixel (x, y) as "#rrggbb". */
export interface Pixels { width: number; height: number; pixel(x: number, y: number): string; }

/** Reads an 8-bit RGB or RGBA, non-interlaced PNG, as Spectacle writes them. */
export function readPng(file: string): Pixels {
    const data = readFileSync(file);
    let width = 0, height = 0, bpp = 0;
    const idat: Buffer[] = [];
    for (let p = 8; p < data.length;) {
        const length = data.readUInt32BE(p);
        const type = data.toString("ascii", p + 4, p + 8);
        const body = data.subarray(p + 8, p + 8 + length);
        if (type === "IHDR") {
            [width, height] = [body.readUInt32BE(0), body.readUInt32BE(4)];
            if (body[8] !== 8 || (body[9] !== 2 && body[9] !== 6) || body[12] !== 0) throw new Error(`${file}: unsupported PNG`);
            bpp = body[9] === 6 ? 4 : 3;
        } else if (type === "IDAT") idat.push(body);
        p += 12 + length;
    }
    const raw = inflateSync(Buffer.concat(idat));
    const stride = width * bpp;
    const out = Buffer.alloc(height * stride);
    for (let y = 0; y < height; y++) {
        const filter = raw[y * (stride + 1)]!;
        for (let i = 0; i < stride; i++) {
            const left = i >= bpp ? out[y * stride + i - bpp]! : 0;
            const up = y > 0 ? out[(y - 1) * stride + i]! : 0;
            const corner = y > 0 && i >= bpp ? out[(y - 1) * stride + i - bpp]! : 0;
            const paeth = () => {
                const q = left + up - corner;
                const [a, b, c] = [Math.abs(q - left), Math.abs(q - up), Math.abs(q - corner)];
                return a <= b && a <= c ? left : b <= c ? up : corner;
            };
            const predicted = [0, left, up, (left + up) >> 1, filter === 4 ? paeth() : 0][filter]!;
            out[y * stride + i] = (raw[y * (stride + 1) + 1 + i]! + predicted) & 0xff;
        }
    }
    return { width, height, pixel: (x, y) => `#${out.subarray(y * stride + x * bpp, y * stride + x * bpp + 3).toString("hex")}` };
}

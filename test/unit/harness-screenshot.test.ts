// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later

import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { readPng } from "../harness/screenshot.js";

/** A PNG chunk; readPng doesn't check CRCs, so they are left 0. */
const chunk = (type: string, body: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length, 0);
    head.write(type, 4, "ascii");
    return Buffer.concat([head, body, Buffer.alloc(4)]);
};

describe("readPng", () => {
    it("decodes RGBA rows with each filter type", () => {
        // 2x5 pixels, each row encoded with filter 0 (none) to 4 (Paeth), all against the same image.
        const rows = [[10, 20, 30, 255, 200, 100, 50, 255], [11, 21, 31, 255, 201, 101, 51, 255], [12, 22, 32, 255, 202, 102, 52, 255],
            [13, 23, 33, 255, 203, 103, 53, 255], [14, 24, 34, 255, 204, 104, 54, 255]];
        const paeth = (a: number, b: number, c: number) => {
            const p = a + b - c;
            const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
            return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        };
        const encoded = rows.flatMap((row, y) => [y, ...row.map((v, i) => {
            const left = i >= 4 ? row[i - 4]! : 0;
            const up = y > 0 ? rows[y - 1]![i]! : 0;
            const corner = y > 0 && i >= 4 ? rows[y - 1]![i - 4]! : 0;
            return (v - [0, left, up, (left + up) >> 1, paeth(left, up, corner)][y]! + 256) & 0xff;
        })]);
        const ihdr = Buffer.alloc(13);
        ihdr.writeUInt32BE(2, 0);
        ihdr.writeUInt32BE(5, 4);
        ihdr.set([8, 6, 0, 0, 0], 8);
        const file = path.join(mkdtempSync(path.join(tmpdir(), "png-")), "t.png");
        writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr),
            chunk("IDAT", deflateSync(Buffer.from(encoded))), chunk("IEND", Buffer.alloc(0))]));
        const png = readPng(file);
        expect([png.width, png.height]).toEqual([2, 5]);
        expect(rows.map((_, y) => [png.pixel(0, y), png.pixel(1, y)])).toEqual(rows.map((r) => [
            `#${Buffer.from(r.slice(0, 3)).toString("hex")}`, `#${Buffer.from(r.slice(4, 7)).toString("hex")}`]));
    });
});

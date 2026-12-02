// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Whether two frames show the same thing. The same scene filmed twice is
// not always the same to the bit: a few dozen pixels (of half a million)
// come out a level or three apart, in KWin's, plasmashell's and the demo
// windows' text alike, whatever the text renderer or llvmpipe's threads.
// So make.ts keeps a still unless it differs from the one in docs/images
// by more than that, and a clip unless its settled frames' signatures
// (the mean of each 16x16 block) differ by more than rounding.

import { readFileSync } from "node:fs";
import { deflateSync, inflateSync } from "node:zlib";

export interface Image { width: number; height: number; rgb: Buffer; }

/** A binary PPM (P6, 8 bits), as the screen recorder writes them. */
export function readPpm(file: string): Image {
    const data = readFileSync(file);
    const header = /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(data.toString("latin1", 0, 32));
    if (!header) throw new Error(`${file}: not a P6 PPM`);
    const [width, height] = [Number(header[1]), Number(header[2])];
    return { width, height, rgb: data.subarray(header[0].length, header[0].length + width * height * 3) };
}

/** Pixels whose channels differ by more than NOISE count as changed; up to NOISE_PIXELS of them (a fraction) are noise. */
const NOISE = 4;
const NOISE_PIXELS = 0.0005;

/** Whether two images are the same but for the noise of rendering. */
export function alike(a: Image, b: Image): boolean {
    if (a.width !== b.width || a.height !== b.height) return false;
    let changed = 0;
    for (let i = 0; i < a.rgb.length; i += 3) {
        if (Math.abs(a.rgb[i]! - b.rgb[i]!) > NOISE || Math.abs(a.rgb[i + 1]! - b.rgb[i + 1]!) > NOISE || Math.abs(a.rgb[i + 2]! - b.rgb[i + 2]!) > NOISE) changed++;
    }
    return changed <= NOISE_PIXELS * a.width * a.height;
}

const BLOCK = 16;

/** The image's luma averaged over each BLOCK x BLOCK block, rounded, row by row. */
export function blockMeans(image: Image): Buffer {
    const cols = Math.ceil(image.width / BLOCK);
    const rows = Math.ceil(image.height / BLOCK);
    const sums = new Float64Array(cols * rows);
    const counts = new Uint32Array(cols * rows);
    for (let y = 0; y < image.height; y++) {
        for (let x = 0; x < image.width; x++) {
            const i = (y * image.width + x) * 3;
            const cell = Math.floor(y / BLOCK) * cols + Math.floor(x / BLOCK);
            sums[cell]! += 0.299 * image.rgb[i]! + 0.587 * image.rgb[i + 1]! + 0.114 * image.rgb[i + 2]!;
            counts[cell]!++;
        }
    }
    return Buffer.from(Array.from(sums, (s, i) => Math.round(s / counts[i]!)));
}

/** Frames' block means, one after another, compressed, as text for fingerprints.json. */
export function signature(images: Image[]): string {
    return deflateSync(Buffer.concat(images.map(blockMeans)), { level: 9 }).toString("base64");
}

/** Whether two signatures are of alike frames: the same number of blocks, each within one level. */
export function signaturesAlike(a: string, b: string): boolean {
    const [x, y] = [inflateSync(Buffer.from(a, "base64")), inflateSync(Buffer.from(b, "base64"))];
    return x.length === y.length && x.every((v, i) => Math.abs(v - y[i]!) <= 1);
}

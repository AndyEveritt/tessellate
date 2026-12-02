// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later

import { describe, expect, it } from "vitest";
import { alike, blockMeans, signature, signaturesAlike, type Image } from "../media/likeness.js";

/** A grey image, with the pixels in `changes` set to [r, g, b]. */
function image(width: number, height: number, changes: [number, number, number[]][] = []): Image {
    const rgb = Buffer.alloc(width * height * 3, 128);
    for (const [x, y, c] of changes) rgb.set(c, (y * width + x) * 3);
    return { width, height, rgb };
}

describe("likeness", () => {
    it("takes a few pixels a few levels off for rendering's noise", () => {
        expect(alike(image(100, 100), image(100, 100, [[3, 4, [131, 128, 126]], [50, 60, [124, 128, 128]]]))).toBe(true);
    });

    it("sees a line that changed, or a size", () => {
        const line = Array.from({ length: 100 }, (_, x): [number, number, number[]] => [x, 50, [148, 148, 148]]);
        expect(alike(image(100, 100), image(100, 100, line))).toBe(false);
        expect(alike(image(100, 100), image(100, 99))).toBe(false);
    });

    it("signs frames by their blocks' means, alike within a level", () => {
        expect([...blockMeans(image(20, 16, [[0, 0, [255, 255, 255]]]))]).toEqual([128, 128]);
        const noisy = signature([image(64, 64), image(64, 64, [[1, 1, [131, 131, 131]]])]);
        expect(signaturesAlike(signature([image(64, 64), image(64, 64)]), noisy)).toBe(true);
        const square = Array.from({ length: 64 }, (_, i): [number, number, number[]] => [i % 8, Math.floor(i / 8), [0, 0, 0]]);
        expect(signaturesAlike(signature([image(64, 64), image(64, 64)]), signature([image(64, 64), image(64, 64, square)]))).toBe(false);
        expect(signaturesAlike(signature([image(64, 64)]), signature([image(64, 64), image(64, 64)]))).toBe(false);
    });
});

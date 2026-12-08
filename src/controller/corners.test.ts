// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later

import { describe, expect, it } from "vitest";
import { frameCorners, readDecoration, smallSpacing, SQUARE, titleFont, type CornerWindow, type Decoration } from "./corners.js";

/** A window with a server-side decoration: a 36 px title bar over its client area. */
function decorated(x: number, y: number, width: number, height: number): CornerWindow {
    return { frameGeometry: { x, y, width, height }, clientGeometry: { x, y: y + 36, width, height: height - 36 }, noBorder: false } as CornerWindow;
}

/** A window that draws its own decoration (or has none): its client area is its frame. */
function undecorated(x: number, y: number, width: number, height: number, noBorder = false): CornerWindow {
    return { frameGeometry: { x, y, width, height }, clientGeometry: { x, y, width, height }, noBorder } as CornerWindow;
}

const BREEZE: Decoration = { top: 5, bottom: 5 };
const MATCH = { match: true, radius: 8, decoration: BREEZE };

describe("readDecoration", () => {
    const kwinrc = (values: Record<string, unknown>) => (key: string) => values[key];
    const none = () => undefined;

    it("rounds Breeze's corners by 2.5 × its small spacing: 5 px with the default 10 pt title font", () => {
        // Noto Sans 10 pt: an M 10 px high.
        expect(readDecoration(none, none, 10)).toEqual({ top: 5, bottom: 5 });
        expect(readDecoration(kwinrc({ library: "org.kde.breeze" }), none, 9.6)).toEqual({ top: 5, bottom: 5 });
        // A larger title font: an M 11 px high is made 12, a quarter of it 3.
        expect(readDecoration(none, none, 11)).toEqual({ top: 7.5, bottom: 7.5 });
    });

    it("squares the bottom corners only with no borders and RoundedCorners off", () => {
        const off = kwinrc({ RoundedCorners: "false" });
        // BorderSizeAuto (the default) picks Breeze's recommended size, None.
        expect(readDecoration(none, off, 10)).toEqual({ top: 5, bottom: 0 });
        expect(readDecoration(kwinrc({ BorderSizeAuto: "false", BorderSize: "None" }), off, 10)).toEqual({ top: 5, bottom: 0 });
        expect(readDecoration(kwinrc({ BorderSizeAuto: "false" }), off, 10)).toEqual({ top: 5, bottom: 5 });
        expect(readDecoration(kwinrc({ BorderSizeAuto: "false", BorderSize: "Tiny" }), off, 10)).toEqual({ top: 5, bottom: 5 });
        expect(readDecoration(none, kwinrc({ RoundedCorners: "true" }), 10)).toEqual({ top: 5, bottom: 5 });
    });

    it("gives any other decoration square corners: its radius can't be known", () => {
        expect(readDecoration(kwinrc({ library: "org.kde.kwin.aurorae" }), none, 10)).toEqual({ top: 0, bottom: 0 });
    });

    it("works out KDecoration's small spacing from the M's height: made even, a quarter, at least 2", () => {
        expect([4, 8, 9.6, 10, 11, 12, 15, 16].map(smallSpacing)).toEqual([2, 2, 2, 2, 3, 3, 4, 4]);
    });
});

describe("titleFont", () => {
    it("reads kdeglobals' activeFont: family and point size", () => {
        expect(titleFont(["Noto Sans", "11", "-1", "5", "400"])).toEqual({ family: "Noto Sans", pointSize: 11 });
        expect(titleFont("Inter,9.5,-1,5")).toEqual({ family: "Inter", pointSize: 9.5 });
        for (const unset of [undefined, "", ["Noto Sans"], ["", "10"], "Noto Sans,big"]) expect(titleFont(unset)).toBe(null);
    });
});

describe("frameCorners", () => {
    const a = decorated(8, 8, 628, 784);
    const b = decorated(644, 8, 628, 388);
    const c = decorated(644, 404, 628, 388);

    it("with a radius set, rounds every corner by it, whatever the windows", () => {
        expect(frameCorners(a.frameGeometry, [a], { match: false, radius: 12, decoration: BREEZE })).toEqual({ topLeft: 12, topRight: 12, bottomRight: 12, bottomLeft: 12 });
        expect(frameCorners(a.frameGeometry, [undecorated(8, 8, 628, 784)], { match: false, radius: 0, decoration: BREEZE })).toEqual(SQUARE);
    });

    it("matching the windows, takes the decoration's corners for a decorated window", () => {
        expect(frameCorners(a.frameGeometry, [a], MATCH)).toEqual({ topLeft: 5, topRight: 5, bottomRight: 5, bottomLeft: 5 });
        expect(frameCorners(a.frameGeometry, [a], { ...MATCH, decoration: { top: 5, bottom: 0 } })).toEqual({ topLeft: 5, topRight: 5, bottomRight: 0, bottomLeft: 0 });
        // Fractional frames (scale 1.25) and rounding: within a pixel.
        expect(frameCorners({ x: 7.6, y: 8, width: 628.8, height: 784 }, [a], MATCH)).toEqual({ topLeft: 5, topRight: 5, bottomRight: 5, bottomLeft: 5 });
    });

    it("squares the corners of a window that draws its own decoration or has none", () => {
        expect(frameCorners(a.frameGeometry, [undecorated(8, 8, 628, 784)], MATCH)).toEqual(SQUARE);
        const borderless = { ...a, noBorder: true } as CornerWindow;
        expect(frameCorners(a.frameGeometry, [borderless], MATCH)).toEqual(SQUARE);
        expect(frameCorners(a.frameGeometry, [a], { ...MATCH, decoration: { top: 0, bottom: 0 } })).toEqual(SQUARE);
    });

    it("rounds a floating window's corners as a tiled one's: Breeze's round, its own title bar's square", () => {
        // The frame round the active floating window goes round its frame wherever it is (controller: focusRect).
        const dialog = decorated(413.5, 207, 500, 400);
        expect(frameCorners(dialog.frameGeometry, [dialog], MATCH)).toEqual({ topLeft: 5, topRight: 5, bottomRight: 5, bottomLeft: 5 });
        const own = undecorated(413.5, 207, 500, 400);
        expect(frameCorners(own.frameGeometry, [own], MATCH)).toEqual(SQUARE);
    });

    it("squares the top corners over a stack's tab bar, which is square", () => {
        // The bar, 32 px high, over the member shown: the frame goes round both.
        const member = decorated(644, 40, 628, 356);
        expect(frameCorners({ x: 644, y: 8, width: 628, height: 388 }, [member], MATCH)).toEqual({ topLeft: 0, topRight: 0, bottomRight: 5, bottomLeft: 5 });
    });

    it("rounds a selection's corners where a window has that corner, and squares the empty ones", () => {
        // The right column: b over c.
        expect(frameCorners({ x: 644, y: 8, width: 628, height: 784 }, [b, c], MATCH)).toEqual({ topLeft: 5, topRight: 5, bottomRight: 5, bottomLeft: 5 });
        // a and b: nothing at the bottom right.
        expect(frameCorners({ x: 8, y: 8, width: 1264, height: 784 }, [a, b], MATCH)).toEqual({ topLeft: 5, topRight: 5, bottomRight: 0, bottomLeft: 5 });
        // A window that draws its own decoration at one corner.
        const own = undecorated(644, 404, 628, 388);
        expect(frameCorners({ x: 8, y: 8, width: 1264, height: 784 }, [a, b, own], MATCH)).toEqual({ topLeft: 5, topRight: 5, bottomRight: 0, bottomLeft: 5 });
    });
});

// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The roots the driver has taken over, kept across KWin restarts (held.ts):
// which tiles KWin builds from a tree it saved, and the state file's
// document.

import { LayoutDirection, type Tile } from "kwin-api";
import { describe, expect, it } from "vitest";
import { FakeKWin } from "./fake-kwin.testing.js";
import { builtFrom, builtOf, parseHeld, type Built } from "./held.js";

describe("builtFrom", () => {
    const root = (build: (r: Tile) => void, padding = 8): Tile => {
        const kwin = new FakeKWin();
        const r = kwin.rootTile(kwin.outputs[0]!, kwin.currentDesktop);
        r.padding = padding;
        build(r);
        return r;
    };
    const columns = (widths: number[]) => (r: Tile) => {
        for (let i = 1; i < widths.length; i++) (r.tiles.length === 0 ? r : r.tiles[r.tiles.length - 1]!).split(LayoutDirection.Horizontal);
        let x = 0;
        widths.forEach((w, i) => {
            r.tiles[i]!.relativeGeometry = { x, y: 0, width: w, height: 1 };
            x += w;
        });
    };
    const saved = (widths: number[], padding = 8): Built => ({ padding, tree: { d: LayoutDirection.Horizontal, c: widths.map((w): [number, 0] => [w, 0]) } });

    it("matches the same tree, its last tile stretched by KWin", () => {
        expect(builtFrom(saved([0.3, 0.4, 0.3]), root(columns([0.3, 0.4, 0.3])))).toBe(true);
        expect(builtFrom(saved([0.3, 0.4, 0.29]), root(columns([0.3, 0.4, 0.3])))).toBe(true);
        expect(builtFrom(builtOf(root(() => {})), root(() => {}))).toBe(true);
    });

    it("tells apart another padding, shape, direction or extent", () => {
        const r = root(columns([0.3, 0.4, 0.3]));
        expect(builtFrom(saved([0.3, 0.4, 0.3], 4), r)).toBe(false);
        expect(builtFrom(saved([0.5, 0.5]), r)).toBe(false);
        expect(builtFrom(saved([0.35, 0.35, 0.3]), r)).toBe(false);
        expect(builtFrom({ padding: 8, tree: { d: LayoutDirection.Vertical, c: [[0.3, 0], [0.4, 0], [0.3, 0]] } }, r)).toBe(false);
        expect(builtFrom(saved([0.3, 0.4, 0.3]), root(() => {}))).toBe(false);
    });

    it("takes any extents in a group with a tile below KWin's minimum, which KWin enlarges as it reads it back", () => {
        expect(builtFrom(saved([0.05, 0.6, 0.35]), root(columns([0.15, 0.5, 0.35])))).toBe(true);
    });
});

describe("parseHeld", () => {
    it("reads nothing from anything but a document of its version, saying why, and drops a damaged root on its own", () => {
        expect(parseHeld("")).toEqual({ held: [], problem: null });
        expect(parseHeld("{").problem).toBe("not JSON");
        expect(parseHeld('{"version":2,"roots":[]}').problem).toBe("not a version 1 document");
        const good = { output: "o", desktop: "d", layout: null, minimums: { size: [0, 0], direction: 1, children: [] }, padding: 4, built: [{ padding: 8, tree: 0 }] };
        const { held, problem } = parseHeld(JSON.stringify({ version: 1, roots: [good, { ...good, built: [{ padding: 8, tree: { d: 7, c: [] } }] }, { ...good, layout: { axis: "row", weights: [1], children: [] } }] }));
        expect(problem).toBe("some roots dropped");
        expect(held).toEqual([{ output: "o", desktop: "d", snapshot: { layout: null, minimums: { size: { width: 0, height: 0 }, direction: 1, children: [] }, padding: 4 }, built: [{ padding: 8, tree: 0 }] }]);
    });
});

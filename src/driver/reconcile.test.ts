// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The reconciler on the fake KWin: tile shapes and sizes only (the driver
// assigns windows, index.test.ts).

import { describe, expect, it } from "vitest";
import type { LayoutNode, Rotation } from "../engine/index.js";
import { scenario } from "../engine/notation.testing.js";
import type { QRect } from "kwin-api/qt";
import { FakeKWin } from "./fake-kwin.testing.js";
import { layoutMismatches } from "./layout-check.testing.js";
import { forEachTile, fresh, MINIMUM_SIZE, Reconciler } from "./reconcile.js";
import { rootShape } from "./shape.js";

/** The layout of a tree in the notation; ids count from n1 in every tree, so they collide between trees, as between activities. */
const layout = (text: string): LayoutNode | null => {
    const s = scenario(text);
    return s.engine.layout(s.key);
};

function setup() {
    const kwin = new FakeKWin();
    const root = kwin.rootTile(kwin.outputs[0]!, kwin.currentDesktop);
    root.minimumSize = MINIMUM_SIZE;
    const mirror = fresh(root);
    /** Reconciles the root with l, lets KWin settle, and returns the writes it took. */
    const build = (l: LayoutNode | null): string[] => {
        kwin.writes.length = 0;
        new Reconciler(32 / 900).root(mirror, rootShape(l));
        kwin.flush();
        return kwin.writes.map((w) => w.replace(/^\S+ /, ""));
    };
    return { kwin, root, build };
}

const LAYOUTS = [
    "(empty)",
    "a",
    "stack[a, +b]",
    "row[a, b]",
    "column[a:0.2, b, c:0.5]",
    "row[a, row[b:0.3, c]]",
    "row[column[a, b], column[c, d]]",
    "row[column[a, b], e, column[c, d]]",
    "column[row[a, b], stack[c, d], e]",
    "row[stack[a], column[b, row[c:0.8, d]]:0.7]",
    "column[row[a, column[b, row[c, d]]], e]",
];

describe("Reconciler", () => {
    it.each(LAYOUTS.flatMap((from) => LAYOUTS.map((to) => [from, to])))("%s, then %s", (from, to) => {
        const { root, build } = setup();
        build(layout(from));
        expect(layoutMismatches(root, layout(from))).toEqual([]);
        build(layout(to));
        expect(layoutMismatches(root, layout(to))).toEqual([]);
        expect(build(layout(to)), "the same again").toEqual([]);
    });

    it("nests a same-direction group by splitting across, turning it and rewriting its children (KWIN-NOTES 66)", () => {
        const { root, build } = setup();
        build(layout("row[a, b]"));
        expect(build(layout("row[a, row[b, c]]"))).toEqual(["[1] split", "[1] layoutDirection", "[1,0] relativeGeometry", "[1,1] relativeGeometry"]);
        expect(layoutMismatches(root, layout("row[a, row[b, c]]"))).toEqual([]);
    });

    it("turns a group by setting its direction, then rewriting its children first to last, keeping their shares (KWIN-NOTES 4)", () => {
        const { build } = setup();
        build(layout("row[a:0.3, b]"));
        expect(build(layout("column[a:0.3, b]"))).toEqual(["[] layoutDirection", "[0] relativeGeometry", "[1] relativeGeometry"]);
    });

    it("rotates a group (D18): reversed leaves are relabelled, written once each; a group that changes side is rebuilt beside a leaf", () => {
        const { root, build } = setup();
        const s = scenario("row[x:0.4, column[a:0.3, b:0.7]:0.6]");
        const rotate = (win: string, dir: Rotation) => {
            s.engine.apply([{ kind: "focus", win }, { kind: "rotate", ws: s.key, dir }]);
            return build(s.engine.layout(s.key));
        };
        build(s.engine.layout(s.key));
        const column = root.tiles[1];
        // The column turns into row[b, a]: its two leaves stay, b in the first.
        expect(rotate("a", "clockwise")).toEqual(["[1] layoutDirection", "[1,0] relativeGeometry", "[1,1] relativeGeometry"]);
        expect(layoutMismatches(root, s.engine.layout(s.key))).toEqual([]);
        expect(rotate("a", "counterclockwise")).toEqual(["[1] layoutDirection", "[1,0] relativeGeometry", "[1,1] relativeGeometry"]);
        expect(root.tiles[1]).toBe(column);
        // The root turns into column[column[a, b], x]: the column is made again from x's tile, which splits, and the old one goes.
        expect(rotate("x", "counterclockwise")).toEqual([
            "[] layoutDirection", "[0] relativeGeometry", "[1] relativeGeometry", "[0] split", "[2] remove",
            "[0] split", "[0] layoutDirection", "[0,0] relativeGeometry", "[0,1] relativeGeometry", "[0] relativeGeometry", "[0,0] relativeGeometry",
        ]);
        expect(layoutMismatches(root, s.engine.layout(s.key))).toEqual([]);
        expect(rotate("x", "clockwise")).toEqual(["[] layoutDirection", "[0] relativeGeometry", "[1] relativeGeometry", "[1] split", "[0] remove", "[1] split", "[0] relativeGeometry", "[1] relativeGeometry", "[1,0] relativeGeometry"]);
        expect(layoutMismatches(root, s.engine.layout(s.key))).toEqual([]);
    });

    const ROTATIONS: Rotation[] = ["clockwise", "clockwise", "clockwise", "clockwise", "clockwise", "counterclockwise", "counterclockwise", "clockwise"];
    it.each(["row[x*:0.2, stack[a, +b]:0.3, c:0.5]", "column[row[a, b]:0.6, x*:0.4]", "row[x*:0.3, column[a, row[b, c]]]"])("rotates %s round and back, holding each layout, its tiles exactly at the output's edges", (text) => {
        const { root, build } = setup();
        const s = scenario(text);
        build(s.engine.layout(s.key));
        for (const dir of ROTATIONS) {
            s.engine.apply([{ kind: "rotate", ws: s.key, dir }]);
            build(s.engine.layout(s.key));
            expect(layoutMismatches(root, s.engine.layout(s.key))).toEqual([]);
            // KWin pads a window fully only at an edge its tile reaches exactly (KWIN-NOTES.md 6); its own
            // edge moves can leave a tile a rounding error short (0.3 + 0.6999999999999997), which the driver corrects.
            const short: QRect[] = [];
            forEachTile(root, (t) => {
                const r = t.relativeGeometry;
                if ([r.x + r.width, r.y + r.height].some((e) => e < 1 && e > 1 - 1e-9)) short.push(r);
            });
            expect(short).toEqual([]);
        }
    });

    it("turns a leaf into a group and a group into a leaf in place, splitting before it removes", () => {
        const { build } = setup();
        build(layout("row[a, column[b, c]]"));
        // The leaf nests; the column, left with one leaf, collapses into it (KWIN-NOTES 23).
        expect(build(layout("row[column[d, e], f]"))).toEqual(["[0] split", "[1,1] remove"]);
    });

    it("between two groups, where there is no leaf to split, flattens a neighbour and rebuilds it", () => {
        const { root, build } = setup();
        build(layout("row[column[a, b], column[c, d]]"));
        const right = root.tiles[1];
        // The left column collapses into a leaf, which splits for e, then nests again.
        expect(build(layout("row[column[a, b], e, column[c, d]]"))).toEqual(["[0,1] remove", "[0] split", "[0] split", "[0] relativeGeometry", "[1] relativeGeometry"]);
        expect(root.tiles[2]).toBe(right);
    });

    it("keeps a stack's header at the tab bar's height, at most half the stack", () => {
        const { root, build } = setup();
        build(layout("column[a:0.02, stack[b, c]]"));
        expect(layoutMismatches(root, layout("column[a:0.02, stack[b, c]]"))).toEqual([]);
        expect(root.tiles[1]!.tiles[0]!.absoluteGeometry.height).toBe(32);
        build(layout("column[a:0.98, stack[b, c]]"));
        expect(root.tiles[1]!.tiles.map((t) => t.relativeGeometry.height)).toEqual([0.01, 0.01].map((h) => expect.closeTo(h, 12)));
    });
});

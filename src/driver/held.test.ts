// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The roots the driver has taken over, kept across KWin restarts (held.ts):
// a root that still holds a tree an earlier run built gets the user's
// layout from then back; any other root is the user's. Which tiles KWin
// builds from a tree it saved, and the state file's document.

import { LayoutDirection, type Tile, type Window } from "kwin-api";
import { describe, expect, it } from "vitest";
import type { LayoutNode, WorkspaceKey } from "../engine/index.js";
import { FakeKWin } from "./fake-kwin.testing.js";
import { BUILT_KEPT, builtFrom, builtOf, parseHeld, serialiseHeld, type Built } from "./held.js";
import { Driver } from "./index.js";

const KEY: WorkspaceKey = { activity: "a", output: "Virtual-0", desktop: "desktop-1" };
const slot = (id: string, win: string): LayoutNode => ({ kind: "slot", id, windows: [win], visible: win, header: false });
const ROW: LayoutNode = { kind: "split", id: "n1", axis: "row", weights: [0.5, 0.5], children: [slot("n2", "a"), slot("n3", "b")] };
const STACK: LayoutNode = { kind: "split", id: "n1", axis: "row", weights: [0.5, 0.5], children: [slot("n2", "a"), { kind: "slot", id: "n3", windows: ["b", "c"], visible: "b", header: true }] };

function layoutOf(t: Tile): unknown {
    const r = t.relativeGeometry;
    const n = (x: number) => Math.round(x * 1e6) / 1e6;
    return { dir: t.tiles.length > 0 ? t.layoutDirection : null, rel: [r.x, r.y, r.width, r.height].map(n), padding: t.padding, children: t.tiles.map(layoutOf) };
}

/** The user's layout: a column of 0.3 and a split one, padding 6, b in the first tile. */
function user(root: Tile, b: Window): void {
    root.split(LayoutDirection.Horizontal);
    root.tiles[0]!.relativeGeometry = { x: 0, y: 0, width: 0.3, height: 1 };
    root.tiles[1]!.split(LayoutDirection.Vertical);
    root.padding = 6;
    root.tiles[0]!.manage(b);
}

function setup() {
    const kwin = new FakeKWin({ desktops: 2 });
    const windows = new Map<string, Window>();
    for (const c of ["a", "b", "c"]) windows.set(c, kwin.addWindow({ caption: c, desktops: [kwin.currentDesktop] }));
    const root = kwin.rootTile(kwin.outputs[0]!, kwin.currentDesktop);
    user(root, windows.get("b")!);
    kwin.flush();
    const before = layoutOf(root);
    const driver = (held?: string) => new Driver(kwin.workspace, { window: (ref) => windows.get(ref) ?? null, ref: (w) => w.caption, held: held === undefined ? undefined : parseHeld(held).held });
    return { kwin, root, before, driver };
}

describe("held roots", () => {
    it("keep the user's layout without windows, and each tree built since, once, as KWin saves it", () => {
        const t = setup();
        const d = t.driver();
        d.apply(KEY, ROW);
        d.apply(KEY, ROW);
        d.apply(KEY, STACK);
        const [h] = d.heldRoots();
        expect(h?.snapshot.layout).toMatchObject({ kind: "split", children: [{ kind: "slot", windows: [] }, { kind: "split" }] });
        expect(h?.snapshot.padding).toBe(6);
        expect(h?.built.map((b) => b.tree)).toEqual([
            { d: LayoutDirection.Horizontal, c: [[0.5, 0], [0.5, 0]] },
            { d: LayoutDirection.Horizontal, c: [[0.5, 0], [0.5, { d: LayoutDirection.Vertical, c: [[expect.any(Number), 0], [expect.any(Number), 0]] }]] },
        ]);
        // What is written reads back the same.
        const text = serialiseHeld(d.heldRoots());
        expect(serialiseHeld(parseHeld(text).held)).toBe(text);
    });

    it("give a later run the user's layout back for a root still holding a tree built there, shown or not, applied first or not", () => {
        for (const applied of [false, true]) {
            const t = setup();
            const first = t.driver();
            first.apply(KEY, STACK);
            // A crash: the first run never puts anything back.
            const second = t.driver(serialiseHeld(first.heldRoots()));
            if (applied) second.apply(KEY, ROW);
            second.restore();
            t.kwin.flush();
            expect(layoutOf(t.root), `applied: ${applied}`).toEqual(t.before);
            // Kept: KWin may not have saved the user's layout yet.
            expect(second.heldRoots()).toHaveLength(1);
        }
    });

    it("recognise a tree built in part of the work area, its spacer tiles included (PLAN.md, Maximum window size)", () => {
        const t = setup();
        const first = t.driver();
        first.apply(KEY, ROW, { x: 400, y: 0, width: 800, height: 900 });
        expect(t.root.tiles).toHaveLength(3);
        expect(first.heldRoots()[0]?.built.at(-1)?.tree).toEqual({ d: LayoutDirection.Horizontal, c: [[0.25, 0], [0.5, { d: LayoutDirection.Horizontal, c: [[0.25, 0], [0.25, 0]] }], [0.25, 0]] });
        const second = t.driver(serialiseHeld(first.heldRoots()));
        expect(second.heldRoots()).toHaveLength(1);
        second.release(KEY);
        t.kwin.flush();
        expect(layoutOf(t.root)).toEqual(t.before);
    });

    it("put the user's layout back when tiling is off there in the later run", () => {
        const t = setup();
        const first = t.driver();
        first.apply(KEY, ROW);
        t.driver(serialiseHeld(first.heldRoots())).release(KEY);
        t.kwin.flush();
        expect(layoutOf(t.root)).toEqual(t.before);
    });

    it("leave a root holding anything else alone: the user's own layout, made while Tessellate didn't run, is what comes back", () => {
        const t = setup();
        const first = t.driver();
        first.apply(KEY, ROW);
        first.restore();
        t.kwin.editSplit(t.root.tiles[0]!, LayoutDirection.Vertical);
        t.kwin.flush();
        const edited = layoutOf(t.root);
        const second = t.driver(serialiseHeld(first.heldRoots()));
        expect(second.heldRoots()).toEqual([]);
        second.apply(KEY, ROW);
        second.restore();
        t.kwin.flush();
        expect(layoutOf(t.root)).toEqual(edited);
    });

    it("keep the last trees built only", () => {
        const t = setup();
        const d = t.driver();
        for (let i = 1; i <= BUILT_KEPT + 2; i++) d.apply(KEY, { ...ROW, weights: [i / 20, 1 - i / 20] });
        expect(d.heldRoots()[0]?.built.map((b) => b.tree !== 0 && b.tree.c[0]![0])).toEqual(Array.from({ length: BUILT_KEPT }, (_, i) => (i + 3) / 20));
    });

    it("keep each tree once, a tree built again as the newest: a drag's preview builds the same few again and again", () => {
        const t = setup();
        const d = t.driver();
        for (const w of [0.5, 0.3, 0.5, 0.3, 0.5]) d.apply(KEY, { ...ROW, weights: [w, 1 - w] });
        expect(d.heldRoots()[0]?.built.map((b) => b.tree !== 0 && b.tree.c[0]![0])).toEqual([0.3, 0.5]);
    });
});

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

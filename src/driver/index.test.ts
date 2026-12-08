// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The driver against the fake KWin: layouts the engine makes, written into
// tiles with KWin's constraints, checked by what KWin's tiles then hold.

import { Edge, LayoutDirection, type Tile, type Window } from "kwin-api";
import { describe, expect, it } from "vitest";
import { wsKey, type Command, type LayoutNode, type Rect, type WorkspaceKey } from "../engine/index.js";
import { scenario } from "../engine/notation.testing.js";
import { FakeKWin, type FakeKWinOptions } from "./fake-kwin.testing.js";
import { Driver, type DriverOptions } from "./index.js";
import { layoutMismatches } from "./layout-check.testing.js";

const KEY: WorkspaceKey = { activity: "a", output: "Virtual-0", desktop: "desktop-1" };

/**
 * An engine holding the tree in text, a fake KWin with a window per WinRef
 * (made on first use), and a driver between them. With cap (the engine's
 * maxWindowSize), the engine's work area is the fake's output, and apply
 * puts each layout in the engine's layoutArea.
 */
function setup(text: string, opts: FakeKWinOptions = {}, driverOptions: Partial<DriverOptions> = {}, cap?: { width: number; height: number }) {
    const s = scenario(text, cap ? { key: KEY, output: [1600, 900], options: { maxWindowSize: cap } } : { key: KEY });
    const kwin = new FakeKWin(opts);
    const windows = new Map<string, Window>();
    const window = (ref: string): Window => {
        let w = windows.get(ref);
        if (!w) windows.set(ref, (w = kwin.addWindow({ caption: ref })));
        return w;
    };
    const driver = new Driver(kwin.workspace, { window, ...driverOptions });
    const root = kwin.rootTile(kwin.outputs[0]!, kwin.currentDesktop);
    /** Applies the engine's layout of key and lets clients ack; returns the writes it took. */
    const apply = (key: WorkspaceKey = KEY, layout: LayoutNode | null = s.engine.layout(key), area: Rect | null = cap ? s.engine.layoutArea(key) : null): string[] => {
        kwin.writes.length = 0;
        driver.apply(key, layout, area);
        kwin.flush();
        return kwin.writes.map((w) => w.replace(/^\S+ /, ""));
    };
    const check = (layout: LayoutNode | null = s.engine.layout(KEY), tile: Tile = root) => layoutMismatches(tile, layout, { window, windowTiles: true });
    const run = (...cmds: Command[]) => s.engine.apply(cmds);
    return { ...s, kwin, driver, root, window, apply, check, run };
}

const slot = (id: string, win: string): LayoutNode => ({ kind: "slot", id, windows: [win], visible: win, header: false });
const split = (id: string, axis: "row" | "column", children: LayoutNode[]): LayoutNode => ({ kind: "split", id, axis, weights: children.map(() => 1 / children.length), children });

describe("Driver.apply", () => {
    it.each(["a", "row[a, b]", "column[a:0.25, row[b, c:0.7]]", "row[a, row[b, c]]", "row[a:0.3, stack[b, +c]]", "stack[a, +b]", "column[row[a, b], row[c, stack[d, e]], f]"])(
        "builds %s on an empty root, lowering the root's minimum size first",
        (text) => {
            const t = setup(text);
            const writes = t.apply();
            expect(t.check()).toEqual([]);
            expect(writes[0]).toBe("[] minimumSize");
            expect(t.apply(), "applying it again").toEqual([]);
        },
    );

    it("pads the root with the gap (8 px) once, before any split: inner and outer gaps are equal, and re-applying writes nothing", () => {
        const t = setup("row[a, column[b, c]]");
        const frames = () => ["a", "b", "c"].map((w) => t.window(w).frameGeometry);
        expect(t.apply().slice(0, 3)).toEqual(["[] minimumSize", "[] padding", "[] split"]);
        expect(frames()).toEqual([
            { x: 8, y: 8, width: 788, height: 884 },
            { x: 804, y: 8, width: 788, height: 438 },
            { x: 804, y: 454, width: 788, height: 438 },
        ]);
        expect(t.apply()).toEqual([]);
        // The user's own padding (the Meta+T editor's) stands, through rebuilds too.
        t.root.padding = 12;
        t.root.tiles[1]!.tiles[0]!.remove();
        t.run({ kind: "remove", win: "c" });
        expect(t.apply()).not.toContain("[] padding");
        expect(t.root.padding).toBe(12);
    });

    it("takes the gap from its options, and writes nothing for a root that already has it", () => {
        expect(setup("row[a, b]", {}, { gap: 12 }).apply()).toContain("[] padding");
        const t = setup("row[a, b]", {}, { gap: 4 });
        expect(t.apply()).not.toContain("[] padding");
        expect(t.window("b").frameGeometry).toEqual({ x: 802, y: 4, width: 794, height: 892 });
    });

    it("puts a new gap on each root it has built on its next write, over the user's padding, once", () => {
        const t = setup("row[a, b]");
        t.apply();
        t.root.padding = 12;
        t.driver.configure({ gap: 8 });
        expect(t.apply()).not.toContain("[] padding");
        t.driver.configure({ gap: 20 });
        expect(t.apply()).toContain("[] padding");
        expect(t.window("b").frameGeometry).toEqual({ x: 810, y: 20, width: 770, height: 860 });
        t.root.padding = 6;
        expect(t.apply()).not.toContain("[] padding");
        expect(t.root.padding).toBe(6);
    });

    it("empties the root for no layout, untiling its windows", () => {
        const t = setup("row[a, b]");
        t.apply();
        t.run({ kind: "remove", win: "a" }, { kind: "remove", win: "b" });
        expect(t.apply()).toEqual(["[0] unmanage a", "[0] remove", "[0] unmanage b", "[0] remove"]);
        expect(t.check(null)).toEqual([]);
        expect([t.window("a").tile, t.window("b").tile]).toEqual([null, null]);
    });

    it("reorders windows by reassigning them, not by restructuring tiles", () => {
        const t = setup("(empty)");
        const row = (...ids: string[]): LayoutNode => split("g", "row", ids.map((id) => slot(id, `w${id}`)));
        t.apply(KEY, row("1", "2", "3"));
        expect(t.apply(KEY, row("2", "1", "3"))).toEqual(["[0] manage w2", "[1] manage w1"]);
        expect(t.check(row("2", "1", "3"))).toEqual([]);
    });

    it("removes a closed window's tile and leaves the other windows where they are", () => {
        const t = setup("row[a, b, c]");
        t.apply();
        t.kwin.closeWindow(t.window("b"));
        t.run({ kind: "remove", win: "b" });
        // KWin gives b's space to a and c, split at its centre (KWIN-NOTES 23): just what the layout wants.
        expect(t.apply()).toEqual(["[1] remove"]);
        expect(t.check()).toEqual([]);
    });

    it("turns the root to the axis of a group made from its only child itself, so KWin's split needn't (it doesn't before 6.7.5, KWIN-NOTES.md 2)", () => {
        for (const splitTurnsParent of [true, false]) {
            const t = setup("a", { splitTurnsParent });
            t.apply();
            const column = split("x", "column", [slot("a", "a"), slot("b", "b")]);
            t.apply(KEY, column);
            expect([splitTurnsParent, t.root.layoutDirection, t.check(column)]).toEqual([splitTurnsParent, 2, []]);
        }
    });

    it("nests the focused window's tile in place for a new window", () => {
        const t = setup("row[a*, b]");
        t.apply();
        t.run({ kind: "add", ws: KEY, win: "c" });
        expect(t.tree()).toBe("row[column[a, c], b]");
        expect(t.apply()).toEqual(["[0] split", "[0,1] manage c"]);
        expect(t.check()).toEqual([]);
    });

    it("keeps a stack's header at the tab bar's height, also after stacking and unstacking (PLAN.md, Window stacks)", () => {
        const t = setup("row[a*, b]", { outputs: [{ name: "Virtual-0", geometry: { x: 0, y: 0, width: 1600, height: 900 }, workArea: { x: 0, y: 0, width: 1600, height: 800 } }] });
        t.apply();
        t.run({ kind: "toggleStack", ws: KEY });
        expect(t.tree()).toBe("row[stack[+a], b]");
        expect(t.apply()).toEqual(["[0] split", "[0,0] relativeGeometry", "[0,1] manage a"]);
        expect(t.check()).toEqual([]);
        expect(t.root.tiles[0]!.tiles[0]!.relativeGeometry.height).toBeCloseTo(32 / 800, 12);
        expect(t.root.tiles[0]!.tiles[0]!.absoluteGeometry.height).toBe(32);
        t.run({ kind: "toggleStack", ws: KEY });
        // The body's windows come out before KWin collapses the column into it (KWIN-NOTES.md 105).
        expect(t.apply()).toEqual(["[0,1] unmanage a", "[0,0] remove", "[0] manage a"]);
        expect(t.check()).toEqual([]);
    });

    it("ends a stack's body exactly at the output's edge, where KWin keeps it: applying the same layout again writes nothing", () => {
        // 0.465 + 32/900 + (0.535 - 32/900) is 0.9999999999999999: a body
        // written as the column's height less the header's would end a
        // rounding error short of the output's edge, which KWin puts back
        // at 1 (KWIN-NOTES.md 24), so every apply wrote it again.
        const t = setup("column[a:0.465, stack[b, +c]]", {}, { minimumSize: () => ({ width: 360, height: 240 }) });
        t.apply();
        expect(t.check()).toEqual([]);
        expect(t.apply(), "applying it again").toEqual([]);
    });

    it("tabBarRect: the stack's header less its padding, down to its members' frames; null for anything else", () => {
        const t = setup("column[a, row[stack[b, +c], d]]");
        t.apply();
        const stack = t.root.tiles[1]!.tiles[0]!;
        type Split = Extract<LayoutNode, { kind: "split" }>;
        const row = (t.engine.layout(KEY) as Split).children[1] as Split;
        const stackId = row.children[0]!.id;
        const bar = t.driver.tabBarRect(KEY, stackId);
        // 8 px at the output's left edge, 4 between tiles; the header is 32 px, the frame starts 4 px into the body.
        expect(bar).toEqual({ x: 8, y: stack.absoluteGeometry.y + 4, width: 800 - 12, height: 32 });
        expect(t.window("c").frameGeometry).toMatchObject({ x: bar!.x, y: bar!.y + bar!.height, width: bar!.width });
        expect([t.driver.tabBarRect(KEY, row.id), t.driver.tabBarRect({ ...KEY, desktop: "nowhere" }, stackId)]).toEqual([null, null]);
        // At the output's top edge the header's full padding is above the bar.
        const top = setup("row[stack[+a], b]");
        top.apply();
        const topId = (top.engine.layout(KEY) as Split).children[0]!.id;
        expect(top.driver.tabBarRect(KEY, topId)).toEqual({ x: 8, y: 8, width: 800 - 12, height: 28 });
    });

    it("unmanages windows that leave the layout, and moves windows between outputs", () => {
        const outputs = [
            { name: "Virtual-0", geometry: { x: 0, y: 0, width: 1600, height: 900 } },
            { name: "Virtual-1", geometry: { x: 1600, y: 0, width: 1600, height: 900 } },
        ];
        const t = setup("row[a*, b, c]", { outputs });
        const other = { ...KEY, output: "Virtual-1" };
        t.apply();
        t.run({ kind: "park", win: "c", reason: "maximised" }, { kind: "moveTo", from: KEY, to: other, side: "left" });
        expect([t.tree(), t.engine.layout(other)?.kind]).toEqual(["b", "slot"]);
        t.apply(other);
        t.apply();
        expect(t.check()).toEqual([]);
        expect(t.check(t.engine.layout(other), t.kwin.rootTile(t.kwin.outputs[1]!, t.kwin.currentDesktop))).toEqual([]);
        expect(t.window("c").tile).toBeNull();
    });

    it("rebuilds the root for another activity's layout, since activities share it (KWIN-NOTES 27)", () => {
        const t = setup("row[a, b]");
        t.apply();
        const before = t.root.tiles;
        const b = { ...KEY, activity: "b" };
        const layout = split("n1", "row", [slot("n2", "c"), slot("n3", "d")]);
        t.apply(b, layout);
        expect(t.check(layout)).toEqual([]);
        expect(t.root.tiles.filter((x) => before.indexOf(x) >= 0)).toEqual([]);
        expect([t.window("a").tile, t.window("b").tile]).toEqual([null, null]);
        expect(t.driver.readBack(KEY)).toBeNull();
    });

    it("rebuilds tiles changed behind its back (the Meta+T editor)", () => {
        const t = setup("row[a, column[b, c]]");
        t.apply();
        t.root.tiles[1]!.tiles[0]!.remove();
        expect(t.driver.readBack(KEY)).toBeNull();
        t.apply();
        expect(t.check()).toEqual([]);
    });

    it("does nothing for an output or desktop KWin doesn't have, and refuses to apply from inside its own writes", () => {
        const t = setup("row[a, b]");
        t.apply({ ...KEY, output: "gone" });
        expect(t.kwin.writes).toEqual([]);
        t.root.childTilesChanged.connect(() => t.driver.apply(KEY, null));
        expect(() => t.apply()).toThrow("called while applying");
        expect(t.driver.applying).toBe(false);
    });
});

describe("echoes and read-back", () => {
    it("tile signals fire while applying; window signals come later and match assignedTile", () => {
        const t = setup("row[a, column[b, c]]");
        const during: boolean[] = [];
        const tileChanged: [string, boolean][] = [];
        t.root.childTilesChanged.connect(() => during.push(t.driver.applying));
        t.root.layoutModified.connect(() => during.push(t.driver.applying));
        for (const name of ["a", "b", "c"]) t.window(name).tileChanged.connect((tile) => tileChanged.push([name, tile === t.driver.assignedTile(name)]));
        t.driver.apply(KEY, t.engine.layout(KEY));
        expect([during.length > 0, during.every((x) => x), tileChanged]).toEqual([true, true, []]);
        t.kwin.flush();
        expect(tileChanged.sort()).toEqual([["a", true], ["b", true], ["c", true]]);
        expect(t.driver.assignedTile("a")).toBe(t.root.tiles[0]);
    });

    it("its own writes read back as no change", () => {
        const t = setup("row[a:0.3, column[b:0.6, stack[c, d]], e]");
        t.apply();
        expect(t.engine.apply([t.driver.readBack(KEY)!])).toEqual(new Set());
    });

    it.each<[string, (root: Tile) => void, string]>([
        ["dragging an edge", (root) => root.tiles[0]!.resizeByPixels(160, Edge.RightEdge), "row[a:0.6, column[b, c]:0.4]"],
        ["the editor setting a tile's geometry", (root) => (root.tiles[1]!.tiles[0]!.relativeGeometry = { x: 0.5, y: 0, width: 0.5, height: 0.75 }), "row[a, column[b:0.75, c:0.25]]"],
    ])("%s reads back into weights the engine takes; applying them writes nothing", (_what, edit, tree) => {
        const t = setup("row[a, column[b, c]]");
        t.apply();
        edit(t.root);
        expect(t.engine.apply([t.driver.readBack(KEY)!])).toEqual(new Set([wsKey(KEY)]));
        expect(t.tree()).toBe(tree);
        expect(t.apply()).toEqual([]);
        expect(t.check()).toEqual([]);
    });

    it("dragging the a|b edge of a mirrored group, which b absorbs (KWIN-NOTES 67), reads back as COSMIC's rescale; the next apply moves c into place", () => {
        const t = setup("row[a, row[b, c]]");
        t.apply();
        t.root.tiles[0]!.resizeByPixels(-400, Edge.RightEdge);
        expect(t.root.tiles[1]!.tiles.map((x) => x.relativeGeometry.width)).toEqual([0.5, 0.25]);
        expect(t.engine.apply([t.driver.readBack(KEY)!])).toEqual(new Set([wsKey(KEY)]));
        expect(t.tree()).toBe("row[a:0.25, row[b, c]:0.75]");
        // Writing b moves the b|c edge, so c needs no write of its own (KWIN-NOTES.md 24).
        expect(t.apply()).toEqual(["[1,0] relativeGeometry"]);
        expect(t.root.tiles[1]!.tiles.map((x) => x.relativeGeometry.width)).toEqual([0.375, 0.375]);
        expect(t.check()).toEqual([]);
        expect(t.engine.apply([t.driver.readBack(KEY)!])).toEqual(new Set());
    });
});

describe("minimum sizes (KWIN-NOTES.md 102, 103)", () => {
    // 1600x900 output: COSMIC's 360x240 is 0.225 x 0.2667 of it.
    const MIN = { width: 360, height: 240 };
    const mins = (tile: Tile): unknown => ({ min: [tile.minimumSize.width, tile.minimumSize.height].map((x) => Math.round(x * 1e4) / 1e4), tiles: tile.tiles.map(mins) });

    it("gives each tile its windows' minimum between writes, capped at its size, and takes them off before the next change", () => {
        const asked: WorkspaceKey[] = [];
        const t = setup("row[a*, row[b:0.8, c], stack[d, +e]]", {}, { minimumSize: (ws) => {
            asked.push(ws);
            return MIN;
        } });
        t.apply();
        expect(asked, "the minimum of the workspace applied").toEqual([KEY]);
        expect(t.check()).toEqual([]);
        // c is 0.0667 wide, below the minimum: it keeps that; the stack's header and body get 0.
        expect(mins(t.root)).toEqual({ min: [0, 0], tiles: [
            { min: [0.225, 0.2667], tiles: [] },
            { min: [0.2917, 0.2667], tiles: [{ min: [0.225, 0.2667], tiles: [] }, { min: [0.0667, 0.2667], tiles: [] }] },
            { min: [0.225, 0.2667], tiles: [{ min: [0, 0], tiles: [] }, { min: [0, 0], tiles: [] }] },
        ] });
        expect(t.apply(), "applying it again").toEqual([]);
        t.run({ kind: "resize", ws: KEY, dir: "left", step: 48 });
        const writes = t.apply();
        expect(writes.indexOf("[0] minimumSize")).toBeLessThan(writes.findIndex((w) => w.endsWith("relativeGeometry")));
        expect(t.check()).toEqual([]);
    });

    it("so KWin refuses a drag that would take a window below it, and the driver still writes anything", () => {
        const t = setup("row[a, b]", {}, { minimumSize: () => MIN });
        t.apply();
        t.root.tiles[0]!.resizeByPixels(500, Edge.RightEdge);
        expect(t.root.tiles[0]!.relativeGeometry.width).toBe(0.5);
        t.root.tiles[0]!.resizeByPixels(400, Edge.RightEdge);
        expect(t.root.tiles[0]!.relativeGeometry.width).toBe(0.75);
        const layout: LayoutNode = { kind: "split", id: "s", axis: "row", weights: [0.95, 0.05], children: [slot("x", "a"), slot("y", "b")] };
        t.apply(KEY, layout);
        expect(t.check(layout)).toEqual([]);
    });

    it("resizing() drops the dragged tile's own minimum along each axis whose leading edge the pointer is nearer; the next apply puts it back", () => {
        const t = setup("row[a, b]", {}, { minimumSize: () => MIN });
        t.apply();
        const b = t.window("b");
        t.driver.resizing("b", { x: b.frameGeometry.x - 1, y: b.frameGeometry.y + 700 });
        expect([t.root.tiles[1]!.minimumSize.width, t.root.tiles[1]!.minimumSize.height]).toEqual([0, 240 / 900]);
        t.root.tiles[1]!.resizeByPixels(600, Edge.LeftEdge);
        expect(t.root.tiles[1]!.relativeGeometry.width).toBeCloseTo(0.125, 9);
        t.driver.resizing("a", { x: 799, y: 10 });
        expect([t.root.tiles[0]!.minimumSize.width, t.root.tiles[0]!.minimumSize.height]).toEqual([0.225, 0]);
        // The drag moved b's edge: off, the write that puts it back, then on.
        expect(t.apply()).toEqual(["[0] minimumSize", "[1] minimumSize", "[0] relativeGeometry", "[0] minimumSize", "[1] minimumSize"]);
        expect([t.root.tiles[1]!.minimumSize.width, t.root.tiles[1]!.minimumSize.height]).toEqual([0.225, 240 / 900]);
        t.driver.resizing("nobody", { x: 0, y: 0 });
    });

    it("restore() puts the user's own minimum sizes back", () => {
        const t = setup("row[a, b]", {}, { minimumSize: () => MIN });
        t.root.split(1 as never);
        t.root.tiles[0]!.minimumSize = { width: 0.1, height: 0.2 };
        const before = mins(t.root);
        t.apply();
        expect(mins(t.root)).not.toEqual(before);
        t.driver.restore();
        expect(mins(t.root)).toEqual(before);
    });
});

describe("Driver: title bars", () => {
    it("hides them on the windows it tiles only, and restore() gives them back, never hiding those of the user's own tiles", () => {
        const kwin = new FakeKWin();
        const windows = new Map(["a", "b", "u"].map((c) => [c, kwin.addWindow({ caption: c, titleBar: 30 })]));
        const root = kwin.rootTile(kwin.outputs[0]!, kwin.currentDesktop);
        // The user's own layout: u in the first of two tiles (the Meta+T editor's).
        root.split(1 as never);
        root.tiles[0]!.manage(windows.get("u")!);
        kwin.flush();
        const driver = new Driver(kwin.workspace, { window: (ref) => windows.get(ref) ?? null, ref: (w) => w.caption, hideTitleBars: true });
        const bars = () => [...windows.values()].map((w) => `${w.caption}:${w.noBorder ? "hidden" : "shown"}`);
        driver.apply(KEY, split("g", "row", [slot("1", "a"), slot("2", "b")]));
        driver.finish();
        kwin.flush();
        expect(bars()).toEqual(["a:hidden", "b:hidden", "u:shown"]);
        driver.restore();
        kwin.flush();
        expect([bars(), root.tiles[0]!.windows.map((w) => w.caption)]).toEqual([["a:shown", "b:shown", "u:shown"], ["u"]]);
    });
});

describe("the spacer wrapper (PLAN.md, Maximum window size)", () => {
    // 1600x900 output; the gap is 8 px.
    const n = (x: number) => Math.round(x * 1e4) / 1e4;
    /** The tiles: a leaf as its windows (_ for none) and relative x,y WxH; a group as row or column of its children. */
    const show = (t: Tile): string => {
        const r = t.relativeGeometry;
        if (t.tiles.length > 0) return `${t.layoutDirection === LayoutDirection.Horizontal ? "row" : "column"}[${t.tiles.map(show).join(", ")}]`;
        return `${t.windows.map((w) => w.caption).join("+") || "_"} ${n(r.x)},${n(r.y)} ${n(r.width)}x${n(r.height)}`;
    };
    const frame = (w: Window) => ({ ...w.frameGeometry });
    const WIDE = { width: 400, height: 0 };

    it("isn't there when the layout fills the work area: the same tiles and writes as with no area", () => {
        const t = setup("row[a, column[b, c]]");
        const writes = t.apply(KEY, t.engine.layout(KEY), { x: 0, y: 0, width: 1600, height: 900 });
        const u = setup("row[a, column[b, c]]");
        expect(writes).toEqual(u.apply());
        expect(show(t.root)).toBe(show(u.root));
        expect(t.check()).toEqual([]);
    });

    it("puts one window in the middle at the cap, a spacer either side; its frame has half the gap there", () => {
        const t = setup("a", {}, {}, WIDE);
        t.apply();
        expect(show(t.root)).toBe("row[_ 0,0 0.375x1, a 0.375,0 0.25x1, _ 0.625,0 0.375x1]");
        expect(frame(t.window("a"))).toEqual({ x: 604, y: 8, width: 392, height: 884 });
        expect(t.driver.want("a")).toEqual(frame(t.window("a")));
        expect(t.apply(), "applying it again").toEqual([]);
        expect(t.engine.apply([t.driver.readBack(KEY)!]), "its own writes read back as no change").toEqual(new Set());
    });

    it("rewrites the spacers as the layout grows, keeping their tiles, and drops them once it fills the work area", () => {
        const t = setup("row[a, b, c, d]", {}, {}, WIDE);
        const steps: [LayoutNode | null, Rect | null][] = [];
        for (const win of ["d", "c", "b"]) {
            steps.unshift([t.engine.layout(KEY), t.engine.layoutArea(KEY)]);
            t.run({ kind: "remove", win });
        }
        t.apply();
        const [left, right] = [t.root.tiles[0], t.root.tiles[2]];
        const wrapped = [
            "row[_ 0,0 0.25x1, row[a 0.25,0 0.25x1, b 0.5,0 0.25x1], _ 0.75,0 0.25x1]",
            "row[_ 0,0 0.125x1, row[a 0.125,0 0.25x1, b 0.375,0 0.25x1, c 0.625,0 0.25x1], _ 0.875,0 0.125x1]",
        ];
        for (const [i, [layout, area]] of steps.entries()) {
            const writes = t.apply(KEY, layout, area);
            if (i < 2) {
                expect(writes.filter((w) => w.endsWith("remove")), `step ${i}`).toEqual([]);
                expect([t.root.tiles[0], t.root.tiles[2]]).toEqual([left, right]);
                expect(show(t.root)).toBe(wrapped[i]);
            } else expect(t.check(layout)).toEqual([]);
        }
        expect(show(t.root.tiles[0]!)).toBe("a 0,0 0.25x1");
        // b's tile: 400 px from 200 to 600 in row[_, row[a, b, c], _] before, here from 400 to 800.
        expect(frame(t.window("b"))).toEqual({ x: 404, y: 8, width: 392, height: 884 });
    });

    it("caps the height with a column of spacers, and both with a row inside it", () => {
        const t = setup("column[a, b]", {}, {}, { width: 0, height: 300 });
        t.apply();
        expect(show(t.root)).toBe("column[_ 0,0 1x0.1667, column[a 0,0.1667 1x0.3333, b 0,0.5 1x0.3333], _ 0,0.8333 1x0.1667]");
        expect(frame(t.window("a"))).toEqual({ x: 8, y: 154, width: 1584, height: 292 });
        const u = setup("a", {}, {}, { width: 400, height: 300 });
        u.apply();
        expect(show(u.root)).toBe("column[_ 0,0 1x0.3333, row[_ 0,0.3333 0.375x0.3333, a 0.375,0.3333 0.25x0.3333, _ 0.625,0.3333 0.375x0.3333], _ 0,0.6667 1x0.3333]");
        expect(frame(u.window("a"))).toEqual({ x: 604, y: 304, width: 392, height: 292 });
    });

    it("puts monocle's window in one window's size at the cap, centred", () => {
        const t = setup("row[a*, b]", {}, {}, WIDE);
        t.apply();
        t.run({ kind: "toggleMonocle", ws: KEY });
        t.apply();
        expect(show(t.root)).toBe("row[_ 0,0 0.375x1, a+b 0.375,0 0.25x1, _ 0.625,0 0.375x1]");
        expect(frame(t.window("a"))).toEqual({ x: 604, y: 8, width: 392, height: 884 });
        expect(t.window("b").minimized).toBe(true);
    });

    it("reads a drag of an inner edge back into weights, the spacers no node's", () => {
        const t = setup("row[a, b]", {}, {}, WIDE);
        t.apply();
        t.root.tiles[1]!.tiles[0]!.resizeByPixels(40, Edge.RightEdge);
        expect(t.engine.apply([t.driver.readBack(KEY)!])).toEqual(new Set([wsKey(KEY)]));
        expect(t.tree()).toBe("row[a:0.55, b:0.45]");
        expect(t.apply()).toEqual([]);
    });

    it("holds the layout's outer edges: KWin refuses a drag of them, a lone window's from its left edge too, and anything that moves them anyway is put back", () => {
        const MIN = { width: 200, height: 200 };
        const t = setup("row[a, b]", {}, { minimumSize: () => MIN }, WIDE);
        t.apply();
        const before = show(t.root);
        const [a, b] = t.root.tiles[1]!.tiles as [Tile, Tile];
        t.driver.resizing("a", { x: t.window("a").frameGeometry.x, y: 400 });
        expect(a.minimumSize.width).toBe(0);
        a.resizeByPixels(80, Edge.LeftEdge);
        a.resizeByPixels(-80, Edge.LeftEdge);
        b.resizeByPixels(80, Edge.RightEdge);
        b.resizeByPixels(-80, Edge.RightEdge);
        expect(show(t.root)).toBe(before);
        const u = setup("a", {}, { minimumSize: () => MIN }, WIDE);
        u.apply();
        u.driver.resizing("a", { x: u.window("a").frameGeometry.x, y: 400 });
        expect(u.root.tiles[1]!.minimumSize.width).toBe(0.25);
        u.root.tiles[1]!.resizeByPixels(80, Edge.LeftEdge);
        expect(u.root.tiles[1]!.relativeGeometry.x).toBe(0.375);
        // The minimums off (as by another script), the left spacer moved: no read-back, and the next apply puts it back.
        t.root.tiles.forEach((tile) => (tile.minimumSize = { width: 0, height: 0 }));
        t.root.tiles[0]!.relativeGeometry = { x: 0, y: 0, width: 0.3, height: 1 };
        expect(show(t.root)).not.toBe(before);
        expect(t.driver.readBack(KEY)).toBeNull();
        t.apply();
        expect(show(t.root)).toBe(before);
    });

    it("takes a window KWin puts in a spacer out: a tiled one back to its tile, a floating one untiled", () => {
        const t = setup("row[a, b]", {}, {}, WIDE);
        t.apply();
        const spacer = t.root.tiles[0]!;
        const f = t.window("f");
        const at = frame(f);
        spacer.manage(t.window("a"));
        t.root.tiles[2]!.manage(f);
        t.kwin.flush();
        expect(t.driver.holder(spacer)).toEqual(KEY);
        expect(t.driver.holder(t.window("f").tile)).toEqual(KEY);
        expect(t.driver.holder(null)).toBeNull();
        t.apply();
        expect(show(t.root)).toBe("row[_ 0,0 0.25x1, row[a 0.25,0 0.25x1, b 0.5,0 0.25x1], _ 0.75,0 0.25x1]");
        expect([f.tile, frame(f)]).toEqual([null, at]);
    });

    it("leaves no spacer when it gives the root back", () => {
        const t = setup("row[a, b]", {}, {}, WIDE);
        t.apply();
        t.driver.restore();
        expect(t.root.tiles).toEqual([]);
        const u = setup("row[a, b]", {}, {}, WIDE);
        u.apply();
        u.driver.release(KEY);
        expect(u.root.tiles).toEqual([]);
    });
});

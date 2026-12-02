// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Driver.restore: the user's own layout, snapshotted before the driver's
// first write to a root, comes back when Tessellate stops (PLAN.md, UX
// principle 5), with the user's windows in their tiles and the rest untiled.

import { LayoutDirection, type Tile, type Window } from "kwin-api";
import { describe, expect, it } from "vitest";
import type { LayoutNode, WorkspaceKey } from "../engine/index.js";
import { FakeKWin } from "./fake-kwin.testing.js";
import { Driver } from "./index.js";

const KEY: WorkspaceKey = { activity: "a", output: "Virtual-0", desktop: "desktop-1" };

/** Direction, relative geometry, minimum size, padding and windows of every tile, depth first. */
function describeTiles(t: Tile, depth = 0): string[] {
    const r = t.relativeGeometry;
    const n = (x: number) => Math.round(x * 1e6) / 1e6;
    const line = `${"  ".repeat(depth)}${t.layoutDirection} ${n(r.x)},${n(r.y)} ${n(r.width)}x${n(r.height)} min ${t.minimumSize.width} pad ${t.padding} [${t.windows.map((w) => w.caption).join(",")}]`;
    return [line, ...t.tiles.flatMap((c) => describeTiles(c, depth + 1))];
}

function setup(user: (root: Tile, windows: Map<string, Window>) => void) {
    const kwin = new FakeKWin({ desktops: 2 });
    const windows = new Map<string, Window>();
    for (const c of ["a", "b", "c"]) windows.set(c, kwin.addWindow({ caption: c, desktops: [kwin.currentDesktop] }));
    const root = kwin.rootTile(kwin.outputs[0]!, kwin.currentDesktop);
    user(root, windows);
    kwin.flush();
    const before = describeTiles(root);
    const frames = [...windows.values()].map((w) => w.frameGeometry);
    const driver = new Driver(kwin.workspace, { window: (ref) => windows.get(ref) ?? null, ref: (w) => w.caption });
    return { kwin, windows, root, before, frames, driver };
}

const slot = (id: string, win: string): LayoutNode => ({ kind: "slot", id, windows: [win], visible: win, header: false });
const ROW: LayoutNode = { kind: "split", id: "n1", axis: "row", weights: [0.5, 0.5], children: [slot("n2", "a"), { kind: "split", id: "n3", axis: "column", weights: [0.5, 0.5], children: [slot("n4", "b"), slot("n5", "c")] }] };

/** The user's three columns, 0.25/0.5/0.25 (KWin's default), with b in the middle one and a column split in the last. */
function columns(root: Tile, windows: Map<string, Window>): void {
    root.split(LayoutDirection.Horizontal);
    root.tiles[1]!.split(LayoutDirection.Horizontal);
    root.tiles[0]!.relativeGeometry = { x: 0, y: 0, width: 0.25, height: 1 };
    root.tiles[1]!.relativeGeometry = { x: 0.25, y: 0, width: 0.5, height: 1 };
    root.tiles[2]!.split(LayoutDirection.Vertical);
    root.tiles[1]!.manage(windows.get("b")!);
}

describe("Driver.restore", () => {
    it("puts back the user's layout, minimum sizes included, and the user's windows in their tiles; the others go back to their own frames", () => {
        const t = setup(columns);
        t.driver.apply(KEY, ROW);
        t.kwin.flush();
        expect(describeTiles(t.root)).not.toEqual(t.before);
        t.driver.restore();
        t.kwin.flush();
        expect(describeTiles(t.root)).toEqual(t.before);
        expect([...t.windows.values()].map((w) => w.frameGeometry)).toEqual(t.frames);
        expect(t.driver.assignedTile("a")).toBe(null);
    });

    it("puts back the user's padding, not the gap or a padding the user set meanwhile", () => {
        const t = setup((root, windows) => {
            columns(root, windows);
            root.padding = 6;
        });
        t.driver.apply(KEY, ROW);
        expect(t.root.padding).toBe(8);
        t.root.padding = 10;
        t.driver.apply(KEY, ROW);
        t.kwin.writes.length = 0;
        t.driver.restore();
        t.kwin.flush();
        expect(t.kwin.writes.filter((w) => w.endsWith("padding"))).toHaveLength(1);
        expect(describeTiles(t.root)).toEqual(t.before);
        expect(t.windows.get("b")!.frameGeometry.x).toBe(403);
    });

    it("empties a root that had no tiles, and leaves alone a root it never wrote", () => {
        const t = setup(() => {});
        const other = t.kwin.rootTile(t.kwin.outputs[0]!, t.kwin.desktops[1]!);
        other.split(LayoutDirection.Vertical);
        const otherBefore = describeTiles(other);
        t.driver.apply(KEY, ROW);
        t.driver.restore();
        t.kwin.flush();
        expect(describeTiles(t.root)).toEqual(t.before);
        expect(describeTiles(other)).toEqual(otherBefore);
        expect([...t.windows.values()].map((w) => w.tile)).toEqual([null, null, null]);
    });

    it("snapshots only before its first write: a later edit by the user isn't what comes back", () => {
        const t = setup(columns);
        t.driver.apply(KEY, ROW);
        t.kwin.editSplit(t.root.tiles[0]!, LayoutDirection.Vertical);
        t.driver.apply(KEY, ROW);
        t.driver.restore();
        t.kwin.flush();
        expect(describeTiles(t.root)).toEqual(t.before);
    });

    it("leaves a user's window that is now minimised or maximised as it is", () => {
        const t = setup(columns);
        t.driver.apply(KEY, ROW);
        t.kwin.flush();
        const b = t.windows.get("b")!;
        b.setMaximize(true, true);
        t.kwin.flush();
        t.driver.restore();
        t.kwin.flush();
        expect([b.tile, b.maximizeMode]).toEqual([null, 3]);
    });
    it("leaves none of monocle's windows in a tile or minimised, on the desktop shown or not: every window of its one tile comes out (KWIN-NOTES.md 153)", () => {
        const monocle: LayoutNode = { kind: "slot", id: "monocle", windows: ["a", "b", "c"], visible: "a", header: false };
        for (const shown of [true, false]) {
            const t = setup(columns);
            t.driver.apply(KEY, monocle);
            t.kwin.flush();
            expect(["a", "b", "c"].map((c) => t.windows.get(c)!.minimized)).toEqual([false, true, true]);
            if (!shown) t.kwin.setCurrentDesktop(t.kwin.desktops[1]!);
            t.driver.restore();
            t.kwin.flush();
            // b is the user's, back in its tile (on a desktop not shown, only in the tile's list: KWIN-NOTES.md 1).
            const holders = (c: string, tile: Tile = t.root): string[] => [
                ...(tile.windows.indexOf(t.windows.get(c)!) >= 0 ? [tile === t.root.tiles[1] ? "the user's" : "another"] : []),
                ...tile.tiles.flatMap((child) => holders(c, child)),
            ];
            expect(["a", "b", "c"].map((c) => holders(c)), `shown: ${shown}`).toEqual([[], ["the user's"], []]);
            expect(["a", "c"].map((c) => t.windows.get(c)!.tile), `shown: ${shown}`).toEqual([null, null]);
            expect(["a", "b", "c"].map((c) => t.windows.get(c)!.minimized), `shown: ${shown}`).toEqual([false, false, false]);
        }
    });
});

describe("Driver.release", () => {
    it("puts back one root's user layout and forgets it: the next apply snapshots that layout again", () => {
        const t = setup(columns);
        const other = { ...KEY, desktop: "desktop-2" };
        const otherRoot = t.kwin.rootTile(t.kwin.outputs[0]!, t.kwin.desktops[1]!);
        t.driver.apply(KEY, ROW);
        t.driver.apply(other, null);
        t.kwin.flush();
        const otherApplied = describeTiles(otherRoot);
        t.driver.release(KEY);
        t.kwin.flush();
        expect(describeTiles(t.root)).toEqual(t.before);
        expect([t.driver.assignedTile("a"), t.windows.get("a")!.tile]).toEqual([null, null]);
        expect(describeTiles(otherRoot)).toEqual(otherApplied);
        // The user edits the layout while tiling is off; on again and off again gives back the edited one.
        t.kwin.editSplit(t.root.tiles[0]!, LayoutDirection.Vertical);
        const edited = describeTiles(t.root);
        t.driver.apply(KEY, ROW);
        t.kwin.flush();
        expect(t.windows.get("a")!.tile).not.toBeNull();
        t.driver.release(KEY);
        t.driver.release(KEY);
        t.kwin.flush();
        expect(describeTiles(t.root)).toEqual(edited);
    });

    it("puts back each leaf's direction, also on a tile it reused that had another", () => {
        const t = setup(columns);
        const column: LayoutNode = { kind: "split", id: "n1", axis: "row", weights: [0.5, 0.5], children: [{ kind: "split", id: "n2", axis: "column", weights: [0.5, 0.5], children: [slot("n3", "a"), slot("n4", "b")] }, slot("n5", "c")] };
        t.driver.apply(KEY, column);
        // b leaves the column: KWin collapses it into a leaf that keeps the column's direction (KWIN-NOTES.md 23).
        t.driver.apply(KEY, { kind: "split", id: "n1", axis: "row", weights: [0.5, 0.5], children: [slot("n3", "a"), slot("n5", "c")] });
        t.kwin.flush();
        t.driver.release(KEY);
        t.kwin.flush();
        expect(describeTiles(t.root)).toEqual(t.before);
    });
});

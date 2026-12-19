// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { capArb, commandArb, winArb, wsArb } from "./arbitraries.testing.js";
import type { Command, Rotation } from "./commands.js";
import type { DragPreview, DragView, DropTarget } from "./drop.js";
import { Engine } from "./index.js";
import { checkInvariants, checkTiling } from "./invariants.js";
import { checkRemoval } from "./postconditions.testing.js";
import { selectedNode } from "./selection.js";
import { findWindow, forEachNode, nodeWindows, treeWindows } from "./tree.js";
import { createState, group, leaf, stack, workspace, wsKey, type Direction, type EngineState, type Node, type Rect, type Workspace, type WorkspaceKey } from "./types.js";

const key = (desktop: string, activity = "a") => ({ activity, output: "o", desktop });
const area = { x: 0, y: 0, width: 100, height: 100 };

/** Registers each window where it is first found on its activity (as checkInvariants scans). */
function registerAll(s: EngineState): void {
    s.windows.clear();
    s.workspaces.forEach((ws, k) => {
        const register = (win: string, floating: boolean) => {
            const ms = s.windows.get(win) ?? [];
            const onActivity = ms.some((m) => s.workspaces.get(m.ws)?.key.activity === ws.key.activity);
            if (!onActivity) s.windows.set(win, ms.concat([{ ws: k, floating }]));
        };
        forEachNode(ws.root, ({ node }) => nodeWindows(node).forEach((win) => register(win, false)));
        ws.floating.forEach((win) => register(win, true));
        ws.parked.forEach((_hint, win) => register(win, false));
    });
}

function withRoot(build: (s: EngineState) => Node): EngineState {
    const s = createState();
    const ws = workspace(s, key("1"));
    ws.root = build(s);
    ws.area = area;
    return s;
}
const violated = (s: EngineState) => {
    registerAll(s);
    return checkInvariants(s).map((v) => v.invariant);
};

describe("checkInvariants", () => {
    it("accepts a valid state", () => {
        const s = withRoot((s) => group(s, "row", [leaf(s, "a"), stack(s, ["b", "c"], 1)], [0.4, 0.6]));
        workspace(s, key("1")).floating.add("d");
        workspace(s, key("1", "other")).root = leaf(s, "a"); // same window, other activity
        registerAll(s);
        expect(checkInvariants(s)).toEqual([]);
    });
    it.each<[number, (s: EngineState) => Node]>([
        [1, (s) => group(s, "row", [], [])],
        [2, (s) => group(s, "row", [leaf(s, "a")], [1])],
        [3, (s) => group(s, "row", [leaf(s, "a"), leaf(s, "b")], [0.5, 0.6])],
        [3, (s) => group(s, "row", [leaf(s, "a"), leaf(s, "b")], [1, 0])],
        [3, (s) => group(s, "row", [leaf(s, "a"), leaf(s, "b")], [1])],
        [4, (s) => stack(s, [])],
        [4, (s) => stack(s, ["a"], 1)],
        [5, (s) => group(s, "row", [leaf(s, "a"), stack(s, ["a"])], [0.5, 0.5])],
    ])("reports invariant %i", (invariant, build) => {
        expect(violated(withRoot(build))).toContain(invariant);
    });
    it("reports a window tiled and floating, or on two desktops of one activity", () => {
        const s = withRoot((s) => leaf(s, "a"));
        workspace(s, key("1")).floating.add("a");
        workspace(s, key("2")).parked.set("a", { parent: "n0", index: 0, axis: "row", weights: [], reasons: ["minimised"] });
        registerAll(s);
        expect(checkInvariants(s).filter((v) => v.invariant === 5)).toHaveLength(2);
    });
    it("reports windows the registry has elsewhere or not at all", () => {
        const s = withRoot((s) => leaf(s, "a"));
        workspace(s, key("1")).floating.add("f");
        registerAll(s);
        s.windows.set("f", [{ ws: wsKey(key("1")), floating: false }]); // floating, registered tiled
        s.windows.delete("a"); // unregistered
        s.windows.set("gone", [{ ws: wsKey(key("1")), floating: false }]); // registered, nowhere
        expect(checkInvariants(s).map((v) => v.message)).toEqual([
            expect.stringMatching(/"f".*registered but not there/),
            expect.stringMatching(/"gone".*registered but not there/),
            expect.stringMatching(/"a".*there but not registered/),
            expect.stringMatching(/"f".*there but not registered/),
        ]);
    });
    it("reports a selection that is not an ancestor-or-self of focus", () => {
        const s = withRoot((s) => group(s, "row", [leaf(s, "a"), group(s, "column", [leaf(s, "b"), stack(s, ["c"])], [0.5, 0.5])], [0.5, 0.5]));
        registerAll(s);
        // n1 a, n2 b, n3 stack[c], n4 column, n5 row.
        const select = (focus: string, ...path: string[]) => {
            s.selection = { ws: wsKey(key("1")), focus, path };
            return checkInvariants(s).map((v) => v.message);
        };
        expect([select("n2", "n2", "n4", "n5"), select("n3", "n3")]).toEqual([[], []]);
        expect(select("n4", "n4", "n5")).toEqual([expect.stringMatching(/focus n4 is not a leaf or stack/)]);
        expect(select("n2", "n2")).toEqual([expect.stringMatching(/no more than the focused window/)]);
        expect(select("n2", "n3", "n4")).toEqual([expect.stringMatching(/does not start at focus/)]);
        expect(select("n2", "n2", "n5")).toEqual([expect.stringMatching(/n5 is not the parent of n2/)]);
    });
    it("reports a reused node id", () => {
        const s = withRoot((s) => leaf(s, "a"));
        workspace(s, key("2")).root = { kind: "leaf", id: "n1", window: "b" };
        expect(violated(s)).toEqual([5]);
    });
    it("checks tiling: inside, no overlap, full coverage", () => {
        const tiling = (rs: Rect[]) => {
            const out: string[] = [];
            checkTiling(area, rs, (m) => out.push(m));
            return out;
        };
        const half = (x: number) => ({ x, y: 0, width: 50, height: 100 });
        expect(tiling([half(0), half(50)])).toEqual([]);
        expect(tiling([half(0), half(60)])).toEqual([expect.stringMatching(/outside/)]);
        expect(tiling([half(0), half(40)])).toEqual([expect.stringMatching(/overlaps/)]);
        expect(tiling([half(0)])).toEqual([expect.stringMatching(/cover 5000 of 10000/)]);
        // rects() clamps edges, so even bad weights tile; only invariant 3 fires.
        expect(violated(withRoot((s) => group(s, "row", [leaf(s, "a"), leaf(s, "b")], [1.5, -0.5])))).toEqual([3]);
    });
});

// Random commands over 2 activities x 2 outputs x 2 desktops and 8 windows.
const commands = commandArb();
/** A valid read-back, made when the batch runs: the workspace's slots' rectangles, stretched by these factors. */
const readBackArb = fc.record({ kind: fc.constant("readBack" as const), ws: wsArb, scale: fc.array(fc.double({ min: 0.5, max: 2, noNaN: true }), { minLength: 1, maxLength: 8 }) });
function readBack(engine: Engine, { ws, scale }: { ws: WorkspaceKey; scale: number[] }): Command {
    const root = engine.state.workspaces.get(wsKey(ws))?.root ?? null;
    const geometry = new Map<string, Rect>();
    [...engine.rects(ws)].forEach(([win, r], k) => {
        const f = scale[k % scale.length] as number;
        geometry.set(findWindow(root, win)?.node.id as string, { ...r, width: r.width * f, height: r.height * f });
    });
    return { kind: "resized", ws, geometry };
}

/** A drag of win, tiled on ws's activity, as it starts: its slot in place, no zone in effect. */
const fresh = (ws: WorkspaceKey, win: string): DragView => ({ win, activity: ws.activity, closed: false, effect: null });

/** What the workspaces preview shows break of invariants 1-6, among themselves (the window registry aside: it has the windows where they are). */
function previewViolations(engine: Engine, preview: DragPreview): string[] {
    const shown = { ...engine.state, workspaces: new Map(preview.shown), selection: null };
    return checkInvariants(shown)
        .filter((v) => !/registered/.test(v.message))
        .map((v) => v.message);
}

/** A point's place across a work area, a little outside it too; unbiased, or nearly all would be edge zones. */
const fraction = fc.noBias(fc.integer({ min: -100, max: 1100 })).map((k) => k / 1000);
/**
 * A drag of win to a point of ws's work area, dropped through dropTarget and
 * then drop. A stale one is planned before its batch runs, so the batch's
 * commands before it can change the tree under the zone.
 */
const dropArb = fc.record({ kind: fc.constant("dropAt" as const), ws: wsArb, win: winArb, fx: fraction, fy: fraction, stale: fc.boolean() });
function dropAt(engine: Engine, { ws, win, fx, fy }: { ws: WorkspaceKey; win: string; fx: number; fy: number }): { cmd: Command; rect: Rect } | null {
    const area = engine.state.workspaces.get(wsKey(ws))?.area;
    const target = area && engine.dropTarget(ws, { x: area.x + fx * area.width, y: area.y + fy * area.height }, engine.dragPreview(fresh(ws, win)));
    return target ? { cmd: { kind: "drop", ws, win, zone: target.zone }, rect: target.rect } : null;
}

/** Every placed window (tiled, floating or parked) with its activity, sorted: what moves must keep. */
function placed(s: EngineState): string[] {
    const out: string[] = [];
    s.workspaces.forEach((ws) => {
        const all = treeWindows(ws.root).concat([...ws.floating], [...ws.parked.keys()]);
        out.push(...all.map((win) => `${ws.key.activity}/${win}`));
    });
    return out.sort();
}

describe("property: commands keep the invariants", () => {
    it("holds after every batch (resizes, read-backs and drops included), reports every layout change, removal and parking meet items 9-12, rotating there and back or four times, stacking a window or monocle twice and park then unpark change nothing, moves, swaps and drops lose and duplicate no window, a moved selection stays selected, moves do nothing exactly at the edge, and a dropped window lands in its preview", () => {
        const batches = fc.array(
            fc.array(fc.oneof({ weight: 12, arbitrary: commands }, { weight: 1, arbitrary: readBackArb }, { weight: 3, arbitrary: dropArb }), { minLength: 1, maxLength: 3 }),
            { maxLength: 100, size: "max" },
        );
        fc.assert(
            fc.property(batches, fc.boolean(), fc.array(fc.tuple(fraction, fraction), { minLength: 1, maxLength: 16 }), capArb, (batches, joinActiveStack, points, maxWindowSize) => {
                const engine = new Engine({ joinActiveStack, maxWindowSize });
                const layouts = () => new Map([...engine.state.workspaces.keys()].map((k) => [k, JSON.stringify(engine.layout(k))]));
                for (const [n, items] of batches.entries()) {
                    const before = structuredClone(engine.state);
                    const layoutsBefore = layouts();
                    // Read-backs and stale drops are planned now, other drops just before they run (null: the drag cancels).
                    const planned = items.map((c) => (c.kind === "readBack" ? readBack(engine, c) : c.kind === "dropAt" && c.stale ? (dropAt(engine, c)?.cmd ?? null) : c));
                    const batch: Command[] = [];
                    const changed = new Set<string>();
                    for (const item of planned) {
                        const fresh = item?.kind === "dropAt" ? dropAt(engine, item) : null;
                        const cmd = item?.kind === "dropAt" ? fresh?.cmd : item;
                        if (!cmd) continue;
                        batch.push(cmd);
                        engine.apply([cmd]).forEach((k) => changed.add(k));
                        // The window lands in the rectangle the preview showed.
                        if (fresh && cmd.kind === "drop") expect(engine.rects(cmd.ws).get(cmd.win)).toEqual(fresh.rect);
                    }
                    expect(checkInvariants(engine.state)).toEqual([]);
                    layouts().forEach((layout, k) => {
                        if (layout !== (layoutsBefore.get(k) ?? "null")) expect(changed).toContain(k);
                    });
                    const [only] = batch;
                    if (batch.every((cmd) => cmd.kind === "move" || cmd.kind === "moveTo" || cmd.kind === "swap" || cmd.kind === "drop")) expect(placed(engine.state)).toEqual(placed(before));
                    if (batch.length === 1 && (only?.kind === "remove" || only?.kind === "park")) expect(checkRemoval(before, engine.state, only.win)).toEqual([]);
                    // Park then unpark each tiled window parked nowhere, on a copy: the same trees (axes, order,
                    // weights exactly, unequal ones from resizes included), with new ids, and a stack member
                    // comes back as the active one.
                    const shapes = () =>
                        [...engine.state.workspaces.keys()].map((k) => JSON.stringify(engine.layout(k), (f, v) => (f === "id" || f === "visible" ? undefined : v)));
                    const shaped = shapes();
                    const saved = structuredClone(engine.state);
                    const tiled = new Set<string>();
                    engine.state.workspaces.forEach((ws) => treeWindows(ws.root).forEach((w) => tiled.add(w)));
                    engine.state.workspaces.forEach((ws) => ws.parked.forEach((_hint, w) => tiled.delete(w)));
                    tiled.forEach((win) => {
                        engine.apply([{ kind: "park", win, reason: "maximised" }, { kind: "unpark", win, reason: "maximised" }]);
                        expect(shapes()).toEqual(shaped);
                        Object.assign(engine.state, structuredClone(saved));
                    });
                    // Rotate clockwise and back, then clockwise four times, on every workspace: the same trees
                    // (ids, axes, order, weights) and selection each time (D18).
                    const settled = [layouts(), engine.state.selection];
                    const rotate = (ws: WorkspaceKey, dir: Rotation): Command => ({ kind: "rotate", ws, dir });
                    engine.state.workspaces.forEach((ws) => engine.apply([rotate(ws.key, "clockwise"), rotate(ws.key, "counterclockwise")]));
                    expect([layouts(), engine.state.selection]).toEqual(settled);
                    engine.state.workspaces.forEach((ws) => engine.apply(Array.from({ length: 4 }, () => rotate(ws.key, "clockwise"))));
                    expect([layouts(), engine.state.selection]).toEqual(settled);
                    // Stack and unstack each workspace's focused window (item 13): the same trees, and no selection
                    // (the new stack's, D19, replaces one on another workspace, so that is put back for what follows).
                    engine.state.workspaces.forEach((ws) => {
                        if (selectedNode(engine.state, ws)?.node.kind !== "leaf") return;
                        engine.apply([{ kind: "toggleStack", ws: ws.key }]);
                        expect(checkInvariants(engine.state)).toEqual([]);
                        expect(engine.state.selection?.ws).toBe(wsKey(ws.key));
                        engine.apply([{ kind: "toggleStack", ws: ws.key }]);
                        expect(engine.state.selection).toBeNull();
                    });
                    engine.state.selection = settled[1] as EngineState["selection"];
                    expect(layouts()).toEqual(settled[0]);
                    // Monocle on leaves every tree as it is, and on then off gives back the same layouts (item 8).
                    const trees = () => [...engine.state.workspaces.values()].map((ws) => JSON.stringify([ws.root, ws.focusHistory]));
                    const [treesBefore, flags] = [trees(), [...engine.state.workspaces.values()].map((ws) => ws.monocle)];
                    engine.state.workspaces.forEach((ws) => engine.apply([{ kind: "toggleMonocle", ws: ws.key }]));
                    expect(trees()).toEqual(treesBefore);
                    engine.state.workspaces.forEach((ws) => engine.apply([{ kind: "toggleMonocle", ws: ws.key }]));
                    expect([trees(), layouts(), engine.state.selection]).toEqual([treesBefore, ...settled]);
                    expect([...engine.state.workspaces.values()].map((ws) => ws.monocle)).toEqual(flags);
                    // Move each workspace's selected node (random moves rarely find one): it does
                    // (the tree, not the layout: in monocle the layout is one slot either way)
                    // nothing exactly when moveTarget reports the edge, and keeps every window.
                    const dir = (["left", "up", "right", "down"] as const)[n % 4] as Direction;
                    engine.state.workspaces.forEach((ws, k) => {
                        if (!selectedNode(engine.state, ws)) return;
                        const tree = () => JSON.stringify(ws.root);
                        const was = [placed(engine.state), tree()];
                        const edge = engine.moveTarget(k, dir).kind === "edge";
                        engine.apply([{ kind: "move", ws: ws.key, dir }]);
                        expect(checkInvariants(engine.state)).toEqual([]);
                        expect([placed(engine.state), tree() === was[1]]).toEqual([was[0], edge]);
                    });
                    // Select out from each workspace's focused window (random commands rarely leave a selection
                    // to move) and move the selection to the other desktop or output: still selected there, whole (D9).
                    engine.state.workspaces.forEach((ws, k) => {
                        engine.apply([{ kind: "selectOut", ws: ws.key }]);
                        const sel = engine.state.selection;
                        if (sel?.ws !== k) return;
                        const to = n % 2 === 0 ? { ...ws.key, desktop: ws.key.desktop === "1" ? "2" : "1" } : { ...ws.key, output: ws.key.output === "o1" ? "o2" : "o1" };
                        const moved = engine.apply([{ kind: "moveTo", from: ws.key, to, side: dir }]);
                        expect(checkInvariants(engine.state)).toEqual([]);
                        expect(engine.state.selection).toEqual(moved.size > 0 ? { ...sel, ws: wsKey(to) } : sel);
                        engine.apply([{ kind: "clearSelection" }]);
                    });
                    // Drag a tiled window of its activity over each workspace (random drops rarely find
                    // one): the zone at one point takes effect, its preview keeps the invariants, the zone
                    // at a second point found on that preview takes effect, and the drop there lands as its
                    // preview showed (every layout, ids included; a stack zone's own workspace aside, and
                    // monocle, which shows none), in its rectangle, keeping every window.
                    const at = (ws: Workspace, [fx, fy]: [number, number]) => ws.area && { x: ws.area.x + fx * ws.area.width, y: ws.area.y + fy * ws.area.height };
                    engine.state.workspaces.forEach((ws, k) => {
                        const wins = [...engine.state.workspaces.values()].filter((w) => w.key.activity === ws.key.activity).flatMap((w) => treeWindows(w.root));
                        const win = wins[n % Math.max(wins.length, 1)];
                        const [p, q] = [at(ws, points[n % points.length] as [number, number]), at(ws, points[(n + 1) % points.length] as [number, number])];
                        const first = p && q && win !== undefined && engine.dropTarget(k, p, engine.dragPreview(fresh(ws.key, win)));
                        if (!first || !q || win === undefined) return;
                        const view = (target: DropTarget): DragView => ({ ...fresh(ws.key, win), closed: true, effect: { ws: ws.key, zone: target.zone } });
                        const held = engine.dragPreview(view(first));
                        const target = engine.dropTarget(k, q, held) as DropTarget;
                        const preview = engine.dragPreview(view(target));
                        // The zone in effect's target, as the preview gives it, has no stack area (the drag remembers that).
                        const plain = (t: DropTarget | null) => t && { zone: t.zone, rect: t.rect };
                        expect([plain(held.target), previewViolations(engine, held), plain(preview.target), previewViolations(engine, preview)]).toEqual([plain(first), [], plain(target), []]);
                        const was = placed(engine.state);
                        const shown = new Map([...layouts()].map(([key, layout]) => [key, preview.layouts.has(key) ? JSON.stringify(preview.layouts.get(key)) : layout]));
                        engine.apply([{ kind: "drop", ws: ws.key, win, zone: target.zone }]);
                        expect(checkInvariants(engine.state)).toEqual([]);
                        expect([placed(engine.state), engine.rects(k).get(win)]).toEqual([was, target.rect]);
                        layouts().forEach((layout, key) => {
                            if (engine.state.workspaces.get(key)?.monocle || (key === k && target.zone.kind === "stack")) return;
                            expect(layout).toBe(shown.get(key));
                            // The driver puts a preview's layout where the drop's will be.
                            if (preview.areas.has(key)) expect(preview.areas.get(key)).toEqual(engine.layoutArea(key));
                        });
                    });
                }
            }),
            { numRuns: 200 },
        );

    }, 30_000); // ~1 s alone; seconds on a busy machine
});

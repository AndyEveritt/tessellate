// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Command } from "./commands.js";
import { Engine } from "./index.js";
import { checkInvariants, checkTiling } from "./invariants.js";
import { checkRemoval } from "./postconditions.testing.js";
import { selectedNode } from "./selection.js";
import { findWindow, forEachNode, nodeWindows, treeWindows } from "./tree.js";
import { createState, group, leaf, stack, workspace, wsKey, type Direction, type EngineState, type Node, type Rect, type WorkspaceKey } from "./types.js";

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
const wsArb = fc.record({ activity: fc.constantFrom("a", "b"), output: fc.constantFrom("o1", "o2"), desktop: fc.constantFrom("1", "2") });
const winArb = fc.constantFrom("w0", "w1", "w2", "w3", "w4", "w5", "w6", "w7");
const areaArb = fc.record({
    x: fc.integer({ min: -2000, max: 2000 }),
    y: fc.integer({ min: 0, max: 100 }),
    width: fc.integer({ min: 1, max: 4000 }),
    height: fc.integer({ min: 1, max: 3000 }),
});
const dirArb = fc.constantFrom<Direction>("left", "right", "up", "down");
const valueArb = fc.oneof(fc.double(), fc.integer({ min: -10, max: 2000 }));
const reasonArb = fc.constantFrom("maximised" as const, "fullscreen" as const, "minimised" as const);
const commandArb: fc.Arbitrary<Command> = fc.oneof(
    {
        weight: 4,
        arbitrary: fc.record({
            kind: fc.constant("add" as const),
            ws: wsArb,
            win: winArb,
            floating: fc.boolean(),
            side: fc.option(dirArb, { nil: undefined }),
            dialog: fc.boolean(),
        }),
    },
    { weight: 2, arbitrary: fc.record({ kind: fc.constant("remove" as const), win: winArb }) },
    { weight: 3, arbitrary: fc.record({ kind: fc.constant("focus" as const), win: winArb }) },
    { weight: 1, arbitrary: fc.record({ kind: fc.constant("setArea" as const), ws: wsArb, area: areaArb, output: areaArb }) },
    { weight: 2, arbitrary: fc.record({ kind: fc.constantFrom("selectOut" as const, "selectIn" as const, "flip" as const, "toggleStack" as const, "toggleMonocle" as const), ws: wsArb }) },
    { weight: 1, arbitrary: fc.constant({ kind: "clearSelection" as const }) },
    { weight: 2, arbitrary: fc.record({ kind: fc.constantFrom("park" as const, "unpark" as const), win: winArb, reason: reasonArb }) },
    {
        weight: 3,
        arbitrary: fc.record({ kind: fc.constant("resize" as const), ws: wsArb, dir: dirArb, step: fc.option(fc.oneof(fc.integer({ min: -50, max: 800 }), fc.double()), { nil: undefined }) }),
    },
    {
        // Mostly garbage: random ids (some stale or unknown) and values (NaN, infinities, negatives).
        weight: 1,
        arbitrary: fc.record({
            kind: fc.constant("resized" as const),
            ws: wsArb,
            geometry: fc
                .array(fc.tuple(fc.integer({ min: 1, max: 80 }).map((i) => `n${i}`), fc.record({ x: valueArb, y: valueArb, width: valueArb, height: valueArb })))
                .map((entries) => new Map(entries)),
        }),
    },
    { weight: 3, arbitrary: fc.record({ kind: fc.constant("move" as const), ws: wsArb, dir: dirArb }) },
    { weight: 2, arbitrary: fc.record({ kind: fc.constant("moveTo" as const), from: wsArb, to: wsArb, side: dirArb }) },
);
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
    const target = area && engine.dropTarget(ws, { x: area.x + fx * area.width, y: area.y + fy * area.height }, win);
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
    it("holds after every batch (resizes, read-backs and drops included), reports every layout change, removal and parking meet items 9-12, flip, stacking a window or monocle twice and park then unpark change nothing, moves and drops lose and duplicate no window, moves do nothing exactly at the edge, and a dropped window lands in its preview", () => {
        const batches = fc.array(
            fc.array(fc.oneof({ weight: 12, arbitrary: commandArb }, { weight: 1, arbitrary: readBackArb }, { weight: 3, arbitrary: dropArb }), { minLength: 1, maxLength: 3 }),
            { maxLength: 100, size: "max" },
        );
        fc.assert(
            fc.property(batches, fc.boolean(), fc.array(fc.tuple(fraction, fraction), { minLength: 1, maxLength: 16 }), (batches, joinActiveStack, points) => {
                const engine = new Engine({ joinActiveStack });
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
                    if (batch.every((cmd) => cmd.kind === "move" || cmd.kind === "moveTo" || cmd.kind === "drop")) expect(placed(engine.state)).toEqual(placed(before));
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
                    // Flip twice on every workspace: the same trees (ids, axes, order, weights) and selection.
                    const settled = [layouts(), engine.state.selection];
                    engine.state.workspaces.forEach((ws) => engine.apply([{ kind: "flip", ws: ws.key }, { kind: "flip", ws: ws.key }]));
                    expect([layouts(), engine.state.selection]).toEqual(settled);
                    // Stack and unstack each workspace's focused window (item 13): the same trees and selection.
                    engine.state.workspaces.forEach((ws) => {
                        if (selectedNode(engine.state, ws)?.node.kind !== "leaf") return;
                        engine.apply([{ kind: "toggleStack", ws: ws.key }]);
                        expect(checkInvariants(engine.state)).toEqual([]);
                        engine.apply([{ kind: "toggleStack", ws: ws.key }]);
                    });
                    expect([layouts(), engine.state.selection]).toEqual(settled);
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
                    // Drag a tiled window of its activity over each workspace (random drops rarely find
                    // one): it lands in its preview, keeping every window.
                    const [fx, fy] = points[n % points.length] as [number, number];
                    engine.state.workspaces.forEach((ws, k) => {
                        const wins = [...engine.state.workspaces.values()].filter((w) => w.key.activity === ws.key.activity).flatMap((w) => treeWindows(w.root));
                        const win = wins[n % Math.max(wins.length, 1)];
                        const was = placed(engine.state);
                        const target = ws.area && win !== undefined && engine.dropTarget(k, { x: ws.area.x + fx * ws.area.width, y: ws.area.y + fy * ws.area.height }, win);
                        if (!target || win === undefined) return;
                        engine.apply([{ kind: "drop", ws: ws.key, win, zone: target.zone }]);
                        expect(checkInvariants(engine.state)).toEqual([]);
                        expect([placed(engine.state), engine.rects(k).get(win)]).toEqual([was, target.rect]);
                    });
                }
            }),
            { numRuns: 200 },
        );

    }, 30_000); // ~1 s alone; seconds on a busy machine
});

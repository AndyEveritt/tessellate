// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Driver fuzz test (PLAN.md, "Risks and mitigations"): the engine makes
// layouts from random commands, the driver writes them into one fake KWin,
// and once clients have acked, every root's tiles hold exactly the layout
// (layoutMismatches). Every layout the engine reaches is reachable from
// every other.

import { Edge, type Tile, type Window } from "kwin-api";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { commandArb } from "../engine/arbitraries.testing.js";
import { Engine, wsKey, type LayoutNode, type WorkspaceKey } from "../engine/index.js";
import { FakeKWin } from "./fake-kwin.testing.js";
import { Driver } from "./index.js";
import { layoutMismatches } from "./layout-check.testing.js";
import { forEachTile } from "./reconcile.js";

const OUTPUTS = ["o1", "o2"];
const DESKTOPS = ["desktop-1", "desktop-2"];
const WINDOWS = ["w0", "w1", "w2", "w3", "w4", "w5", "w6", "w7", "w8", "w9"];
const MAIN: WorkspaceKey = { activity: "a", output: "o1", desktop: "desktop-1" };
// Mostly one workspace, so its tree grows big; the others for moves between roots, desktops and activities.
const wsArb = fc.oneof(
    { weight: 4, arbitrary: fc.constant(MAIN) },
    { weight: 3, arbitrary: fc.record({ activity: fc.constantFrom("a", "b"), output: fc.constantFrom(...OUTPUTS), desktop: fc.constantFrom(...DESKTOPS) }) },
);
const winArb = fc.constantFrom(...WINDOWS);
// No garbage read-backs: they give weights no KWin drag can (1e-300). Drags read back instead.
const commands = commandArb({ ws: wsArb, win: winArb, garbageResized: false });
const addArb = fc.record({ kind: fc.constant("add" as const), ws: fc.constant(MAIN), win: winArb, side: fc.option(fc.constantFrom("left" as const, "right" as const, "up" as const, "down" as const), { nil: undefined }) });
/** The user drags a tile's edge (a window edge, the Meta+T editor); the controller reads the tiles back. */
const dragArb = fc.record({
    kind: fc.constant("drag" as const),
    ws: wsArb,
    tile: fc.nat(),
    edge: fc.constantFrom(Edge.LeftEdge, Edge.TopEdge, Edge.RightEdge, Edge.BottomEdge),
    px: fc.integer({ min: -400, max: 400 }),
});
/** The current activity: the controller applies only its layouts, since activities share the roots. */
const activityArb = fc.record({ kind: fc.constant("activity" as const), activity: fc.constantFrom("a", "b") });

function world() {
    const kwin = new FakeKWin({
        outputs: [
            { name: "o1", geometry: { x: 0, y: 0, width: 1600, height: 900 } },
            { name: "o2", geometry: { x: 1600, y: 0, width: 1280, height: 1024 }, workArea: { x: 1600, y: 0, width: 1280, height: 980 } },
        ],
        desktops: 2,
    });
    const windows = new Map<string, Window>();
    WINDOWS.forEach((ref) => windows.set(ref, kwin.addWindow({ caption: ref })));
    const window = (ref: string) => windows.get(ref) ?? null;
    // With COSMIC's minimum window size, as the controller runs it: drags meet the tiles' minimums.
    const driver = new Driver(kwin.workspace, { window, minimumSize: () => ({ width: 360, height: 240 }) });
    const roots = OUTPUTS.flatMap((output, o) =>
        DESKTOPS.map((desktop, d) => ({ output, desktop, tile: kwin.rootTile(kwin.outputs[o]!, kwin.desktops[d]!), current: kwin.desktops[d] === kwin.currentDesktop })),
    );
    return { kwin, driver, window, roots };
}
type World = ReturnType<typeof world>;

/**
 * Applies each root's layout for the activity; once clients have acked,
 * KWin holds exactly those layouts, applying them again writes nothing,
 * and (given the engine) the driver's own geometry reads back as no change.
 */
function applyAndCheck(w: World, layoutOf: (key: WorkspaceKey) => LayoutNode | null, activity: string, engine?: Engine): void {
    const keys = w.roots.map((r) => ({ activity, output: r.output, desktop: r.desktop }));
    keys.forEach((key) => w.driver.apply(key, layoutOf(key)));
    w.kwin.flush();
    w.roots.forEach((r, i) => {
        const layout = layoutOf(keys[i]!);
        expect(layoutMismatches(r.tile, layout, { window: w.window, windowTiles: r.current }), `${r.output}/${r.desktop}: ${JSON.stringify(layout)}`).toEqual([]);
    });
    w.kwin.writes.length = 0;
    keys.forEach((key) => w.driver.apply(key, layoutOf(key)));
    expect(w.kwin.writes, "applying the same layouts again").toEqual([]);
    if (engine) keys.forEach((key) => expect(engine.apply([w.driver.readBack(key)!]), "read-back of the driver's own writes").toEqual(new Set()));
}

/** Drags an edge of one of the root's tiles by px, as the user would, and sends the read-back to the engine. */
function drag(w: World, engine: Engine, ws: WorkspaceKey, pick: number, edge: Edge, px: number): void {
    const root = w.roots.find((r) => r.output === ws.output && r.desktop === ws.desktop)!.tile;
    const tiles: Tile[] = [];
    forEachTile(root, (t) => void (t !== root && tiles.push(t)));
    if (tiles.length === 0) return;
    tiles[pick % tiles.length]!.resizeByPixels(px, edge);
    const resized = w.driver.readBack(ws);
    if (resized) engine.apply([resized]);
}

describe("driver fuzz", () => {
    it("after random engine commands, activity switches and user drags, every root holds its layout exactly, and re-applying writes nothing", () => {
        const item = fc.oneof({ weight: 12, arbitrary: commands }, { weight: 4, arbitrary: addArb }, { weight: 3, arbitrary: dragArb }, { weight: 1, arbitrary: activityArb });
        const batches = fc.array(fc.array(item, { minLength: 1, maxLength: 4 }), { maxLength: 40, size: "max" });
        fc.assert(
            fc.property(batches, fc.boolean(), (batches, joinActiveStack) => {
                const w = world();
                const engine = new Engine({ joinActiveStack });
                let activity = "a";
                for (const batch of batches) {
                    for (const it of batch) {
                        if (it.kind === "activity") activity = it.activity;
                        else if (it.kind === "drag") drag(w, engine, { ...it.ws, activity }, it.tile, it.edge, it.px);
                        else engine.apply([it]);
                    }
                    applyAndCheck(w, (key) => engine.layout(key), activity, engine);
                }
            }),
            { numRuns: 150 },
        );
    }, 60_000);

    it("any layout follows any other on one root: two engines' layouts, applied in turn", () => {
        const command = fc.oneof({ weight: 3, arbitrary: commandArb({ ws: fc.constant(MAIN), win: winArb, garbageResized: false }) }, { weight: 1, arbitrary: addArb });
        const run = fc.array(fc.array(command, { minLength: 1, maxLength: 4 }), { minLength: 1, maxLength: 30, size: "max" });
        fc.assert(
            fc.property(run, run, (first, second) => {
                const w = world();
                const engines = [new Engine(), new Engine()];
                for (let i = 0; i < Math.max(first.length, second.length); i++) {
                    [first[i], second[i]].forEach((batch, e) => {
                        const engine = engines[e]!;
                        engine.apply(batch ?? []);
                        // The engines' ids collide (both count from n1), so keys mislead the alignment.
                        applyAndCheck(w, (key) => (wsKey(key) === wsKey(MAIN) ? engine.layout(key) : null), "a");
                    });
                }
            }),
            { numRuns: 150 },
        );
    }, 60_000);
});

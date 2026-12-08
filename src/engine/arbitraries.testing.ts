// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Test helper (not shipped): fast-check arbitraries for random engine
// commands, shared by the engine's property test (invariants.test.ts) and
// the driver's fuzz test, so both explore the layouts the engine can reach.

import fc from "fast-check";
import type { Command, Rotation } from "./commands.js";
import type { Shape } from "./restore.js";
import type { Direction, WinRef, WorkspaceKey } from "./types.js";

/** 2 activities x 2 outputs x 2 desktops. */
export const wsArb: fc.Arbitrary<WorkspaceKey> = fc.record({
    activity: fc.constantFrom("a", "b"),
    output: fc.constantFrom("o1", "o2"),
    desktop: fc.constantFrom("1", "2"),
});
/** 8 windows. */
export const winArb: fc.Arbitrary<WinRef> = fc.constantFrom("w0", "w1", "w2", "w3", "w4", "w5", "w6", "w7");
export const dirArb = fc.constantFrom<Direction>("left", "right", "up", "down");
export const rotationArb = fc.constantFrom<Rotation>("clockwise", "counterclockwise");
const areaArb = fc.record({
    x: fc.integer({ min: -2000, max: 2000 }),
    y: fc.integer({ min: 0, max: 100 }),
    width: fc.integer({ min: 1, max: 4000 }),
    height: fc.integer({ min: 1, max: 3000 }),
});
/** EngineOptions.maxWindowSize: often none, else a cap on one axis or both (0: none there). */
export const capArb = fc.oneof(
    fc.constant({ width: 0, height: 0 }),
    fc.record({ width: fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 3000 })), height: fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 2000 })) }),
);
const valueArb = fc.oneof(fc.double(), fc.integer({ min: -10, max: 2000 }));
const reasonArb = fc.constantFrom("maximised" as const, "fullscreen" as const, "minimised" as const);

export interface CommandArbOptions {
    ws?: fc.Arbitrary<WorkspaceKey>;
    win?: fc.Arbitrary<WinRef>;
    /** Include resized commands with random ids and garbage rectangles (default true). */
    garbageResized?: boolean;
}

/** Any engine command, over the given workspaces and windows (default wsArb and winArb). */
export function commandArb({ ws = wsArb, win = winArb, garbageResized = true }: CommandArbOptions = {}): fc.Arbitrary<Command> {
    const weighted: fc.WeightedArbitrary<Command>[] = [
        {
            weight: 4,
            arbitrary: fc.record({
                kind: fc.constant("add" as const),
                ws,
                win,
                floating: fc.boolean(),
                side: fc.option(dirArb, { nil: undefined }),
                dialog: fc.boolean(),
            }),
        },
        { weight: 2, arbitrary: fc.record({ kind: fc.constant("remove" as const), win }) },
        { weight: 3, arbitrary: fc.record({ kind: fc.constant("focus" as const), win }) },
        { weight: 1, arbitrary: fc.record({ kind: fc.constant("setArea" as const), ws, area: areaArb, output: areaArb }) },
        { weight: 2, arbitrary: fc.record({ kind: fc.constantFrom("selectOut" as const, "selectIn" as const, "toggleStack" as const, "toggleMonocle" as const, "toggleTiling" as const), ws }) },
        { weight: 1, arbitrary: fc.record({ kind: fc.constant("rotate" as const), ws, dir: rotationArb }) },
        { weight: 1, arbitrary: fc.constant({ kind: "clearSelection" as const }) },
        { weight: 2, arbitrary: fc.record({ kind: fc.constantFrom("park" as const, "unpark" as const), win, reason: reasonArb }) },
        {
            weight: 3,
            arbitrary: fc.record({ kind: fc.constant("resize" as const), ws, dir: dirArb, step: fc.option(fc.oneof(fc.integer({ min: -50, max: 800 }), fc.double()), { nil: undefined }) }),
        },
    ];
    if (garbageResized) {
        weighted.push({
            // Mostly garbage: random ids (some stale or unknown) and values (NaN, infinities, negatives).
            weight: 1,
            arbitrary: fc.record({
                kind: fc.constant("resized" as const),
                ws,
                geometry: fc
                    .array(fc.tuple(fc.integer({ min: 1, max: 80 }).map((i) => `n${i}`), fc.record({ x: valueArb, y: valueArb, width: valueArb, height: valueArb })))
                    .map((entries) => new Map(entries)),
            }),
        });
    }
    // In this order, so the engine's property test keeps its distribution.
    weighted.push(
        { weight: 3, arbitrary: fc.record({ kind: fc.constant("move" as const), ws, dir: dirArb }) },
        { weight: 2, arbitrary: fc.record({ kind: fc.constant("moveTo" as const), from: ws, to: ws, side: dirArb }) },
        { weight: 1, arbitrary: fc.record({ kind: fc.constant("reorderTab" as const), win, index: fc.oneof(fc.integer({ min: -2, max: 9 }), fc.double()) }) },
        { weight: 2, arbitrary: fc.record({ kind: fc.constant("swap" as const), ws, dir: dirArb }) },
        // Mostly windows the tree doesn't hold (then nothing changes), with garbage weights and indices.
        { weight: 1, arbitrary: fc.record({ kind: fc.constant("restoreLayout" as const), ws, layout: shapeArb(win) }) },
    );
    return fc.oneof(...weighted);
}

/** A random saved shape over win, up to 3 levels deep. */
function shapeArb(win: fc.Arbitrary<WinRef>): fc.Arbitrary<Shape> {
    const { shape } = fc.letrec<{ shape: Shape }>((tie) => ({
        shape: fc.oneof(
            { depthSize: "small", withCrossShrink: true },
            fc.record({ kind: fc.constant("leaf" as const), window: win }),
            fc.record({ kind: fc.constant("stack" as const), windows: fc.array(win, { maxLength: 3 }), active: fc.oneof(fc.integer({ min: -1, max: 3 }), fc.double()) }),
            fc.record({ kind: fc.constant("group" as const), axis: fc.constantFrom("row" as const, "column" as const), weights: fc.array(valueArb, { maxLength: 4 }), children: fc.array(tie("shape"), { maxLength: 3 }) }),
        ),
    }));
    return shape;
}

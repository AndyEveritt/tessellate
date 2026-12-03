// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// What a tick costs as windows are added (PLAN.md, Testing strategy,
// Performance: 20 tiled windows). In KWin the cost is mostly calls into
// KWin, every read of a window's property one (kwinAccesses counts them on
// the fake), so the test counts those for the common operations on two
// screens of tiled windows with floating ones over them, and checks that
// twice the windows cost at most a little over twice as many: nothing in a
// tick goes over all pairs of windows (the floating layer once did, every
// floating window against every tiled one, layers.ts).

import type { Window } from "kwin-api";
import { describe, expect, it } from "vitest";
import { kwinAccesses } from "../driver/fake-kwin.testing.js";
import { setup } from "./setup.testing.js";

const TWO_OUTPUTS = [
    { name: "Virtual-0", geometry: { x: 0, y: 0, width: 1920, height: 1080 } },
    { name: "Virtual-1", geometry: { x: 1920, y: 0, width: 1920, height: 1080 } },
];
const FIXED = { minSize: { width: 300, height: 200 }, maxSize: { width: 300, height: 200 } };

/** Calls into KWin per operation, and ms per operation in Node, with `tiled` windows tiled and `floating` floating on each screen. */
function cost(tiled: number, floating: number) {
    const t = setup({ outputs: TWO_OUTPUTS });
    const windows: Window[] = [];
    t.kwin.outputs.forEach((output, o) => {
        for (let i = 0; i < tiled; i++) {
            // Each opens beside the biggest window there, as a user keeps windows usable: a balanced tree.
            const biggest = windows.filter((w) => w.output === output).sort((a, b) => b.frameGeometry.width * b.frameGeometry.height - a.frameGeometry.width * a.frameGeometry.height)[0];
            if (biggest) t.kwin.activate(biggest);
            windows.push(t.open(`t${o}-${i}`, { output }));
            t.settle();
        }
        for (let i = 0; i < floating; i++) {
            t.open(`f${o}-${i}`, { output, type: FIXED });
            t.settle();
        }
    });
    const press = (name: string) => {
        t.controller.trigger(name);
        t.settle();
    };
    const ops: Record<string, { n: number; run: () => void }> = {
        focus: { n: windows.length, run: () => windows.forEach((w) => { t.kwin.activate(w); t.settle(); }) },
        rotate: { n: 2, run: () => { press("Tessellate Toggle Orientation"); press("Tessellate Rotate Counterclockwise"); } },
        resize: { n: 2, run: () => { press("Tessellate Resize Left"); press("Tessellate Resize Right"); } },
        move: { n: 2, run: () => { press("Tessellate Move Left"); press("Tessellate Move Right"); } },
    };
    const calls: Record<string, number> = {};
    const start = performance.now();
    let n = 0;
    for (const [name, op] of Object.entries(ops)) {
        const before = kwinAccesses.count;
        op.run();
        calls[name] = Math.round((kwinAccesses.count - before) / op.n);
        n += op.n;
    }
    return { calls, ms: (performance.now() - start) / n };
}

describe("tick cost", () => {
    it("grows linearly with the windows: 20 tiled and 4 floating on each of two screens cost at most a little over twice 10 and 2", () => {
        const small = cost(10, 2);
        const large = cost(20, 4);
        for (const name of Object.keys(small.calls)) {
            // Linear would be 2; pairs of windows would be 4. The fixed part of a tick makes it less.
            expect(large.calls[name]! / small.calls[name]!, `${name}: ${small.calls[name]} then ${large.calls[name]} calls into KWin`).toBeLessThanOrEqual(2.3);
        }
        // Generous: about 0.1 ms in Node now; the bound only catches something far slower.
        expect(large.ms).toBeLessThan(20);
    });
});

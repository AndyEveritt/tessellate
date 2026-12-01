// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Phase 0 spike S1 (tile API semantics), first cases. Each test records one
// KWin behaviour the driver will rely on; when one passes, add it to
// KWIN-NOTES.md with a link to this test. Extend with: splitting a child
// along its parent's direction (n-ary sibling insertion), changing direction
// with children present, several windows in one tile, per-desktop roots.

import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import {
    contains, KWinSession, leaves, openTestWindow, Probe, windowByCaption, type ProbeState,
} from "../harness/index.js";
import { describeWithKWin } from "../harness/require-kwin.js";

describeWithKWin("spike S1: KWin custom-tile API", () => {
    let session: KWinSession;
    let probe: Probe;

    const activeRoot = (s: ProbeState) => (s.activeScreen ? s.tiles[s.activeScreen] : null) ?? null;

    beforeAll(async () => {
        session = await KWinSession.start({ name: "spike-s1", outputs: 1, width: 1600, height: 900 });
        probe = await Probe.load(session);
    });

    // Before, not after: a fresh KWin config may start with a default
    // custom-tile layout, and the first test needs an empty root too.
    beforeEach(async () => {
        await probe.invoke("reset");
        await probe.waitFor((s) => activeRoot(s)?.children.length === 0, { description: "root reset" });
    });

    afterAll(async () => {
        await session?.stop();
    });

    it("split(Horizontal) on an empty root gives two side-by-side children", async () => {
        await probe.invoke("split", { at: [], dir: "h" });
        const state = await probe.waitFor((s) => (activeRoot(s)?.children.length ?? 0) === 2, { description: "root split" });
        const root = activeRoot(state)!;
        expect(root.dir).toBe("h");
        const [left, right] = root.children;
        expect(left!.abs.x).toBeLessThan(right!.abs.x);
        expect(left!.abs.y).toBe(right!.abs.y);
    });

    it("split(Vertical) on an empty root gives two stacked children", async () => {
        await probe.invoke("split", { at: [], dir: "v" });
        const state = await probe.waitFor((s) => (activeRoot(s)?.children.length ?? 0) === 2, { description: "root split" });
        const root = activeRoot(state)!;
        expect(root.dir).toBe("v");
        const [top, bottom] = root.children;
        expect(top!.abs.y).toBeLessThan(bottom!.abs.y);
    });

    it("manage() resizes the window into the tile, inside its padding", async () => {
        await probe.invoke("split", { at: [], dir: "h" });
        await probe.waitFor((s) => (activeRoot(s)?.children.length ?? 0) === 2);
        const w = await openTestWindow(session, { title: "s1-managed", width: 300, height: 300 }, probe);

        await probe.invoke("manage", { at: [0], caption: "s1-managed" });
        // Window.tile changes before the configure with the new size lands.
        const state = await probe.waitFor((s) => (windowByCaption(s, "s1-managed")?.frame.width ?? 0) > 700, { description: "window resized into the tile" });

        const leaf = leaves(activeRoot(state)!)[0]!;
        const win = windowByCaption(state, "s1-managed")!;
        expect(leaf.windows).toContain(win.id);
        expect(contains(leaf.abs, win.frame)).toBe(true);
        // Fills the tile apart from padding (full at screen edges, half between tiles).
        expect(win.frame.width).toBeGreaterThanOrEqual(leaf.abs.width - 2 * leaf.padding - 1);
        expect(win.frame.height).toBeGreaterThanOrEqual(leaf.abs.height - 2 * leaf.padding - 1);
        await w.close();
    });
});

// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// A dedicated regression source (PLAN.md, Testing strategy): anything that
// changes a tile's `layoutDirection` while it has children. Polonium's
// driver removes the children first because doing it in place breaks
// KWin's tiling; KWin moves no child when the direction changes, while its
// neighbour lookup already uses the new one, so the next resize goes wrong
// (KWIN-NOTES.md 4). Tessellate turns a group in place and rewrites each
// child's geometry (the driver's safe flip); a rotation (PLAN.md D18) that
// reverses the children reassigns the windows, and rebuilds a nested group
// on the other side. Here: rotations of the root, round and back, of a
// nested group, into and out of same-direction nesting, of a group holding
// a stack, each followed by keyboard resizes and an edge drag's write; and
// a direction changed in KWin by someone else (another script, the editor).
// After each, the tiles must cover the screen with no overlap and every
// window fill its own tile.

import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
    KWinSession, leaves, openTestWindow, Probe, REPO_ROOT, settled, tessellateErrors, treeOf, windowByCaption,
    type ProbeState, type Rect,
} from "../harness/index.js";
import { installPackage, STARTED, until } from "../harness/package.js";
import { describeWithKWin } from "../harness/require-kwin.js";

const OUT = "Virtual-0";
const AREA: Rect = { x: 0, y: 0, width: 1600, height: 900 };

/** What is wrong with the leaves of the root: overlaps, or not covering the screen (empty if nothing). */
function coverage(s: ProbeState): string[] {
    const root = s.tiles[OUT];
    if (!root) return ["no root"];
    const rects = leaves(root).map((l) => l.abs);
    const out: string[] = [];
    const area = rects.reduce((sum, r) => sum + r.width * r.height, 0);
    if (Math.abs(area - AREA.width * AREA.height) > AREA.width + AREA.height) out.push(`leaves cover ${area} px², not ${AREA.width * AREA.height}`);
    rects.forEach((a, i) => rects.slice(i + 1).forEach((b) => {
        const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
        const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
        if (w > 1 && h > 1) out.push(`leaves overlap: ${JSON.stringify(a)} and ${JSON.stringify(b)}`);
    }));
    return out;
}

describeWithKWin("Tessellate changing layoutDirection of tiles that have children", () => {
    let session: KWinSession;
    let probe: Probe;
    const open = ["a", "b", "c", "d"];

    const key = (name: string) => session.invokeShortcut(`Tessellate ${name}`);
    const activate = async (caption: string) => {
        await probe.invoke("activate", { caption });
        await probe.waitFor((s) => windowByCaption(s, caption)?.id === s.activeWindow, { description: `${caption} active` });
    };
    /** Waits for the tree, then checks the tiles cover the screen once and each window fills its own. */
    const sound = async (tree: string, hidden: string[] = []) => {
        const s = await settled(probe, open.filter((c) => hidden.indexOf(c) < 0), { trees: `${OUT}: ${tree}` });
        expect(coverage(s)).toEqual([]);
        return s;
    };
    /** Keyboard resizes both ways, then an edge drag as KWin writes it; the layout must stay sound. */
    const resizeAll = async (tree: string, hidden: string[] = []) => {
        for (const k of ["Resize Right", "Resize Down", "Resize Left", "Resize Up"]) {
            await key(k);
            await sound(tree, hidden);
        }
        const s = probe.latest();
        const first = s.tiles[OUT]!.children[0]!;
        const vertical = s.tiles[OUT]!.dir === "v";
        await probe.invoke("setGeometry", { output: OUT, at: [0], rel: vertical ? { ...first.rel, height: first.rel.height * 0.8 } : { ...first.rel, width: first.rel.width * 0.8 } });
        await sound(tree, hidden);
    };

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, "test-artifacts/.build/layout-direction-data");
        rmSync(data, { recursive: true, force: true });
        const mainQml = await installPackage(data);
        session = await KWinSession.start({ name: "layout-direction", outputs: 1, width: AREA.width, height: AREA.height });
        probe = await Probe.load(session);
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => session.lines.some((l) => l.endsWith(STARTED)));
        for (const title of open) {
            await openTestWindow(session, { title, width: 400, height: 300 }, probe);
            await probe.waitFor((s) => windowByCaption(s, title)?.tile !== null, { description: `${title} tiled` });
        }
        await sound("row[a, column[b, row[c, d]]]");
    });

    afterAll(async () => {
        await session?.stop();
    });

    it("rotates the root with its nested groups in it four times clockwise, round to the start, and resizes soundly after", async () => {
        await activate("a");
        await key("Toggle Orientation");
        await sound("column[a, column[b, row[c, d]]]");
        await resizeAll("column[a, column[b, row[c, d]]]");
        await key("Toggle Orientation");
        await sound("row[column[b, row[c, d]], a]");
        await resizeAll("row[column[b, row[c, d]], a]");
        await key("Toggle Orientation");
        await sound("column[column[b, row[c, d]], a]");
        await key("Toggle Orientation");
        await sound("row[a, column[b, row[c, d]]]");
        await resizeAll("row[a, column[b, row[c, d]]]");
    });

    it("Meta+Shift+O undoes Meta+O, and Meta+O undoes Meta+Shift+O", async () => {
        await key("Toggle Orientation");
        await sound("column[a, column[b, row[c, d]]]");
        await key("Rotate Counterclockwise");
        await sound("row[a, column[b, row[c, d]]]");
        await key("Rotate Counterclockwise");
        await sound("column[column[b, row[c, d]], a]");
        await key("Toggle Orientation");
        await sound("row[a, column[b, row[c, d]]]");
        await resizeAll("row[a, column[b, row[c, d]]]");
    });

    it("rotates a nested group into the same direction as its parent and back", async () => {
        await activate("b");
        await key("Rotate Counterclockwise");
        await sound("row[a, row[b, row[c, d]]]");
        await resizeAll("row[a, row[b, row[c, d]]]");
        await activate("c");
        await key("Toggle Orientation");
        await sound("row[a, row[b, column[c, d]]]");
        await resizeAll("row[a, row[b, column[c, d]]]");
    });

    it("rotates a group holding a stack, and reverses it", async () => {
        await activate("c");
        await key("Grow Selection");
        await key("Toggle Stack");
        // The stack shows its first window, c; d is hidden (minimised).
        await sound("row[a, row[b, column[_, c+d]]]", ["d"]);
        await activate("b");
        await key("Toggle Orientation");
        await sound("row[a, column[b, column[_, c+d]]]", ["d"]);
        await resizeAll("row[a, column[b, column[_, c+d]]]", ["d"]);
        await key("Toggle Orientation");
        await sound("row[a, row[column[_, c+d], b]]", ["d"]);
        await resizeAll("row[a, row[column[_, c+d], b]]", ["d"]);
        // Unstacked again: c and d side by side or one above the other, as the stack's column was.
        await activate("c");
        await key("Toggle Stack");
        const s = await settled(probe, open);
        expect(coverage(s)).toEqual([]);
    });

    it("a populated tile's direction changed in KWin by someone else: Tessellate's next layout there puts its own back (Q21)", async () => {
        await activate("a");
        const before = treeOf(await settled(probe, open), OUT);
        const root = probe.latest().tiles[OUT]!;
        await probe.invoke("setDirection", { output: OUT, at: [], dir: root.dir === "h" ? "v" : "h" });
        await probe.waitFor((s) => s.tiles[OUT]!.dir !== root.dir, { description: "the root turned by someone else" });
        // KWin says nothing to the script about it (KWIN-NOTES.md 166); Tessellate's next write there rebuilds the root.
        await key("Resize Right");
        const s = await sound(before);
        expect(s.tiles[OUT]!.dir).toBe(root.dir);
        await resizeAll(before);
        expect(tessellateErrors(session)).toEqual([]);
    });
});

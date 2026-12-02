// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The opposite arrow goes back (PLAN.md D16, D17) in a real KWin: the
// installed package on two screens side by side, its actions triggered by
// name. Every assertion is on what the probe reports;
// screenshots go to test-artifacts/retrace/.

import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
    contains, KWinSession, openTestWindow, Probe, REPO_ROOT, screenshot, tilesFilled, windowByCaption,
    type ProbeState, type ProbeTile, type Rect,
} from "../harness/index.js";
import { installPackage, messagesFromPackage, STARTED, until } from "../harness/package.js";
import { describeWithKWin } from "../harness/require-kwin.js";

/** A probe tile tree in setup.testing.ts's notation, as swap.itest.ts reads it. */
function treeOf(s: ProbeState, output: string): string {
    const captions = new Map(s.windows.map((w) => [w.id, w.caption]));
    const show = (t: ProbeTile): string => {
        if (t.children.length === 0) return t.windows.length > 0 ? t.windows.map((id) => captions.get(id) ?? id).sort().join("+") : "_";
        return `${t.dir === "v" ? "column" : "row"}[${t.children.map(show).join(", ")}]`;
    };
    const root = s.tiles[output];
    // KWin's own layout on a screen Tessellate hasn't tiled yet, with no window in it, is empty too.
    const windows = (t: ProbeTile): number => t.windows.length + t.children.reduce((n, c) => n + windows(c), 0);
    if (!root || windows(root) === 0) return "empty";
    if (root.children.length === 1 && root.children[0]!.children.length === 0) return show(root.children[0]!);
    return show(root);
}

describeWithKWin("the opposite arrow goes back, in a real KWin", () => {
    let session: KWinSession;
    let probe: Probe;

    const trees = (s: ProbeState) => `${treeOf(s, "Virtual-0")} | ${treeOf(s, "Virtual-1")}`;
    const layout = (want: string) => probe.waitFor((s) => trees(s) === want && tilesFilled(s), { description: `${want}, every window in its tile` });
    const frame = (s: ProbeState, caption: string): Rect => windowByCaption(s, caption)!.frame;
    const active = (caption: string) => probe.waitFor((s) => windowByCaption(s, caption)?.id === s.activeWindow, { description: `${caption} active` });
    const same = (a: Rect, b: Rect) => contains(a, b, 2) && contains(b, a, 2);
    /** Triggers an action as its key would (Meta+arrows are Plasma's until the preset takes them). */
    const key = (name: string) => session.invokeShortcut(`Tessellate ${name}`);

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, "test-artifacts/.build/retrace-data");
        rmSync(data, { recursive: true, force: true });
        const mainQml = await installPackage(data);
        session = await KWinSession.start({ name: "retrace", outputs: 2, width: 1600, height: 900 });
        probe = await Probe.load(session);
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => session.lines.some((l) => l.endsWith(STARTED)));
        for (const title of ["a", "b", "c"]) await openTestWindow(session, { title, width: 400, height: 300 }, probe);
        await layout("row[a, column[b, c]] | empty");
    });

    afterAll(async () => {
        await session?.stop();
    });

    it("the user's example: row[a, column[b, c*]], Focus Left gives a, then Focus Right gives c again, not b", async () => {
        await active("c");
        await key("Focus Left");
        await active("a");
        await key("Focus Right");
        await active("c");
        await screenshot(session, "1-focus-back-to-c");
        // And on: Up gives b, Down c again.
        await key("Focus Up");
        await active("b");
        await key("Focus Down");
        await active("c");
    });

    it("Move Left then Right puts c back where it was, at its size; COSMIC's Right gives row[a, row[b, c]]", async () => {
        const before = await layout("row[a, column[b, c]] | empty");
        await active("c");
        await key("Move Left");
        await layout("row[a, row[c, b]] | empty");
        await key("Move Right");
        const s = await layout("row[a, column[b, c]] | empty");
        expect(["a", "b", "c"].map((w) => same(frame(s, w), frame(before, w)))).toEqual([true, true, true]);
        await active("c");
        await screenshot(session, "2-move-undone");
    });

    it("Move to Screen Right then Left brings c back from the other screen to its place, where a plain move back would wrap the root", async () => {
        const before = await layout("row[a, column[b, c]] | empty");
        await key("Move to Screen Right");
        await layout("row[a, b] | c");
        await key("Move to Screen Left");
        const s = await layout("row[a, column[b, c]] | empty");
        expect(["a", "b", "c"].map((w) => same(frame(s, w), frame(before, w)))).toEqual([true, true, true]);
        await active("c");
        await screenshot(session, "3-move-to-screen-undone");
        expect(messagesFromPackage(session)).toEqual([]);
    });
});

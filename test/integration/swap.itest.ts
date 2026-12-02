// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Swap with the neighbour (PLAN.md D14) in a real KWin: the installed
// package, its default keys pressed with emulated input and the actions
// triggered by name. Every assertion is on what the probe reports;
// screenshots go to test-artifacts/swap/.

import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
    contains, inputFor, KWinSession, openTestWindow, Probe, REPO_ROOT, screenshot, tilesFilled, windowByCaption,
    type InputClient, type ProbeState, type ProbeTile, type Rect,
} from "../harness/index.js";
import { installPackage, messagesFromPackage, STARTED, until } from "../harness/package.js";
import { describeWithKWin } from "../harness/require-kwin.js";

/** A probe tile tree in setup.testing.ts's notation, as shortcuts.itest.ts reads it. */
function treeOf(s: ProbeState, output: string): string {
    const captions = new Map(s.windows.map((w) => [w.id, w.caption]));
    const show = (t: ProbeTile): string => {
        if (t.children.length === 0) return t.windows.length > 0 ? t.windows.map((id) => captions.get(id) ?? id).sort().join("+") : "_";
        return `${t.dir === "v" ? "column" : "row"}[${t.children.map(show).join(", ")}]`;
    };
    const root = s.tiles[output];
    if (!root || root.children.length === 0) return "empty";
    if (root.children.length === 1 && root.children[0]!.children.length === 0) return show(root.children[0]!);
    return show(root);
}

describeWithKWin("swap with the neighbour in a real KWin", () => {
    let session: KWinSession;
    let probe: Probe;
    let input: InputClient;

    const tree = (want: string) =>
        probe.waitFor((s) => treeOf(s, "Virtual-0") === want && tilesFilled(s), { description: `Virtual-0: ${want}, every window in its tile` });
    const frame = (s: ProbeState, caption: string): Rect => windowByCaption(s, caption)!.frame;
    const active = (caption: string) => probe.waitFor((s) => windowByCaption(s, caption)?.id === s.activeWindow, { description: `${caption} active` });

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, "test-artifacts/.build/swap-data");
        rmSync(data, { recursive: true, force: true });
        const mainQml = await installPackage(data);
        session = await KWinSession.start({ name: "swap", outputs: 1, width: 1600, height: 900 });
        probe = await Probe.load(session);
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => session.lines.some((l) => l.endsWith(STARTED)));
        input = await inputFor(session);
    });

    afterAll(async () => {
        await session?.stop();
    });

    it("Meta+Ctrl+Alt+Shift+arrows swap the focused window with the one that way, each tile keeping its size; a selection swaps whole; nothing at the edge", async () => {
        for (const title of ["a", "b", "c"]) await openTestWindow(session, { title, width: 400, height: 300 }, probe);
        let s = await tree("row[a, column[b, c]]");
        await probe.invoke("activate", { caption: "a" });
        await active("a");
        await session.invokeShortcut("Tessellate Resize Right");
        s = await probe.waitFor((x) => frame(x, "a").width > 800 && tilesFilled(x), { description: "a wider than half" });
        const [a, b] = [frame(s, "a"), frame(s, "b")];

        await input.keyPress("Right", ["Meta", "Ctrl", "Alt", "Shift"]);
        s = await tree("row[b, column[a, c]]");
        // a has b's tile, at its size, and b a's: the tiles stayed, the windows traded places.
        expect([contains(b, frame(s, "a"), 2), contains(frame(s, "a"), b, 2), contains(a, frame(s, "b"), 2), contains(frame(s, "b"), a, 2)]).toEqual([true, true, true, true]);
        await active("a");
        await screenshot(session, "1-swapped-right");

        await input.keyPress("Down", ["Meta", "Ctrl", "Alt", "Shift"]);
        await tree("row[b, column[c, a]]");
        // At the edge, nothing: keys run in order, so had Right changed anything, Up would not give this.
        await session.invokeShortcut("Tessellate Swap Right");
        await session.invokeShortcut("Tessellate Swap Up");
        await tree("row[b, column[a, c]]");

        await session.invokeShortcut("Tessellate Grow Selection");
        await session.invokeShortcut("Tessellate Swap Left");
        await tree("row[column[a, c], b]");
        await probe.waitFor((x) => !!windowByCaption(x, "Tessellate selection"), { description: "the selection highlighted" });
        await screenshot(session, "2-selection-swapped-left");
        expect(messagesFromPackage(session)).toEqual([]);
    });
});

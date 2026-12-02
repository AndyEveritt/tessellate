// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Floating windows in a real KWin with Tessellate loaded: they stay above
// the tiled windows of their desktop (src/controller/layers.ts;
// KWIN-NOTES.md 140-143), and Meta+arrows go between them and the tiled
// ones (PLAN.md D15). Two outputs side by side; the tests share the session
// and run in order. Every assertion is on what the probe reports.

import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
    inputFor, KWinSession, openTestWindow, Probe, REPO_ROOT, screenshot, tilesFilled, windowByCaption,
    type InputClient, type ProbeState, type ProbeTile, type Rect, type TestWindow,
} from "../harness/index.js";
import { installPackage, STARTED, STOPPED, until } from "../harness/package.js";
import { describeWithKWin } from "../harness/require-kwin.js";

/** A probe tile tree in setup.testing.ts's notation. */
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

/** Whether every window of `over` is stacked above every window of `under`. */
function above(s: ProbeState, over: string[], under: string[]): boolean {
    const at = (caption: string) => s.stackingOrder.indexOf(windowByCaption(s, caption)?.id ?? "");
    return over.every((o) => under.every((u) => at(o) > at(u) && at(u) >= 0));
}

describeWithKWin("floating windows with Tessellate in a real KWin", () => {
    let session: KWinSession;
    let probe: Probe;
    let input: InputClient;
    let dialogs: TestWindow | null = null;

    const open = async (title: string, opts: { dialog?: boolean } = {}) => openTestWindow(session, { title, width: 400, height: 300, ...opts }, probe);
    const tree = (want: string) => probe.waitFor((s) => treeOf(s, "Virtual-0") === want && tilesFilled(s), { description: `Virtual-0: ${want}` });
    const active = (caption: string) => probe.waitFor((s) => windowByCaption(s, caption)?.id === s.activeWindow, { description: `${caption} active` });
    const activate = async (caption: string) => {
        await probe.invoke("activate", { caption });
        await active(caption);
    };
    const stays = (over: string[], under: string[]) => probe.waitFor((s) => above(s, over, under), { description: `${over.join(", ")} above ${under.join(", ")}` });
    const place = async (caption: string, rect: Rect) => {
        await probe.invoke("setFrame", { caption, rect });
        await probe.waitFor((s) => windowByCaption(s, caption)?.frame.x === rect.x, { description: `${caption} placed` });
    };
    const focus = async (dir: string, caption: string) => {
        await session.invokeShortcut(`Tessellate Focus ${dir}`);
        await active(caption);
    };

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, "test-artifacts/.build/floating-data");
        rmSync(data, { recursive: true, force: true });
        const mainQml = await installPackage(data);
        session = await KWinSession.start({ name: "floating", outputs: 2, width: 1600, height: 900 });
        probe = await Probe.load(session);
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => session.lines.some((l) => l.endsWith(STARTED)));
        input = await inputFor(session);
    });

    afterAll(async () => {
        await session?.stop();
    });

    it("keeps a floating window above the tiled ones however they are clicked or activated, and a dialog above every tiled window", async () => {
        await open("a");
        await open("b");
        await open("c");
        await tree("row[a, column[b, c]]");
        await session.invokeShortcut("Tessellate Toggle Float");
        await tree("row[a, b]");
        await probe.waitFor((s) => windowByCaption(s, "c")?.tile === null && windowByCaption(s, "c")?.frame.width === 400, { description: "c floating at its own size" });
        // Over the boundary of a and b: centre (800, 450).
        await place("c", { x: 600, y: 300, width: 400, height: 300 });
        await stays(["c"], ["a", "b"]);
        // A click on a activates and raises it; c stays above, in the same restack (KWIN-NOTES.md 140).
        await input.click({ x: 100, y: 100 });
        await active("a");
        await stays(["c"], ["a", "b"]);
        await activate("b");
        await stays(["c"], ["a", "b"]);
        // The focus frame goes round b, right above it, and so under c (Stacking.qml raises c over it).
        await stays(["c"], ["Tessellate focus frame"]);
        await stays(["Tessellate focus frame"], ["b"]);
        await screenshot(session, "1-floating-above-tiled");

        // A dialog floats above its parent (KWin's own constraint) and every other tiled window.
        dialogs = await open("d", { dialog: true });
        await probe.waitFor((s) => windowByCaption(s, "d")?.tiled === true && tilesFilled(s), { description: "d tiled" });
        for (const caption of ["a", "b", "d"]) {
            await activate(caption);
            await stays(["c", "d (dialog)"], ["a", "b", "d"]);
        }
    });

    it("D15: Meta+arrows go from a tiled window to a floating one nearer that way than the next tile, and on from it", async () => {
        // Closing d and its dialog leaves a, b and c as the first test placed them.
        await dialogs?.close();
        await tree("row[a, b]");
        await activate("a");
        await focus("Right", "c");
        await focus("Right", "b");
        await focus("Left", "c");
        await focus("Left", "a");
        // From the floating window, Up and Down: nothing that way on this screen, and no screen.
        await focus("Right", "c");
        await session.invokeShortcut("Tessellate Focus Up");
        await focus("Left", "a");
        expect(windowByCaption(probe.latest(), "c")?.tile).toBeNull();
    });

    it("lets go of the floating windows with tiling off, keeping them on top, and holds them above again with it on; unloading lets go of them too", async () => {
        await activate("c");
        await session.invokeShortcut("Tessellate Toggle Tiling");
        await probe.waitFor((s) => windowByCaption(s, "a")?.tile === null && windowByCaption(s, "b")?.tile === null, { description: "untiled" });
        await stays(["c"], ["a", "b"]);
        // No constraint is left: an activated window now goes over c.
        await activate("a");
        await stays(["a"], ["c"]);
        await session.invokeShortcut("Tessellate Toggle Tiling");
        await probe.waitFor((s) => windowByCaption(s, "a")?.tiled === true && windowByCaption(s, "b")?.tiled === true && tilesFilled(s), { description: "tiled again" });
        await stays(["c"], ["a", "b"]);
        await activate("b");
        await stays(["c"], ["a", "b"]);

        await session.unloadScript("tessellate");
        await until(session, STOPPED, () => session.lines.some((l) => l.endsWith(STOPPED)));
        await stays(["c"], ["a", "b"]);
        await activate("a");
        await stays(["a"], ["c"]);
    });
});

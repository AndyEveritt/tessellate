// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Spike: how a script can keep floating windows above tiled ones (PLAN.md
// D15, "Floating above tiled"). Plain test windows stand in for tiled and
// floating ones (KWin stacks them the same way, tiled or not); the probe
// constrains them as Tessellate would and reports KWin's stacking order.
// Findings: KWIN-NOTES.md 140-143.

import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { inputFor, KWinSession, openTestWindow, Probe, windowByCaption, type InputClient, type ProbeState, type Rect, type TestWindow } from "../harness/index.js";
import { describeWithKWin } from "../harness/require-kwin.js";

/** KWin::Layer values (src/effect/globals.h). */
const BELOW_LAYER = 1;
const NORMAL_LAYER = 2;
const ABOVE_LAYER = 3;

/** Captions of `captions`, bottom to top, in KWin's stacking order. */
const stacking = (s: ProbeState, captions: string[]) => s.stackingOrder
    .map((id) => s.windows.find((w) => w.id === id)?.caption)
    .filter((c): c is string => c !== undefined && captions.includes(c));

describeWithKWin("spike: floating windows above tiled ones", () => {
    let session: KWinSession;
    let probe: Probe;
    let input: InputClient;
    const windows: TestWindow[] = [];

    beforeAll(async () => {
        session = await KWinSession.start({ name: "spike-floating-layer", outputs: 1, width: 1280, height: 800 });
        probe = await Probe.load(session);
        input = await inputFor(session);
    });

    beforeEach(async () => {
        for (const w of windows.splice(0)) await w.close();
        await probe.waitFor((s) => s.windows.every((w) => !w.normal), { description: "no test windows" });
    });

    afterAll(async () => {
        await session?.stop();
    });

    /** Opens a window (active, so on top), at `frame`. */
    async function open(title: string, frame: Rect, dialog = false): Promise<void> {
        windows.push(await openTestWindow(session, { title, width: frame.width, height: frame.height, dialog }, probe));
        await probe.invoke("setFrame", { caption: title, rect: frame });
        await probe.waitFor((s) => windowByCaption(s, title)?.frame.x === frame.x, { description: `${title} placed` });
    }

    const stackedAs = (captions: string[]) => probe.waitFor((s) => stacking(s, captions).join() === captions.join(), {
        description: `stacking ${captions.join(" < ")}`,
    });
    const act = async (action: "activate" | "raise", caption: string) => probe.invoke(action, { caption });

    it("workspace.constrain(tiled, floating) keeps each floating window above when a tiled one is activated, raised or clicked, in the same restack, keeping their own order; unconstrained, they drop back to where KWin's own order has them", async () => {
        await open("t1", { x: 0, y: 0, width: 600, height: 700 });
        await open("t2", { x: 640, y: 0, width: 600, height: 700 });
        await open("f1", { x: 400, y: 200, width: 400, height: 300 });
        await open("f2", { x: 500, y: 300, width: 400, height: 300 });
        const all = ["t1", "t2", "f1", "f2"];
        await stackedAs(all);
        for (const below of ["t1", "t2"]) for (const above of ["f1", "f2"]) await probe.invoke("constrain", { below, above });

        await act("activate", "t1");
        await stackedAs(["t2", "t1", "f1", "f2"]);
        await act("raise", "t2");
        await stackedAs(["t1", "t2", "f1", "f2"]);
        // A click on t1 activates and raises it (KWin's default click action).
        await input.click({ x: 100, y: 100 });
        await probe.waitFor((s) => s.activeWindow === windowByCaption(s, "t1")?.id, { description: "t1 active" });
        await stackedAs(["t2", "t1", "f1", "f2"]);
        // Floating windows keep the order they were raised in among themselves.
        await act("activate", "f1");
        await stackedAs(["t2", "t1", "f2", "f1"]);
        await act("activate", "t2");
        await stackedAs(["t1", "t2", "f2", "f1"]);

        // KWin's own order (the unconstrained one) never took the constraints in:
        // there f2 is under t1 and f1 under t2, and that is where they go back.
        for (const below of ["t1", "t2"]) for (const above of ["f1", "f2"]) await probe.invoke("unconstrain", { below, above });
        await stackedAs(["f2", "t1", "f1", "t2"]);
    });

    it("KWin keeps a transient over its parent with its own constraint of that pair: constraining the pair again changes nothing, and unconstraining it removes KWin's, so the dialog then falls under its parent", async () => {
        await open("p", { x: 0, y: 0, width: 800, height: 700 }, true);
        const dialog = "p (dialog)";
        expect(windowByCaption(probe.latest(), dialog)).toMatchObject({ transient: true });
        await act("activate", "p");
        await stackedAs(["p", dialog]);
        await probe.invoke("constrain", { below: "p", above: dialog });
        await probe.invoke("unconstrain", { below: "p", above: dialog });
        await act("activate", "p");
        await stackedAs([dialog, "p"]);
    });

    it("constraints apply after KWin sorts windows by layer, so they cross layers: a window constrained over a keep-above one leaves the normal layer's place, a keep-below one rises over a normal one; keep above itself moves a window to the above layer (KWin's window menu shows it)", async () => {
        await open("above", { x: 0, y: 0, width: 600, height: 700 });
        await open("normal", { x: 300, y: 100, width: 600, height: 500 });
        await open("below", { x: 600, y: 200, width: 600, height: 500 });
        await probe.invoke("setProps", { caption: "above", props: { keepAbove: true } });
        await probe.invoke("setProps", { caption: "below", props: { keepBelow: true } });
        let s = await stackedAs(["below", "normal", "above"]);
        expect(["below", "normal", "above"].map((c) => windowByCaption(s, c)?.layer)).toEqual([BELOW_LAYER, NORMAL_LAYER, ABOVE_LAYER]);
        expect(windowByCaption(s, "above")?.keepAbove).toBe(true);

        await probe.invoke("constrain", { below: "above", above: "normal" });
        await stackedAs(["below", "above", "normal"]);
        await probe.invoke("constrain", { below: "above", above: "below" });
        s = await stackedAs(["above", "below", "normal"]);
        // The layers themselves don't change.
        expect(["below", "normal", "above"].map((c) => windowByCaption(s, c)?.layer)).toEqual([BELOW_LAYER, NORMAL_LAYER, ABOVE_LAYER]);
        await probe.invoke("unconstrain", { below: "above", above: "normal" });
        await probe.invoke("unconstrain", { below: "above", above: "below" });
        await stackedAs(["below", "normal", "above"]);
    });
});

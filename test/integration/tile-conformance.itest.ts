// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Runs the tile-API conformance scenarios (src/driver/conformance.testing.ts)
// against a headless KWin through the probe, and checks that KWin reaches
// the recorded state at every "expect" step. The unit tests run the same
// table against the driver's fake, so the fake can't drift from KWin.

import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import { showEvents, showState, SCENARIOS, type Scenario, type State, type Step, type TileState } from "../../src/driver/conformance.testing.js";
import { kwinAtLeast, KWinSession, kwinVersion, openTestWindow, Probe, type ProbeState, type ProbeTile, type Rect, type TestWindow } from "../harness/index.js";
import { describeWithKWin, kwinAvailable } from "../harness/require-kwin.js";

describeWithKWin("tile conformance: KWin reaches each scenario's recorded state", () => {
    let session: KWinSession;
    let probe: Probe;
    const windows = new Map<string, TestWindow>();
    const initial = new Map<string, Rect>();
    let prefix = "";
    /** Taken after each expect step: the next one looks at every report since. */
    let mark = 0;

    /** The probe's report, normalised as the fake's is: windows by name, only this scenario's. */
    function toState(s: ProbeState): State {
        const names = new Map(s.windows.filter((w) => w.caption.startsWith(prefix)).map((w) => [w.id, w.caption.slice(prefix.length)]));
        const tile = (t: ProbeTile): TileState => ({
            dir: t.dir, rel: t.rel, min: t.min, padding: t.padding,
            windows: t.windows.map((id) => names.get(id) ?? id),
            children: t.children.map(tile),
        });
        return {
            root: tile(s.tiles[s.activeScreen!]!),
            windows: s.windows.filter((w) => names.has(w.id)).map((w) => {
                const name = names.get(w.id)!;
                return { name, tile: w.tile, frame: w.frame, initial: initial.get(name)!, minimized: w.minimized, maximized: w.maximizeMode === 3, fullScreen: w.fullScreen };
            }),
            events: s.events,
        };
    }

    const shown = (s: ProbeState, withEvents: boolean) => ({
        state: showState(toState(s)),
        events: withEvents ? showEvents(s.events) : undefined,
    });

    async function run(step: Step): Promise<void> {
        const caption = (name: string) => prefix + name;
        switch (step.op) {
            case "split": {
                const paths = await probe.invoke("split", { at: step.at, dir: step.dir });
                if (step.returns) expect(paths, "split() result").toEqual(step.returns);
                return;
            }
            case "manage":
            case "unmanage": {
                const ok = await probe.invoke(step.op, { at: step.at, caption: caption(step.window) });
                if (step.returns !== undefined) expect(ok, `${step.op}() result`).toBe(step.returns);
                return;
            }
            case "unmanageEach": {
                const seen = await probe.invoke("unmanageEach", { at: step.at, copy: step.copy ?? false }) as string[];
                expect(seen.map((c) => c.slice(prefix.length)), "the windows visited").toEqual(step.returns);
                return;
            }
            case "remove": return void await probe.invoke("remove", { at: step.at });
            case "setGeometry": return void await probe.invoke("setGeometry", { at: step.at, rel: step.rel });
            case "setDirection": return void await probe.invoke("setDirection", { at: step.at, dir: step.dir });
            case "setMinimumSize": return void await probe.invoke("setMinimumSize", { at: step.at, width: step.width, height: step.height });
            case "setPadding": return void await probe.invoke("setPadding", { at: step.at, padding: step.padding });
            case "resizeByPixels": return void await probe.invoke("resizeByPixels", { at: step.at, delta: step.delta, edge: step.edge });
            case "setMinimized": return void await probe.invoke("setMinimized", { caption: caption(step.window), minimized: step.minimized });
            case "setMaximized": return void await probe.invoke("setMaximize", { caption: caption(step.window), vertical: step.maximized, horizontal: step.maximized });
            case "setFullScreen": return void await probe.invoke("setProps", { caption: caption(step.window), props: { fullScreen: step.fullScreen } });
            case "close": {
                await windows.get(step.window)!.close();
                windows.delete(step.window);
                return;
            }
            case "clearEvents": return void await probe.invoke("clearEvents");
            case "expect": {
                const want = { state: step.state, events: step.events };
                const withEvents = step.events !== undefined;
                // Window configures and their signals settle asynchronously.
                // A fresh report then shows the state stayed there.
                await probe.waitFor((s) => JSON.stringify(shown(s, withEvents)) === JSON.stringify(want), {
                    description: "the expected state", since: mark,
                }).catch(() => undefined);
                expect(shown(await probe.dump(), withEvents)).toEqual(want);
                mark = probe.mark();
            }
        }
    }

    beforeAll(async () => {
        session = await KWinSession.start({ name: "tile-conformance", outputs: 1, width: 1600, height: 900 });
        probe = await Probe.load(session);
    });

    // A fresh KWin starts with a three-column layout; every scenario starts
    // from an empty root with KWin's defaults.
    beforeEach(async () => {
        await probe.invoke("reset");
        await probe.invoke("setDirection", { at: [], dir: "h" });
        await probe.invoke("setMinimumSize", { at: [], width: 0.15, height: 0.15 });
        await probe.invoke("setPadding", { at: [], padding: 4 });
    });

    afterEach(async () => {
        await Promise.all([...windows.values()].map((w) => w.close()));
        windows.clear();
        initial.clear();
    });

    afterAll(async () => {
        await session?.stop();
    });

    // A scenario of what newer KWins do is skipped on older ones, saying so.
    const older = (sc: Scenario) => !!sc.since && kwinAvailable() && !kwinAtLeast(kwinVersion(), ...sc.since);
    it.skip.each(SCENARIOS.filter(older).map((sc) => ({ ...sc, name: `${sc.name} (skipped: KWin before ${sc.since!.join(".")})` })))("$name", () => {});
    it.each(SCENARIOS.filter((sc) => !older(sc)))("$name", async (scenario: Scenario) => {
        prefix = `conf${SCENARIOS.indexOf(scenario)}-`;
        for (const name of scenario.windows ?? []) {
            windows.set(name, await openTestWindow(session, { title: prefix + name, width: 300, height: 200 }, probe));
        }
        for (const w of toState(probe.latest()).windows) initial.set(w.name, w.frame);
        await probe.invoke("clearEvents");
        mark = probe.mark();
        for (const step of scenario.steps) await run(step);
    });
});

// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The fake KWin runs the conformance scenarios that
// test/integration/tile-conformance.itest.ts runs against a real KWin, and
// must reach the same recorded states.

import { Edge, LayoutDirection, type RootTile, type Tile, type Window } from "kwin-api";
import { describe, expect, it, vi } from "vitest";
import { SCENARIOS, showEvents, showState, type Path, type Scenario, type State, type Step, type TileState } from "./conformance.testing.js";
import { FakeKWin } from "./fake-kwin.testing.js";

const DIRECTIONS = { h: LayoutDirection.Horizontal, v: LayoutDirection.Vertical } as const;
const EDGES = { left: Edge.LeftEdge, top: Edge.TopEdge, right: Edge.RightEdge, bottom: Edge.BottomEdge } as const;
const dirName = (d: LayoutDirection) => (d === LayoutDirection.Horizontal ? "h" : d === LayoutDirection.Vertical ? "v" : "f");

function pathOf(t: Tile | null): Path | null {
    if (!t) return null;
    const path: Path = [];
    for (let x: Tile = t; x.parent; x = x.parent) path.unshift(x.positionInLayout);
    return path;
}

/**
 * The probe (test/fixtures/probe-script) reading the fake through kwin-api
 * only: the same report, and the same signal counts. Tiles are hooked before
 * each step and as soon as they are added; a signal counts as "sync" while a
 * step's write runs.
 */
class Probe {
    events: Record<string, number> = {};
    running = false;
    private readonly hooked = new WeakSet<Tile>();
    private readonly initial = new Map<Window, State["windows"][number]["initial"]>();

    constructor(private readonly kwin: FakeKWin, private readonly root: RootTile) {}

    count(name: string): void {
        const key = `${this.running ? "sync" : "async"}:${name}`;
        this.events[key] = (this.events[key] ?? 0) + 1;
    }

    hookTile(t: Tile): void {
        if (this.hooked.has(t)) return;
        this.hooked.add(t);
        t.relativeGeometryChanged.connect(() => this.count("tile.relativeGeometryChanged"));
        t.windowsChanged.connect(() => this.count("tile.windowsChanged"));
        t.layoutDirectionChanged.connect(() => this.count("tile.layoutDirectionChanged"));
        t.layoutModified.connect(() => this.count("tile.layoutModified"));
        t.childTilesChanged.connect(() => {
            this.count("tile.childTilesChanged");
            t.tiles.forEach((c) => this.hookTile(c));
        });
        t.tiles.forEach((c) => this.hookTile(c));
    }

    watch(w: Window): void {
        this.initial.set(w, w.frameGeometry);
        w.frameGeometryChanged.connect(() => this.count("window.frameGeometryChanged"));
        w.tileChanged.connect(() => this.count("window.tileChanged"));
    }

    /** Runs a write as a probe command. */
    write<T>(f: () => T): T {
        this.hookTile(this.root);
        this.running = true;
        try {
            return f();
        } finally {
            this.running = false;
        }
    }

    state(): State {
        const tile = (t: Tile): TileState => ({
            dir: dirName(t.layoutDirection), rel: t.relativeGeometry, min: t.minimumSize, padding: t.padding,
            windows: t.windows.map((w) => w.caption), children: t.tiles.map(tile),
        });
        return {
            root: tile(this.root),
            windows: this.kwin.windows.map((w) => ({
                name: w.caption, tile: pathOf(w.tile), frame: w.frameGeometry, initial: this.initial.get(w)!, minimized: w.minimized,
                maximized: w.maximizeMode === 3, fullScreen: w.fullScreen,
            })),
            events: this.events,
        };
    }
}

function run(scenario: Scenario): void {
    const kwin = new FakeKWin();
    const root = kwin.rootTile(kwin.outputs[0]!, kwin.currentDesktop);
    const probe = new Probe(kwin, root);
    const windows = new Map<string, Window>();
    for (const name of scenario.windows ?? []) {
        const w = kwin.addWindow({ caption: name });
        probe.watch(w);
        windows.set(name, w);
    }
    const tileAt = (at: Path): Tile => at.reduce<Tile>((t, i) => {
        const child = t.tiles[i];
        if (!child) throw new Error(`no tile at ${JSON.stringify(at)}`);
        return child;
    }, root);
    const win = (name: string) => windows.get(name)!;

    const apply = (step: Exclude<Step, { op: "expect" | "clearEvents" | "close" }>): void => {
        switch (step.op) {
            case "split": {
                const tiles = tileAt(step.at).split(DIRECTIONS[step.dir]);
                if (step.returns) expect(tiles.map(pathOf), "split() result").toEqual(step.returns);
                return;
            }
            case "manage":
            case "unmanage": {
                const ok = tileAt(step.at)[step.op](win(step.window));
                if (step.returns !== undefined) expect(ok, `${step.op}() result`).toBe(step.returns);
                return;
            }
            case "unmanageEach": {
                const t = tileAt(step.at);
                const seen: string[] = [];
                (step.copy ? t.windows.slice() : t.windows).forEach((w) => {
                    seen.push(w.caption);
                    t.unmanage(w);
                });
                expect(seen, "the windows visited").toEqual(step.returns);
                return;
            }
            case "remove": return tileAt(step.at).remove();
            case "setGeometry": return void (tileAt(step.at).relativeGeometry = step.rel);
            case "setDirection": return void (tileAt(step.at).layoutDirection = DIRECTIONS[step.dir]);
            case "setMinimumSize": return void (tileAt(step.at).minimumSize = { width: step.width, height: step.height });
            case "setPadding": return void (tileAt(step.at).padding = step.padding);
            case "resizeByPixels": return tileAt(step.at).resizeByPixels(step.delta, EDGES[step.edge]);
            case "setMinimized": return void (win(step.window).minimized = step.minimized);
            case "setMaximized": return win(step.window).setMaximize(step.maximized, step.maximized);
            case "setFullScreen": return void (win(step.window).fullScreen = step.fullScreen);
        }
    };

    for (const step of scenario.steps) {
        if (step.op === "expect") {
            kwin.flush();
            const want = { state: step.state, events: step.events };
            expect({ state: showState(probe.state()), events: step.events && showEvents(probe.events) }).toEqual(want);
        } else if (step.op === "clearEvents") {
            probe.events = {};
        } else if (step.op === "close") {
            kwin.closeWindow(win(step.window));
        } else {
            probe.write(() => apply(step));
        }
    }
}

describe("fake KWin conformance", () => {
    it.each(SCENARIOS)("$name", (scenario) => run(scenario));
});

describe("fake KWin", () => {
    const setup = (desktops = 1) => {
        const kwin = new FakeKWin({ desktops });
        return { kwin, root: kwin.workspace.rootTile(kwin.workspace.screens[0]!, kwin.workspace.currentDesktop) };
    };

    it("fails loudly on KWin API it doesn't model, and on writes to removed tiles", () => {
        const { kwin, root } = setup();
        const w = kwin.addWindow({ caption: "a" });
        expect(w.caption).toBe("a");
        expect(() => w.windowRole).toThrow('Window "a".windowRole is not modelled');
        expect(() => kwin.workspace.screenAt).toThrow("workspace.screenAt is not modelled");
        expect(() => root.split(LayoutDirection.Floating)).toThrow("a floating layout is not modelled");
        const [left] = root.split(LayoutDirection.Horizontal);
        left!.remove();
        expect(() => left!.manage(w)).toThrow("write to a removed tile");
    });

    it("Window.tile is the requested tile at once; the frame and tileChanged wait for flush()", () => {
        const { kwin, root } = setup();
        const w = kwin.addWindow({ caption: "a" });
        const [left] = root.split(LayoutDirection.Horizontal);
        const tileChanged = vi.fn();
        w.tileChanged.connect(tileChanged);
        expect(left!.manage(w)).toBe(true);
        expect(w.tile).toBe(left);
        expect(tileChanged).not.toHaveBeenCalled();
        expect(w.frameGeometry).toEqual({ x: 100, y: 100, width: 300, height: 200 });
        kwin.flush();
        expect(tileChanged).toHaveBeenCalledExactlyOnceWith(left);
        expect(w.frameGeometry).toEqual({ x: 4, y: 4, width: 794, height: 892 });
    });

    it("logs writes made through the API, not the ones KWin makes itself", () => {
        const { kwin, root } = setup();
        const w = kwin.addWindow({ caption: "a" });
        root.split(LayoutDirection.Horizontal);
        const right = root.tiles[1]!;
        right.split(LayoutDirection.Vertical);
        right.tiles[0]!.manage(w);
        right.tiles[1]!.remove(); // collapses the group: KWin removes the other leaf itself
        void root.tiles[0]!.relativeGeometry;
        expect(kwin.writes).toEqual([
            "Virtual-0/desktop-1 [] split",
            "Virtual-0/desktop-1 [1] split",
            "Virtual-0/desktop-1 [1,0] manage a",
            "Virtual-0/desktop-1 [1,1] remove",
        ]);
    });

    it("an interactive move, as spike S2 saw it: untiled on the first motion, steps at the cursor, KWin hiding the outline, Escape", () => {
        const { kwin, root } = setup();
        const w = kwin.addWindow({ caption: "a" });
        const [left] = root.split(LayoutDirection.Horizontal);
        left!.manage(w);
        kwin.flush();
        const seen: unknown[] = [];
        w.interactiveMoveResizeStarted.connect(() => seen.push(["start", w.move, w.tile === left]));
        w.interactiveMoveResizeStepped.connect(() => {
            seen.push(["step", kwin.workspace.cursorPos]);
            kwin.workspace.showOutline({ x: 1, y: 2, width: 3, height: 4 });
        });
        w.interactiveMoveResizeFinished.connect(() => seen.push(["finish", w.move, w.tile === left, kwin.outline]));
        kwin.startMove(w, { x: 10, y: 20 });
        expect([w.tile, left!.windows, root.tiles.length]).toEqual([null, [], 2]);
        kwin.stepMove(w, { x: 30, y: 40 });
        expect(kwin.outline).toBeNull();
        kwin.workspace.showOutline({ x: 1, y: 2, width: 3, height: 4 });
        kwin.cancelMove(w);
        expect(seen).toEqual([["start", true, true], ["step", { x: 30, y: 40 }], ["finish", false, true, null]]);
        expect(left!.windows).toEqual([w]);
        expect(kwin.writes).toEqual(["Virtual-0/desktop-1 [] split", "Virtual-0/desktop-1 [0] manage a"]);
    });

    it("manage() refuses a window that isn't on the tile's desktop", () => {
        const { kwin } = setup(2);
        const [one, two] = kwin.desktops;
        const w = kwin.addWindow({ caption: "a", desktops: [one!] });
        expect(kwin.rootTile(kwin.outputs[0]!, two!).manage(w)).toBe(false);
        expect(kwin.rootTile(kwin.outputs[0]!, one!).manage(w)).toBe(true);
    });
});

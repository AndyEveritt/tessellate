// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// What the controller remembers across logouts (memory.ts) on the fake KWin:
// each "login" is a new controller on a new fake KWin with the store the
// last one wrote, and windows that come back with new ids, in any order.

import { describe, expect, it } from "vitest";
import { wsKey } from "../engine/index.js";
import { HELD_KEY, HIDERS_KEY, type MemoryFile } from "./memory.js";
import { setup, treeOf } from "./setup.testing.js";

const DESKTOP = { activity: "activity-1", output: "Virtual-0", desktop: "desktop-1" };

/**
 * A store in memory: what was saved last under "state", and every write of
 * it; the driver's roots under HELD_KEY, and who hid each app's title bars
 * under HIDERS_KEY.
 */
function memoryStore(text = "", held = "") {
    const writes: string[] = [];
    const store: MemoryFile & { writes: string[]; held: string; hiders: string; last(): unknown } = {
        writes,
        held,
        hiders: "",
        read: (key) => {
            if (key === HELD_KEY) return store.held;
            if (key === HIDERS_KEY) return store.hiders;
            expect(key).toBe("state");
            return text;
        },
        save: (key, t) => {
            if (key === HELD_KEY) {
                store.held = t;
                return;
            }
            if (key === HIDERS_KEY) {
                store.hiders = t;
                return;
            }
            expect(key).toBe("state");
            writes.push(t);
        },
        last: () => (writes.length > 0 ? JSON.parse(writes[writes.length - 1] as string) : null),
    };
    return store;
}

/** A controller with that store; open(caption, app) opens a window of app (its resourceClass). */
function login(store: MemoryFile) {
    const t = setup({}, () => {}, { store });
    const open = (caption: string, app: string) => {
        const w = t.open(caption, { type: { resourceClass: app } });
        t.settle();
        return w;
    };
    const tiling = () => t.controller.engine.state.workspaces.get(wsKey(DESKTOP))?.tiling;
    return { ...t, open, tiling };
}

/** row[a, stack[b, c]] with a at 0.7: a of app A, b and c of app B. */
function arrange(t: ReturnType<typeof login>) {
    const a = t.open("a", "A");
    t.open("b", "B");
    t.open("c", "B");
    t.controller.trigger("Tessellate Grow Selection");
    t.controller.trigger("Tessellate Toggle Stack");
    t.settle();
    t.kwin.activate(a);
    t.settle();
    t.controller.trigger("Tessellate Resize Right");
    t.settle();
    return a;
}

describe("Memory: what is saved", () => {
    it("saves each workspace's tree by app id, on the tick it changes, and its tiling flag when toggled", () => {
        const store = memoryStore();
        const t = login(store);
        expect(store.writes).toEqual([]);
        t.open("a", "A");
        // A lone window: nothing to restore, nothing written.
        expect(store.writes).toEqual([]);
        t.open("b", "B");
        expect(store.last()).toEqual({ version: 1, workspaces: [{ ...DESKTOP, layout: { axis: "row", weights: [0.5, 0.5], children: [{ app: "A" }, { app: "B" }] } }] });
        const writes = store.writes.length;
        t.settle();
        expect(store.writes.length).toBe(writes);
        t.controller.trigger("Tessellate Toggle Tiling");
        t.settle();
        expect(store.last()).toMatchObject({ workspaces: [{ ...DESKTOP, tiling: false }] });
        t.controller.trigger("Tessellate Toggle Tiling");
        t.settle();
        expect(store.last()).toEqual({ version: 1, workspaces: [{ ...DESKTOP, layout: { axis: "row", weights: [0.5, 0.5], children: [{ app: "A" }, { app: "B" }] } }] });
    });

    it("keeps the tree saved before windows closed, as they do one by one at a logout", () => {
        const store = memoryStore();
        const t = login(store);
        arrange(t);
        const saved = store.last();
        expect(saved).toMatchObject({ workspaces: [{ layout: { axis: "row", children: [{ app: "A" }, { stack: ["B", "B"], active: 0 }] } }] });
        for (const w of t.kwin.workspace.windows.slice()) t.kwin.closeWindow(w);
        t.settle();
        expect(store.last()).toEqual(saved);
    });
});

describe("Memory: what comes back", () => {
    it("rebuilds a saved tree (weights, stacks) once the same apps' windows are back, in any order", () => {
        const first = memoryStore();
        const before = login(first);
        arrange(before);
        const weights = (first.last() as { workspaces: { layout: { weights: number[] } }[] }).workspaces[0]?.layout.weights;
        expect(weights?.[0]).toBeGreaterThan(0.5);

        const t = login(memoryStore(first.writes[first.writes.length - 1]));
        t.open("c2", "B");
        t.open("a2", "A");
        expect(t.tree()).toBe("row[c2, a2]");
        t.open("b2", "B");
        // A stack's first tile is its tab bar's header (_).
        expect(t.tree()).toBe("row[a2, column[_, c2+b2]]");
        const root = t.kwin.rootTile(t.kwin.outputs[0]!, t.kwin.currentDesktop);
        expect(root.tiles[0]!.relativeGeometry.width).toBeCloseTo(weights?.[0] ?? 0, 2);
    });

    it("keeps an unplugged output's trees, and when it comes back sends its windows back and rebuilds them (Q20)", () => {
        const store = memoryStore();
        const tall = { x: 1600, y: 0, width: 900, height: 1600 };
        const t = setup({ outputs: [{ name: "Virtual-0", geometry: { x: 0, y: 0, width: 1600, height: 900 } }, { name: "Virtual-1", geometry: tall }] }, () => {}, { store });
        const [wide, portrait] = [t.kwin.outputs[0]!, t.kwin.outputs[1]!];
        const tree = (o: typeof wide) => treeOf(t.kwin.rootTile(o, t.kwin.currentDesktop));
        const open = (caption: string, output: typeof wide) => {
            const w = t.open(caption, { output, frame: { x: output === wide ? 100 : 1700, y: 100, width: 300, height: 200 }, type: { resourceClass: caption.toUpperCase() } });
            t.settle();
            return w;
        };
        open("a", wide);
        const moved = ["b", "c", "d"].map((c) => open(c, portrait));
        expect(tree(portrait)).toBe("column[b, row[c, d]]");
        t.kwin.unplug(portrait);
        t.settle();
        // Each tiled on the screen left, next to the window focused there.
        expect(tree(wide)).toBe("row[column[row[a, d], c], b]");
        // KWin moves one back itself; Tessellate sends the others.
        t.kwin.plug(portrait);
        t.kwin.sendToOutput(moved[2]!, portrait);
        t.settle();
        expect(moved.map((w) => w.output.name)).toEqual(["Virtual-1", "Virtual-1", "Virtual-1"]);
        expect(tree(portrait)).toBe("column[b, row[c, d]]");
        expect(tree(wide)).toBe("a");
    });

    it("follows KWin's report of a window back on the output that returned while it is still in a tile of the other: its frame never left (Q20, KWIN-NOTES.md 168)", () => {
        const store = memoryStore();
        const t = setup({ outputs: [{ name: "Virtual-0", geometry: { x: 0, y: 0, width: 1600, height: 900 } }, { name: "Virtual-1", geometry: { x: 1600, y: 0, width: 900, height: 1600 } }] }, () => {}, { store });
        const [wide, portrait] = [t.kwin.outputs[0]!, t.kwin.outputs[1]!];
        const tree = (o: typeof wide) => treeOf(t.kwin.rootTile(o, t.kwin.currentDesktop));
        const open = (caption: string, output: typeof wide) => {
            const w = t.open(caption, { output, frame: { x: output === wide ? 100 : 1700, y: 100, width: 300, height: 200 }, type: { resourceClass: caption.toUpperCase() } });
            t.settle();
            return w;
        };
        const a = open("a", wide);
        open("b", portrait);
        t.controller.trigger("Tessellate Toggle Stack");
        t.settle();
        const members = ["c", "d"].map((c) => open(c, portrait));
        // Focus on the screen that stays, so KWin's report isn't a Window to Screen catching up (inTransit).
        t.kwin.activate(a);
        t.settle();
        expect([tree(wide), tree(portrait)]).toEqual(["a", "column[_, b+c+d]"]);
        t.kwin.unplug(portrait);
        t.settle();
        expect(tree(wide)).toBe("row[column[row[a, d], c], b]");
        // Plugged in again, KWin reports d there by its frame, which its client, on a locked screen, never redrew
        // in its tile here (KWIN-NOTES.md 168): d is still in that tile. Tessellate sends the others back.
        t.kwin.plug(portrait);
        t.kwin.setOutput(members[1]!, portrait);
        t.settle();
        expect([tree(wide), tree(portrait).replace("c+b+d", "b+c+d")]).toEqual(["a", "column[_, b+c+d]"]);
    });

    it("puts tiling off back on its workspace", () => {
        const store = memoryStore(JSON.stringify({ version: 1, workspaces: [{ ...DESKTOP, tiling: false }] }));
        const t = login(store);
        expect(t.tiling()).toBe(false);
        t.open("a", "A");
        t.open("b", "B");
        expect(t.tree()).toBe("empty");
        // The tree is kept while tiling is off, and saved with the flag.
        expect(store.last()).toMatchObject({ workspaces: [{ ...DESKTOP, tiling: false, layout: { axis: "row" } }] });
    });

    it("gives up on a saved tree once a window it has no place for is there, or the user arranges the windows, and saves what is there", () => {
        const saved = JSON.stringify({ version: 1, workspaces: [{ ...DESKTOP, layout: { axis: "column", weights: [0.2, 0.8], children: [{ app: "A" }, { app: "B" }] } }] });
        const other = login(memoryStore(saved));
        other.open("a", "A");
        other.open("x", "X");
        other.open("b", "B");
        expect(other.tree()).toBe("row[a, column[x, b]]");

        const store = memoryStore(saved);
        const arranged = login(store);
        arranged.open("a", "A");
        arranged.controller.trigger("Tessellate Toggle Stack");
        arranged.settle();
        arranged.open("b", "B");
        expect(arranged.tree()).toBe("column[_, a+b]");
        expect(store.last()).toMatchObject({ workspaces: [{ layout: { stack: ["A", "B"] } }] });
    });

    it("starts afresh from a damaged or unknown file, saying so, and replaces it on the next change", () => {
        for (const text of ['{"version":1,"worksp', '{"version":9}', "a,b"]) {
            const store = memoryStore(text);
            const t = login(store);
            expect(t.log.some((l) => l.startsWith("Tessellate: saved state: "))).toBe(true);
            t.open("a", "A");
            t.open("b", "B");
            expect(t.tree()).toBe("row[a, b]");
            expect(store.last()).toMatchObject({ version: 1 });
        }
    });

    it("carries on when the store fails, logging once", () => {
        const store: MemoryFile = {
            read: () => {
                throw new Error("no store");
            },
            save: () => {
                throw new Error("disk full");
            },
        };
        const t = login(store);
        expect(t.log.filter((l) => l.startsWith("Tessellate: saved state: "))).toHaveLength(1);
        t.open("a", "A");
        t.open("b", "B");
        t.open("c", "C");
        expect(t.tree()).toBe("row[a, column[b, c]]");
        expect(t.log.filter((l) => l.includes("saving state"))).toHaveLength(1);
    });
});

describe("the user's custom-tile layouts (driver/held.ts)", () => {
    it("are kept under their own key once a root is taken over, with each tree built there", () => {
        const store = memoryStore();
        const t = login(store);
        t.open("a", "A");
        t.open("b", "B");
        const doc = JSON.parse(store.held) as { version: number; roots: { output: string; desktop: string; built: unknown[] }[] };
        expect(doc.version).toBe(1);
        expect(doc.roots.map((r) => [r.output, r.desktop, r.built.length])).toEqual([["Virtual-0", "desktop-1", 2]]);
        expect(t.log).toEqual([]);
    });

    it("are read at the next login, and a document that can't be read is forgotten, saying so", () => {
        const t = login(memoryStore("", "{"));
        expect(t.log).toEqual(["Tessellate: saved layouts: not JSON; what can't be read is forgotten"]);
    });
});

describe("desktops removed (dynamic desktops, or the user)", () => {
    it("are forgotten: their saved flags and the roots the driver held there", () => {
        const store = memoryStore();
        const t = setup({ desktops: 2 }, () => {}, { store });
        for (const d of t.kwin.desktops) {
            t.kwin.setCurrentDesktop(d);
            t.open(`a ${d.id}`, { type: { resourceClass: "A" } });
            t.settle();
            t.controller.trigger("Tessellate Toggle Monocle");
            t.settle();
        }
        const saved = () => (store.last() as { workspaces: { desktop: string }[] }).workspaces.map((ws) => ws.desktop);
        const held = () => (JSON.parse(store.held) as { roots: { desktop: string }[] }).roots.map((r) => r.desktop);
        expect([saved(), held()]).toEqual([["desktop-1", "desktop-2"], ["desktop-1", "desktop-2"]]);
        // KWin moves its window to the desktop left.
        t.kwin.removeDesktop(t.kwin.desktops[1]!);
        t.settle();
        expect([saved(), held(), Array.from(t.controller.engine.state.workspaces.values()).map((ws) => ws.key.desktop), t.log]).toEqual([["desktop-1"], ["desktop-1"], ["desktop-1"], []]);
    });
});

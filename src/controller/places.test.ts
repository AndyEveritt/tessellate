// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later

import { describe, expect, it, vi } from "vitest";
import { FakeKWin } from "../driver/fake-kwin.testing.js";
import { Connections, Guard } from "./guard.js";
import { Places } from "./places.js";

const TWO_OUTPUTS = [
    { name: "Virtual-0", geometry: { x: 0, y: 0, width: 1600, height: 900 }, workArea: { x: 0, y: 0, width: 1600, height: 860 } },
    { name: "Virtual-1", geometry: { x: 1600, y: 0, width: 1600, height: 900 } },
];

describe("Places", () => {
    it("keys a window by activity, output name and desktop id: one key per activity it is on", () => {
        const kwin = new FakeKWin({ desktops: 2, activities: ["A", "B"], outputs: TWO_OUTPUTS });
        const places = new Places(kwin.workspace);
        const [one, two] = kwin.desktops;
        const a = kwin.addWindow({ caption: "a", desktops: [two!], output: kwin.outputs[1], activities: ["B"] });
        expect(places.keysOf(a)).toEqual([{ activity: "B", output: "Virtual-1", desktop: "desktop-2" }]);
        const all = kwin.addWindow({ caption: "all", desktops: [] });
        expect(places.keysOf(all)).toEqual(["A", "B"].map((activity) => ({ activity, output: "Virtual-0", desktop: one!.id })));
    });

    it("keys a window on several desktops on the current one if it is on it, else its first", () => {
        const kwin = new FakeKWin({ desktops: 3 });
        const places = new Places(kwin.workspace);
        const [, two, three] = kwin.desktops;
        const w = kwin.addWindow({ caption: "w", desktops: [three!, two!] });
        expect(places.keysOf(w)[0]!.desktop).toBe("desktop-3");
        kwin.setCurrentDesktop(two!);
        expect(places.keysOf(w)[0]!.desktop).toBe("desktop-2");
    });

    it("treats KWin without an activity manager (current activity '') as one activity", () => {
        const kwin = new FakeKWin({ activities: ["00000000-0000-0000-0000-000000000000"] });
        kwin.activity = "";
        const places = new Places(kwin.workspace);
        const key = places.keysOf(kwin.addWindow({ caption: "w", activities: [] }))[0]!;
        expect(key.activity).toBe("");
        expect(places.visible(key)).toBe(true);
    });

    it("says which workspaces are on screen", () => {
        const kwin = new FakeKWin({ desktops: 2, activities: ["A", "B"], outputs: TWO_OUTPUTS });
        const places = new Places(kwin.workspace);
        const key = { activity: "A", output: "Virtual-1", desktop: "desktop-1" };
        expect(places.visible(key)).toBe(true);
        expect(places.visible({ ...key, activity: "B" })).toBe(false);
        expect(places.visible({ ...key, desktop: "desktop-2" })).toBe(false);
        expect(places.visible({ ...key, output: "gone" })).toBe(false);
    });

    it("gives every activity, output and desktop its output's work area (MaximizeArea) and geometry", () => {
        const kwin = new FakeKWin({ desktops: 2, activities: ["A", "B"], outputs: TWO_OUTPUTS });
        const areas = new Places(kwin.workspace).areas();
        expect(areas).toHaveLength(8);
        expect(areas[0]).toEqual({
            kind: "setArea", ws: { activity: "A", output: "Virtual-0", desktop: "desktop-1" },
            area: { x: 0, y: 0, width: 1600, height: 860 }, output: { x: 0, y: 0, width: 1600, height: 900 },
        });
    });
});

describe("Guard and Connections", () => {
    it("catches errors and logs each context's first one only", () => {
        const log = vi.fn();
        const guard = new Guard(log);
        const fail = guard.wrap("a handler", (n: number) => { throw new Error(`failed ${n}`); });
        fail(1);
        fail(2);
        guard.run("another", () => { throw new Error("x"); });
        expect(log.mock.calls.map((c) => String(c[0]).split("\n")[0])).toEqual([
            "Tessellate: a handler failed (logged once): failed 1",
            "Tessellate: another failed (logged once): x",
        ]);
    });

    it("disconnects every connection it made, skipping senders that are gone", () => {
        const kwin = new FakeKWin();
        const w = kwin.addWindow({ caption: "w" });
        const connections = new Connections();
        connections.connect(w.outputChanged, () => {});
        connections.connect(w.closed, () => {});
        connections.connect({ connect: () => {}, disconnect: () => { throw new Error("destroyed"); } }, () => {});
        expect(kwin.windowConnections(w)).toBe(2);
        connections.disconnectAll();
        expect(kwin.windowConnections(w)).toBe(0);
    });
});

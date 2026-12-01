// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from "vitest";
import type { DropZone } from "./drop.js";
import { checkInvariants, findWindow, wsKey, type Direction, type Node } from "./index.js";
import { canon, twoTrees } from "./notation.testing.js";
import { findNode } from "./tree.js";

const D: Record<string, Direction> = { R: "right", L: "left", U: "up", D: "down" };

/** A node by a window in it: "b" is b's leaf or stack, each leading ^ its parent; "root" the root. */
function ref(root: Node | null, name: string): string {
    if (name === "root") return root?.id as string;
    const win = name.replace(/\^/g, "");
    let id = findWindow(root, win)?.node.id as string;
    for (let up = name.length - win.length; up > 0; up--) id = findNode(root, id)?.parent?.id as string;
    return id;
}

/** A zone written "stack b", "split b R", "edge ^b U", "between a ^c" (two neighbours) or "initial". */
function zone(root: Node | null, text: string): DropZone {
    const [kind, a = "", b = ""] = text.split(" ");
    if (kind === "stack") return { kind, target: ref(root, a) };
    if (kind === "split") return { kind, target: ref(root, a), dir: D[b] as Direction };
    if (kind === "edge") return { kind: "groupEdge", target: ref(root, a), dir: D[b] as Direction };
    if (kind === "between") {
        const between: [string, string] = [ref(root, a), ref(root, b)];
        return { kind: "groupInterior", target: findNode(root, between[0])?.parent?.id as string, between };
    }
    return { kind: "initial" };
}

/** tree on screen o, and on screen o2 (the same desktop) x alone, or z if tree has an x. */
const screens = (tree: string) => twoTrees(tree, /\bx\b/.test(tree) ? "z" : "x");

/** win (x, or a window of tree) dropped on screens(tree)'s o in the zone written in text, read from the tree before the drop. */
function dropIn(tree: string, text: string, win = "x") {
    const s = screens(tree);
    const changed = s.engine.apply([{ kind: "drop", ws: s.key, win, zone: zone(s.ws.root, text) }]);
    expect(checkInvariants(s.engine.state)).toEqual([]);
    return { ...s, changed };
}

describe("drop (rules doc §10, Z-7)", () => {
    // [id, tree, zone, after], x dropped from another screen.
    const cases: [string, string, string, string][] = [
        ["Z1", "row[a, b]", "stack b", "row[a, stack[b, x*]]"],
        ["Z2", "row[a, stack[+b, c]]", "stack b", "row[a, stack[b, c, x*]]"],
        ["Z3", "row[a, b]", "split b R", "row[a, row[b, x]]"],
        ["Z4", "row[a, b]", "split b U", "row[a, column[x, b]]"],
        ["Z7", "row[a:0.6, b:0.4]", "edge root R", "row[a:0.4, b:4/15, x:1/3]"],
        ["Z8", "row[a:0.6, b:0.4]", "edge root L", "row[x:1/3, a:0.4, b:4/15]"],
        ["Z9", "row[a, b]", "edge root U", "column[x, row[a, b]]"],
        ["Z11", "row[a, b, c]", "between b c", "row[a, b, x, c]"],
        ["Z12", "row[a, column[b, c]]", "edge root R", "row[a, column[b, c], x]"],
        ["Z13", "row[a, column[b, c]]", "edge ^b R", "row[a, row[column[b, c], x]]"],
        ["Z14", "row[a, column[b, c]]", "edge ^b U", "row[a, column[x, b, c]]"],
        ["Z15", "row[a, column[b, c]]", "between a ^b", "row[a, x, column[b, c]]"],
        ["Z17", "(empty)", "initial", "x"],
        ["groups of 3+: edge", "column[a, b, c]", "edge root D", "column[a, b, c, x]"],
        ["groups of 3+: gap", "row[a, b, c, d]", "between a b", "row[a, x, b, c, d]"],
        ["groups of 3+: across", "row[a, b, c]", "edge root D", "column[row[a, b, c], x]"],
    ];
    it.each(cases)("%s: %s, x dropped in %s", (_id, tree, text, after) => {
        const s = dropIn(tree, text);
        expect([s.tree(), s.changed]).toEqual([canon(after), new Set([wsKey(s.key), wsKey(s.toKey)])]);
    });
    it("moves the window's registry and focus history with it, as moveTo does, and shows it in monocle", () => {
        const s = twoTrees("row[a*, b]", "x");
        s.engine.apply([{ kind: "focus", win: "x" }, { kind: "drop", ws: s.key, win: "x", zone: zone(s.ws.root, "stack a") }]);
        expect(checkInvariants(s.engine.state)).toEqual([]);
        expect([s.tree(), s.engine.state.windows.get("x"), s.ws.focusHistory, s.toWs.focusHistory, s.toWs.root]).toEqual([
            canon("row[stack[a, +x], b]"),
            [{ ws: wsKey(s.key), floating: false }],
            ["x", "a"],
            [],
            null,
        ]);
        const m = twoTrees("row[a*, b]", "x");
        m.engine.apply([{ kind: "toggleMonocle", ws: m.key }, { kind: "drop", ws: m.key, win: "x", zone: { kind: "initial" } }]);
        expect([m.tree(), m.engine.layout(m.key)]).toEqual([canon("row[column[a, x], b]"), expect.objectContaining({ visible: "x" })]);
    });

    // [id, tree, dragged window, zone, after]: within one tree, as if the window's slot had closed first (Z18).
    const within: [string, string, string, string, string][] = [
        ["Z18", "row[a, x, b]", "x", "stack a", "row[stack[a, +x], b]"],
        ["Z19", "row[a, stack[b, +c]]", "c", "stack b", "row[a, stack[b, +c]]"],
        ["Z20", "row[a, stack[b, +c]]", "c", "split a L", "row[row[c, a], stack[b]]"],
        ["a pair's edge lands on the other child", "row[a, b]", "a", "edge root R", "row[b, a]"],
        ["a pair's edge, the other child a group", "column[a, row[b, c]]", "a", "edge root D", "column[row[b, c], a]"],
        ["... along its axis", "row[a, row[b, c]]", "a", "edge root R", "row[b, c, a]"],
        ["a gap counted without the window", "row[x, a, b, c]", "x", "between b c", "row[a, b, x, c]"],
        ["... after it", "row[a, b, x, c]", "x", "between a b", "row[a, x, b, c]"],
        ["the gap of a group that collapses", "row[column[a, x], b, c]", "x", "between b c", "row[a, b, x, c]"],
        ["the target its sibling, which takes the pair's slot", "column[row[a, x]:0.3, b:0.7]", "x", "split a D", "column[column[a, x]:0.3, b:0.7]"],
    ];
    it.each(within)("%s: %s, %s dropped in %s", (_id, tree, win, text, after) => {
        const s = dropIn(tree, text, win);
        expect([s.tree(), s.changed]).toEqual([canon(after), new Set([wsKey(s.key)])]);
    });

    it("places a stale zone's window as a new one (Z21), and checks the zone against the tree as it is", () => {
        const fresh = () => twoTrees("row[a*, b, c]", "x");
        const s = fresh();
        const zones = ["stack b", "between a b", "between b c", "edge root L"].map((text) => zone(s.ws.root, text));
        // b closes: its node goes, and a and c become neighbours, so the gaps beside b are gone too.
        for (const z of zones.slice(0, 3)) {
            const t = fresh();
            t.engine.apply([{ kind: "remove", win: "b" }, { kind: "drop", ws: t.key, win: "x", zone: z }]);
            expect(checkInvariants(t.engine.state)).toEqual([]);
            // Placed as a new window: beside a, the last focused, in a's 960×1080 slot (P3, P5).
            expect(t.tree()).toBe(canon("row[column[a, x], c]"));
        }
        // A zone whose node is still there applies as it is.
        s.engine.apply([{ kind: "remove", win: "b" }, { kind: "drop", ws: s.key, win: "x", zone: zones[3] as DropZone }]);
        expect(s.tree()).toBe(canon("row[x, a, c]"));
    });
    it("checks each zone's kind and its own slot", () => {
        const kinds = (tree: string, text: string, win: string, change: (z: DropZone) => DropZone) => {
            const s = screens(tree);
            const z = change(zone(s.ws.root, text));
            s.engine.apply([{ kind: "drop", ws: s.key, win, zone: z }]);
            expect(checkInvariants(s.engine.state)).toEqual([]);
            return s.tree();
        };
        const same = (z: DropZone) => z;
        // A group zone on a window, or a window zone on a group: placed as new, beside a (no focus: the root splits, P8).
        expect(kinds("row[a, b]", "stack a", "x", (z) => ({ ...z, kind: "groupEdge", dir: "left" }) as DropZone)).toBe(canon("row[row[a, b], x]"));
        expect(kinds("row[a, b]", "edge root L", "x", (z) => ({ ...z, kind: "split" }) as DropZone)).toBe(canon("row[row[a, b], x]"));
        // Its own slot, or a gap beside it: as new, in the tree without it.
        expect(kinds("row[a, x, b]", "split x L", "x", same)).toBe(canon("row[row[a, b], x]"));
        expect(kinds("row[a, x, b]", "between a x", "x", same)).toBe(canon("row[row[a, b], x]"));
    });
    it("does nothing with a window that is not tiled on the workspace's activity", () => {
        const s = twoTrees("row[a, b]", "x", (key) => ({ ...key, activity: "other" }));
        s.engine.state.windows.set("f", [{ ws: wsKey(s.key), floating: true }]);
        s.ws.floating.add("f");
        for (const win of ["x", "f", "unknown"]) expect(s.engine.apply([{ kind: "drop", ws: s.key, win, zone: { kind: "initial" } }]).size).toBe(0);
        expect(s.tree()).toBe(canon("row[a, b]"));
    });
});

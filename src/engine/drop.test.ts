// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from "vitest";
import type { DragView, DropTarget, DropZone, Point } from "./drop.js";
import { checkInvariants, findWindow, wsKey, type Direction, type Engine, type Node, type WorkspaceKey } from "./index.js";
import { canon, showTree, twoTrees } from "./notation.testing.js";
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

/** dropTarget for a drag of win as it starts: its slot in place, no zone in effect. */
function start(engine: Engine, key: WorkspaceKey, point: Point, win: string, previous?: DropTarget | null) {
    return engine.dropTarget(key, point, engine.dragPreview({ win, activity: key.activity, closed: false, effect: null }), previous);
}

/**
 * win (x, or a window of tree) dragged over screens(tree)'s o (1920×1080)
 * to [x, y], and dropped there if dropTarget gives a zone: the window must
 * end up in the rectangle it predicted.
 */
function dragTo(tree: string, [x, y]: [number, number], win = "x") {
    const s = screens(tree);
    const before = JSON.parse(JSON.stringify(s.ws.root)) as Node | null;
    const target = start(s.engine, s.key, { x, y }, win);
    if (target) {
        s.engine.apply([{ kind: "drop", ws: s.key, win, zone: target.zone }]);
        expect(checkInvariants(s.engine.state)).toEqual([]);
        expect(s.engine.rects(s.key).get(win)).toEqual(target.rect);
    }
    return { ...s, target, zone: (text: string) => zone(before, text) };
}

describe("dropTarget (rules doc §10, Z-1 to Z-4, with the bands carved out of the tiles)", () => {
    // [id, tree, dragged window, point, zone or "cancel", after]. In row[a, b] the root's bands are the
    // outer 32 px, a's share is x 32-944 and b's 976-1888 (y 32-1048), and the gap between them 944-976.
    const cases: [string, string, string, [number, number], string, string][] = [
        ["Z1", "row[a, b]", "x", [1440, 540], "stack b", "row[a, stack[b, +x]]"],
        ["Z2", "row[a, stack[+b, c]]", "x", [1440, 540], "stack b", "row[a, stack[b, c, +x]]"],
        ["Z3", "row[a, b]", "x", [1800, 540], "split b R", "row[a, row[b, x]]"],
        ["Z4", "row[a, b]", "x", [1440, 100], "split b U", "row[a, column[x, b]]"],
        ["Z5: by fraction, not px", "y", "x", [100, 80], "split y L", "row[x, y]"],
        ["Z6: a tie goes up", "y", "x", [480, 270], "split y U", "column[x, y]"],
        ["Z7", "row[a:0.6, b:0.4]", "x", [1900, 540], "edge root R", "row[a:0.4, b:4/15, x:1/3]"],
        ["Z8", "row[a:0.6, b:0.4]", "x", [10, 540], "edge root L", "row[x:1/3, a:0.4, b:4/15]"],
        ["Z9", "row[a, b]", "x", [960, 10], "edge root U", "column[x, row[a, b]]"],
        ["Z10: top-left", "row[a, b]", "x", [5, 5], "edge root L", "row[x, a, b]"],
        ["Z10: top-right", "row[a, b]", "x", [1915, 5], "edge root U", "column[x, row[a, b]]"],
        ["Z10: bottom-right", "row[a, b]", "x", [1915, 1075], "edge root R", "row[a, b, x]"],
        ["Z10: bottom-left", "row[a, b]", "x", [5, 1075], "edge root L", "row[x, a, b]"],
        ["Z11", "row[a, b, c]", "x", [1280, 540], "between b c", "row[a, b, x, c]"],
        ["Z12", "row[a, column[b, c]]", "x", [1910, 540], "edge root R", "row[a, column[b, c], x]"],
        ["Z13", "row[a, column[b, c]]", "x", [1870, 540], "edge ^b R", "row[a, row[column[b, c], x]]"],
        ["Z14", "row[a, column[b, c]]", "x", [1400, 40], "edge ^b U", "row[a, column[x, b, c]]"],
        ["Z15", "row[a, column[b, c]]", "x", [960, 540], "between a ^b", "row[a, x, column[b, c]]"],
        ["Z16: its own slot", "row[a, x]", "x", [1440, 540], "cancel", "row[a, x]"],
        ["Z16: the gap beside it", "row[a, x]", "x", [960, 540], "cancel", "row[a, x]"],
        ["Z16: the only window", "x", "x", [100, 100], "cancel", "x"],
        ["the root's band around its own slot", "row[a, x]", "x", [1910, 540], "edge root R", "row[a, x]"],
        ["Z17", "(empty)", "x", [100, 100], "initial", "x"],
        ["Z18", "row[a, x, b]", "x", [328, 540], "stack a", "row[stack[a, +x], b]"],
        ["Z19", "row[a, stack[b, +c]]", "c", [1440, 540], "stack b", "row[a, stack[b, +c]]"],
        ["Z20", "row[a, stack[b, +c]]", "c", [100, 540], "split a L", "row[row[c, a], stack[+b]]"],
        ["onto a stack beside its own slot", "row[x, stack[a, +b]]", "x", [1440, 540], "stack a", "stack[a, b, +x]"],
        ["a one-window stack is its own slot", "row[stack[x], a]", "x", [480, 540], "cancel", "row[stack[x], a]"],
        ["the gap beside it in a group of 3+", "row[a, b, x, c]", "x", [960, 540], "cancel", "row[a, b, x, c]"],
        ["a gap further along", "row[a, b, x, c]", "x", [480, 540], "between a b", "row[a, x, b, c]"],
        ["outside the work area: the nearest point", "row[a, b]", "x", [-50, 2000], "edge root L", "row[x, a, b]"],
    ];
    it.each(cases)("%s: %s, %s at %j", (_id, tree, win, point, text, after) => {
        const s = dragTo(tree, point, win);
        expect([s.target?.zone ?? "cancel", s.tree()]).toEqual([text === "cancel" ? text : s.zone(text), canon(after)]);
    });
    it("predicts the rectangle, of the window as it will be", () => {
        // The tree closes up before x lands: a takes the whole screen, and the stack with it.
        // With the middle third of a's share (32-944 by 32-1048, the root's bands and half the gap carved out) that gave the stack zone.
        expect(dragTo("row[a, x]", [480, 540]).target).toEqual({
            zone: expect.objectContaining({ kind: "stack" }), rect: { x: 0, y: 0, width: 1920, height: 1080 }, area: { x: 336, y: 371, width: 304, height: 339 },
        });
        expect(dragTo("row[a, b]", [1800, 540]).target?.rect).toEqual({ x: 1440, y: 0, width: 480, height: 1080 });
    });
    it("gives back the previous answer while the zone is the same, and a new one when it changes", () => {
        const s = screens("row[a, b]");
        const first = start(s.engine, s.key, { x: 1440, y: 540 }, "x");
        expect(start(s.engine, s.key, { x: 1400, y: 500 }, "x", first)).toBe(first);
        const split = start(s.engine, s.key, { x: 1800, y: 540 }, "x", first);
        expect(split).toEqual({ zone: { kind: "split", target: first?.zone.kind === "stack" ? first.zone.target : "", dir: "right" }, rect: { x: 1440, y: 0, width: 480, height: 1080 } });
        expect(start(s.engine, s.key, { x: 1440, y: 540 }, "b", first)).toBeNull();
    });
    it("in monocle: the work area is one slot, a window from elsewhere is placed as a new one", () => {
        const s = screens("row[a*, b]");
        s.engine.apply([{ kind: "toggleMonocle", ws: s.key }]);
        const area = { x: 0, y: 0, width: 1920, height: 1080 };
        expect([start(s.engine, s.key, { x: 1440, y: 540 }, "x"), start(s.engine, s.key, { x: 1440, y: 540 }, "b")]).toEqual([{ zone: { kind: "initial" }, rect: area }, null]);
    });
    it("is null without a work area, for a window not tiled on the activity, and on an unknown workspace", () => {
        const s = screens("row[a, b]");
        s.engine.apply([{ kind: "add", ws: s.key, win: "f", floating: true }]);
        const point = { x: 1440, y: 540 };
        expect([start(s.engine, s.toKey, point, "a"), start(s.engine, s.key, point, "f"), start(s.engine, s.key, point, "nope")]).toEqual([null, null, null]);
        expect(start(s.engine, { ...s.key, desktop: "9" }, point, "x")).toBeNull();
        // A query: nothing changed, not even the ids it used on its copy.
        const state = JSON.stringify([s.ws.root, s.engine.state.nextId]);
        start(s.engine, s.key, { x: 1800, y: 540 }, "x");
        expect(JSON.stringify([s.ws.root, s.engine.state.nextId])).toBe(state);
    });
});

/**
 * x (or a window of tree) dragged from where screens(tree) has it, its slot
 * closed or not, with the zone written in effect on o (read from the tree
 * before the drag). shown(key) is the tree preview shows on key (o by
 * default), or "unchanged" where its layout is the engine's (weights to
 * the bit: a window back in its place can differ by rounding).
 */
function dragging(tree: string, closed: boolean, effect?: string, win = "x") {
    const s = screens(tree);
    const before = structuredClone(s.engine.state);
    const view: DragView = { win, activity: s.key.activity, closed, effect: effect ? { ws: s.key, zone: zone(s.ws.root, effect) } : null };
    const preview = s.engine.dragPreview(view);
    const shown = (key = s.key) => (preview.layouts.has(wsKey(key)) ? showTree(preview.shown.get(wsKey(key))?.root ?? null) : "unchanged");
    const at = (x: number, y: number, p = preview) => s.engine.dropTarget(s.key, { x, y }, p);
    return { ...s, before, view, preview, shown, at, zone: (text: string) => zone(s.ws.root, text) };
}

describe("dragPreview (rules doc §10, Z-4 to Z-6)", () => {
    // [id, tree, dragged window, closed, zone in effect on o or "none", shown on o, on o2]. o2 holds x alone if tree has no x, else z.
    const cases: [string, string, string, boolean, string, string, string][] = [
        ["its slot in place", "row[a, x, b]", "x", false, "none", "unchanged", "unchanged"],
        ["Z-5: the slot closes up", "row[a, x, b]", "x", true, "none", "row[a, b]", "unchanged"],
        ["Z-6: a split, x from o2", "row[a, b]", "x", true, "split a L", "row[row[x, a], b]", "(empty)"],
        ["... within its tree", "row[a, x, b]", "x", true, "split a L", "row[row[x, a], b]", "unchanged"],
        ["a group's edge along it", "row[a, b]", "x", true, "edge root R", "row[a, b, x]", "(empty)"],
        ["... across it", "row[a, b]", "x", true, "edge root U", "column[x, row[a, b]]", "(empty)"],
        ["a gap", "row[a, b, c]", "x", true, "between b c", "row[a, b, x, c]", "(empty)"],
        ["the gap where it was: back in place", "row[a, x, b]", "x", true, "between a b", "row[a, x, b]", "unchanged"],
        ["a stack: the tree without it", "row[a, x, b]", "x", true, "stack a", "row[a, b]", "unchanged"],
        ["Z19: a tab, not yet closed", "row[a, stack[b, +c]]", "c", false, "none", "unchanged", "unchanged"],
        ["Z19: a tab leaves its stack", "row[a, stack[b, +c]]", "c", true, "none", "row[a, stack[b]]", "unchanged"],
        ["Z20: a tab splits", "row[a, stack[b, +c]]", "c", true, "split a L", "row[row[c, a], stack[b]]", "unchanged"],
    ];
    it.each(cases)("%s: %s, %s dragged, closed %s, %s in effect", (_id, tree, win, closed, effect, onO, onO2) => {
        const s = dragging(tree, closed, effect === "none" ? undefined : effect, win);
        const canonical = (t: string) => (t === "unchanged" ? t : canon(t));
        expect([s.shown(), s.shown(s.toKey)]).toEqual([canonical(onO), canonical(onO2)]);
        expect(s.engine.state).toEqual(s.before);
        // The preview keeps the tree invariants, among the workspaces it shows.
        const shown = { ...s.engine.state, workspaces: new Map(s.preview.shown), selection: null };
        expect(checkInvariants(shown).filter((v) => !/registered/.test(v.message))).toEqual([]);
    });
    it("gives the zone in effect with the window's rectangle: the placeholder's, or a stack's", () => {
        expect(dragging("row[a, b]", true, "split a L").preview.target?.rect).toEqual({ x: 0, y: 0, width: 480, height: 1080 });
        expect(dragging("row[a, x, b]", true, "stack a").preview.target?.rect).toEqual({ x: 0, y: 0, width: 960, height: 1080 });
        expect(dragging("row[a, b]", true).preview.target).toBeNull();
    });
    it("finds the zones on the tree as shown: over the placeholder, the gaps beside it and a group only the preview has, the zone in effect holds", () => {
        // row[row[x, a], b]: x 0-480, a 480-960; the new group's left band 32-64 px, the gap after it 944-976.
        const s = dragging("row[a, b]", true, "split a L");
        for (const [x, y] of [[240, 540], [480, 540], [48, 540], [960, 540]] as [number, number][]) expect(s.at(x, y)).toBe(s.preview.target);
        // a's middle, as shown (its share 496-912 by 64-1016, inside both groups' bands): a zone on the tree, with the rectangle it will have and the middle third that gave it.
        expect(s.at(720, 540)).toEqual({ zone: s.zone("stack a"), rect: { x: 0, y: 0, width: 960, height: 1080 }, area: { x: 635, y: 381, width: 139, height: 317 } });
        // The root's band, as on the tree.
        expect(s.at(1910, 540)?.zone).toEqual(s.zone("edge root R"));
    });
    it("once the slot has closed, its gaps and its old place are zones, and with none in effect nothing holds", () => {
        const s = dragging("row[a, x, b]", true);
        expect(s.at(960, 540)).toEqual({ zone: s.zone("between a b"), rect: { x: 640, y: 0, width: 640, height: 1080 } });
        expect(dragging("row[a, x, b]", false).at(960, 540)).toBeNull();
    });
    it("Z-2: a group band in effect is 80 px thick over the gaps", () => {
        // column[x, row[a, b, c]]: the row's zone rectangle starts at y 556, its top band ends at 588; a and b's gap is x 624-656.
        const s = dragging("row[a, b, c]", true, "edge root U");
        expect([s.at(640, 600), s.at(640, 650)?.zone]).toEqual([s.preview.target, s.zone("between a b")]);
        // Without that zone in effect, the same point is the gap.
        const other = s.engine.dragPreview({ ...s.view, effect: { ws: s.key, zone: s.zone("split c D") } });
        expect(s.at(640, 600, other)?.zone).toEqual(s.zone("between a b"));
    });
    it("shows no change on a workspace in monocle", () => {
        const s = twoTrees("row[a*, b]", "x");
        s.engine.apply([{ kind: "toggleMonocle", ws: s.key }]);
        const into = s.engine.dragPreview({ win: "x", activity: "a", closed: true, effect: { ws: s.key, zone: { kind: "initial" } } });
        const out = s.engine.dragPreview({ win: "a", activity: "a", closed: true, effect: { ws: s.toKey, zone: zone(s.toWs.root, "split x L") } });
        expect([[...into.layouts.keys()], into.target?.rect, [...out.layouts.keys()]]).toEqual([[wsKey(s.toKey)], { x: 0, y: 0, width: 1920, height: 1080 }, [wsKey(s.toKey)]]);
    });
    it("drops as the preview of the zone in effect showed, node ids included", () => {
        for (const [tree, effect] of [["row[a, b]", "split a L"], ["row[a, x, b]", "edge root U"], ["row[column[a, x], b, c]", "between b c"]]) {
            const s = dragging(tree as string, true, effect);
            const expected = [s.key, s.toKey].map((key) => (s.preview.layouts.has(wsKey(key)) ? s.preview.layouts.get(wsKey(key)) : s.engine.layout(key)));
            s.engine.apply([{ kind: "drop", ws: s.key, win: "x", zone: s.view.effect?.zone as DropZone }]);
            expect([s.engine.layout(s.key), s.engine.layout(s.toKey), s.engine.rects(s.key).get("x")]).toEqual([...expected, s.preview.target?.rect]);
        }
    });
});

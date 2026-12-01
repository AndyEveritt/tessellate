// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from "vitest";
import { findNode, forEachNode, insertChild, normalise, removeChild, renormalise, replaceChild } from "./tree.js";
import { createState, group, leaf, newId, stack, workspace, wsKey, type Group } from "./types.js";

const s = createState();
const row = (...children: Group["children"]) => group(s, "row", children, children.map(() => 1 / children.length));

describe("state", () => {
    it("allocates ids per state, deterministically", () => {
        const a = createState();
        expect([newId(a), newId(a), newId(createState())]).toEqual(["n1", "n2", "n1"]);
    });
    it("keys workspaces by all three fields, unambiguously", () => {
        expect(wsKey({ activity: "a", output: "b", desktop: "c" })).not.toBe(wsKey({ activity: "a,b", output: "", desktop: "c" }));
        const st = createState();
        const ws = workspace(st, { activity: "a", output: "o", desktop: "d" });
        expect(workspace(st, { activity: "a", output: "o", desktop: "d" })).toBe(ws);
        expect(ws).toMatchObject({ tiling: true, monocle: false, root: null, area: null });
    });
});

describe("find and edit", () => {
    it("finds a node with its parent and index", () => {
        const b = leaf(s, "b");
        const root = row(leaf(s, "a"), row(leaf(s, "c"), b));
        const inner = root.children[1] as Group;
        expect(findNode(root, b.id)).toEqual({ node: b, parent: inner, index: 1 });
        expect(findNode(root, root.id)).toEqual({ node: root, parent: null, index: -1 });
        expect(findNode(root, "missing")).toBeNull();
        const order: string[] = [];
        forEachNode(root, ({ node }) => order.push(node.kind === "leaf" ? node.window : node.kind));
        expect(order).toEqual(["group", "a", "group", "c", "b"]);
    });
    it("replaces a child keeping its weight", () => {
        const g = group(s, "row", [leaf(s, "a"), leaf(s, "b")], [0.3, 0.7]);
        const old = replaceChild(g, 1, leaf(s, "c"));
        expect(old).toMatchObject({ window: "b" });
        expect(g.children[1]).toMatchObject({ window: "c" });
        expect(g.weights).toEqual([0.3, 0.7]);
        expect(() => replaceChild(g, 2, leaf(s, "d"))).toThrow(RangeError);
    });
    it("inserts with a fraction, scaling the others", () => {
        const g = group(s, "row", [leaf(s, "a"), leaf(s, "b")], [0.25, 0.75]);
        insertChild(g, 1, leaf(s, "c"), 0.5);
        expect(g.children.map((c) => (c.kind === "leaf" ? c.window : ""))).toEqual(["a", "c", "b"]);
        expect(g.weights).toEqual([0.125, 0.5, 0.375]);
        insertChild(g, 3, leaf(s, "d"), 0.2);
        expect(g.children).toHaveLength(4);
        expect(() => insertChild(g, 5, leaf(s, "e"), 0.5)).toThrow(RangeError);
        expect(() => insertChild(g, 0, leaf(s, "e"), 1)).toThrow(RangeError);
    });
    it("removes a child, giving its space to the rest proportionally", () => {
        const g = group(s, "row", [leaf(s, "a"), leaf(s, "b"), leaf(s, "c")], [0.2, 0.5, 0.3]);
        expect(removeChild(g, 1)).toMatchObject({ window: "b" });
        expect(g.weights[0]).toBeCloseTo(0.4);
        expect(g.weights[1]).toBeCloseTo(0.6);
    });
    it("renormalises, falling back to equal shares", () => {
        expect(renormalise([1, 3])).toEqual([0.25, 0.75]);
        expect(renormalise([1, 0])).toEqual([0.5, 0.5]);
        expect(renormalise([NaN, 1, 1, 1])).toEqual([0.25, 0.25, 0.25, 0.25]);
    });
});

describe("normalise", () => {
    it("keeps leaves and valid trees", () => {
        const a = leaf(s, "a");
        expect(normalise(a)).toBe(a);
        const g = row(leaf(s, "a"), leaf(s, "b"));
        expect(normalise(g)).toBe(g);
    });
    it("removes empty stacks and groups, and clamps the active index", () => {
        expect(normalise(stack(s, []))).toBeNull();
        expect(normalise(row())).toBeNull();
        expect(normalise(stack(s, ["a", "b"], 5))).toMatchObject({ active: 1 });
    });
    it("collapses a single-child group into its slot and weight", () => {
        const c = leaf(s, "c");
        const inner = group(s, "column", [c], [1]);
        const g = group(s, "row", [leaf(s, "a"), inner, leaf(s, "b")], [0.2, 0.5, 0.3]);
        expect(normalise(g)).toBe(g);
        expect(g.children[1]).toBe(c);
        expect(g.weights).toEqual([0.2, 0.5, 0.3]);
    });
    it("collapses recursively up to the root", () => {
        const a = leaf(s, "a");
        const root = row(row(stack(s, []), row(a)), row());
        expect(normalise(root)).toBe(a);
    });
    it("keeps the weights of a group that lost no child exactly, unless they are off", () => {
        const g = group(s, "row", [leaf(s, "a"), leaf(s, "b"), leaf(s, "c")], [0.6, 0.3, 0.1]); // sums to 1 - 1e-16
        normalise(g);
        expect(g.weights).toEqual([0.6, 0.3, 0.1]);
        g.weights = [0.5, 0.5, 1];
        normalise(g);
        expect(g.weights).toEqual([0.25, 0.25, 0.5]);
    });
    it("drops an emptied child and renormalises", () => {
        const g = group(s, "row", [leaf(s, "a"), stack(s, []), leaf(s, "b")], [0.2, 0.5, 0.6]);
        normalise(g);
        expect(g.children).toHaveLength(2);
        expect(g.weights[0]).toBeCloseTo(0.25);
        expect(g.weights[1]).toBeCloseTo(0.75);
    });
});

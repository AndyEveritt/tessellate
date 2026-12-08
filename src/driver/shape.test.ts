// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later

import { describe, expect, it } from "vitest";
import type { LayoutNode } from "../engine/index.js";
import { align, rootShape, type Existing, type Shape } from "./shape.js";

const slot = (id: string, header = false): LayoutNode => ({ kind: "slot", id, windows: [`w${id}`], visible: `w${id}`, header });
const leaf = (key: string): Shape => ({ kind: "leaf", key, id: key, slot: null });
const group = (key: string): Shape => ({ kind: "group", key, id: key, axis: "row", sizes: { kind: "weights", weights: [0.5, 0.5] }, children: [leaf(`${key}a`), leaf(`${key}b`)] });
const old = (key: string | null, size = 1): Existing => ({ key, group: size > 1, size });
const ops = (existing: Existing[], wanted: Shape[]) => align(existing, wanted).map((s) => (s.op === "keep" ? `${s.from}>${s.to}` : s.op === "delete" ? `-${s.from}` : `+${s.to}`));

describe("rootShape", () => {
    it("makes the root stand for the top node: a split, a stack's column, or a container for one plain slot", () => {
        expect(rootShape(null)).toMatchObject({ kind: "group", children: [] });
        expect(rootShape(slot("1"))).toMatchObject({ kind: "group", id: null, sizes: { weights: [1] }, children: [{ kind: "leaf", id: "1" }] });
        expect(rootShape(slot("1", true))).toMatchObject({
            kind: "group", id: "1", axis: "column", sizes: { kind: "header" },
            children: [{ kind: "leaf", key: "1/header", id: null, slot: null }, { kind: "leaf", key: "1/body", id: null, slot: { id: "1" } }],
        });
        expect(rootShape({ kind: "split", id: "g", axis: "column", weights: [0.3, 0.7], children: [slot("1"), slot("2")] })).toMatchObject({
            kind: "group", id: "g", axis: "column", sizes: { weights: [0.3, 0.7] }, children: [{ key: "1" }, { key: "2" }],
        });
    });
});

describe("rootShape with margins (PLAN.md, Maximum window size)", () => {
    it("wraps the layout in spacers, leaving out a side with none; keys start with ~ so spacers match spacers", () => {
        const none = { left: 0, right: 0, top: 0, bottom: 0 };
        expect(rootShape(slot("1"), none)).toEqual(rootShape(slot("1")));
        expect(rootShape(slot("1"), { ...none, left: 0.25, right: 0.25 })).toMatchObject({
            key: "~row", id: null, axis: "row", fixed: true, sizes: { weights: [0.25, 0.5, 0.25] },
            children: [{ kind: "leaf", key: "~left", id: null, slot: null }, { kind: "leaf", key: "1", id: "1" }, { kind: "leaf", key: "~right", slot: null }],
        });
        const both = rootShape({ kind: "split", id: "g", axis: "row", weights: [0.5, 0.5], children: [slot("1"), slot("2")] }, { left: 0.1, right: 0, top: 0.2, bottom: 0.2 });
        expect(both).toMatchObject({
            key: "~column", axis: "column", fixed: true, sizes: { weights: [0.2, expect.closeTo(0.6, 9), 0.2] },
            children: [{ key: "~top" }, { key: "~row", fixed: true, sizes: { weights: [0.1, 0.9] }, children: [{ key: "~left" }, { key: "g", id: "g" }] }, { key: "~bottom" }],
        });
    });
});

describe("align", () => {
    it("keeps tiles with the same keys, and inserts and deletes where the count changes", () => {
        expect(ops([old("a"), old("b"), old("c")], [leaf("a"), leaf("c")])).toEqual(["0>0", "-1", "2>1"]);
        expect(ops([old("a"), old("c")], [leaf("a"), leaf("b"), leaf("c")])).toEqual(["0>0", "+1", "1>2"]);
    });

    it("relabels reordered leaves rather than moving tiles", () => {
        expect(ops([old("a"), old("b"), old("c")], [leaf("c"), leaf("a"), leaf("b")])).toEqual(["0>0", "1>1", "2>2"]);
    });

    it("converts in place: a leaf to a group, a group to a leaf", () => {
        expect(ops([old("a"), old("b")], [group("g"), leaf("b")])).toEqual(["0>0", "1>1"]);
        expect(ops([old("g", 3), old("b")], [leaf("a"), leaf("b")])).toEqual(["0>0", "1>1"]);
    });

    it("avoids inserting where no leaf is beside the new tile", () => {
        // After the column there is nothing to split, so a's leaf becomes the group and the column the leaf.
        expect(ops([old("a"), old("g", 3)], [group("g2"), leaf("f")])).toEqual(["0>0", "1>1"]);
        // Between two groups it has to, and pays for flattening one.
        expect(ops([old("g", 3), old("h", 3)], [group("g"), leaf("e"), group("h")])).toEqual(["0>0", "+1", "1>2"]);
    });
});

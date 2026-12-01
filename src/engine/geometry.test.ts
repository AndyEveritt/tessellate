// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from "vitest";
import { rects } from "./geometry.js";
import { createState, group, leaf, stack } from "./types.js";

const s = createState();
const area = { x: 10, y: 20, width: 1001, height: 600 };

describe("rects", () => {
    it("gives a lone leaf or stack the whole area", () => {
        const a = leaf(s, "a");
        expect(rects(a, area)).toEqual(new Map([[a.id, area]]));
        expect(rects(null, area).size).toBe(0);
        const st = stack(s, ["a", "b"]);
        expect(rects(st, area).get(st.id)).toEqual(area);
    });
    it("splits 1001 px three ways on shared, rounded edges", () => {
        const kids = [leaf(s, "a"), leaf(s, "b"), leaf(s, "c")];
        const r = rects(group(s, "row", kids, [1 / 3, 1 / 3, 1 / 3]), area);
        // Edges at 10 + round(333.67) = 344, 10 + round(667.33) = 677, 1011.
        expect(kids.map((k) => r.get(k.id))).toEqual([
            { x: 10, y: 20, width: 334, height: 600 },
            { x: 344, y: 20, width: 333, height: 600 },
            { x: 677, y: 20, width: 334, height: 600 },
        ]);
    });
    it("nests groups along their own axes", () => {
        const [a, b, c] = [leaf(s, "a"), leaf(s, "b"), leaf(s, "c")];
        const col = group(s, "column", [b, c], [0.5, 0.5]);
        const r = rects(group(s, "row", [a, col], [0.3, 0.7]), { x: 0, y: 0, width: 999, height: 333 });
        expect(r.get(a.id)).toEqual({ x: 0, y: 0, width: 300, height: 333 });
        expect(r.get(b.id)).toEqual({ x: 300, y: 0, width: 699, height: 167 });
        expect(r.get(c.id)).toEqual({ x: 300, y: 167, width: 699, height: 166 });
        expect(r.get(col.id)).toEqual({ x: 300, y: 0, width: 699, height: 333 });
    });
});

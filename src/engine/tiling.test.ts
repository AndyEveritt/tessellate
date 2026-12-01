// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from "vitest";
import { wsKey } from "./index.js";
import { scenario } from "./notation.testing.js";

describe("tiling on and off (Meta+Y)", () => {
    it("off: no layout, the tree kept as it is; on again: the same layout", () => {
        const { engine, key, tree } = scenario("row[a:0.3, column[b, c*]:0.7]");
        const layout = engine.layout(key);
        expect(engine.apply([{ kind: "toggleTiling", ws: key }])).toEqual(new Set([wsKey(key)]));
        expect([engine.layout(key), tree()]).toEqual([null, "row[a:0.3, column[b, c]:0.7]"]);
        expect(engine.apply([{ kind: "toggleTiling", ws: key }])).toEqual(new Set([wsKey(key)]));
        expect(engine.layout(key)).toEqual(layout);
    });

    it("windows that arrive while it is off go in the tree, and tile when it is on again", () => {
        const { engine, key, tree } = scenario("a*");
        engine.apply([{ kind: "toggleTiling", ws: key }, { kind: "add", ws: key, win: "b" }]);
        expect([engine.layout(key), tree()]).toEqual([null, "row[a, b]"]);
        engine.apply([{ kind: "toggleTiling", ws: key }]);
        expect(engine.layout(key)).toMatchObject({ kind: "split", axis: "row" });
    });

    it("reports the workspace even when it is empty (the driver held its root), and ends a selection there", () => {
        const empty = scenario("(empty)");
        expect(empty.engine.apply([{ kind: "toggleTiling", ws: empty.key }])).toEqual(new Set([wsKey(empty.key)]));
        const { engine, key } = scenario("row[a, column[b, c*]*]");
        expect(engine.state.selection).not.toBeNull();
        engine.apply([{ kind: "toggleTiling", ws: key }]);
        expect(engine.state.selection).toBeNull();
    });

    it("is per workspace: other desktops keep tiling", () => {
        const { engine, key } = scenario("a*");
        const other = { ...key, desktop: "2" };
        engine.apply([{ kind: "add", ws: other, win: "x" }, { kind: "toggleTiling", ws: key }]);
        expect(engine.layout(other)).toMatchObject({ kind: "slot", windows: ["x"] });
    });
});

// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
import { describe, expect, it } from "vitest";
import type { Command } from "./commands.js";
import type { MovingCommand } from "./destination.js";
import { wsKey, type Direction } from "./index.js";
import { scenario, showTree, twoTrees } from "./notation.testing.js";

/** Runs command `kind` that way on the tree (moveTo: onto x's workspace); returns the windows it carried, the tree they are in after, and where they went. */
function after(before: string, kind: MovingCommand, dir: Direction) {
    const s = twoTrees(before, "x");
    const moving = s.engine.moving(s.key, kind);
    const cmd: Command = kind === "moveTo" ? { kind, from: s.key, to: s.toKey, side: "left" } : { kind, ws: s.key, dir };
    expect(s.engine.apply([cmd]).size).toBeGreaterThan(0);
    const to = kind === "moveTo" ? s.toKey : s.key;
    const root = s.engine.state.workspaces.get(wsKey(to))?.root ?? null;
    return { moving, tree: showTree(root), view: s.engine.destination(to, moving) };
}

describe("where a move put the moved node (the move indicator)", () => {
    // [before, command, direction, the windows carried, the tree after, the destination's windows]
    const cases: [string, MovingCommand, Direction, string[], string, string[]][] = [
        // M5: swapped with its sibling, so still in the root: the whole tree.
        ["row[a, b*]", "move", "left", ["b"], "row[b, a]", ["b", "a"]],
        // M1: out of its column, sharing its sibling's slot in a new group: that group.
        ["row[x, column[a*, b], column[c, d]]", "move", "right", ["a"], "row[x, row[b, a], column[c, d]]", ["b", "a"]],
        // M4: into the group beside it, which is then the destination.
        ["row[a*, column[b, c]]", "move", "right", ["a"], "column[b, a, c]", ["b", "a", "c"]],
        // M3: a window joins the stack beside it: the stack.
        ["row[a*, stack[b, c]]", "move", "right", ["a"], "stack[+a, b, c]", ["a", "b", "c"]],
        // S1: a tab moves within its stack: the stack, though only the tab moved.
        ["row[x, stack[b*, c]]", "move", "right", ["b"], "row[x, stack[c, +b]]", ["c", "b"]],
        // S2: the tab leaves its stack and shares the stack's slot with it: that new group.
        ["row[x, stack[b*, c]]", "move", "up", ["b"], "row[x, column[b, stack[+c]]]", ["b", "c"]],
        // A selected group moves whole: its new parent.
        ["row[a, column[b, c]*]", "move", "left", ["b", "c"], "row[column[b, c], a]", ["b", "c", "a"]],
        // D8's regroup at the edge: the node's parent is the root, the whole tree.
        ["row[a, b, c*]", "move", "right", ["c"], "row[row[a, b], c]", ["a", "b", "c"]],
        // Swap: the node's new parent, here the column it went into.
        ["row[a*, column[b, c]]", "swap", "right", ["a"], "row[b, column[a, c]]", ["a", "c"]],
        // A focused stack swaps whole.
        ["row[stack[a*, b], c]", "swap", "right", ["a", "b"], "row[c, stack[+a, b]]", ["c", "a", "b"]],
        // To another workspace: its new parent there.
        ["row[a, b*]", "moveTo", "right", ["b"], "row[b, x]", ["b", "x"]],
        // A focused tab goes there alone.
        ["stack[a, b*]", "moveTo", "right", ["b"], "row[b, x]", ["b", "x"]],
    ];

    it.each(cases)("%s, %s %s: carries %j, giving %s, into the node holding %j", (before, kind, dir, moving, tree, into) => {
        const r = after(before, kind, dir);
        expect([r.moving, r.tree.replace(/:[0-9.]+/g, ""), r.view?.windows]).toEqual([moving, tree, into]);
    });

    it("gives the destination's rectangle; a lone window moved to an empty workspace is its whole tree", () => {
        const s = scenario("row[a:0.25, column[b*, c]:0.75]", { output: [1000, 500] });
        const moving = s.engine.moving(s.key, "swap");
        s.engine.apply([{ kind: "swap", ws: s.key, dir: "down" }]);
        expect(s.engine.destination(s.key, moving)).toEqual({ node: s.ws.root?.kind === "group" && s.ws.root.children[1]?.id, windows: ["c", "b"], rect: { x: 250, y: 0, width: 750, height: 500 } });
        const to = { ...s.key, output: "o2" };
        s.engine.apply([{ kind: "moveTo", from: s.key, to, side: "left" }]);
        expect(s.engine.destination(to, ["b"])).toEqual({ node: s.engine.state.workspaces.get(wsKey(to))?.root?.id, windows: ["b"], rect: null });
    });

    it("is null for windows not all in the tree, or none", () => {
        const s = scenario("row[a*, b]");
        expect([s.engine.destination(s.key, ["a", "z"]), s.engine.destination(s.key, []), s.engine.destination({ ...s.key, output: "o9" }, ["a"])]).toEqual([null, null, null]);
        expect(s.engine.moving({ ...s.key, output: "o9" }, "move")).toEqual([]);
    });
});

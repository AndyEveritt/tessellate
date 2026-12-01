// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Phase 0 spike S8: can the driver mirror the engine's same-direction nesting
// (row[a, row[b, c]]) in KWin's tile tree, or must it flatten it to
// row[a, b, c]? Each test records one KWin behaviour (KWIN-NOTES.md 66-68).
// Tiles are addressed by child-index path from the root, as in spike S1.
// Two 1600x900 outputs: Virtual-0 for most tests, Virtual-1 to be removed
// and added again. Default padding 4.

import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
    inputFor, KWinSession, openTestWindow, Probe, sleep, windowByCaption,
    type InputClient, type ProbeState, type ProbeTile, type Rect, type TestWindow,
} from "../harness/index.js";
import { describeWithKWin } from "../harness/require-kwin.js";
import { canon, scenario } from "../../src/engine/notation.testing.js";

const OUT = "Virtual-0";
const CAPTIONS = ["s8-a", "s8-b", "s8-c"] as const;
const MIRRORED = "h[0+0.5, 0.5+0.5 h[0.5+0.25, 0.75+0.25]]";
const FLAT = "h[0+0.5, 0.5+0.25, 0.75+0.25]";
/** Three columns of 800/400/400 px: frames as in KWIN-NOTES.md 6. */
const COLUMNS: Rect[] = [
    { x: 4, y: 4, width: 794, height: 892 },
    { x: 802, y: 4, width: 396, height: 892 },
    { x: 1202, y: 4, width: 394, height: 892 },
];

/** a, b and c have these frames. */
const sameFrames = (s: ProbeState, frames: Rect[]) =>
    CAPTIONS.every((c, i) => JSON.stringify(windowByCaption(s, c)?.frame) === JSON.stringify(frames[i]));

/** Each group's children as start+size along its axis, e.g. "h[0+0.5, 0.5+0.5 h[…]]". */
function shape(t: ProbeTile): string {
    const n = (v: number) => String(Number(v.toFixed(4)));
    return `${t.dir}[${t.children.map((c) => {
        const [start, size] = t.dir === "h" ? [c.rel.x, c.rel.width] : [c.rel.y, c.rel.height];
        return `${n(start)}+${n(size)}${c.children.length ? ` ${shape(c)}` : ""}`;
    }).join(", ")}]`;
}

/** Groups whose children don't tile them exactly (no gap, no overlap, full across); [] if all do. */
function gaps(t: ProbeTile, at = "root"): string[] {
    if (t.children.length === 0) return [];
    const h = t.dir === "h";
    const along = (r: Rect) => (h ? [r.x, r.width] : [r.y, r.height]) as [number, number];
    const across = (r: Rect) => (h ? [r.y, r.height] : [r.x, r.width]) as [number, number];
    const eq = (a: number, b: number) => Math.abs(a - b) < 1e-9;
    const out: string[] = [];
    let edge = along(t.rel)[0];
    t.children.forEach((c, i) => {
        const [start, size] = along(c.rel);
        if (!eq(start, edge) || !across(c.rel).every((v, k) => eq(v, across(t.rel)[k]!))) out.push(`${at}/${i}`);
        edge = start + size;
        out.push(...gaps(c, `${at}/${i}`));
    });
    if (!eq(edge, along(t.rel)[0] + along(t.rel)[1])) out.push(`${at} end`);
    return out;
}

/**
 * The engine's read-back (`resized`) of KWin's tiles into row[a, row[b, c]]:
 * mirrored, the driver reports every tile, the nested group's included;
 * flat, only a, b and c, and the engine derives the inner row from b and c.
 */
function readBack(root: ProbeTile, mirrored: boolean): string {
    const { engine, key, ws, tree } = scenario("row[a, row[b, c]]");
    const outer = ws.root!;
    const inner = outer.kind === "group" ? outer.children[1]! : outer;
    if (outer.kind !== "group" || inner.kind !== "group") throw new Error("scenario shape");
    const tiles = mirrored ? [root.children[0]!, root.children[1]!.children[0]!, root.children[1]!.children[1]!] : root.children;
    const geometry = new Map([outer.children[0]!, ...inner.children].map((node, i) => [node.id, tiles[i]!.rel]));
    if (mirrored) geometry.set(inner.id, root.children[1]!.rel);
    engine.apply([{ kind: "resized", ws: key, geometry }]);
    return tree();
}

describeWithKWin("spike S8: same-direction nesting in KWin's tile tree", () => {
    let session: KWinSession;
    let probe: Probe;
    let input: InputClient;
    const windows: TestWindow[] = [];

    const tree = async (output = OUT) => (await probe.invoke("tree", { output })) as ProbeTile;
    const split = (at: number[], dir: "h" | "v", output = OUT) => probe.invoke("split", { output, at, dir });
    const remove = (at: number[]) => probe.invoke("remove", { output: OUT, at });
    const setRel = (at: number[], rel: Rect, output = OUT) => probe.invoke("setGeometry", { output, at, rel });
    const resize = (at: number[], delta: number, edge: "left" | "right") => probe.invoke("resizeByPixels", { output: OUT, at, delta, edge });
    const col = (x: number, width: number): Rect => ({ x, y: 0, width, height: 1 });
    const rootOf = (s: ProbeState, output = OUT) => s.tiles[output]!;

    /** row[a, row[b, c]]: split across, set the nested tile's direction, rewrite its children in order (KWIN-NOTES.md 4). */
    async function mirror(output = OUT): Promise<void> {
        await split([], "h", output);
        await split([1], "v", output);
        await probe.invoke("setDirection", { output, at: [1], dir: "h" });
        await setRel([1, 0], col(0.5, 0.25), output);
        await setRel([1, 1], col(0.75, 0.25), output);
    }

    /** row[a, b, c] with the same weights: split along the row. */
    async function flatten(): Promise<void> {
        await split([], "h");
        await split([1], "h");
    }

    async function build(mirrored: boolean): Promise<void> {
        await probe.invoke("reset", { output: OUT });
        await (mirrored ? mirror() : flatten());
        expect(shape(await tree())).toBe(mirrored ? MIRRORED : FLAT);
    }

    /** Manage a, b and c into these tiles and wait for these frames. */
    async function place(paths: number[][], frames: Rect[]): Promise<ProbeState> {
        for (const [i, at] of paths.entries()) {
            expect(await probe.invoke("manage", { output: OUT, at, caption: CAPTIONS[i]! })).toBe(true);
        }
        return probe.waitFor((s) => sameFrames(s, frames), { description: `frames ${JSON.stringify(frames)}` });
    }

    beforeAll(async () => {
        session = await KWinSession.start({ name: "spike-s8", outputs: 2, width: 1600, height: 900 });
        probe = await Probe.load(session);
        input = await inputFor(session);
        for (const title of CAPTIONS) windows.push(await openTestWindow(session, { title, width: 300, height: 200 }, probe));
    });

    beforeEach(async () => {
        for (const output of [OUT, "Virtual-1"]) {
            await probe.invoke("reset", { output });
            await probe.invoke("setMinimumSize", { output, at: [], width: 0.01, height: 0.01 });
        }
    });

    afterAll(async () => {
        await Promise.all(windows.map((w) => w.close()));
        await session?.stop();
    });

    describe("holding a mirrored group", () => {
        it("KWin keeps the nested row as its own tile, with the geometry and padding of three columns", async () => {
            await mirror();
            const root = await tree();
            expect(shape(root)).toBe(MIRRORED);
            expect(gaps(root)).toEqual([]);
            const s = await place([[0], [1, 0], [1, 1]], COLUMNS);
            expect(CAPTIONS.map((c) => windowByCaption(s, c)!.tile)).toEqual([[0], [1, 0], [1, 1]]);
        });

        it("splits and removes around and inside it keep it nested; it collapses only when one leaf is left", async () => {
            await mirror();
            const step = async (action: () => Promise<unknown>, expected: string) => {
                await action();
                const root = await tree();
                expect(shape(root)).toBe(expected);
                expect(gaps(root)).toEqual([]);
            };
            await step(() => split([0], "h"), "h[0+0.25, 0.25+0.25, 0.5+0.5 h[0.5+0.25, 0.75+0.25]]");
            await step(() => remove([1]), "h[0+0.375, 0.375+0.625 h[0.375+0.375, 0.75+0.25]]");
            await step(() => split([1, 1], "v"), "h[0+0.375, 0.375+0.625 h[0.375+0.375, 0.75+0.25 v[0+0.5, 0.5+0.5]]]");
            await step(() => remove([1, 1, 1]), "h[0+0.375, 0.375+0.625 h[0.375+0.375, 0.75+0.25]]");
            await step(() => split([1, 0], "h"), "h[0+0.375, 0.375+0.625 h[0.375+0.1875, 0.5625+0.1875, 0.75+0.25]]");
            await step(() => remove([1, 1]), "h[0+0.375, 0.375+0.625 h[0.375+0.2813, 0.6563+0.3438]]");
            // The root never collapses: it keeps the nested row as its only child.
            await step(() => remove([0]), "h[0+1 h[0+0.6563, 0.6563+0.3438]]");
            await step(() => remove([0, 0]), "h[0+1]");
        });

        it("relativeGeometry writes: children first to last give exact weights; a child's outer edge moves the group and its neighbour", async () => {
            await mirror();
            // The driver's order: outer row (a, then the group), then inner row (b, then c).
            await setRel([0], col(0, 0.3));
            expect(shape(await tree())).toBe("h[0+0.3, 0.3+0.7 h[0.3+0.45, 0.75+0.25]]");
            await setRel([1], col(0.3, 0.7));
            await setRel([1, 0], col(0.3, 0.2));
            await setRel([1, 1], col(0.5, 0.5));
            expect(shape(await tree())).toBe("h[0+0.3, 0.3+0.7 h[0.3+0.2, 0.5+0.5]]");
            // b's left edge has no sibling in the inner row: a, the group and b all follow.
            await setRel([1, 0], col(0.2, 0.3));
            const root = await tree();
            expect(shape(root)).toBe("h[0+0.2, 0.2+0.8 h[0.2+0.3, 0.5+0.5]]");
            expect(gaps(root)).toEqual([]);
        });

        it("KWin saves it to kwinrc with each layout's direction and restores it when the output comes back", async () => {
            const output = "Virtual-1";
            await mirror(output);
            expect(shape(await tree(output))).toBe(MIRRORED);
            const saved = 'tiles={"layoutDirection":"horizontal","tiles":[{"width":0.5},'
                + '{"layoutDirection":"horizontal","tiles":[{"width":0.25},{"width":0.25}],"width":0.5}]}';
            // KWin saves 2 s after the last change (KWIN-NOTES.md 28).
            const kwinrc = path.join(session.dirs.config, "kwinrc");
            for (const deadline = Date.now() + 10_000; !readFileSync(kwinrc, "utf8").includes(saved); await sleep(100)) {
                if (Date.now() > deadline) throw new Error(`kwinrc never had ${saved}:\n${readFileSync(kwinrc, "utf8")}`);
            }
            // A removed output's tile manager is destroyed; a new one reads kwinrc.
            const kscreen = async (arg: string, outputs: number) => {
                const child = session.spawnClient("kscreen-doctor", [arg]);
                expect(await new Promise((resolve) => child.once("exit", resolve))).toBe(0);
                return probe.waitFor((s) => s.screens.length === outputs && (outputs === 1 || !!s.tiles[output]), { description: arg });
            };
            await kscreen(`output.${output}.disable`, 1);
            await kscreen(`output.${output}.enable`, 2);
            expect(shape(await tree(output))).toBe(MIRRORED);
        });

        it("output scale and desktop changes keep it", async () => {
            await mirror();
            await place([[0], [1, 0], [1, 1]], COLUMNS);
            const scale = async (factor: number) => {
                const child = session.spawnClient("kscreen-doctor", [`output.${OUT}.scale.${factor}`]);
                expect(await new Promise((resolve) => child.once("exit", resolve))).toBe(0);
            };
            try {
                await scale(2);
                // 800x450 logical: the same relative tree, every frame halved.
                const halved: Rect[] = [
                    { x: 4, y: 4, width: 394, height: 442 }, { x: 402, y: 4, width: 196, height: 442 }, { x: 602, y: 4, width: 194, height: 442 },
                ];
                const s = await probe.waitFor((x) => sameFrames(x, halved), { description: "frames at scale 2" });
                expect(shape(rootOf(s))).toBe(MIRRORED);
            } finally {
                await scale(1);
                await probe.waitFor((x) => sameFrames(x, COLUMNS), { description: "frames at scale 1" });
            }
            const first = (await probe.dump()).currentDesktop!;
            const second = (await probe.invoke("createDesktop", { name: "S8 Two" })) as string;
            try {
                await probe.invoke("setDesktop", { desktop: second });
                await probe.waitFor((s) => s.currentDesktop === second, { description: "second desktop" });
                await probe.invoke("setDesktop", { desktop: first });
                const s = await probe.waitFor((x) => x.currentDesktop === first && sameFrames(x, COLUMNS), { description: "back" });
                expect(shape(rootOf(s))).toBe(MIRRORED);
            } finally {
                await probe.invoke("removeDesktop", { desktop: second });
            }
        });
    });

    describe("user resizes, mirrored and flat", () => {
        // The a|b edge dragged from a's side (a's right edge) or from b's
        // (b's left edge, which has no sibling in the inner row): tree after
        // it, mirrored and flat; the engine's read-back; what COSMIC would
        // give, since it rescales a nested group's children
        // (`update_geometry`) where KWin gives the change to b alone.
        const outerDrags = [
            [[0], [0], 80, "right", "h[0+0.55, 0.55+0.45 h[0.55+0.2, 0.75+0.25]]", "h[0+0.55, 0.55+0.2, 0.75+0.25]",
                "row[a:0.55, row[b:0.444, c:0.556]:0.45]", "row[a:0.55, row[b, c]:0.45]"],
            [[1, 0], [1], -80, "left", "h[0+0.45, 0.45+0.55 h[0.45+0.3, 0.75+0.25]]", "h[0+0.45, 0.45+0.3, 0.75+0.25]",
                "row[a:0.45, row[b:0.545, c:0.455]:0.55]", "row[a:0.45, row[b, c]:0.55]"],
        ] as const;

        for (const mirrored of [true, false]) {
            const kind = mirrored ? "mirrored" : "flat";

            it(`${kind}: the a|b edge, from either side, moves one split; b absorbs it, so read back b:c shifts`, async () => {
                for (const [inMirror, inFlat, delta, edge, mirroredShape, flatShape, readsBack, cosmic] of outerDrags) {
                    await build(mirrored);
                    await resize([...(mirrored ? inMirror : inFlat)], delta, edge);
                    const root = await tree();
                    expect(shape(root)).toBe(mirrored ? mirroredShape : flatShape);
                    expect(gaps(root)).toEqual([]);
                    expect(readBack(root, mirrored)).toBe(canon(readsBack));
                    expect(canon(readsBack)).not.toBe(canon(cosmic));
                }
            });

            it(`${kind}: the b|c edge moves only b and c, as in COSMIC`, async () => {
                await build(mirrored);
                await resize(mirrored ? [1, 0] : [1], 80, "right");
                const root = await tree();
                expect(gaps(root)).toEqual([]);
                expect(shape(root)).toBe(mirrored ? "h[0+0.5, 0.5+0.5 h[0.5+0.3, 0.8+0.2]]" : "h[0+0.5, 0.5+0.3, 0.8+0.2]");
                expect(readBack(root, mirrored)).toBe(canon("row[a, row[b:0.6, c:0.4]]"));
            });
        }

        it("pointer: dragging b's window edge in a mirrored group moves a, the group and b together", async () => {
            await build(true);
            await place([[0], [1, 0], [1, 1]], COLUMNS);
            await probe.invoke("activate", { caption: "s8-b" });
            const f = (await probe.waitFor((s) => s.activeWindow === windowByCaption(s, "s8-b")!.id, { description: "b active" }))
                .windows.find((w) => w.caption === "s8-b")!.frame;
            const edge = { x: f.x - 1, y: f.y + f.height / 2 }; // the resize area just outside b's left edge
            await input.drag(edge, { x: edge.x - 100, y: edge.y }, { steps: 5 });
            const s = await probe.waitFor((x) => rootOf(x).children[0]!.rel.width < 0.47, { description: "a shrunk" });
            const root = rootOf(s);
            expect(gaps(root)).toEqual([]);
            expect(root.children[1]!.rel.x).toBeCloseTo(root.children[0]!.rel.width, 9);
            expect(root.children[1]!.children[0]!.rel.x).toBeCloseTo(root.children[0]!.rel.width, 9);
            expect(root.children[1]!.children[1]!.rel).toEqual(col(0.75, 0.25));
        });

        it("cross-direction: b's left edge in row[a, column[b, c]] moves the whole column", async () => {
            await split([], "h");
            await split([1], "v");
            await resize([1, 0], -80, "left");
            const root = await tree();
            expect(shape(root)).toBe("h[0+0.45, 0.45+0.55 v[0+0.5, 0.5+0.5]]");
            expect(gaps(root)).toEqual([]);
        });
    });

    describe("the Meta+T editor's delete", () => {
        it("deleting b: mirrored, the group collapses into c's place, as COSMIC does; flat, a and c split b's space", async () => {
            await build(true);
            await place([[0], [1, 0], [1, 1]], COLUMNS);
            await remove([1, 0]);
            expect(shape(await tree())).toBe("h[0+0.5, 0.5+0.5]");
            // The group tile is now the leaf that holds c.
            await probe.waitFor((x) => JSON.stringify(windowByCaption(x, "s8-c")!.tile) === "[1]"
                && windowByCaption(x, "s8-c")!.frame.width === 794, { description: "c in the group's tile" });

            await build(false);
            await place([[0], [1], [2]], COLUMNS);
            await remove([1]);
            expect(shape(await tree())).toBe("h[0+0.625, 0.625+0.375]");
            // b's window goes to the tile under its centre (KWIN-NOTES.md 23), so only a and c are checked.
            await probe.waitFor((x) => windowByCaption(x, "s8-a")!.frame.width === 994 && windowByCaption(x, "s8-c")!.frame.width === 594,
                { description: "a and c widened" });
        });
    });
});

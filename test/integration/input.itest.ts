// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Emulated input (test/harness/input.ts) against real KWin: pointer
// positions, title-bar drags and key combinations, each checked through the
// probe. Runs at scale 1 and 2, with two outputs, because coordinates are
// global logical ones (KWIN-NOTES.md, entry 20).

import { afterAll, beforeAll, expect, it } from "vitest";
import {
    inputFor, KWinSession, openTestWindow, pointerDrag, Probe, windowByCaption,
    type InputClient, type Point, type Rect,
} from "../harness/index.js";
import { describeWithKWin } from "../harness/require-kwin.js";

const center = (r: Rect): Point => ({ x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) });

for (const scale of [1, 2]) {
    describeWithKWin(`emulated input (2 outputs, scale ${scale})`, () => {
        let session: KWinSession;
        let probe: Probe;
        let input: InputClient;

        beforeAll(async () => {
            session = await KWinSession.start({ name: `input-scale${scale}`, outputs: 2, width: 1280, height: 800, scale });
            probe = await Probe.load(session);
            input = await inputFor(session);
        });

        afterAll(async () => {
            await session?.stop();
        });

        it("moves the pointer to global logical coordinates on every output", async () => {
            const { screens } = probe.latest();
            expect(screens).toHaveLength(2);
            expect(screens.map((sc) => [sc.geometry.width, sc.scale])).toEqual([[1280, scale], [1280, scale]]);
            for (const screen of screens) {
                const target = center(screen.geometry);
                await input.move(target);
                expect((await probe.dump()).cursor).toEqual(target);
            }
        });

        it("rejects positions outside every output", async () => {
            const [a, b] = probe.latest().screens;
            const outside = { x: b!.geometry.x + b!.geometry.width + 10, y: a!.geometry.y + 10 };
            await expect(input.move(outside)).rejects.toThrow(/outside every output/);
        });

        it("drags a window by its title bar, within an output and onto the next", async () => {
            const title = `input-drag-${scale}`;
            const [a, b] = probe.latest().screens;
            // New windows open on the output under the pointer.
            await input.move(center(a!.geometry));
            const w = await openTestWindow(session, { title, width: 300, height: 200 }, probe);
            const frameOf = () => windowByCaption(probe.latest(), title)!.frame;

            const drag = async (delta: Point) => {
                const before = frameOf();
                // 12 px below the frame's top edge is inside Breeze's title bar.
                const grab = { x: before.x + Math.round(before.width / 2), y: before.y + 12 };
                await pointerDrag(session, grab, { x: grab.x + delta.x, y: grab.y + delta.y });
                const expected = { ...before, x: before.x + delta.x, y: before.y + delta.y };
                const state = await probe.waitFor((s) => {
                    const f = windowByCaption(s, title)?.frame;
                    return f?.x === expected.x && f.y === expected.y;
                }, { description: `${title} to move by ${delta.x},${delta.y}` });
                return windowByCaption(state, title)!;
            };

            // Away from screen edges, so KWin's edge snapping can't interfere.
            const first = await drag({ x: 60, y: 40 });
            expect(first.output).toBe(a!.name);
            const second = await drag({ x: b!.geometry.x - a!.geometry.x, y: 0 });
            expect(second.output).toBe(b!.name);
            expect(second.frame).toMatchObject({ width: first.frame.width, height: first.frame.height });
            await w.close();
        });

        it("presses key combinations that KWin's global shortcuts see", async () => {
            const before = probe.latest().seq;
            await input.keyPress("K", ["Meta", "Ctrl", "Alt"]);
            await probe.waitFor((s) => s.reason === "keyCheck" && s.seq > before, { description: "Meta+Ctrl+Alt+K" });
        });
    });
}

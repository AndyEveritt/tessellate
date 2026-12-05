// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The theme compliance checklist (PLAN.md, Visual integration) on
// Tessellate's own surfaces in a real KWin: a stack's tab bar, the focus
// frame round it and a tab's ghost, in a right-to-left layout (Qt's
// -reverse, as an RTL language gives), with a high-contrast colour scheme
// (test/fixtures/high-contrast.colors in kdeglobals) and at scales 1, 1.5,
// 2 and 3. Each case has its own session; the colours expected are what
// Kirigami.Theme says in that session. Screenshots for review go to
// test-artifacts/theme-*/.

import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect } from "vitest";
import {
    inputFor, KWinSession, openTestWindow, Probe, readPng, REPO_ROOT, screenshot, windowByCaption,
    type InputClient, type Pixels, type Point, type ProbeState, type Rect, type TestWindow,
} from "../harness/index.js";
import { installPackage, messagesFromPackage, STARTED, until } from "../harness/package.js";
import { describeWithKWin, itWithOpenGL } from "../harness/require-kwin.js";

const BAR = "Tabs";
const FOCUS_FRAME = "Tessellate focus frame";
const HIGH_CONTRAST = readFileSync(path.join(REPO_ROOT, "test/fixtures/high-contrast.colors"), "utf8");
// A QtObject, not an Item: an Item with no window gets no theme colours (all black).
const THEME = (expr: string) => `import QtQuick\nimport org.kde.kirigami as K\nQtObject { K.Theme.colorSet: K.Theme.Header; K.Theme.inherit: false; property var value: ${expr} }`;

interface Case { name: string; rtl: boolean; highContrast: boolean; scale: number }
const CASES: Case[] = [
    { name: "theme-rtl", rtl: true, highContrast: false, scale: 1 },
    { name: "theme-high-contrast", rtl: false, highContrast: true, scale: 1 },
    { name: "theme-scale-1.5", rtl: true, highContrast: false, scale: 1.5 },
    { name: "theme-scale-2", rtl: false, highContrast: true, scale: 2 },
    { name: "theme-scale-3", rtl: true, highContrast: true, scale: 3 },
];

/** Qt.LeftToRight and Qt.RightToLeft, as the probe reads Qt.application.layoutDirection. */
const LAYOUT = { ltr: "0", rtl: "1" } as const;
const idOf = (s: ProbeState, caption: string) => windowByCaption(s, caption)?.id;
const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

let mainQml = "";
beforeAll(async () => {
    const data = path.join(REPO_ROOT, "test-artifacts/.build/theme-data");
    rmSync(data, { recursive: true, force: true });
    mainQml = await installPackage(data);
});

for (const c of CASES) {
    const what = [c.rtl ? "right to left" : "left to right", c.highContrast ? "high contrast" : "Breeze", `scale ${c.scale}`].join(", ");

    describeWithKWin(`Tessellate's surfaces, ${what}`, () => {
        let session: KWinSession;
        let probe: Probe;
        let input: InputClient;
        const windows: TestWindow[] = [];

        beforeAll(async () => {
            session = await KWinSession.start({
                name: c.name, outputs: 1, width: 1280, height: 800, scale: c.scale,
                ...(c.rtl ? { extraArgs: ["-reverse"] } : {}),
                ...(c.highContrast ? { kdeglobals: HIGH_CONTRAST } : {}),
            });
            probe = await Probe.load(session);
            await session.loadScript(mainQml, "tessellate");
            await until(session, STARTED, () => session.lines.some((l) => l.endsWith(STARTED)));
            input = await inputFor(session);
            // Away from the bar, so no tab is hovered.
            await input.move({ x: 320, y: 600 });
            // a beside a stack of b and c (Meta+S on b; c opens into it), c shown.
            for (const title of ["a", "b", "c"]) {
                windows.push(await openTestWindow(session, { title, width: 400, height: 300, color: "#c0c0c0" }, probe));
                await probe.waitFor((s) => !!windowByCaption(s, title)?.tile && s.activeWindow === idOf(s, title), { description: `${title} tiled` });
                if (title === "b") await session.invokeShortcut("Tessellate Toggle Stack");
            }
        });

        afterAll(async () => {
            if (session) {
                expect(messagesFromPackage(session)).toEqual([]);
                expect(session.lines.filter((l) => l.includes("Tessellate:") && l.includes("failed"))).toEqual([]);
            }
            await session?.stop();
        });

        const theme = async (expr: string) => String(await probe.invoke("evalQml", { qml: THEME(expr) }));
        /** The device pixel at logical (x, y). */
        const at = (png: Pixels, x: number, y: number) => png.pixel(Math.floor(x * c.scale), Math.floor(y * c.scale));

        itWithOpenGL("lays the tabs out in the reading direction, in the colour scheme's Header colours, the focus frame in its accent", async () => {
            const direction = await probe.invoke("evalQml", { qml: "import QtQuick\nQtObject { property var value: Qt.application.layoutDirection }" });
            expect(String(direction)).toBe(c.rtl ? LAYOUT.rtl : LAYOUT.ltr);
            const s = await probe.waitFor((st) => {
                const bar = windowByCaption(st, BAR)?.frame;
                const shown = windowByCaption(st, "c")?.frame;
                const frame = windowByCaption(st, FOCUS_FRAME)?.frame;
                return !!bar && !!shown && !!frame && bar.x === shown.x && bar.width === shown.width
                    && Math.abs(bar.y + bar.height - shown.y) < 1 && frame.x < bar.x && frame.y < bar.y && st.activeWindow === idOf(st, "c");
            }, { description: "c's bar right on c, the focus frame round both" });
            const bar = windowByCaption(s, BAR)!.frame;
            const png = readPng(await screenshot(session, "1-stack"));
            const [accent, background, text] = [await theme("K.Theme.highlightColor"), await theme("K.Theme.backgroundColor"), await theme("K.Theme.textColor")];
            if (c.highContrast) expect([accent, background, text]).toEqual(["#ffff00", "#000060", "#ffffff"]);

            // Tab i's span along the bar: from the left in LTR, from the right in RTL.
            const w = bar.width / 2;
            const span = (i: number): [number, number] => {
                const from = c.rtl ? bar.x + bar.width - (i + 1) * w : bar.x + i * w;
                return [from, from + w];
            };
            // The selected tab (c, the second) is underlined in the accent; the other isn't.
            const bottom = bar.y + bar.height - 1 / c.scale;
            for (const [i, colour] of [[1, accent], [0, background]] as const) {
                const [from, to] = span(i);
                expect(at(png, (from + to) / 2, bottom), `tab ${i}'s underline`).toBe(colour);
            }
            // Each tab's icon and title are at its leading end (left in LTR, right in RTL); its trailing third is empty.
            const mid = bar.y + bar.height / 2;
            // The pixels of a stretch of the bar, less 4 px at its top and bottom (the underline).
            const row = (from: number, to: number) => {
                const [x0, x1, y0, y1] = [from, to, bar.y + 4, bar.y + bar.height - 4].map((v) => Math.floor(v * c.scale)) as [number, number, number, number];
                return Array.from({ length: (x1 - x0) * (y1 - y0) }, (_, k) => png.pixel(x0 + (k % (x1 - x0)), y0 + Math.floor(k / (x1 - x0))));
            };
            for (const i of [0, 1]) {
                const [from, to] = span(i);
                const third = w / 3;
                const [lead, trail] = c.rtl ? [row(to - third, to - 4), row(from + 4, from + third)] : [row(from + 4, from + third), row(to - third, to - 4)];
                expect(lead.filter((p) => p !== background).length, `tab ${i}'s leading third`).toBeGreaterThan(0);
                expect(trail.filter((p) => p !== background), `tab ${i}'s trailing third`).toEqual([]);
                // The title in the scheme's text colour (antialiased: the pixel nearest it).
                const nearest = Math.min(...lead.map((p) => channels(p).reduce((d, v, k) => d + Math.abs(v - channels(text)[k]!), 0)));
                expect(nearest, `tab ${i}'s title colour`).toBeLessThan(60);
            }
            // The focus frame: the accent in the gap, left of the bar and of the window under it.
            const shown = windowByCaption(s, "c")!.frame;
            expect(at(png, bar.x - 2, mid)).toBe(accent);
            expect(at(png, shown.x - 2, shown.y + shown.height / 2)).toBe(accent);
        });

        itWithOpenGL("carries a dragged tab's ghost held by its leading end", async () => {
            const bar = windowByCaption(probe.latest(), BAR)!.frame;
            // c's tab: the second, on the right in LTR, on the left in RTL.
            const from = c.rtl ? bar.x + bar.width / 4 : bar.x + (3 * bar.width) / 4;
            const press: Point = { x: Math.round(from), y: Math.round(bar.y + bar.height / 2) };
            const away: Point = { x: press.x, y: press.y + 200 };
            await input.move(press);
            await input.button("left", true);
            for (let i = 1; i <= 3; i++) await input.move({ x: press.x, y: press.y + (200 * i) / 3 });
            // The ghost's window covers the output and the tab is drawn in it (TabGhost.qml): its box is found on screen.
            const s = await probe.waitFor((st) => JSON.stringify(windowByCaption(st, "Dragging c")?.frame) === JSON.stringify(st.screens[0]!.geometry), { description: "c's ghost over the output" });
            const output: Rect = s.screens[0]!.geometry;
            // A row 3 px inside the tab's top edge (held by the middle of its height, as pressed), clear of its icon and title.
            const ry = Math.floor((away.y - bar.height / 2 + 3) * c.scale);
            const close = (p: string, q: string) => channels(p).reduce((d, v, k) => d + Math.abs(v - channels(q)[k]!), 0) < 60;
            /** The tab's span along that row, logical px: from the pointer's pixel out to its border either side. */
            const box = (png: Pixels): [number, number] => {
                const x = Math.floor(away.x * c.scale);
                const inside = png.pixel(x, ry);
                let [l, r] = [x, x];
                while (l > 0 && close(png.pixel(l - 1, ry), inside)) l--;
                while (r < png.width - 1 && close(png.pixel(r + 1, ry), inside)) r++;
                return [l / c.scale, (r + 1) / c.scale];
            };
            // The tab is drawn a frame or so after the motion that put it there.
            let span: [number, number] = [output.x, output.x + output.width];
            for (let i = 0; i < 20 && !(span[1] - span[0] > 40 && span[1] - span[0] < output.width / 3); i++) {
                span = box(readPng(await screenshot(session, "2-ghost")));
            }
            expect(span[1] - span[0], "the tab's width").toBeGreaterThan(40);
            expect(span[1] - span[0], "the tab's width").toBeLessThan(output.width / 3);
            // Held near its leading end: its left in LTR, its right in RTL.
            const held = c.rtl ? span[1] - away.x : away.x - span[0];
            expect(held).toBeGreaterThan(0);
            expect(held).toBeLessThan((span[1] - span[0]) / 2);
            // Back over the bar, where it was: the drag cancels and nothing changes.
            for (let i = 2; i >= 0; i--) await input.move({ x: press.x, y: press.y + (200 * i) / 3 });
            await input.button("left", false);
            await probe.waitFor((st) => !windowByCaption(st, "Dragging c") && st.activeWindow === idOf(st, "c"), { description: "no ghost, c shown" });
        });
    });
}

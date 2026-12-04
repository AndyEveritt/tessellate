// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Configures per operation in a real KWin (PLAN.md, Testing strategy,
// Performance: one per window the operation changes, none for the others).
// Every test window logs its Wayland traffic, and each operation counts
// the xdg_toplevel.configure events each client got (harness/configures.ts),
// every window on the workspace included. KWin's own configures come
// first, without Tessellate: a window gets one for focus, for being hidden
// or shown, and a new one two as it maps (KWIN-NOTES.md 161); where KWin
// sends one for the same event that makes Tessellate act, the two can go
// out as one, so those counts are ranges. The tests share the session and
// run in order; the counts go to test-artifacts/performance/configures.md.

import { rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
    ConfigureMeter, inputFor, KWinSession, openTestWindow, Probe, REPO_ROOT, tilesFilled, windowByCaption,
    type Counts, type InputClient, type ProbeState, type ProbeTile,
} from "../harness/index.js";
import { installPackage, messagesFromPackage, run, STARTED, until } from "../harness/package.js";
import { describeWithKWin } from "../harness/require-kwin.js";

/** A probe tile tree in setup.testing.ts's notation, a leaf's captions sorted. */
function treeOf(s: ProbeState, output: string): string {
    const captions = new Map(s.windows.map((w) => [w.id, w.caption]));
    const show = (t: ProbeTile): string => {
        if (t.children.length === 0) return t.windows.length > 0 ? t.windows.map((id) => captions.get(id) ?? id).sort().join("+") : "_";
        return `${t.dir === "v" ? "column" : "row"}[${t.children.map(show).join(", ")}]`;
    };
    const root = s.tiles[output];
    const windows = (t: ProbeTile): number => t.windows.length + t.children.reduce((n, c) => n + windows(c), 0);
    if (!root || windows(root) === 0) return "empty";
    if (root.children.length === 1 && root.children[0]!.children.length === 0) return show(root.children[0]!);
    return show(root);
}

const trees = (s: ProbeState) => `${treeOf(s, "Virtual-0")} | ${treeOf(s, "Virtual-1")}`;

/** Configures wanted per window: exactly n, or [least, most]. A window not named gets none. */
type Want = Record<string, number | [number, number]>;

describeWithKWin("configures per operation, in a real KWin", () => {
    let session: KWinSession;
    let probe: Probe;
    let input: InputClient;
    let meter: ConfigureMeter;
    let mainQml = "";
    const table: string[] = [];

    const key = (name: string) => session.invokeShortcut(`Tessellate ${name}`);
    const active = (s: ProbeState, caption: string) => windowByCaption(s, caption)?.id === s.activeWindow;
    const activate = async (caption: string) => {
        await meter.quiet();
        await probe.invoke("activate", { caption });
        await meter.quiet((s) => active(s, caption) && tilesFilled(s));
    };
    const open = async (title: string) => {
        meter.add(await openTestWindow(session, { title, width: 400, height: 300, trace: true }, probe));
    };
    const close = async (title: string) => {
        const w = meter.windows.get(title)!;
        meter.delete(title);
        await w.close();
    };
    /** Writes a setting as the settings page does; Tessellate rereads kwinrc within a second and logs its settings (debug is on). */
    const setting = async (k: string, value: string | number | boolean) => {
        const logged = session.lines.length;
        await run("kwriteconfig6", ["--file", "kwinrc", "--group", "Script-tessellate", "--key", k, String(value)], { XDG_CONFIG_HOME: session.dirs.config });
        const read = `"${k}":${JSON.stringify(value)}`;
        await until(session, `settings with ${read}`, () => session.lines.slice(logged).some((l) => l.includes("Tessellate debug: settings") && l.includes(read)));
    };

    /** Runs the action and checks every window's configures, once the trees are `tree` (if given), `ready` holds and all is quiet. */
    async function step(name: string, action: () => Promise<unknown>, want: Want, tree?: string, ready?: (s: ProbeState) => boolean): Promise<void> {
        const { counts, state } = await meter.count(action, (s) => (tree === undefined || trees(s) === tree) && tilesFilled(s) && (!ready || ready(s)));
        // Each window's count, or what it should be when it isn't: one assertion shows every window.
        const expected: Counts = {};
        for (const [caption, n] of Object.entries(counts)) {
            const w = want[caption] ?? 0;
            const [least, most] = typeof w === "number" ? [w, w] : w;
            expected[caption] = n < least ? least : n > most ? most : n;
        }
        table.push(`| ${name} | ${trees(state)} | ${Object.entries(counts).map(([c, n]) => `${c} ${n}`).join(", ")} |`);
        expect(counts, `${name}: configures per window (want ${JSON.stringify(want)}, others 0)`).toEqual(expected);
    }

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, "test-artifacts/.build/performance-data");
        rmSync(data, { recursive: true, force: true });
        mainQml = await installPackage(data);
        session = await KWinSession.start({ name: "performance", outputs: 2, width: 1600, height: 900, kwinrc: ["[Script-tessellate]", "debug=true"] });
        probe = await Probe.load(session);
        meter = new ConfigureMeter(probe);
        input = await inputFor(session);
        await input.move({ x: 400, y: 450 });
    });

    afterAll(async () => {
        if (session) {
            writeFileSync(path.join(session.artifactsDir, "configures.md"), ["| Operation | Trees after | Configures |", "| --- | --- | --- |", ...table, ""].join("\n"));
            expect(messagesFromPackage(session)).toEqual([]);
        }
        await session?.stop();
    });

    it("KWin's own, without Tessellate: two as a window maps, one per window whose focus changes, one per window a desktop switch hides or shows", async () => {
        await step("KWin: open x", () => open("x"), { x: 2 });
        await step("KWin: open y", () => open("y"), { x: 1, y: 2 });
        await step("KWin: activate x", () => probe.invoke("activate", { caption: "x" }), { x: 1, y: 1 }, undefined, (s) => active(s, "x"));
        const two = String(await probe.invoke("createDesktop", { name: "two" }));
        const one = probe.latest().currentDesktop!;
        await step("KWin: switch desktop", () => probe.invoke("setDesktop", { desktop: two }), { x: 1, y: 1 }, undefined, (s) => s.currentDesktop === two);
        await step("KWin: switch back", () => probe.invoke("setDesktop", { desktop: one }), { x: 1, y: 1 }, undefined, (s) => s.currentDesktop === one);
        await probe.invoke("removeDesktop", { desktop: two });
        await close("x");
        await close("y");
    });

    it("opening and closing: Tessellate adds one to the windows it tiles, and none to others", async () => {
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => session.lines.some((l) => l.endsWith(STARTED)));
        // KWin's two, and the tile.
        await step("open a", () => open("a"), { a: 3 }, "a | empty");
        // The window that loses focus: KWin's one and the new size, which can go out together, as can KWin's second and the tile.
        await step("open b", () => open("b"), { a: [1, 2], b: [2, 3] }, "row[a, b] | empty");
        await step("open c", () => open("c"), { b: [1, 2], c: [2, 3] }, "row[a, column[b, c]] | empty");
        await step("open e (splits c)", () => open("e"), { c: [1, 2], e: [2, 3] }, "row[a, column[b, row[c, e]]] | empty");
        await step("Meta+Ctrl+Alt+Right (e to the other screen)", () => key("Move to Screen Right"), { c: 1, e: 1 }, "row[a, column[b, c]] | e");
        await activate("c");
        await step("open d (splits c)", () => open("d"), { c: [1, 2], d: [2, 3] }, "row[a, column[b, row[c, d]]] | e");
        // c gets focus back from KWin, and its old size.
        await step("close d", () => close("d"), { c: [1, 2] }, "row[a, column[b, c]] | e");
    });

    it("rearranging with the keyboard: one each for the windows that move, none for the others", async () => {
        await activate("c");
        // A rotation (D18) that reverses the children reassigns their windows: still one each.
        await step("Meta+O (rotate)", () => key("Toggle Orientation"), { b: 1, c: 1 }, "row[a, row[c, b]] | e");
        await step("Meta+Shift+O (rotate back)", () => key("Rotate Counterclockwise"), { b: 1, c: 1 }, "row[a, column[b, c]] | e");
        // The root, with the column in it: the column moves to the other side and back, its tiles made again.
        await step("Meta+U (grow the selection)", () => key("Grow Selection"), {}, "row[a, column[b, c]] | e");
        await step("Meta+O (the selection's parent)", () => key("Toggle Orientation"), { a: 1, b: 1, c: 1 }, "column[a, column[b, c]] | e");
        await step("Meta+O again", () => key("Toggle Orientation"), { a: 1, b: 1, c: 1 }, "row[column[b, c], a] | e");
        await step("Meta+Shift+O", () => key("Rotate Counterclockwise"), { a: 1, b: 1, c: 1 }, "column[a, column[b, c]] | e");
        await step("Meta+Shift+O again", () => key("Rotate Counterclockwise"), { a: 1, b: 1, c: 1 }, "row[a, column[b, c]] | e");
        await step("Meta+Shift+U (shrink)", () => key("Shrink Selection"), {}, "row[a, column[b, c]] | e");
        await step("Meta+Alt+Shift+Right (resize)", () => key("Resize Right"), { a: 1, b: 1, c: 1 }, "row[a, column[b, c]] | e");
        await step("Meta+Alt+Shift+Left (D16 back)", () => key("Resize Left"), { a: 1, b: 1, c: 1 }, "row[a, column[b, c]] | e");
        await step("Meta+Shift+Left", () => key("Move Left"), { b: 1, c: 1 }, "row[a, row[c, b]] | e");
        await step("Meta+Shift+Right (D16 back)", () => key("Move Right"), { b: 1, c: 1 }, "row[a, column[b, c]] | e");
        // Same sizes, swapped: KWin sends a configure for any change of tile (KWIN-NOTES.md 161).
        await step("Meta+Shift+Up", () => key("Move Up"), { b: 1, c: 1 }, "row[a, column[c, b]] | e");
        await step("Meta+Shift+Down (D16 back)", () => key("Move Down"), { b: 1, c: 1 }, "row[a, column[b, c]] | e");
        await step("Meta+Shift+Right (out of the column)", () => key("Move Right"), { b: 1, c: 1 }, "row[a, row[b, c]] | e");
        await step("Meta+Shift+Right (D8 regroup)", () => key("Move Right"), { a: 1, b: 1, c: 1 }, "row[a, b, c] | e");
        await step("Meta+Shift+Left (D16 back)", () => key("Move Left"), { a: 1, b: 1, c: 1 }, "row[a, row[b, c]] | e");
        await step("Meta+Shift+Left", () => key("Move Left"), { b: 1, c: 1 }, "row[a, column[b, c]] | e");
        await step("Meta+F (float)", () => key("Toggle Float"), { b: 1, c: 1 }, "row[a, b] | e");
        await step("Meta+F (tile)", () => key("Toggle Float"), { b: 1, c: 1 }, "row[a, column[b, c]] | e");
    });

    it("stacks and monocle: one each for the windows shown, hidden or resized; a closed member's focus goes straight to the next", async () => {
        await activate("b");
        await step("Meta+S (stack)", () => key("Toggle Stack"), { b: 1 }, "row[a, column[column[_, b], c]] | e");
        // b: KWin's one for focus, and hidden.
        await step("open d (joins the stack)", () => open("d"), { b: [1, 2], d: [2, 3] }, "row[a, column[column[_, b+d], c]] | e");
        await step("Meta+/ (next tab)", () => key("Next"), { b: 1, d: 1 }, "row[a, column[column[_, b+d], c]] | e", (s) => active(s, "b"));
        await step("Meta+? (previous tab)", () => key("Previous"), { b: 1, d: 1 }, "row[a, column[column[_, b+d], c]] | e", (s) => active(s, "d"));
        // Not c, which KWin would focus first: b is hidden (Controller.refocusNow).
        await step("close d (the shown member)", () => close("d"), { b: 1 }, "row[a, column[column[_, b], c]] | e", (s) => active(s, "b"));
        await step("Meta+S (unstack)", () => key("Toggle Stack"), { b: 1 }, "row[a, column[b, c]] | e");
        await step("Meta+M (monocle on)", () => key("Toggle Monocle"), { a: 1, b: 1, c: 1 }, "a+b+c | e");
        await step("Meta+/ (next)", () => key("Next"), { b: 1, c: 1 }, "a+b+c | e", (s) => !active(s, "b"));
        const shown = windowByCaption(probe.latest(), "a")!.minimized ? "c" : "a";
        await step("open f (in monocle)", () => open("f"), { [shown]: [1, 2], f: [2, 3] }, "a+b+c+f | e");
        // The window shown next gets focus, and no other window in between.
        await step("close f (the shown window)", () => close("f"), { [shown]: 1 }, "a+b+c | e", (s) => active(s, shown));
        await step("Meta+M (monocle off)", () => key("Toggle Monocle"), { a: 1, b: 1, c: 1 }, "row[a, column[b, c]] | e");
    });

    it("other screens and desktops, Meta+Y and the selection: one each for the windows that move", async () => {
        await activate("c");
        await step("Meta+Ctrl+Alt+Right (c to the other screen)", () => key("Move to Screen Right"), { b: 1, c: 1, e: 1 }, "row[a, b] | row[c, e]");
        await step("Meta+Ctrl+Alt+Left (D16 back)", () => key("Move to Screen Left"), { b: 1, c: 1, e: 1 }, "row[a, column[b, c]] | e");
        const two = String(await probe.invoke("createDesktop", { name: "two" }));
        await activate("c");
        // The desktop switch that follows hides a, b and e: KWin's one each.
        await step("Move to Desktop Right (c)", () => key("Move to Desktop Right"), { a: 1, b: 1, c: 1, e: 1 }, "c | empty", (s) => s.currentDesktop === two);
        await step("Move to Desktop Left (D16 back)", () => key("Move to Desktop Left"), { a: 1, b: 1, c: 1, e: 1 }, "row[a, column[b, c]] | e", (s) => s.currentDesktop !== two);
        await probe.invoke("removeDesktop", { desktop: two });
        await activate("c");
        await step("Meta+Y (tiling off)", () => key("Toggle Tiling"), { a: 1, b: 1, c: 1 }, "empty | e");
        await step("Meta+Y (tiling on)", () => key("Toggle Tiling"), { a: 1, b: 1, c: 1 }, "row[a, column[b, c]] | e");
        await activate("c");
        await step("Meta+U (grow the selection)", () => key("Grow Selection"), {}, "row[a, column[b, c]] | e");
        await step("Meta+Shift+Left (the selection)", () => key("Move Left"), { a: 1, b: 1, c: 1 }, "row[column[b, c], a] | e");
        await step("Meta+Shift+Right (D16 back)", () => key("Move Right"), { a: 1, b: 1, c: 1 }, "row[a, column[b, c]] | e");
        await step("Meta+Shift+U (shrink)", () => key("Shrink Selection"), {}, "row[a, column[b, c]] | e");
    });

    it("settings: a new gap moves every tiled window once; the others move none", async () => {
        await step("gap 12", () => setting("gap", 12), { a: 1, b: 1, c: 1, e: 1 }, "row[a, column[b, c]] | e");
        await step("borderWidth 5", () => setting("borderWidth", 5), {});
        await step("highlight Both", () => setting("highlight", "Both"), {});
        await step("minimumWindowWidth 400", () => setting("minimumWindowWidth", 400), {});
        await step("joinActiveStack false", () => setting("joinActiveStack", false), {});
    });

    it("a drag and drop: KWin's own as the drag starts, one each for the windows the preview moves, then the dropped window's alone", async () => {
        const b = windowByCaption(probe.latest(), "b")!.frame;
        const a = windowByCaption(probe.latest(), "a")!.frame;
        const from = { x: Math.round(b.x + b.width / 2), y: b.y + 12 };
        const to = { x: a.x + 60, y: Math.round(a.y + a.height / 2) };
        /** KWin has seen the pointer at `to` in the move: motion that came before the move started doesn't count (drag-drop.itest.ts). */
        const there = (s: ProbeState) => s.moves.some((m) => m.ev === "step" && Math.abs(m.cursor.x - to.x) <= 1 && m.cursor.y === to.y);
        // b: KWin's one for focus, and one as it leaves its tile, at its tile's size, in the same turn as the move starts
        // (it never gets its size from before it was tiled, KWIN-NOTES.md 184). 500 ms after the pointer left b's slot (the
        // pointer still), its zone takes effect and the layout shows the drop (live reflow): a makes room for the
        // placeholder, b takes the placeholder's size, and c takes b's half of the column, with its focus configure or after it.
        await step("press and drag b", async () => {
            await probe.invoke("clearEvents");
            await input.move(from);
            await input.button("left", true);
            for (let i = 1; i <= 4; i++) await input.move({ x: Math.round(from.x + ((to.x - from.x) * i) / 4), y: Math.round(from.y + ((to.y - from.y) * i) / 4) });
            // A hand never stays still: a pixel each way until KWin has a step there.
            for (let i = 0; !there(probe.latest()) && i < 20; i++) {
                await input.move({ x: to.x + (i % 2 === 0 ? 1 : 0), y: to.y });
                await probe.waitFor(there, { timeoutMs: 500 }).catch(() => undefined);
            }
        }, { a: 1, b: 3, c: [1, 2] }, "row[row[_, a], c] | e", (s) => !windowByCaption(s, "b")!.tiled && there(s));
        // Before live reflow the drop moved a and c too (a: 1, b: 1, c: 1): now the layout is already there, and only b moves, into the placeholder.
        await step("drop b on a's left half", () => input.button("left", false), { b: 1 }, "row[row[b, a], c] | e");
    });

    it("hidden title bars: one each as they go or come back, and in the same configure as the tile that comes with it", async () => {
        const bare = (captions: string[], hidden: boolean) => (s: ProbeState) => captions.every((c) => windowByCaption(s, c)?.noBorder === hidden);
        const all = ["a", "b", "c", "e"];
        await step("hideTitleBars true", () => setting("hideTitleBars", true), { a: 1, b: 1, c: 1, e: 1 }, "row[row[b, a], c] | e", bare(all, true));
        await activate("c");
        await step("open f (splits c)", () => open("f"), { c: [1, 2], f: [2, 3] }, "row[row[b, a], column[c, f]] | e", bare(["f"], true));
        await step("Meta+F (float f)", () => key("Toggle Float"), { c: 1, f: 1 }, "row[row[b, a], c] | e", bare(["f"], false));
        await step("Meta+F (tile f)", () => key("Toggle Float"), { c: 1, f: 1 }, "row[row[b, a], column[c, f]] | e", bare(["f"], true));
        await step("Meta+Y (tiling off)", () => key("Toggle Tiling"), { a: 1, b: 1, c: 1, f: 1 }, "empty | e", bare(["a", "b", "c", "f"], false));
        await step("Meta+Y (tiling on)", () => key("Toggle Tiling"), { a: 1, b: 1, c: 1, f: 1 }, "row[row[b, a], column[c, f]] | e", bare(["a", "b", "c", "f"], true));
        await step("hideTitleBars false", () => setting("hideTitleBars", false), { a: 1, b: 1, c: 1, e: 1, f: 1 }, "row[row[b, a], column[c, f]] | e", bare([...all, "f"], false));
    });
});

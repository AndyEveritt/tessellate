// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Resizing a stack beside another screen, on the user's three screens (as
// plasma-screens.itest.ts lays them out: the wide DP-6, the laptop panel
// below it at scale 1.25, the portrait DP-5 right of it). A hidden member
// keeps its old size at its tile's new top-left when the tile's left or
// top edge moves (KWIN-NOTES.md 163), so KWin reports it on the screen
// next to the stack; it stays in its stack all the same, by keys, by the
// pointer and by a tile write as KWin's editor makes, with a slow member
// too, and with and without the animation effect. Every assertion is on
// what the probe reports. Each session's tests run in order.

import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
    contains, inputFor, KWinSession, openTestWindow, Probe, REPO_ROOT, windowByCaption,
    type InputClient, type OutputLayout, type ProbeState, type ProbeTile, type TestWindow,
} from "../harness/index.js";
import { installPackage, messagesFromPackage, STARTED, until } from "../harness/package.js";
import { describeWithKWin } from "../harness/require-kwin.js";

const LAYOUT: OutputLayout[] = [
    { x: 0, y: 0, width: 3440, height: 1440 },
    { x: 1392, y: 1440, width: 1638.4, height: 1024, scale: 1.25 },
    { x: 3440, y: 175, width: 1080, height: 1920 },
];
const [WIDE, LAPTOP, PORTRAIT] = ["Virtual-0", "Virtual-1", "Virtual-2"] as const;
const OUTPUTS = [WIDE, LAPTOP, PORTRAIT];
const MEMBERS = ["b", "c", "d"];

/** Output o's tile tree, a leaf's captions sorted (KWin's order changes as members are re-fitted); "empty" with no window. */
function treeOf(s: ProbeState, o: string): string {
    const name = new Map(s.windows.map((w) => [w.id, w.caption]));
    const show = (t: ProbeTile): string => {
        if (t.children.length === 0) return t.windows.map((id) => name.get(id) ?? id).sort().join("+") || "_";
        return `${t.dir === "v" ? "column" : "row"}[${t.children.map(show).join(", ")}]`;
    };
    const root = s.tiles[o];
    const leaves = (t: ProbeTile): number => t.windows.length + t.children.reduce((n, c) => n + leaves(c), 0);
    if (!root || leaves(root) === 0) return "empty";
    return root.children.length === 1 ? show(root.children[0]!) : show(root);
}

const trees = (s: ProbeState): string => OUTPUTS.map((o) => treeOf(s, o)).join(" | ");

for (const animated of [false, true]) describeWithKWin(`a stack resized beside another screen${animated ? ", animated" : ""}`, () => {
    let session: KWinSession;
    let probe: Probe;
    let input: InputClient;
    const clients = new Map<string, TestWindow>();
    /** The layout every state must show: set by each test. */
    let want = "";

    const key = (name: string) => session.invokeShortcut(`Tessellate ${name}`);
    /** Holds a key: `n` presses sent without waiting, as a key's auto-repeat sends them. */
    const hold = (name: string, n: number) => Promise.all(Array.from({ length: n }, () => key(name)));
    /**
     * Makes the stack as big as it goes towards a (a at its minimum) and
     * shows each member at that size. Twice: right after the opposite key,
     * the first presses undo that key's (PLAN.md D16).
     */
    const grow = async (dir: "Left" | "Up") => {
        const size = (s: ProbeState) => windowByCaption(s, "a")!.frame[dir === "Left" ? "width" : "height"];
        for (const most of [1700, 400]) {
            await hold(`Resize ${dir}`, 30);
            await probe.waitFor((s) => size(s) < most, { description: `a smaller than ${most} px` });
        }
        await cycle();
    };
    const tileOf = (s: ProbeState, caption: string): ProbeTile | null => {
        const w = windowByCaption(s, caption);
        return w?.tile ? w.tile.reduce<ProbeTile | null>((t, i) => t?.children[i] ?? null, s.tiles[WIDE] ?? null) : null;
    };
    /** Waits for the members KWin reports on `output`: the hidden ones, at their old size past their tile. */
    const reported = (captions: string[], output: string) => probe.waitFor((s) => captions.every((c) => windowByCaption(s, c)?.output === output), {
        description: `${captions.join(", ")} reported on ${output}`,
    });
    /** Every state since `mark` showed the layout: no member left its stack, not even for a moment. */
    const kept = async (mark: number) => {
        const left = await probe.waitFor((s) => trees(s) !== want, { since: mark, timeoutMs: 1 }).catch(() => null);
        expect(left && `${trees(left)} (state ${left.seq})`).toBeNull();
    };
    /** Shows each member in turn, ending on d: each fills the stack's tile on the wide screen, active, at the size it has now. */
    const cycle = async () => {
        for (const caption of ["b", "c", "d"]) {
            await probe.invoke("activate", { caption });
            await probe.waitFor((s) => {
                const w = windowByCaption(s, caption);
                const tile = tileOf(s, caption);
                return s.activeWindow === w?.id && !w.minimized && w.output === WIDE && !!tile && contains(tile.abs, w.frame, 0) && w.frame.width >= tile.abs.width - 16;
            }, { description: `${caption} shown, filling the stack's tile on ${WIDE}` });
        }
    };

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, `test-artifacts/.build/stack-resize${animated ? "-animated" : ""}-data`);
        rmSync(data, { recursive: true, force: true });
        const mainQml = await installPackage(data, { effect: animated });
        session = await KWinSession.start({
            name: `stack-resize${animated ? "-animated" : ""}`, layout: LAYOUT,
            // Installed packages are listed when KWin starts (KWIN-NOTES.md 61): the effect is found, and Tessellate loads it.
            ...(animated ? { animations: 1, extraEnv: { XDG_DATA_DIRS: `${data}:${process.env.XDG_DATA_DIRS ?? "/usr/local/share:/usr/share"}` } } : {}),
        });
        probe = await Probe.load(session);
        input = await inputFor(session);
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => session.lines.some((l) => l.endsWith(STARTED)));
        if (animated) await until(session, "the effect loaded", () => session.lines.some((l) => l.endsWith("Tessellate loaded its animation effect")));
        for (const title of ["a", ...MEMBERS]) {
            clients.set(title, await openTestWindow(session, { title, width: 400, height: 300 }, probe));
            await probe.waitFor((s) => windowByCaption(s, title)?.tile !== null && s.activeWindow === windowByCaption(s, title)?.id, { description: `${title} tiled and active` });
            if (title === "b") await key("Toggle Stack");
        }
        want = "row[a, column[_, b+c+d]] | empty | empty";
        await probe.waitFor((s) => trees(s) === want, { description: want });
    }, 120_000);

    afterAll(async () => {
        if (session) expect(messagesFromPackage(session)).toEqual([]);
        await session?.stop();
    });

    it("held Meta+Alt+Shift+Right narrows the stack to its minimum by the portrait screen: KWin reports the hidden members there, and they stay", async () => {
        await probe.invoke("activate", { caption: "d" });
        const mark = probe.mark();
        await hold("Resize Right", 30);
        // b and c keep their 1708 px from x 3084 on: centred on the portrait screen.
        await reported(["b", "c"], PORTRAIT);
        await probe.waitFor((s) => windowByCaption(s, "d")!.frame.width < 400, { description: "the stack at its minimum" });
        await cycle();
        await kept(mark);
        // Back: each member at the stack's full width again, for the next test.
        await grow("Left");
        await kept(mark);
    });

    it("dragging a's edge to the portrait screen's edge, and a tile write such as KWin's editor makes, keep every member", async () => {
        await probe.invoke("activate", { caption: "a" });
        const s = await probe.waitFor((x) => x.activeWindow === windowByCaption(x, "a")?.id && x.stackingOrder.at(-2) === windowByCaption(x, "a")?.id, { description: "a active and on top" });
        const f = windowByCaption(s, "a")!.frame;
        const from = { x: f.x + f.width, y: f.y + f.height / 2 };
        const id = windowByCaption(s, "a")!.id;
        // c is slow: stopped while the stack is resized, it acks only once it runs again.
        clients.get("c")!.process.kill("SIGSTOP");
        const mark = probe.mark();
        await input.move(from);
        await input.button("left", true);
        for (let i = 1; i <= 20; i++) await input.move({ x: from.x + ((3438 - from.x) * i) / 20, y: from.y });
        await input.button("left", false);
        await probe.waitFor((x) => x.moves.some((m) => m.id === id && m.ev === "finish"), { description: "a resized", since: mark });
        await reported(["b"], PORTRAIT);
        clients.get("c")!.process.kill("SIGCONT");
        await reported(["b", "c"], PORTRAIT);
        await cycle();
        await kept(mark);

        // Wide again (keys), then the a|stack split moved to 0.85 by a tile write.
        await grow("Left");
        const written = probe.mark();
        await probe.invoke("setGeometry", { output: WIDE, at: [0], rel: { x: 0, y: 0, width: 0.85, height: 1 } });
        await reported(["b", "c"], PORTRAIT);
        await probe.waitFor((x) => Math.abs(x.tiles[WIDE]!.children[0]!.rel.width - 0.85) < 0.01 && trees(x) === want, { description: "the split at 0.85, read back" });
        await cycle();
        await kept(written);
    });

    it("a stack below a, made shorter from its top edge, keeps the members KWin reports on the laptop's screen below", async () => {
        await probe.invoke("activate", { caption: "d" });
        await key("Toggle Orientation");
        want = "column[a, column[_, b+c+d]] | empty | empty";
        await probe.waitFor((s) => trees(s) === want, { description: want });
        await grow("Up");
        const mark = probe.mark();
        await hold("Resize Down", 30);
        // b and c keep their height from the stack's new top on: centred over the laptop's screen.
        await reported(["b", "c"], LAPTOP);
        await cycle();
        await kept(mark);
    });
});

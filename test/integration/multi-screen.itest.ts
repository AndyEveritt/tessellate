// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Focus and moves across screens on a real three-monitor layout: a wide
// screen (Virtual-0, 3440x1440), a laptop panel below it and offset right
// at scale 1.25 (Virtual-1, 2048x1280 logical), and a portrait screen right
// of the wide one and offset down (Virtual-2, 1080x1920). Every assertion is
// on what the probe reports: each output's tile tree, and that every window
// in a tree is on that output in KWin (no window left behind or kicked
// elsewhere). Slow clients are frozen (SIGSTOP) while keys are pressed, so
// KWin has the window on its old screen until they redraw. The tests share
// the session and run in order; screenshots go to test-artifacts/multi-screen/.

import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
    contains, inputFor, KWinSession, openTestWindow, Probe, REPO_ROOT, screenshot, windowByCaption,
    type OutputLayout, type ProbeState, type ProbeTile, type TestWindow, type TestWindowOptions,
} from "../harness/index.js";
import { installPackage, messagesFromPackage, STARTED, until } from "../harness/package.js";
import { describeWithKWin } from "../harness/require-kwin.js";

/** The user's monitors: DP-6, eDP-1 and DP-5. */
const LAYOUT: OutputLayout[] = [
    { x: 0, y: 0, width: 3440, height: 1440 },
    { x: 1392, y: 1440, width: 2048, height: 1280, scale: 1.25 },
    { x: 3440, y: 175, width: 1080, height: 1920 },
];
const [WIDE, LAPTOP, PORTRAIT] = ["Virtual-0", "Virtual-1", "Virtual-2"] as const;
const OUTPUTS = [WIDE, LAPTOP, PORTRAIT];

/** A probe tile tree in setup.testing.ts's notation. */
function treeOf(s: ProbeState, output: string): string {
    const captions = new Map(s.windows.map((w) => [w.id, w.caption]));
    const show = (t: ProbeTile): string => {
        if (t.children.length === 0) return t.windows.length > 0 ? t.windows.map((id) => captions.get(id) ?? id).join("+") : "_";
        return `${t.dir === "v" ? "column" : "row"}[${t.children.map(show).join(", ")}]`;
    };
    const root = s.tiles[output];
    if (!root || root.children.length === 0) return "empty";
    if (root.children.length === 1 && root.children[0]!.children.length === 0) return show(root.children[0]!);
    return show(root);
}

/** The three trees, wide | laptop | portrait. */
const trees = (s: ProbeState): string => OUTPUTS.map((o) => treeOf(s, o)).join(" | ");

/** Every window in an output's tree is on that output in KWin, and fills its tile. */
function consistent(s: ProbeState): boolean {
    return OUTPUTS.every((o) => {
        const ids: { id: string; tile: ProbeTile }[] = [];
        const walk = (t: ProbeTile): void => {
            t.windows.forEach((id) => ids.push({ id, tile: t }));
            t.children.forEach(walk);
        };
        if (s.tiles[o]) walk(s.tiles[o]);
        return ids.every(({ id, tile }) => {
            const w = s.windows.find((x) => x.id === id);
            return !!w && w.output === o && contains(tile.abs, w.frame, 1);
        });
    });
}

describeWithKWin("Tessellate across three screens of different sizes and scales", () => {
    let session: KWinSession;
    let probe: Probe;
    const clients = new Map<string, TestWindow>();

    /** Waits until the trees are `want` and every window is where its tree says. */
    const layout = (want: string) => probe.waitFor((s) => trees(s) === want && consistent(s), { description: want }).catch((err: Error) => {
        const s = probe.latest();
        const where = s.windows.filter((w) => w.caption.length === 1).map((w) => `${w.caption}@${w.output ?? "-"}`).join(" ");
        throw new Error(`${want}: have ${trees(s)}${consistent(s) ? "" : " (windows elsewhere in KWin)"}; ${where}\n${err.message.slice(0, 300)}`);
    });
    const active = (caption: string) => probe.waitFor((s) => windowByCaption(s, caption)?.id === s.activeWindow, { description: `${caption} active` });
    const activate = async (caption: string) => {
        await probe.invoke("activate", { caption });
        await active(caption);
    };
    const key = (name: string) => session.invokeShortcut(`Tessellate ${name}`);
    /** Opens a window on the active screen, then sends it to `output` as Plasma's Window to Screen does. */
    const open = async (title: string, output: string, opts: Partial<TestWindowOptions> = {}) => {
        clients.set(title, await openTestWindow(session, { title, width: 400, height: 300, ...opts }, probe));
        await probe.waitFor((s) => consistent(s) && windowByCaption(s, title)?.tile !== null, { description: `${title} tiled` });
        if (output !== WIDE) await probe.invoke("sendToScreen", { caption: title, screen: output });
        await probe.waitFor((s) => consistent(s) && windowByCaption(s, title)?.output === output, { description: `${title} on ${output}` });
    };
    /**
     * Presses keys while the windows' clients are stopped, as a slow app
     * (a browser) is busy: KWin can't move them until they redraw.
     */
    const frozen = async (captions: string[], keys: string[]) => {
        captions.forEach((c) => clients.get(c)!.process.kill("SIGSTOP"));
        try {
            for (const k of keys) {
                // Each in its own tick, as separate key presses are.
                const mark = probe.mark();
                await key(k);
                await probe.waitFor(() => true, { since: mark, timeoutMs: 2_000 }).catch(() => undefined);
            }
        } finally {
            captions.forEach((c) => clients.get(c)!.process.kill("SIGCONT"));
        }
    };

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, "test-artifacts/.build/multi-screen-data");
        rmSync(data, { recursive: true, force: true });
        const mainQml = await installPackage(data);
        session = await KWinSession.start({ name: "multi-screen", layout: LAYOUT });
        probe = await Probe.load(session);
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => session.lines.some((l) => l.endsWith(STARTED)));
    });

    afterAll(async () => {
        await session?.stop();
    });

    it("has the user's outputs: positions, logical sizes and scales from kwinoutputconfig.json", async () => {
        const s = await probe.dump();
        expect(s.screens.map((o) => [o.name, o.geometry, o.scale])).toEqual(LAYOUT.map((l, i) => [
            `Virtual-${i}`, { x: l.x, y: l.y, width: l.width, height: l.height }, l.scale ?? 1,
        ]));
        await open("a", WIDE);
        await open("b", WIDE);
        await open("c", LAPTOP);
        await open("d", PORTRAIT);
        await open("e", PORTRAIT);
        await layout("row[a, b] | c | column[d, e]");
        await screenshot(session, "1-start");
    });

    it("Meta+Ctrl+Alt+arrows move a window to each neighbouring screen, arriving on the side facing where it came from", async () => {
        await activate("b");
        await key("Move to Screen Right");
        await layout("a | c | row[b, column[d, e]]");
        // Left of the portrait screen is the laptop (KWin's rule: the next screen by centre among those sharing a band).
        await key("Move to Screen Left");
        await layout("a | row[c, b] | column[d, e]");
        await key("Move to Screen Up");
        await layout("column[a, b] | c | column[d, e]");
        // Down right after Up undoes it (D16): back beside c, not above it; then Right undoes the Left too.
        await key("Move to Screen Down");
        await layout("a | row[c, b] | column[d, e]");
        await key("Move to Screen Right");
        await layout("a | c | row[b, column[d, e]]");
        await active("b");
        // From the top of the portrait screen, beside the wide one: still the laptop, by screen, not by window.
        await activate("d");
        await key("Move to Screen Left");
        await layout("a | row[c, d] | row[b, e]");
        // Nothing below the portrait screen, nothing left of the laptop: nothing moves.
        await activate("e");
        await key("Move to Screen Down");
        await activate("c");
        await key("Move to Screen Left");
        await layout("a | row[c, d] | row[b, e]");
        await screenshot(session, "2-moved-to-screens");
    });

    it("keys pressed before a slow window has reached its new screen move it on from there", async () => {
        await activate("b");
        await frozen(["b"], ["Move to Screen Left", "Move to Screen Up"]);
        await layout("column[a, b] | row[c, d] | e");
        // Down, then over to the portrait screen and back: it arrives on the side facing where it came from.
        await frozen(["b"], ["Move to Screen Down", "Move to Screen Right", "Move to Screen Left"]);
        await layout("a | row[row[c, d], b] | e");
        await active("b");
    });

    it("a selection moves whole, again and again before its slow windows have redrawn, and stays selected", async () => {
        await activate("d");
        await key("Grow Selection");
        await probe.waitFor((s) => !!windowByCaption(s, "Tessellate selection"), { description: "a selection" });
        await frozen(["c", "d"], ["Move to Screen Up", "Move to Screen Right"]);
        await layout("a | b | row[row[c, d], e]");
        await probe.waitFor((s) => {
            const h = windowByCaption(s, "Tessellate selection");
            return !!h && h.output === PORTRAIT;
        }, { description: "the selection highlighted on the portrait screen" });
        await key("Shrink Selection");
        await screenshot(session, "3-selection-moved");
    });

    it("focus crosses screens past the edge of the tree, to the window last focused there", async () => {
        await activate("e");
        await activate("a");
        await key("Focus Right");
        await active("e");
        // Left right after Right goes back where it came from (D17); from e afresh, the tree walk.
        await key("Focus Left");
        await active("a");
        await activate("e");
        await key("Focus Left");
        await active("d");
        await key("Focus Left");
        await active("c");
        // Left of the portrait screen is the laptop, from the top of the portrait screen too.
        await key("Focus Left");
        await active("b");
        await key("Focus Up");
        await active("a");
        await key("Focus Down");
        await active("b");
        await key("Focus Right");
        await active("c");
    });

    it("focus onto a screen with no window goes to that screen, wherever the pointer is", async () => {
        await activate("a");
        await key("Move to Screen Down");
        await layout("empty | column[a, b] | row[row[c, d], e]");
        await activate("a");
        // The pointer moves onto the portrait screen, which becomes KWin's active screen (KWIN-NOTES.md 94).
        await (await inputFor(session)).move({ x: 4000, y: 1800 });
        expect((await probe.dump()).activeScreen).toBe(PORTRAIT);
        await key("Focus Up");
        // KWin reports no change of active screen: ask until it is the wide one.
        let s = await probe.dump();
        for (let i = 0; s.activeScreen !== WIDE && i < 50; i++) s = await probe.dump();
        expect(s.activeScreen).toBe(WIDE);
        // KWin's own Switch to Screen Above from the portrait screen would have gone round to it, focusing e there.
        expect(windowByCaption(s, "a")?.id).toBe(s.activeWindow);
    });

    it("Meta+Shift+arrows never leave the screen past the edge of the tree, also before a window moved there has redrawn", async () => {
        await activate("a");
        await key("Move Up");
        await layout("empty | column[a, b] | row[row[c, d], e]");
        // KWin still has a on the laptop's screen when Move Right comes: it must not fall back to Window to Next Screen.
        await frozen(["a"], ["Move to Screen Up", "Move Right"]);
        await layout("a | b | row[row[c, d], e]");
        await key("Move Left");
        await key("Move Right");
        await key("Move Up");
        await layout("a | b | row[row[c, d], e]");
        await active("a");
    });

    it("a slow window moved away and straight back stays back, though KWin then reports it where it went", async () => {
        await open("s", WIDE, { slow: 1000 });
        await layout("row[a, s] | b | row[row[c, d], e]");
        await activate("s");
        const busy = clients.get("s")!.busy();
        await key("Move to Screen Down");
        // It has the configure for the laptop's screen and hasn't drawn it: back up before it does.
        await busy;
        await key("Move to Screen Up");
        // KWin moves it to the laptop's screen once it draws that, and back once it draws the last one,
        // where it was: Up right after Down undoes it (D16).
        await layout("row[a, s] | b | row[row[c, d], e]");
        await clients.get("s")!.close();
        await layout("a | b | row[row[c, d], e]");
        expect(messagesFromPackage(session)).toEqual([]);
        expect(session.lines.filter((l) => l.includes("Tessellate:") && l.includes("failed"))).toEqual([]);
    });
});

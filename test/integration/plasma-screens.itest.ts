// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The keys across the user's three screens with plasmashell running, as on
// their desktop: each screen has plasmashell's desktop window, which KWin
// activates when focus goes to a screen with no window (Switch to Screen,
// KWIN-NOTES.md 94, 139). The wide screen (DP-6, 3440x1440), the laptop
// panel below it (eDP-1, a 2048x1280 mode at scale 1.25: 1638.4x1024
// logical) and the portrait screen right of the wide one (DP-5,
// 1080x1920). Every assertion is on what the probe reports. The tests share
// the session and run in order.

import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
    contains, KWinSession, openTestWindow, Probe, REPO_ROOT, windowByCaption,
    type OutputLayout, type ProbeState, type ProbeTile, type TestWindow,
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

/** The outputs of plasmashell's windows (a desktop on each screen, and its panel), sorted. */
const shell = (s: ProbeState): string[] => s.windows.filter((w) => w.resourceClass === "plasmashell").map((w) => w.output ?? "-").sort();

/** Output o's tile tree, each window by its caption's first word (a Konsole's "k1 — Konsole" is k1); "empty" with no window. */
function treeOf(s: ProbeState, o: string): string {
    const name = new Map(s.windows.map((w) => [w.id, w.caption.split(" ")[0] ?? w.id]));
    const show = (t: ProbeTile): string => {
        if (t.children.length === 0) return t.windows.map((id) => name.get(id) ?? id).join("+") || "_";
        return `${t.dir === "v" ? "column" : "row"}[${t.children.map(show).join(", ")}]`;
    };
    const root = s.tiles[o];
    const leaves = (t: ProbeTile): number => t.windows.length + t.children.reduce((n, c) => n + leaves(c), 0);
    if (!root || leaves(root) === 0) return "empty";
    return root.children.length === 1 ? show(root.children[0]!) : show(root);
}

/** The three trees, and every tiled window on its tree's output in KWin, filling its tile. */
function where(s: ProbeState): string {
    const ok = OUTPUTS.every((o) => {
        const walk = (t: ProbeTile): boolean => t.children.every(walk) && t.windows.every((id) => {
            const w = s.windows.find((x) => x.id === id);
            return !!w && w.output === o && contains(t.abs, w.frame, 1);
        });
        return !s.tiles[o] || walk(s.tiles[o]);
    });
    return OUTPUTS.map((o) => treeOf(s, o)).join(" | ") + (ok ? "" : " (windows elsewhere in KWin)");
}

describeWithKWin("the keys across three screens with plasmashell's desktops", () => {
    let session: KWinSession;
    let probe: Probe;
    let shellAtStart: string[] = [];
    const clients: TestWindow[] = [];

    const key = (name: string) => session.invokeShortcut(`Tessellate ${name}`);
    const active = (caption: string) => probe.waitFor((s) => windowByCaption(s, caption)?.id === s.activeWindow, { description: `${caption} active` });
    /** Focus is on a screen with no window: KWin's active screen, with that screen's desktop active. */
    const onEmpty = (output: string) => probe.waitFor((s) => {
        const w = s.windows.find((x) => x.id === s.activeWindow);
        return s.activeScreen === output && w?.resourceClass === "plasmashell" && w.output === output;
    }, { description: `focus on ${output}'s desktop` });
    /** Waits for the key to have run: a tick of the probe after it, then the state. */
    const press = async (name: string) => {
        const mark = probe.mark();
        await key(name);
        await probe.waitFor(() => true, { since: mark, timeoutMs: 2_000 }).catch(() => undefined);
    };

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, "test-artifacts/.build/plasma-screens-data");
        rmSync(data, { recursive: true, force: true });
        const mainQml = await installPackage(data);
        session = await KWinSession.start({ name: "plasma-screens", layout: LAYOUT });
        probe = await Probe.load(session);
        await session.startActivityManager();
        session.spawnClient("plasmashell", []);
        // A desktop window on every screen (and the panel on one).
        const s = await probe.waitFor((x) => OUTPUTS.every((o) => shell(x).includes(o)) && shell(x).length > OUTPUTS.length, { timeoutMs: 90_000, description: "plasmashell's desktops and panel" });
        shellAtStart = shell(s);
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => session.lines.some((l) => l.endsWith(STARTED)));
        clients.push(await openTestWindow(session, { title: "a", width: 400, height: 300 }, probe));
        await probe.waitFor((x) => windowByCaption(x, "a")?.tile !== null && windowByCaption(x, "a")?.output === WIDE, { description: "a tiled on the wide screen" });
        await active("a");
    }, 180_000);

    afterAll(async () => {
        await session?.stop();
    });

    it("Meta+arrows go on from a screen with no window, where KWin activated its desktop, to the screen that way", async () => {
        await key("Focus Right");
        await onEmpty(PORTRAIT);
        // Left right after Right goes back to the window it left (D17).
        await key("Focus Left");
        await active("a");
        await key("Focus Right");
        await onEmpty(PORTRAIT);
        // Any other key ends that (this one has nothing to act on): Left of the portrait screen is the laptop
        // (KWin's rule), empty too.
        await press("Grow Selection");
        await key("Focus Left");
        await onEmpty(LAPTOP);
        await key("Focus Up");
        await active("a");
        await key("Focus Down");
        await onEmpty(LAPTOP);
        await key("Focus Right");
        await onEmpty(PORTRAIT);
        // Nothing above or below the portrait screen: focus stays.
        await press("Focus Up");
        await press("Focus Down");
        await onEmpty(PORTRAIT);
        await key("Focus Left");
        await onEmpty(LAPTOP);
        await key("Focus Up");
        await active("a");
    });

    it("with a desktop active, the keys that move windows move nothing: no desktop goes to another screen", async () => {
        await key("Focus Right");
        await onEmpty(PORTRAIT);
        for (const name of ["Move to Screen Left", "Move to Screen Up", "Move Left", "Move to Desktop Right", "Toggle Float", "Grow Selection"]) await press(name);
        const s = await probe.dump();
        expect([shell(s), windowByCaption(s, "a")?.output, s.activeScreen]).toEqual([shellAtStart, WIDE, PORTRAIT]);
        await key("Focus Left");
        await onEmpty(LAPTOP);
        await key("Focus Up");
        await active("a");
        expect(messagesFromPackage(session)).toEqual([]);
    });

    it("a column of two Konsole windows (one client), selected, moves whole to each neighbouring screen and stays selected", async () => {
        // One konsole process: the second call opens its window in the first one's (KDBusService::Unique).
        for (const name of ["k1", "k2"]) {
            session.spawnClient("konsole", ["-p", `LocalTabTitleFormat=${name}`, "-p", `RemoteTabTitleFormat=${name}`]);
            await probe.waitFor((x) => x.windows.some((w) => w.caption.startsWith(`${name} `) && w.tile !== null), { timeoutMs: 30_000, description: `${name} tiled` });
        }
        const layout = (want: string) => probe.waitFor((x) => where(x) === want, { description: want }).catch((err: Error) => {
            throw new Error(`${want}: have ${where(probe.latest())}\n${err.message.slice(0, 300)}`);
        });
        await layout("row[a, row[k1, k2]] | empty | empty");
        const k2 = probe.latest().windows.find((w) => w.caption.startsWith("k2 "))!;
        await probe.invoke("activate", { caption: k2.caption });
        await active(k2.caption);
        await key("Toggle Orientation");
        await key("Grow Selection");
        await layout("row[a, column[k1, k2]] | empty | empty");
        for (const [dir, want] of [
            ["Down", "a | column[k1, k2] | empty"],
            ["Right", "a | empty | column[k1, k2]"],
            ["Left", "a | column[k1, k2] | empty"],
            // Left undid Right, and Up undoes Down: the opposite keys retrace a chain (Q11). Plasma's OSD (the
            // selection's message) is a layer-shell surface Tessellate ignores, so its coming and going ends no chain (rules.ts).
            ["Up", "row[a, column[k1, k2]] | empty | empty"],
            ["Right", "a | empty | column[k1, k2]"],
        ] as const) {
            await key(`Move to Screen ${dir}`);
            await layout(want);
        }
        await probe.waitFor((x) => windowByCaption(x, "Tessellate selection")?.output === PORTRAIT, { description: "still selected, on the portrait screen" });
        await active(k2.caption);
    });
});

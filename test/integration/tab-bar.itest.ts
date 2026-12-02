// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The stack tab bar (package/contents/ui/TabBar.qml, driven by the
// controller through src/ui) with Tessellate loaded in a real KWin: Meta+S
// stacks a window, new windows join the stack, and the bar is driven with
// real pointer input. Everything asserted is what KWin reports (the probe)
// or what a screen reader sees (AT-SPI, as spike S7 read it). The tests
// share the session and run in order; screenshots go to test-artifacts/tab-bar/.

import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
    inputFor, KWinSession, openTestWindow, Probe, REPO_ROOT, screenshot, SessionBus, sleep, windowByCaption,
    type GValue, type InputClient, type ProbeState, type ProbeTile, type Rect, type TestWindow,
} from "../harness/index.js";
import { installPackage, messagesFromPackage, STARTED, until } from "../harness/package.js";
import { describeWithKWin } from "../harness/require-kwin.js";

/** The bar's caption once KWin has it: what a screen reader reads (TabBar.qml finds its KWin window by a caption unique to it first). */
const BAR = "Tabs";
/** KWin::Layer: Normal (src/effect/globals.h). */
const NORMAL_LAYER = 2;
/** The driver's header tile, in logical px. */
const HEADER = 32;
/** The close button's centre from a tab's trailing end (TabStrip.qml: a small spacing, then half of a small icon plus 2 small spacings), Breeze's units. */
const CLOSE_FROM_END = 4 + (16 + 8) / 2;
/** AT-SPI state bit (ATSPI_STATE_SELECTED in atspi-constants.h). */
const SELECTED = 1 << 23;

interface A11yNode { role: string; name: string; states: number; children: A11yNode[] }

const barsOf = (s: ProbeState) => s.windows.filter((w) => w.caption === BAR);
const frameOf = (s: ProbeState, caption: string) => windowByCaption(s, caption)?.frame;
const idOf = (s: ProbeState, caption: string) => windowByCaption(s, caption)?.id;
const captionOf = (s: ProbeState, id: string | undefined) => s.windows.find((w) => w.id === id)?.caption;
/** Tessellate's highlights, kept above the focused window too (FocusFrame.qml). */
const HIGHLIGHTS = ["Tessellate focus frame", "Tessellate selection"];
/** The window stacked below `caption`, past Tessellate's highlights. */
function below(s: ProbeState, caption: string): string | undefined {
    const order = s.stackingOrder.map((id) => captionOf(s, id)).filter((c) => !c || !HIGHLIGHTS.includes(c));
    return order[order.indexOf(caption) - 1];
}

/** The stack tile holding `member`: a column whose first child (the header) has no windows and whose second (the body) has it. */
function stackTile(t: ProbeTile | null | undefined, member: string): ProbeTile | null {
    if (!t) return null;
    const [header, body] = t.children;
    if (t.children.length === 2 && t.dir === "v" && header!.windows.length === 0 && header!.children.length === 0 && body!.windows.includes(member)) return t;
    for (const c of t.children) {
        const found = stackTile(c, member);
        if (found) return found;
    }
    return null;
}

/**
 * Where the bar of the stack holding `caption` must be, from KWin's tiles: the header tile's window area
 * (less its padding: full at the output's edges, half between tiles, KWIN-NOTES.md 6) down to the body's.
 */
function expectedBar(s: ProbeState, caption: string, output = "Virtual-0"): Rect | null {
    const stack = stackTile(s.tiles[output], idOf(s, caption) ?? "");
    if (!stack) return null;
    const [header, body] = stack.children as [ProbeTile, ProbeTile];
    const { rel, abs, padding: pad } = header;
    const left = rel.x > 0 ? pad / 2 : pad;
    const right = rel.x + rel.width < 1 - 1e-9 ? pad / 2 : pad;
    const top = abs.y + (rel.y > 0 ? pad / 2 : pad);
    return { x: abs.x + left, y: top, width: abs.width - left - right, height: body.abs.y + body.padding / 2 - top };
}

describeWithKWin("the stack tab bar", () => {
    let session: KWinSession;
    let probe: Probe;
    let input: InputClient;
    const windows = new Map<string, TestWindow>();

    const open = async (title: string): Promise<void> => {
        windows.set(title, await openTestWindow(session, { title, width: 400, height: 300 }, probe));
        await probe.waitFor((s) => s.activeWindow === idOf(s, title), { description: `${title} active` });
    };
    const activate = async (caption: string) => {
        await probe.invoke("activate", { caption });
        await probe.waitFor((s) => s.activeWindow === idOf(s, caption), { description: `${caption} active` });
    };
    const active = (caption: string) => probe.waitFor((s) => s.activeWindow === idOf(s, caption), { description: `${caption} active` });

    /**
     * Waits until there is one bar, where the tiles say for the stack holding `shown`, right on `shown`'s
     * frame, on the current desktop, in the normal layer and stacked directly above `shown`.
     */
    const barOn = (shown: string, description = `the bar above ${shown}`) => probe.waitFor((s) => {
        const bars = barsOf(s);
        const want = expectedBar(s, shown);
        const frame = frameOf(s, shown);
        const bar = bars[0];
        return bars.length === 1 && !!bar && !!want && !!frame && JSON.stringify(bar.frame) === JSON.stringify(want)
            && bar.frame.x === frame.x && bar.frame.width === frame.width && bar.frame.y + bar.frame.height === frame.y
            && bar.desktops.join() === s.currentDesktop && bar.layer === NORMAL_LAYER && below(s, bar.caption) === shown;
    }, { description });
    /** The centre of tab i of n in the bar. */
    const tabAt = (s: ProbeState, i: number, n: number) => {
        const f = barsOf(s)[0]!.frame;
        return { x: Math.round(f.x + ((i + 0.5) * f.width) / n), y: Math.round(f.y + f.height / 2) };
    };

    /** The bar's tabs as a screen reader sees them: [name, selected] in order (spike S7, KWIN-NOTES.md 64). */
    async function a11yTabs(): Promise<[string, boolean][]> {
        const [address] = await session.bus.call("org.a11y.Bus", "/org/a11y/bus", "org.a11y.Bus.GetAddress");
        const bus = new SessionBus(String(address));
        const iface = "org.a11y.atspi.Accessible";
        const node = async (dest: string, p: string, depth = 0): Promise<A11yNode> => {
            const [role] = await bus.call(dest, p, `${iface}.GetRoleName`);
            const name = await bus.property(dest, p, iface, "Name");
            const [states] = await bus.call(dest, p, `${iface}.GetState`);
            const [kids] = await bus.call(dest, p, `${iface}.GetChildren`);
            const children = depth > 5 ? [] : await Promise.all((kids as GValue[][]).map(([d, q]) => node(String(d), String(q), depth + 1)));
            return { role: String(role), name: String(name), states: (states as number[])[0] ?? 0, children };
        };
        const find = (n: A11yNode, role: string): A11yNode | undefined => (n.role === role ? n : n.children.map((c) => find(c, role)).find((x) => !!x));
        for (const deadline = Date.now() + 10_000; Date.now() < deadline; await sleep(100)) {
            const desktop = await node("org.a11y.atspi.Registry", "/org/a11y/atspi/accessible/root");
            const kwin = desktop.children.find((app) => app.role === "application" && app.name === "kwin");
            const frame = kwin?.children.find((w) => w.role === "frame" && w.name === BAR);
            const list = frame && find(frame, "page tab list");
            if (list?.children.length) return list.children.filter((t) => t.role === "page tab").map((t) => [t.name, (t.states & SELECTED) !== 0]);
        }
        throw new Error("no tab bar on the accessibility bus");
    }

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, "test-artifacts/.build/tab-bar-data");
        rmSync(data, { recursive: true, force: true });
        const mainQml = await installPackage(data);
        session = await KWinSession.start({ name: "tab-bar", outputs: 1, width: 1280, height: 800, extraEnv: { QT_LINUX_ACCESSIBILITY_ALWAYS_ON: "1" } });
        probe = await Probe.load(session);
        input = await inputFor(session);
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => session.lines.some((l) => l.endsWith(STARTED)));
    });

    afterAll(async () => {
        for (const w of windows.values()) await w.close();
        await session?.stop();
    });

    it("Meta+S, then new windows join the stack: one bar on the header tile, on its desktop, in the normal layer right above the tab shown", async () => {
        await open("a");
        await open("b");
        await session.invokeShortcut("Tessellate Toggle Stack");
        await barOn("b", "a bar for the one-member stack");
        await open("c");
        await open("d");
        const s = await barOn("d", "the bar above d, the newest member");
        // The driver's header is the tab bar's height; the bar covers it less the gaps, so it meets the window.
        expect(stackTile(s.tiles["Virtual-0"], idOf(s, "d")!)!.children[0]!.abs.height).toBe(HEADER);
        expect(barsOf(s)[0]).toMatchObject({ managed: true, normal: true, dialog: false, tiled: false });
        expect(s.activeWindow).toBe(idOf(s, "d"));
        expect(await a11yTabs()).toEqual([["b", false], ["c", false], ["d", true]]);
        await screenshot(session, "1-stack-bar");
        expect(messagesFromPackage(session)).toEqual([]);
    });

    it("a click on a tab activates that member and the bar moves above it; a middle click closes it", async () => {
        await input.click(tabAt(probe.latest(), 0, 3));
        await active("b");
        await barOn("b");
        expect(await a11yTabs()).toEqual([["b", true], ["c", false], ["d", false]]);
        await input.click(tabAt(probe.latest(), 1, 3), "middle");
        await probe.waitFor((s) => !windowByCaption(s, "c"), { description: "c closed" });
        windows.delete("c");
        await barOn("b", "the bar with b and d");
        expect(await a11yTabs()).toEqual([["b", true], ["d", false]]);
        // The close button shows while the pointer is over a tab, at its trailing end.
        await open("e");
        const s = await barOn("e");
        const tab = tabAt(s, 2, 3);
        await input.move(tab);
        await screenshot(session, "1b-hover");
        const width = barsOf(s)[0]!.frame.width / 3;
        await input.click({ x: Math.round(tab.x + width / 2 - CLOSE_FROM_END), y: tab.y });
        await probe.waitFor((x) => !windowByCaption(x, "e"), { description: "e closed by its tab's close button" });
        windows.delete("e");
        expect((await a11yTabs()).map(([name]) => name)).toEqual(["b", "d"]);
    });

    it("the wheel over the bar cycles its tabs, also while another window has focus", async () => {
        await open("c2");
        await barOn("c2");
        await activate("a");
        await input.move(tabAt(probe.latest(), 0, 3));
        await input.scroll(1);
        await active("b");
        await barOn("b");
        await input.scroll(-1);
        await active("c2");
        await input.scroll(-1);
        await active("d");
        await barOn("d");
    });

    it("dragging a tab along the bar reorders the stack: the bar and the keys' tab order both follow", async () => {
        expect((await a11yTabs()).map(([name]) => name)).toEqual(["b", "d", "c2"]);
        const s = probe.latest();
        await input.drag(tabAt(s, 0, 3), tabAt(s, 2, 3));
        let tabs: string[] = [];
        for (const deadline = Date.now() + 10_000; Date.now() < deadline && tabs.join() !== "d,c2,b"; await sleep(100)) tabs = (await a11yTabs()).map(([name]) => name);
        expect(tabs).toEqual(["d", "c2", "b"]);
        // The tab shown is still d; the engine's order is the bar's: Meta+/ goes d, c2, b.
        await barOn("d");
        await session.invokeShortcut("Tessellate Next");
        await active("c2");
        await session.invokeShortcut("Tessellate Next");
        await active("b");
        await screenshot(session, "2-reordered");
    });

    it("follows the stack when it moves and when it is resized", async () => {
        // The whole stack selected (Meta+U), or Meta+Shift+arrows move the tab shown within it (rules doc §3 S).
        await session.invokeShortcut("Tessellate Grow Selection");
        await session.invokeShortcut("Tessellate Move Left");
        await probe.waitFor((s) => (frameOf(s, "b")?.x ?? 0) < (frameOf(s, "a")?.x ?? 0), { description: "the stack on the left" });
        await barOn("b", "the bar on the left");
        const width = barsOf(probe.latest())[0]!.frame.width;
        await session.invokeShortcut("Tessellate Resize Right");
        await probe.waitFor((s) => barsOf(s)[0]!.frame.width > width, { description: "a wider bar" });
        await barOn("b", "the bar on the wider stack");
        await activate("a");
        await activate("b");
    });

    it("is hidden in monocle and shown again after, right above the member again although KWin adds it on top", async () => {
        await session.invokeShortcut("Tessellate Toggle Monocle");
        await probe.waitFor((s) => barsOf(s).length === 0, { description: "no bar in monocle" });
        await session.invokeShortcut("Tessellate Toggle Monocle");
        await barOn("b", "the bar back");
    });

    it("is placed in logical pixels at scale 1 and 2, made again at the new scale, and follows the stack when the scale changes", async () => {
        const before = barsOf(probe.latest())[0]!.id;
        await screenshot(session, "3-scale1");
        const setScale = async (scale: number) => {
            const child = session.spawnClient("kscreen-doctor", [`output.Virtual-0.scale.${scale}`]);
            expect(await new Promise((resolve) => child.once("exit", resolve))).toBe(0);
            await probe.waitFor((s) => s.screens[0]!.scale === scale, { description: `scale ${scale}` });
        };
        try {
            await setScale(2);
            const s = await barOn("b", "the bar at scale 2");
            expect(s.screens[0]!.geometry).toMatchObject({ width: 640, height: 400 });
            expect(stackTile(s.tiles["Virtual-0"], idOf(s, "b")!)!.children[0]!.abs.height).toBe(HEADER);
            expect(barsOf(s)[0]!.id).not.toBe(before);
            await screenshot(session, "4-scale2");
        } finally {
            await setScale(1);
        }
        await barOn("b", "the bar back at scale 1");
        expect(messagesFromPackage(session)).toEqual([]);
    });
});

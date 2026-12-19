// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Tessellate's keyboard actions in a real KWin: the installed package with
// two outputs side by side, each action triggered by name over D-Bus
// (session.invokeShortcut, as any binding would) and the default-bound ones
// by emulated key presses. Every assertion is on what the probe reports.
// The tests share the session and run in order; screenshots go to
// test-artifacts/shortcuts/.

import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
    contains, globalShortcuts, inputFor, KWinSession, openTestWindow, Probe, readPng, recorderFor, REPO_ROOT, screenshot, tilesFilled, windowByCaption,
    type InputClient, type Modifier, type ProbeState, type ProbeTile, type Rect,
} from "../harness/index.js";
import { installPackage, messagesFromPackage, STARTED, until } from "../harness/package.js";
import { describeWithKWin, itWithOpenGL } from "../harness/require-kwin.js";
import { SHORTCUTS } from "../../src/controller/shortcuts.js";
import { KEY_PRESET_ACTIONS } from "../../src/controller/keypreset-dbus.js";

const SELECTION = "Tessellate selection";
/** Evdev KEY_SLASH: Meta+/ is Next; with Shift it arrives as Meta+? (KWIN-NOTES.md 37). */
const SLASH = 53;

/** A probe tile tree in setup.testing.ts's notation, as controller.itest.ts reads it. */
function treeOf(s: ProbeState, output: string): string {
    const captions = new Map(s.windows.map((w) => [w.id, w.caption]));
    const show = (t: ProbeTile): string => {
        if (t.children.length === 0) return t.windows.length > 0 ? t.windows.map((id) => captions.get(id) ?? id).sort().join("+") : "_";
        return `${t.dir === "v" ? "column" : "row"}[${t.children.map(show).join(", ")}]`;
    };
    const root = s.tiles[output];
    if (!root || root.children.length === 0) return "empty";
    if (root.children.length === 1 && root.children[0]!.children.length === 0) return show(root.children[0]!);
    return show(root);
}

/** A root's tiles without windows or pixels: the user's layout. */
function shapeOf(t: ProbeTile | null | undefined): unknown {
    const n = (x: number) => Math.round(x * 1e6) / 1e6;
    return t && { dir: t.dir, rel: [t.rel.x, t.rel.y, t.rel.width, t.rel.height].map(n), children: t.children.map(shapeOf) };
}

function union(a: Rect, b: Rect): Rect {
    const x = Math.min(a.x, b.x);
    const y = Math.min(a.y, b.y);
    return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
}

describeWithKWin("Tessellate's shortcuts in a real KWin", () => {
    let session: KWinSession;
    let probe: Probe;
    let input: InputClient;
    let userLayout: unknown;

    const open = async (title: string) => openTestWindow(session, { title, width: 400, height: 300 }, probe);
    const tree = (want: string, output = "Virtual-0") => probe.waitFor((s) => treeOf(s, output) === want, { description: `${output}: ${want}` });
    const active = (caption: string) => probe.waitFor((s) => windowByCaption(s, caption)?.id === s.activeWindow, { description: `${caption} active` });
    const activate = async (caption: string) => {
        await probe.invoke("activate", { caption });
        await active(caption);
    };
    /** Every window Tessellate tiled and shows on the current desktop fills its tile (less the padding): KWin has applied the layout. */
    const settled = (s: ProbeState) => tilesFilled(s);
    const press = (key: string | number, modifiers: Modifier[]) => input.keyPress(key, modifiers);

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, "test-artifacts/.build/shortcuts-data");
        rmSync(data, { recursive: true, force: true });
        const mainQml = await installPackage(data);
        session = await KWinSession.start({ name: "shortcuts", outputs: 2, width: 1600, height: 900 });
        probe = await Probe.load(session);
        userLayout = shapeOf((await probe.dump()).tiles["Virtual-0"]);
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => session.lines.some((l) => l.endsWith(STARTED)));
        input = await inputFor(session);
    });

    afterAll(async () => {
        await session?.stop();
    });

    it("registers every action with KGlobalAccel under KWin, with its text, binding only the conflict-free keys", async () => {
        const all = (await globalShortcuts(session.bus)).filter((s) => s.component === "kwin" && s.action.startsWith("Tessellate "));
        const preset = Object.values(KEY_PRESET_ACTIONS).map((a) => [a.name, a.text, []]);
        expect(all.map((s) => [s.action, s.actionName, s.keys]).sort()).toEqual([...SHORTCUTS.map((s) => [s.name, s.text, s.key ? [s.key] : []]), ...preset].sort());
        // A script's shortcut has no declared default (KWIN-NOTES.md 83).
        expect(all.every((s) => s.defaultKeys.length === 0)).toBe(true);
        // KWin's rollOverDesktops, which main.qml passes on, is readable there (KWIN-NOTES.md 85).
        const qml = "import QtQuick\nimport org.kde.kwin as KWinComponents\nQtObject { property var value: KWinComponents.Options.rollOverDesktops }";
        expect(await probe.invoke("evalQml", { qml })).toBe("false");
    });

    it("moves a window within its tree but never past its edge (D8); Meta+Ctrl+Alt+Right takes it to the other output, and focus follows the tree and crosses outputs", async () => {
        await open("a");
        await open("b");
        await tree("row[a, b]");
        await session.invokeShortcut("Tessellate Move Left");
        await tree("row[b, a]");
        await session.invokeShortcut("Tessellate Move Right");
        await tree("row[a, b]");
        // At the edge, nothing: shortcuts run in order, so had either moved b away, Left would not give row[b, a] here.
        await session.invokeShortcut("Tessellate Move Right");
        await session.invokeShortcut("Tessellate Move Right");
        await session.invokeShortcut("Tessellate Move Left");
        await tree("row[b, a]");
        expect(windowByCaption(probe.latest(), "b")?.output).toBe("Virtual-0");
        await session.invokeShortcut("Tessellate Move Right");
        await tree("row[a, b]");
        await press("Right", ["Meta", "Ctrl", "Alt"]);
        await tree("a");
        await tree("b", "Virtual-1");
        const s = await probe.waitFor((x) => windowByCaption(x, "b")?.output === "Virtual-1" && settled(x), { description: "b fills Virtual-1" });
        expect(windowByCaption(s, "b")?.frame.x).toBeGreaterThanOrEqual(1600);
        await active("b");
        await screenshot(session, "1-moved-to-other-output");
        await session.invokeShortcut("Tessellate Focus Left");
        await active("a");
        await session.invokeShortcut("Tessellate Focus Right");
        await active("b");
    });

    it("Meta+Ctrl+Alt+Left moves the window to the screen on the left, arriving on the side facing where it came from", async () => {
        await press("Left", ["Meta", "Ctrl", "Alt"]);
        await tree("row[a, b]");
        await tree("empty", "Virtual-1");
        await probe.waitFor((x) => windowByCaption(x, "b")?.output === "Virtual-0" && settled(x), { description: "b back on Virtual-0" });
    });

    it("moves the window to the desktop on the right and shows that desktop, then back", async () => {
        const one = probe.latest().currentDesktop!;
        const two = (await probe.invoke("createDesktop", { name: "Two" })) as string;
        await session.invokeShortcut("Tessellate Move to Desktop Right");
        let s = await probe.waitFor((x) => x.currentDesktop === two && treeOf(x, "Virtual-0") === "b", { description: "b alone on desktop Two, shown" });
        expect(windowByCaption(s, "b")?.desktops).toEqual([two]);
        await active("b");
        await session.invokeShortcut("Tessellate Move to Desktop Left");
        s = await probe.waitFor((x) => x.currentDesktop === one && treeOf(x, "Virtual-0") === "row[a, b]", { description: "b back on desktop one" });
        expect(windowByCaption(s, "b")?.desktops).toEqual([one]);
    });

    it("Meta+U grows the selection and highlights it; Meta+Shift+U shrinks it back and the highlight goes", async () => {
        await activate("b");
        await open("c");
        await tree("row[a, column[b, c]]");
        await probe.waitFor(settled, { description: "c tiled" });
        await press("U", ["Meta"]);
        const s = await probe.waitFor((x) => {
            const [h, b, c] = [SELECTION, "b", "c"].map((caption) => windowByCaption(x, caption));
            return !!h && !!b && !!c && contains(h.frame, union(b.frame, c.frame), 0) && h.frame.x > windowByCaption(x, "a")!.frame.x + 400;
        }, { description: "the selection highlight around b and c" });
        expect(windowByCaption(s, "Tessellate focus frame")).toBeUndefined();
        await screenshot(session, "2-selection");
        await press("U", ["Meta", "Shift"]);
        await probe.waitFor((x) => !windowByCaption(x, SELECTION) && !!windowByCaption(x, "Tessellate focus frame"), { description: "the highlight gone, the focus frame back" });
    });

    it("D9: a selection moved to another desktop or screen stays selected and highlighted there, and focus goes with it", async () => {
        const one = probe.latest().currentDesktop!;
        /** The highlight around exactly b and c, on desktop, and no focus frame. */
        const highlighted = (desktop: string) => (x: ProbeState) => {
            const [h, b, c] = [SELECTION, "b", "c"].map((caption) => windowByCaption(x, caption));
            return !!h && !!b && !!c && h.desktops.join() === desktop && contains(h.frame, union(b.frame, c.frame), 0)
                && contains(union(b.frame, c.frame), h.frame, 8) && !windowByCaption(x, "Tessellate focus frame");
        };
        // From b, which is not last in tree order, so KWin's activation on the desktop switch can't pick it by chance.
        await activate("b");
        await press("U", ["Meta"]);
        await probe.waitFor(highlighted(one), { description: "column[b, c] selected" });
        await session.invokeShortcut("Tessellate Move to Desktop Right");
        const two = (await probe.waitFor((x) => x.currentDesktop !== one && treeOf(x, "Virtual-0") === "column[b, c]", { description: "b and c on desktop Two" })).currentDesktop!;
        await active("b");
        await probe.waitFor((x) => settled(x) && highlighted(two)(x), { description: "the selection highlighted on desktop Two" });
        await screenshot(session, "2b-selection-on-desktop-two");
        await press("Right", ["Meta", "Ctrl", "Alt"]);
        await tree("column[b, c]", "Virtual-1");
        // Both there before moving back: an arrival KWin reports after the next move starts is taken for a new
        // window (the controller expects one arrival per window), which multi-screen fixes handle separately.
        const on = (output: string) => (x: ProbeState) => ["b", "c"].every((c) => windowByCaption(x, c)?.output === output);
        await probe.waitFor((x) => on("Virtual-1")(x) && settled(x) && highlighted(two)(x), { description: "the selection highlighted on Virtual-1" });
        await active("b");
        // Back the same way: still the whole selection each time.
        await press("Left", ["Meta", "Ctrl", "Alt"]);
        await tree("column[b, c]");
        await probe.waitFor((x) => on("Virtual-0")(x) && settled(x), { description: "b and c back on Virtual-0" });
        await session.invokeShortcut("Tessellate Move to Desktop Left");
        await probe.waitFor((x) => x.currentDesktop === one && treeOf(x, "Virtual-0") === "row[a, column[b, c]]", { description: "b and c back on desktop one" });
        await probe.waitFor((x) => settled(x) && highlighted(one)(x), { description: "the selection highlighted on desktop one" });
        await active("b");
        await press("U", ["Meta", "Shift"]);
        await probe.waitFor((x) => !windowByCaption(x, SELECTION), { description: "the selection ended" });
        await activate("c");
    });

    it("Meta+O rotates the focused window's group clockwise, Meta+Shift+O back; Meta+Alt+Shift+arrows resize its tile by 48 px", async () => {
        await press("O", ["Meta"]);
        await tree("row[a, row[c, b]]");
        await press("O", ["Meta", "Shift"]);
        await tree("row[a, column[b, c]]");
        await activate("a");
        const width = (x: ProbeState) => x.tiles["Virtual-0"]!.children[0]!.abs.width;
        const before = width(probe.latest());
        await press("Right", ["Meta", "Alt", "Shift"]);
        await probe.waitFor((x) => width(x) === before + 48, { description: "a 48 px wider" });
        await press("Left", ["Meta", "Alt", "Shift"]);
        await probe.waitFor((x) => width(x) === before && settled(x), { description: "a back" });
    });

    it("Meta+S stacks the focused window under a header tile and back; Meta+M puts every window in one tile, Meta+/ and Meta+? cycle", async () => {
        await activate("c");
        await press("S", ["Meta"]);
        // A stack of one: the header and body tiles.
        await tree("row[a, column[b, column[_, c]]]");
        await press("S", ["Meta"]);
        await tree("row[a, column[b, c]]");
        /** The focus frame 3 px (its default width) round caption, the window monocle shows: with two screens, it shows which has focus. */
        const framed = (caption: string) => probe.waitFor((x) => {
            const w = windowByCaption(x, caption);
            const f = windowByCaption(x, "Tessellate focus frame")?.frame;
            return !!w && !!f && w.id === x.activeWindow && w.frame.width > 1500
                && f.x === w.frame.x - 3 && f.y === w.frame.y - 3 && f.width === w.frame.width + 6 && f.height === w.frame.height + 6;
        }, { description: `the focus frame round ${caption}, filling Virtual-0` });
        await press("M", ["Meta"]);
        await tree("a+b+c");
        await framed("c");
        await screenshot(session, "3-monocle");
        await press(SLASH, ["Meta"]);
        await active("a");
        await framed("a");
        await press(SLASH, ["Meta", "Shift"]);
        await active("c");
        await framed("c");
        await press("M", ["Meta"]);
        await tree("row[a, column[b, c]]");
    });

    it("D11: from a selection at the edge of the layout Meta+arrows narrow it, never leaving the screen; D10: they leave a stack whole", async () => {
        const highlight = (x: ProbeState) => !!windowByCaption(x, SELECTION);
        const narrowed = (caption: string) => probe.waitFor((x) => windowByCaption(x, caption)?.id === x.activeWindow && !highlight(x) && !!windowByCaption(x, "Tessellate focus frame"), { description: `narrowed to ${caption}` });
        // row[a, column[b, c]], c focused: column[b, c] is at the right edge, and Virtual-1 is that way.
        await active("c");
        await press("U", ["Meta"]);
        await probe.waitFor(highlight, { description: "column[b, c] selected" });
        // c already has focus, so KWin reports no activation (KWIN-NOTES.md 89): the selection still ends.
        await session.invokeShortcut("Tessellate Focus Right");
        await narrowed("c");
        await activate("b");
        await press("U", ["Meta"]);
        await press("U", ["Meta"]);
        await probe.waitFor(highlight, { description: "everything selected" });
        await session.invokeShortcut("Tessellate Focus Left");
        await narrowed("a");
        // stack[b, c] with c the tab shown: Left leaves it for a (COSMIC would step to b), Right enters it at c.
        await activate("c");
        await press("U", ["Meta"]);
        await press("S", ["Meta"]);
        // The new stack is selected (D19), though KWin's focus went from c to b: it moves whole.
        await probe.waitFor((x) => /^row\[a, column\[_, (b\+c|c\+b)\]\]$/.test(treeOf(x, "Virtual-0") ?? "") && windowByCaption(x, "b")?.id === x.activeWindow && highlight(x), { description: "stack[b, c] selected, b shown" });
        await session.invokeShortcut("Tessellate Move Left");
        await probe.waitFor((x) => /^row\[column\[_, (b\+c|c\+b)\], a\]$/.test(treeOf(x, "Virtual-0") ?? "") && highlight(x), { description: "the whole stack on the left, still selected" });
        await session.invokeShortcut("Tessellate Move Right");
        await tree("row[a, column[_, b+c]]");
        await press(SLASH, ["Meta"]);
        await active("c");
        await session.invokeShortcut("Tessellate Focus Left");
        await active("a");
        await session.invokeShortcut("Tessellate Focus Right");
        await active("c");
        await screenshot(session, "3b-stack-left-whole");
        await press("S", ["Meta"]);
        await tree("row[a, column[b, c]]");
        await activate("a");
        await activate("c");
        await probe.waitFor((x) => !highlight(x) && settled(x), { description: "c focused, nothing selected" });
    });

    it("floats the focused window at its own size, and tiles it again", async () => {
        await session.invokeShortcut("Tessellate Toggle Float");
        let s = await tree("row[a, b]");
        s = await probe.waitFor((x) => windowByCaption(x, "c")?.tile === null && windowByCaption(x, "c")?.frame.width === 400, { description: "c floating at 400 px" });
        expect(windowByCaption(s, "c")?.frame.height).toBeGreaterThanOrEqual(300);
        // Tiled again as a new window is placed: it wraps a, the last focused tiled window.
        await session.invokeShortcut("Tessellate Toggle Float");
        await tree("row[column[a, c], b]");
        await probe.waitFor(settled, { description: "c tiled again" });
    });

    it("D12: Meta+Shift+arrows nudge a floating window 48 px within its screen; Meta+Alt+Shift+arrows resize it, held keys repeating", async () => {
        await activate("c");
        await session.invokeShortcut("Tessellate Toggle Float");
        let s = await probe.waitFor((x) => windowByCaption(x, "c")?.tile === null && windowByCaption(x, "c")?.frame.width === 400, { description: "c floating" });
        const start = windowByCaption(s, "c")!.frame;
        const frame = (want: Partial<Rect>, description: string) =>
            probe.waitFor((x) => {
                const f = windowByCaption(x, "c")?.frame;
                return !!f && Object.entries(want).every(([k, v]) => f[k as keyof Rect] === v);
            }, { description });
        await session.invokeShortcut("Tessellate Move Right");
        await session.invokeShortcut("Tessellate Move Down");
        await frame({ x: start.x + 48, y: start.y + 48 }, "c nudged right and down");
        for (let i = 0; i < 40; i++) await session.invokeShortcut("Tessellate Move Left");
        for (let i = 0; i < 40; i++) await session.invokeShortcut("Tessellate Move Up");
        s = await frame({ x: 0, y: 0 }, "c stopped at the top left corner of Virtual-0");
        expect([windowByCaption(s, "c")!.output, windowByCaption(s, "c")!.frame.width]).toEqual(["Virtual-0", 400]);
        // Resize: Right always grows. 25 steps of 48 px fill the 1200 px to the right edge (steps sent before the
        // client acks build on each other). Left always shrinks, from the right edge; Right grows it back.
        for (let i = 0; i < 25; i++) await session.invokeShortcut("Tessellate Resize Right");
        await frame({ x: 0, width: 1600 }, "c grown to the right edge");
        await press("Left", ["Meta", "Alt", "Shift"]);
        await frame({ x: 0, width: 1552 }, "c shrunk from the right");
        await press("Right", ["Meta", "Alt", "Shift"]);
        await frame({ x: 0, width: 1600 }, "c grown back");
        await screenshot(session, "4b-floating-resized");
        // Held: KWin repeats the key and KGlobalAccel the shortcut (KWIN-NOTES.md 91). The right edge comes in,
        // step by step, and stops at COSMIC's 360 px however long the key is held.
        await input.key("Meta", true);
        await input.key("Alt", true);
        await input.key("Shift", true);
        await input.key("Left", true);
        try {
            await frame({ x: 0, width: 360 }, "c shrunk to 360 px by the held key");
        } finally {
            for (const k of ["Left", "Shift", "Alt", "Meta"]) await input.key(k, false);
        }
        // Tiled again, wrapping a, the last focused tiled window, as before.
        await activate("a");
        await activate("c");
        await session.invokeShortcut("Tessellate Toggle Float");
        await tree("row[column[a, c], b]");
        await probe.waitFor(settled, { description: "c tiled again" });
    });

    it("Meta+Y gives the screen back to the user's layout with every window untiled, where keys fall back to Plasma's; again, it retiles", async () => {
        await activate("a");
        await press("Y", ["Meta"]);
        await probe.waitFor((x) => JSON.stringify(shapeOf(x.tiles["Virtual-0"])) === JSON.stringify(userLayout), { description: "the user's layout back" });
        await probe.waitFor((x) => ["a", "b", "c"].every((c) => windowByCaption(x, c)?.tile === null), { description: "every window untiled" });
        await screenshot(session, "4-tiling-off");
        // Focus: Plasma's Quick Tile Window to the Left.
        await session.invokeShortcut("Tessellate Focus Left");
        await probe.waitFor((x) => {
            const a = windowByCaption(x, "a")!;
            return a.tiled && a.frame.x < 50 && Math.abs(a.frame.width - 800) < 50;
        }, { description: "a quick-tiled to the left half" });
        // Move: Plasma's Window to Next Screen, where Tessellate tiles it.
        await session.invokeShortcut("Tessellate Move Right");
        await tree("a", "Virtual-1");
        await activate("b");
        await press("Y", ["Meta"]);
        await tree("row[c, b]");
        await probe.waitFor(settled, { description: "b and c tiled again" });
        expect(messagesFromPackage(session)).toEqual([]);
        expect(session.lines.filter((l) => l.includes("Tessellate:") && l.includes("failed"))).toEqual([]);
    });
});

describeWithKWin("the move indicator in a real KWin", () => {
    const DESTINATION = "Tessellate destination";
    /** Breeze's highlight colour (KWIN-NOTES.md 75) at 20% over the test windows' grey (#4d4d4d). */
    const TINT = "#4a606c";
    /**
     * The global animation speed: 20 times slower than normal, so the indicator lasts long enough to photograph
     * (8 s, then a 4 s fade). Under load spectacle takes seconds to capture the screen and more to exit, so a shot can
     * catch the fade-in and the next one land after the flash: at 5 times slower (2 s), beside 16 busy processes, 7
     * runs in 20 read the empty gap (#000000), as did every run whose shots were delayed 2.5 s (spectacle --delay).
     */
    const SLOW = 20;
    let session: KWinSession;
    let probe: Probe;

    const tree = (want: string) => probe.waitFor((s) => treeOf(s, "Virtual-0") === want && tilesFilled(s), { description: `${want}, every window in its tile` });
    const frame = (s: ProbeState, caption: string) => windowByCaption(s, caption)!.frame;
    const grow = (r: Rect, d: number): Rect => ({ x: r.x - d, y: r.y - d, width: r.width + 2 * d, height: r.height + 2 * d });

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, "test-artifacts/.build/move-indicator-data");
        rmSync(data, { recursive: true, force: true });
        const mainQml = await installPackage(data);
        session = await KWinSession.start({ name: "move-indicator", outputs: 1, width: 1600, height: 900, animations: SLOW });
        probe = await Probe.load(session);
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => session.lines.some((l) => l.endsWith(STARTED)));
    });

    afterAll(async () => {
        await session?.stop();
    });

    itWithOpenGL("flashes the group a window went into, the selection's tint with no band, for Kirigami's veryLongDuration, then fades out; at the root, the whole tiled area", async () => {
        // Grey, so the accent shows (the test window's default colour is close to Breeze's accent).
        for (const title of ["a", "b", "c"]) await openTestWindow(session, { title, width: 400, height: 300, color: "#4d4d4d" }, probe);
        await tree("row[a, column[b, c]]");
        await probe.invoke("activate", { caption: "a" });
        await probe.waitFor((s) => windowByCaption(s, "a")?.id === s.activeWindow, { description: "a active" });
        // KWin's opening animations over (about 5 s at SLOW): while they run, KWin draws the windows smaller and fainter,
        // their edges a pixel or two inside their frames and their outlines in the gap.
        await (await recorderFor(session)).settle({ x: 0, y: 0, width: 1600, height: 900 }, path.join(session.artifactsDir, "settle"), 2000);
        const units = "import QtQuick\nimport org.kde.kirigami as K\nQtObject { property var value: K.Units.veryLongDuration }";
        expect(await probe.invoke("evalQml", { qml: units })).toBe(String(400 * SLOW));

        let mark = probe.mark();
        const start = Date.now();
        await session.invokeShortcut("Tessellate Swap Right");
        let s = await tree("row[b, column[a, c]]");
        // Around the column a went into, a and c with the gap's half between them: the selection's 3 px margin outside their frames.
        const column = union(frame(s, "a"), frame(s, "c"));
        s = await probe.waitFor((x) => JSON.stringify(windowByCaption(x, DESTINATION)?.frame) === JSON.stringify(grow(column, 3)),
            { since: mark, description: "the indicator around the column" });
        expect(windowByCaption(s, DESTINATION)?.desktops).toEqual([s.currentDesktop]);
        // Above the column's windows (and under the focus frame, added before it).
        const order = s.stackingOrder.map((id) => s.windows.find((w) => w.id === id)?.caption);
        expect(order.indexOf(DESTINATION)).toBeGreaterThan(Math.max(order.indexOf("a"), order.indexOf("c")));
        // On screen once faded in (shortDuration): Breeze's accent at 20% over c, right to its edge, and no band: the gap stays dark.
        const y = Math.round(column.y + column.height * 0.75);
        const tinted = (p: string) => [1, 3, 5].every((i) => Math.abs(parseInt(p.slice(i, i + 2), 16) - parseInt(TINT.slice(i, i + 2), 16)) <= 2);
        // Again after a shot that caught the fade-in (the edge and inside not yet tinted), until it may be fading out (veryLongDuration after the swap).
        let look = { gap: "", edge: "", inside: "" };
        do {
            const png = readPng(await screenshot(session, "1-indicator-after-swap"));
            look = { gap: png.pixel(column.x - 2, y), edge: png.pixel(column.x + 1, y), inside: png.pixel(column.x + 100, y) };
        } while (!(tinted(look.edge) && tinted(look.inside)) && Date.now() < start + 400 * SLOW);
        expect([look.gap, tinted(look.edge), tinted(look.inside)]).toEqual(["#000000", true, true]);
        await probe.waitFor((x) => !windowByCaption(x, DESTINATION), { since: probe.mark(), timeoutMs: 30_000, description: "the indicator gone" });
        // veryLongDuration, then a fade over longDuration (at normal speed 400 and 200 ms).
        expect(Date.now() - start).toBeGreaterThanOrEqual(400 * SLOW);

        // The focus frame stays around a meanwhile: the indicator doesn't replace it.
        expect(windowByCaption(probe.latest()!, "Tessellate focus frame")).toBeTruthy();
        mark = probe.mark();
        await session.invokeShortcut("Tessellate Swap Left");
        s = await tree("row[a, column[b, c]]");
        await probe.waitFor((x) => JSON.stringify(windowByCaption(x, DESTINATION)?.frame) === JSON.stringify(grow({ x: 8, y: 8, width: 1584, height: 884 }, 3)),
            { since: mark, description: "the indicator around the whole tiled area" });
        expect(messagesFromPackage(session)).toEqual([]);
    }, 60_000); // veryLongDuration and longDuration at SLOW: 12 s.
});

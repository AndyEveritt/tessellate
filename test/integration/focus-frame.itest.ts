// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The focus frame and the selection highlight (package/contents/ui/
// FocusFrame.qml), shown by the probe as the controller will show them
// through src/ui: the probe instantiates the package's own component (a
// `qml` overlay) and calls its show() and hide(). Everything asserted is
// what KWin reports about the frame's internal window.

import path from "node:path";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import {
    contains, inputFor, KWinSession, OVERLAY_PREFIX, openTestWindow, Probe, readPng, rendersWithOpenGL, REPO_ROOT, screenshot, windowByCaption,
    type InputClient, type ProbeState, type Rect, type TestWindow,
} from "../harness/index.js";
import { describeWithKWin, itWithOpenGL } from "../harness/require-kwin.js";

const FRAME_QML = path.join(REPO_ROOT, "package/contents/ui/FocusFrame.qml");
const FOCUS = `${OVERLAY_PREFIX}focus`;
const SELECTION = `${OVERLAY_PREFIX}selection`;
/** FocusFrame's default border width, and PLAN.md's default gap. */
const BORDER = 3;
const PADDING = 8;
/** KWin::Layer: Normal (src/effect/globals.h). */
const NORMAL_LAYER = 2;
/** The test windows' colour. */
const GREY = "#4d4d4d";
const KIRIGAMI_HIGHLIGHT = "import QtQuick\nimport org.kde.kirigami as K\nQtObject { property var value: K.Theme.highlightColor }";

const grow = (r: Rect, d: number): Rect => ({ x: r.x - d, y: r.y - d, width: r.width + 2 * d, height: r.height + 2 * d });
const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const rootOf = (s: ProbeState) => s.tiles[s.activeScreen!]!;
const frameOf = (s: ProbeState, caption: string) => windowByCaption(s, caption)?.frame;
const idOf = (s: ProbeState, caption: string) => windowByCaption(s, caption)?.id;
/** Captions of the windows stacked right above and below `caption`. */
function neighbours(s: ProbeState, caption: string): { below?: string; above?: string } {
    const order = s.stackingOrder.map((id) => s.windows.find((w) => w.id === id)?.caption);
    const i = order.indexOf(caption);
    return { below: order[i - 1], above: order[i + 1] };
}

/** One session per describe, padding 8; windows and frames are cleared before each test. */
function useSession(name: string, scale = 1) {
    const ctx = {} as { session: KWinSession; probe: Probe; input: InputClient; windows: TestWindow[] };

    beforeAll(async () => {
        ctx.session = await KWinSession.start({ name, outputs: 1, width: 1280, height: 800, scale });
        ctx.probe = await Probe.load(ctx.session);
        ctx.input = await inputFor(ctx.session);
        ctx.windows = [];
    });

    beforeEach(async () => {
        const { probe } = ctx;
        for (const w of ctx.windows.splice(0)) await w.close();
        for (const id of Object.keys(probe.latest().overlays)) await probe.invoke("destroyOverlay", { id });
        await probe.invoke("reset");
        await probe.invoke("setPadding", { padding: PADDING });
        await probe.waitFor((s) => rootOf(s).children.length === 0 && Object.keys(s.overlays).length === 0
            && !s.windows.some((w) => w.caption.startsWith(OVERLAY_PREFIX)), { description: "clean slate" });
    });

    afterAll(async () => {
        await ctx.session?.stop();
    });

    /** Opens `title` and tiles it in the root's child `at`, made by splitting the root in columns once. */
    async function tiled(title: string, at: number): Promise<Rect> {
        const { session, probe } = ctx;
        if (rootOf(probe.latest()).children.length === 0) await probe.invoke("split", { dir: "h" });
        ctx.windows.push(await openTestWindow(session, { title, width: 300, height: 200, color: GREY }, probe));
        await probe.invoke("manage", { at: [at], caption: title });
        const s = await probe.waitFor((st) => {
            const tile = rootOf(st).children[at]!;
            const f = frameOf(st, title)!;
            return windowByCaption(st, title)!.tiled && tile.padding === PADDING && f.x === tile.abs.x + (at === 0 ? PADDING : PADDING / 2)
                && f.width === tile.abs.width - 1.5 * PADDING;
        }, { description: `${title} tiled` });
        return frameOf(s, title)!;
    }

    /** Creates the frame `id` from FocusFrame.qml. */
    const create = (id: string, selection = false) => ctx.probe.invoke("createOverlay", { id, qml: FRAME_QML, props: { selection } });

    /** Waits until KWin has frame `id` at `rect` on `desktops`, directly above `caption` if given. */
    const shownAt = (id: string, rect: Rect, desktops: string[], caption?: string) => ctx.probe.waitFor((s) => {
        const w = windowByCaption(s, OVERLAY_PREFIX + id);
        return !!w && JSON.stringify(w.frame) === JSON.stringify(rect) && w.desktops.join() === desktops.join()
            && (!caption || neighbours(s, w.caption).below === caption);
    }, { description: `frame ${id} at ${JSON.stringify(rect)} on [${desktops.join()}]${caption ? ` above ${caption}` : ""}` });

    /**
     * The colours of a screenshot's pixel row through the middle of `r`, from `before` device pixels left of
     * its left edge for `n` pixels: what the frame drew there.
     */
    async function across(name: string, r: Rect, before: number, n: number, scale = 1): Promise<string[]> {
        const png = readPng(await screenshot(ctx.session, name));
        const y = Math.round((r.y + r.height / 2) * scale);
        return Array.from({ length: n }, (_, i) => png.pixel(r.x * scale - before + i, y));
    }

    return { ctx, tiled, create, shownAt, across };
}

describeWithKWin("the focus frame and the selection highlight", () => {
    const { ctx, tiled, create, shownAt, across } = useSession("focus-frame");

    async function activate(caption: string): Promise<void> {
        await ctx.probe.invoke("activate", { caption });
        await ctx.probe.waitFor((s) => s.activeWindow === idOf(s, caption), { description: `${caption} active` });
    }

    it("is an internal window in the gap around the focused window, in the normal layer directly above it, on its desktop", async () => {
        const { probe } = ctx;
        const a = await tiled("ff-a", 0);
        const b = await tiled("ff-b", 1);
        await activate("ff-a");
        const desktop = probe.latest().currentDesktop!;
        await create("focus");
        await probe.invoke("showFrame", { id: "focus", rect: a, desktops: [desktop], above: ["ff-a"] });
        const s = await shownAt("focus", grow(a, BORDER), [desktop], "ff-a");

        // Inside the window's tile, so only in the gap: it covers neither window's frame beyond its own.
        expect(contains(rootOf(s).children[0]!.abs, frameOf(s, FOCUS)!, 0)).toBe(true);
        expect(overlaps(frameOf(s, FOCUS)!, b)).toBe(false);
        // Never activated, never wanting input, outside the task switcher (KWIN-NOTES 39), in the normal layer (40).
        expect(windowByCaption(s, FOCUS)).toMatchObject({ managed: true, normal: true, dialog: false });
        expect(s.overlays.focus).toMatchObject({
            active: false, dpr: 1,
            // A popup window (Qt.ToolTip), which Dim Inactive leaves alone (KWIN-NOTES 128).
            kwin: { layer: NORMAL_LAYER, outline: true, popup: true, special: false, wantsInput: false, skipSwitcher: true, onAllDesktops: false },
        });
        expect(s.activeWindow).toBe(idOf(s, "ff-a"));
        // On screen: the gap, a 3 px band in Kirigami's highlight colour, then the window, untouched (with a screenshot to read).
        if (!rendersWithOpenGL()) return;
        const accent = String(await probe.invoke("evalQml", { qml: KIRIGAMI_HIGHLIGHT }));
        expect(await across("focus", a, BORDER + 1, BORDER + 2)).toEqual(["#000000", accent, accent, accent, GREY]);
    });

    it("stays directly above its window: a window raised over it covers the frame too, and it follows focus", async () => {
        const { probe, session } = ctx;
        const a = await tiled("ff-a", 0);
        const b = await tiled("ff-b", 1);
        await activate("ff-a");
        const desktop = probe.latest().currentDesktop!;
        await create("focus");
        await probe.invoke("showFrame", { id: "focus", rect: a, desktops: [desktop], above: ["ff-a"] });
        await shownAt("focus", grow(a, BORDER), [desktop], "ff-a");

        // A floating window over the frame's right edge (green: the frame is in the accent colour).
        ctx.windows.push(await openTestWindow(session, { title: "ff-floating", width: 400, height: 300, color: "#27ae60" }, probe));
        const over = { x: a.x + a.width - 200, y: a.y + 100, width: 400, height: 300 };
        await probe.invoke("setFrame", { caption: "ff-floating", rect: over });
        await probe.waitFor((s) => neighbours(s, FOCUS).above === "ff-floating" && frameOf(s, "ff-floating")!.x === over.x, { description: "floating over the frame" });
        await screenshot(session, "focus-under-floating");
        await activate("ff-a");
        await probe.waitFor((s) => neighbours(s, FOCUS).below === "ff-a" && neighbours(s, "ff-a").below === "ff-floating", { description: "frame over ff-a over floating" });

        // Focus moves to ff-b: the controller activates it (which raises it), then shows the frame there.
        await activate("ff-b");
        await probe.invoke("showFrame", { id: "focus", rect: b, desktops: [desktop], above: ["ff-b"] });
        await shownAt("focus", grow(b, BORDER), [desktop], "ff-b");
        // No longer constrained above ff-a: raising it leaves the frame below.
        await activate("ff-a");
        await probe.waitFor((s) => neighbours(s, FOCUS).below === "ff-b" && neighbours(s, FOCUS).above === "ff-a", { description: "ff-a over the frame" });
    });

    it("shown again, goes back down onto its window, under a floating window raised over that window (KWIN-NOTES.md 112)", async () => {
        const { probe, session } = ctx;
        const a = await tiled("ff-a", 0);
        await tiled("ff-b", 1);
        await activate("ff-a");
        const desktop = probe.latest().currentDesktop!;
        await create("focus");
        await probe.invoke("showFrame", { id: "focus", rect: a, desktops: [desktop], above: ["ff-a"] });
        await shownAt("focus", grow(a, BORDER), [desktop], "ff-a");
        ctx.windows.push(await openTestWindow(session, { title: "ff-floating", width: 400, height: 300, color: "#27ae60" }, probe));
        const over = { x: a.x + a.width - 200, y: a.y + 100, width: 400, height: 300 };
        await probe.invoke("setFrame", { caption: "ff-floating", rect: over });
        // ff-a has focus again, and ff-floating is raised over it without being activated: the frame stays between them.
        await activate("ff-a");
        await probe.invoke("raise", { caption: "ff-floating" });
        await probe.waitFor((s) => neighbours(s, FOCUS).below === "ff-a" && neighbours(s, FOCUS).above === "ff-floating", { description: "ff-a, frame, floating" });

        // Hidden and shown again (as monocle, a selection or a focus change do): KWin adds it on top, and it goes back down.
        await probe.invoke("hideFrame", { id: "focus" });
        await probe.waitFor((s) => !windowByCaption(s, FOCUS), { description: "frame hidden" });
        await probe.invoke("showFrame", { id: "focus", rect: a, desktops: [desktop], above: ["ff-a"] });
        await shownAt("focus", grow(a, BORDER), [desktop], "ff-a");
        await probe.waitFor((s) => neighbours(s, FOCUS).above === "ff-floating", { description: "the floating window over the frame again" });
        await screenshot(session, "focus-shown-again-under-floating");
    });

    it("lets clicks through to the window under it", async () => {
        const { probe, input } = ctx;
        const a = await tiled("ff-a", 0);
        await tiled("ff-b", 1);
        // Inset, so the border lies over ff-a's content; ff-b is active.
        const inset = { x: a.x + 40, y: a.y + 40, width: a.width - 80, height: a.height - 80 };
        await create("focus");
        await probe.invoke("showFrame", { id: "focus", rect: inset, above: ["ff-a"] });
        await shownAt("focus", grow(inset, BORDER), []);
        expect(probe.latest().activeWindow).toBe(idOf(probe.latest(), "ff-b"));
        await input.click({ x: inset.x - 2, y: inset.y + inset.height / 2 });
        await probe.waitFor((s) => s.activeWindow === idOf(s, "ff-a"), { description: "the click on the border reached ff-a" });
    });

    it("goes on the given desktops, and a new KWin window gets them and its constraint again each time it is shown", async () => {
        const { probe } = ctx;
        const a = await tiled("ff-a", 0);
        await activate("ff-a");
        const first = probe.latest().currentDesktop!;
        const second = String(await probe.invoke("createDesktop", { name: "ff-second" }));
        try {
            await create("focus");
            await probe.invoke("showFrame", { id: "focus", rect: a, desktops: [first], above: ["ff-a"] });
            let s = await shownAt("focus", grow(a, BORDER), [first], "ff-a");
            const id = idOf(s, FOCUS);
            await probe.invoke("showFrame", { id: "focus", rect: a, desktops: [], above: ["ff-a"] });
            await shownAt("focus", grow(a, BORDER), []);
            await probe.invoke("showFrame", { id: "focus", rect: a, desktops: [second], above: ["ff-a"] });
            s = await shownAt("focus", grow(a, BORDER), [second]);
            expect(idOf(s, FOCUS)).toBe(id);

            // Hidden, KWin removes its window (after the fade); shown again, it is a new one.
            await probe.invoke("hideFrame", { id: "focus" });
            await probe.waitFor((st) => !windowByCaption(st, FOCUS), { description: "frame hidden" });
            await probe.invoke("showFrame", { id: "focus", rect: a, desktops: [first], above: ["ff-a"] });
            s = await shownAt("focus", grow(a, BORDER), [first], "ff-a");
            expect(idOf(s, FOCUS)).not.toBe(id);
        } finally {
            await probe.invoke("removeDesktop", { desktop: second });
        }
    });

    it("is not in the task switcher: Alt+Tab cycles through the two windows only", async () => {
        const { probe, input, session } = ctx;
        const a = await tiled("ff-a", 0);
        await tiled("ff-b", 1);
        await activate("ff-a");
        await create("focus");
        await probe.invoke("showFrame", { id: "focus", rect: a, above: ["ff-a"] });
        await shownAt("focus", grow(a, BORDER), [], "ff-a");
        await probe.invoke("clearEvents");
        try {
            await input.key("Alt", true);
            await input.keyPress("Tab");
            // The switcher's window (an internal window with no caption) is up.
            await probe.waitFor((s) => s.hiding.some((e) => e.sig === "windowAdded" && e.caption === ""), { description: "the switcher" });
            await screenshot(session, "alt-tab");
            await input.keyPress("Tab");
            await input.keyPress("Tab");
        } finally {
            await input.key("Alt", false);
        }
        // Three steps from ff-a: ff-b in a list of two; ff-a again if the frame were the third entry.
        await probe.waitFor((s) => s.activeWindow === idOf(s, "ff-b"), { description: "ff-b selected" });
    });

    itWithOpenGL("selection: a thicker border and a translucent fill around the selection, above every selected window", async () => {
        const { probe } = ctx;
        const a = await tiled("ff-a", 0);
        const b = await tiled("ff-b", 1);
        const both = { x: a.x, y: a.y, width: b.x + b.width - a.x, height: a.height };
        await create("selection", true);
        await probe.invoke("showFrame", { id: "selection", rect: both, above: ["ff-a", "ff-b"] });
        const s = await shownAt("selection", grow(both, BORDER), []);
        const order = s.stackingOrder.map((id) => s.windows.find((w) => w.id === id)?.caption);
        expect(order.indexOf(SELECTION)).toBeGreaterThan(Math.max(order.indexOf("ff-a"), order.indexOf("ff-b")));
        expect(s.overlays.selection!.kwin).toMatchObject({ layer: NORMAL_LAYER, wantsInput: false });
        // A band twice as thick, half of it over the windows' edge, then the windows tinted (the frame is transparent there).
        const accent = String(await probe.invoke("evalQml", { qml: KIRIGAMI_HIGHLIGHT }));
        const row = await across("selection", both, BORDER + 1, 2 * BORDER + 2);
        expect(row.slice(0, -1)).toEqual(["#000000", ...Array<string>(2 * BORDER).fill(accent)]);
        expect([GREY, accent]).not.toContain(row.at(-1));
    });

    it("flash (the move indicator): the selection's look for a moment, then gone by itself; flashed again meanwhile, it moves there", async () => {
        const { probe } = ctx;
        const a = await tiled("ff-a", 0);
        const b = await tiled("ff-b", 1);
        await create("dest", true);
        // Animations off here: Kirigami's durations are the least it gives (KWIN-NOTES.md 134), so it shows for 400 ms and goes at once.
        const units = "import QtQuick\nimport org.kde.kirigami as K\nQtObject { property var value: [K.Units.shortDuration, K.Units.longDuration, K.Units.veryLongDuration].join() }";
        expect(await probe.invoke("evalQml", { qml: units })).toBe("0,1,2");
        const mark = probe.mark();
        const start = Date.now();
        await probe.invoke("flashFrame", { id: "dest", rect: a, above: ["ff-a"] });
        await probe.invoke("flashFrame", { id: "dest", rect: b, above: ["ff-b"] });
        const s = await probe.waitFor((x) => JSON.stringify(frameOf(x, `${OVERLAY_PREFIX}dest`)) === JSON.stringify(grow(b, BORDER)),
            { since: mark, description: "the indicator around ff-b" });
        expect(s.overlays.dest!.kwin).toMatchObject({ layer: NORMAL_LAYER, wantsInput: false, popup: true, skipSwitcher: true });
        expect(neighbours(s, `${OVERLAY_PREFIX}dest`).below).toBe("ff-b");
        await probe.waitFor((x) => !windowByCaption(x, `${OVERLAY_PREFIX}dest`), { since: probe.mark(), description: "the indicator gone by itself" });
        expect(Date.now() - start).toBeGreaterThanOrEqual(400);
    });

    it("is recreated after an output scale change, at the new scale", async () => {
        const { probe, session } = ctx;
        let a = await tiled("ff-a", 0);
        await create("focus");
        await probe.invoke("showFrame", { id: "focus", rect: a, above: ["ff-a"] });
        let s = await shownAt("focus", grow(a, BORDER), []);
        const id = idOf(s, FOCUS);
        const setScale = async (scale: number) => {
            const child = session.spawnClient("kscreen-doctor", [`output.Virtual-0.scale.${scale}`]);
            expect(await new Promise((resolve) => child.once("exit", resolve))).toBe(0);
            return probe.waitFor((st) => st.screens[0]!.scale === scale && frameOf(st, "ff-a")!.width === 1280 / scale / 2 - 1.5 * PADDING,
                { description: `scale ${scale}` });
        };
        try {
            s = await setScale(2);
            a = frameOf(s, "ff-a")!;
            await probe.invoke("showFrame", { id: "focus", rect: a, above: ["ff-a"] });
            s = await shownAt("focus", grow(a, BORDER), [], "ff-a");
            expect(idOf(s, FOCUS)).not.toBe(id);
            expect(s.overlays.focus!.dpr).toBe(2);
        } finally {
            await setScale(1);
        }
    });
});

for (const scale of [1, 2]) {
    describeWithKWin(`the focus frame at scale ${scale}`, () => {
        const { ctx, tiled, create, shownAt, across } = useSession(`focus-frame-scale${scale}`, scale);

        itWithOpenGL("is placed in logical pixels around the window, inside its tile, and renders at the output scale", async () => {
            const { probe } = ctx;
            const a = await tiled(`ff-scale${scale}`, 0);
            await tiled(`ff-scale${scale}-b`, 1);
            await probe.invoke("activate", { caption: `ff-scale${scale}` });
            await create("focus");
            await probe.invoke("showFrame", { id: "focus", rect: a, above: [`ff-scale${scale}`] });
            const s = await shownAt("focus", grow(a, BORDER), [], `ff-scale${scale}`);
            // The mode is 1280x800 logical pixels at either scale (KWIN-NOTES 19).
            expect(s.screens[0]).toMatchObject({ scale, geometry: { width: 1280, height: 800 } });
            expect(contains(rootOf(s).children[0]!.abs, frameOf(s, FOCUS)!, 0)).toBe(true);
            expect(s.overlays.focus).toMatchObject({ rect: grow(a, BORDER), dpr: scale });
            // Sharp: exactly 3 logical pixels of accent, in whole device pixels, between the gap and the window.
            const accent = String(await probe.invoke("evalQml", { qml: KIRIGAMI_HIGHLIGHT }));
            const row = await across(`focus-scale${scale}`, a, BORDER * scale + 1, BORDER * scale + 2, scale);
            expect(row).toEqual(["#000000", ...Array<string>(BORDER * scale).fill(accent), GREY]);
        });
    });
}

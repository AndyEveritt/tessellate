// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Phase 0 spike S4 (stack tab bar). The tab bar is an internal QML window
// that a KWin script creates; the probe's overlays stand in for it (see
// "Overlays" in the probe). Each test records what KWin does with such a
// window: flags, layer, stacking against tiled and floating windows, pointer
// input, the header tile it sits on, and scale factors.
// Findings: KWIN-NOTES.md, entries 9 and 38-46.

import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import {
    contains, inputFor, kwinAtLeast, KWinSession, kwinVersion, leaves, OVERLAY_PREFIX, openTestWindow, Probe, screenshot, windowByCaption,
    type InputClient, type OverlayFlag, type ProbeState, type Rect, type TestWindow,
} from "../harness/index.js";
import { describeWithKWin, itSinceKWin } from "../harness/require-kwin.js";

/** The flags Tessellate's tab bar uses: no decoration, and KWin leaves its position alone. */
const BAR_FLAGS: OverlayFlag[] = ["FramelessWindowHint", "BypassWindowManagerHint"];
const BAR = `${OVERLAY_PREFIX}bar`;
/** KWin::Layer values (src/effect/globals.h). */
const NORMAL_LAYER = 2;
const OVERLAY_LAYER = 9;
const HEADER = 32;

const rootOf = (s: ProbeState) => s.tiles[s.activeScreen!]!;
const frameOf = (s: ProbeState, caption: string) => windowByCaption(s, caption)?.frame;
const idOf = (s: ProbeState, caption: string) => windowByCaption(s, caption)?.id;
/** Captions of `captions`, bottom to top, in KWin's stacking order. */
const stacking = (s: ProbeState, captions: string[]) => s.stackingOrder
    .map((id) => s.windows.find((w) => w.id === id)?.caption)
    .filter((c): c is string => c !== undefined && captions.includes(c));
const topStrip = (r: Rect): Rect => ({ x: r.x, y: r.y, width: r.width, height: HEADER });

/** One session per describe; windows and overlays are cleared before each test. */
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
        await probe.invoke("setMinimumSize", { width: 0.15, height: 0.15 });
        await probe.waitFor((s) => rootOf(s).children.length === 0 && Object.keys(s.overlays).length === 0, { description: "clean slate" });
    });

    afterAll(async () => {
        await ctx.session?.stop();
    });

    return ctx;
}

describeWithKWin("spike S4: the stack tab bar as an internal window", () => {
    const ctx = useSession("spike-s4");

    async function open(title: string, frame?: Rect): Promise<string> {
        const { session, probe } = ctx;
        ctx.windows.push(await openTestWindow(session, { title, width: 400, height: 300 }, probe));
        const s = await probe.waitFor((st) => st.activeWindow === idOf(st, title), { description: `${title} active` });
        if (frame) {
            await probe.invoke("setFrame", { caption: title, rect: frame });
            await probe.waitFor((st) => contains(frameOf(st, title)!, frame, 0) && contains(frame, frameOf(st, title)!, 0), { description: `${title} placed` });
        }
        return idOf(s, title)!;
    }

    /** Split the root in two columns and tile `title` in the left one. Returns the tile's rectangle. */
    async function tiled(title: string): Promise<Rect> {
        const { probe } = ctx;
        await probe.invoke("split", { dir: "h" });
        await open(title);
        await probe.invoke("manage", { at: [0], caption: title });
        const s = await probe.waitFor((st) => windowByCaption(st, title)!.tiled && contains(rootOf(st).children[0]!.abs, frameOf(st, title)!)
            && frameOf(st, title)!.width > 600, { description: `${title} tiled` });
        return rootOf(s).children[0]!.abs;
    }

    async function overlay(id: string, rect: Rect, flags: OverlayFlag[], normalLayer = false): Promise<ProbeState> {
        await ctx.probe.invoke("createOverlay", { id, rect, flags, normalLayer });
        return ctx.probe.waitFor((s) => !!s.overlays[id]?.kwin && !!windowByCaption(s, OVERLAY_PREFIX + id), { description: `overlay ${id} mapped` });
    }

    /** Wait until `captions` are stacked in this order, bottom to top. */
    const stackedAs = (captions: string[]) => ctx.probe.waitFor((s) => stacking(s, captions).join() === captions.join(), {
        description: `stacking ${captions.join(" < ")}`,
    });

    /** Run `action` and return the overlay input events it caused. */
    async function overlayInput(action: () => Promise<void>) {
        const seen = ctx.probe.latest().overlayInput.at(-1)?.n ?? 0;
        await action();
        const s = await ctx.probe.dump();
        return s.overlayInput.filter((e) => e.n > seen);
    }

    it("creating: Frameless + BypassWindowManagerHint gives a borderless window exactly where asked, outside Alt+Tab, never active", async () => {
        const { probe } = ctx;
        const active = await open("s4-create");
        const rect = { x: 100, y: 50, width: 300, height: HEADER };
        await overlay("decorated", rect, []);
        await overlay("frameless", rect, ["FramelessWindowHint"]);
        const s = await overlay("bar", rect, BAR_FLAGS);

        // Without FramelessWindowHint KWin adds a title bar; without
        // BypassWindowManagerHint it places the window itself (centred).
        expect(frameOf(s, `${OVERLAY_PREFIX}decorated`)!.height).toBeGreaterThan(HEADER);
        expect(frameOf(s, `${OVERLAY_PREFIX}frameless`)).toMatchObject({ width: 300, height: HEADER });
        expect(frameOf(s, `${OVERLAY_PREFIX}frameless`)).not.toMatchObject({ x: rect.x, y: rect.y });
        expect(frameOf(s, BAR)).toEqual(rect);
        // Scripts see it in workspace.windows as a managed, normal window on
        // all desktops, in the overlay layer, skipped by the switcher, never
        // wanting input; Qt never sees it activated. KWin 6.7 and older don't
        // skip it in the switcher (KWIN-NOTES.md 39): Tessellate's own say so.
        expect(windowByCaption(s, BAR)).toMatchObject({ managed: true, normal: true, dialog: false, desktops: [] });
        expect(s.overlays.bar).toMatchObject({
            active: false,
            kwin: { layer: OVERLAY_LAYER, special: false, popup: false, outline: false, wantsInput: false, skipSwitcher: kwinAtLeast(kwinVersion(), 6, 8), skipTaskbar: false, onAllDesktops: true },
        });
        expect(s.activeWindow).toBe(active);

        // The outline marker moves it to the normal layer (and makes it an "outline").
        const normal = await overlay("normal", rect, BAR_FLAGS, true);
        expect(normal.overlays.normal!.kwin).toMatchObject({ layer: NORMAL_LAYER, outline: true });
        expect(normal.outline).toBeNull(); // the probe's outline report ignores overlays

        // Kirigami and Plasma components load in KWin's QML engine.
        const kirigami = "import QtQuick\nimport org.kde.kirigami as K\nQtObject { property var value: K.Theme.highlightColor + ' ' + K.Units.gridUnit }";
        expect(await probe.invoke("evalQml", { qml: kirigami })).toMatch(/^#[0-9a-f]{6} [1-9]\d*$/);
        const plasma = "import QtQuick\nimport org.kde.plasma.components as PC\nimport org.kde.plasma.core as PlasmaCore\nQtObject { property var value: 'ok' }";
        expect(await probe.invoke("evalQml", { qml: plasma })).toBe("ok");
    });

    it("stacking: in the default overlay layer the tab bar covers every window, floating ones included", async () => {
        const { probe } = ctx;
        const tile = await tiled("s4-ov-tiled");
        await overlay("bar", topStrip(tile), BAR_FLAGS);
        await open("s4-ov-floating", { x: tile.x + 200, y: tile.y, width: 400, height: 300 });
        await stackedAs(["s4-ov-tiled", "s4-ov-floating", BAR]);
        await probe.invoke("activate", { caption: "s4-ov-tiled" });
        await stackedAs(["s4-ov-floating", "s4-ov-tiled", BAR]);
    });

    it("stacking: in the normal layer, workspace.constrain keeps the tab bar directly above its member and under a floating window raised over it", async () => {
        const { probe, input } = ctx;
        const tile = await tiled("s4-tiled");
        await overlay("bar", topStrip(tile), BAR_FLAGS, true);
        await stackedAs(["s4-tiled", BAR]);
        await open("s4-floating", { x: tile.x + 200, y: tile.y, width: 400, height: 300 });
        await stackedAs(["s4-tiled", BAR, "s4-floating"]);

        // Unconstrained, raising the member covers the bar, and raising the
        // bar puts it over everything, the floating window included.
        await probe.invoke("activate", { caption: "s4-tiled" });
        await stackedAs([BAR, "s4-floating", "s4-tiled"]);
        await probe.invoke("raise", { caption: BAR });
        await stackedAs(["s4-floating", "s4-tiled", BAR]);
        await probe.invoke("activate", { caption: "s4-floating" });
        await stackedAs(["s4-tiled", BAR, "s4-floating"]);

        // Constrained, KWin keeps the bar right above the member in the same
        // restack, whichever of the two windows is raised.
        await probe.invoke("activate", { caption: "s4-tiled" });
        await stackedAs([BAR, "s4-floating", "s4-tiled"]);
        await probe.invoke("constrain", { below: "s4-tiled", above: BAR });
        await stackedAs(["s4-floating", "s4-tiled", BAR]);
        await probe.invoke("activate", { caption: "s4-floating" });
        await stackedAs(["s4-tiled", BAR, "s4-floating"]);
        await probe.invoke("activate", { caption: "s4-tiled" });
        await stackedAs(["s4-floating", "s4-tiled", BAR]);
        await probe.invoke("activate", { caption: "s4-floating" });
        await stackedAs(["s4-tiled", BAR, "s4-floating"]);

        // A left click on the bar's uncovered part doesn't restack it: KWin's
        // default "activate, pass click and raise on release" raises only an
        // active window, and the bar never becomes active. Tessellate raises
        // the stack by activating the clicked tab's member.
        const floatingId = idOf(probe.latest(), "s4-floating");
        expect(await overlayInput(() => input.click({ x: tile.x + 100, y: tile.y + HEADER / 2 }))).toHaveLength(2);
        const clicked = await probe.dump();
        expect(stacking(clicked, ["s4-tiled", BAR, "s4-floating"])).toEqual(["s4-tiled", BAR, "s4-floating"]);
        expect(clicked.activeWindow).toBe(floatingId);
        await probe.invoke("activate", { caption: "s4-tiled" });
        await stackedAs(["s4-floating", "s4-tiled", BAR]);

        // KWin drops the constraint when either window goes away.
        await probe.invoke("destroyOverlay", { id: "bar" });
        await probe.waitFor((s) => !windowByCaption(s, BAR), { description: "bar destroyed" });
    });

    // KWin before 6.7.0 passes the wheel as 15 a notch and ignores WindowTransparentForInput (KWIN-NOTES.md 9, 42).
    itSinceKWin([6, 7, 0], "input: clicks, middle clicks and scrolling reach the tab bar without activating it or taking keyboard focus", async () => {
        const { probe, input } = ctx;
        const tile = await tiled("s4-in-tiled");
        await overlay("bar", topStrip(tile), BAR_FLAGS, true);
        await probe.invoke("constrain", { below: "s4-in-tiled", above: BAR });
        const active = await open("s4-in-floating", { x: 700, y: 300, width: 400, height: 300 });
        const at = { x: tile.x + 50, y: tile.y + 10 };

        expect(await overlayInput(() => input.click(at))).toMatchObject([
            { id: "bar", ev: "press", button: 1, x: 50, y: 10 }, { id: "bar", ev: "release", button: 1 },
        ]);
        expect(await overlayInput(() => input.click(at, "middle"))).toMatchObject([
            { ev: "press", button: 4 }, { ev: "release", button: 4 },
        ]);
        expect(await overlayInput(() => input.click(at, "right"))).toMatchObject([
            { ev: "press", button: 2 }, { ev: "release", button: 2 },
        ]);
        expect(await overlayInput(() => input.scroll(1))).toMatchObject([{ ev: "wheel", angle: -120, x: 50, y: 10 }]);
        expect(await overlayInput(() => input.scroll(-1))).toMatchObject([{ ev: "wheel", angle: 120 }]);

        const s = await probe.dump();
        expect(s.activeWindow).toBe(active);
        expect(s.overlays.bar!.active).toBe(false);
    });

    itSinceKWin([6, 7, 0], "input: Qt.WindowTransparentForInput lets clicks through to the window underneath (KWIN-NOTES 9)", async () => {
        const { probe, input } = ctx;
        await open("s4-under", { x: 100, y: 100, width: 400, height: 300 });
        const other = await open("s4-other", { x: 700, y: 100, width: 400, height: 300 });
        const frame = { x: 150, y: 200, width: 300, height: 100 };
        const inside = { x: 300, y: 250 };

        // Control: an input-taking overlay gets the click and nothing is activated.
        await overlay("solid", frame, BAR_FLAGS);
        expect(await overlayInput(() => input.click(inside))).toHaveLength(2);
        expect((await probe.dump()).activeWindow).toBe(other);
        await probe.invoke("destroyOverlay", { id: "solid" });

        await overlay("frame", frame, [...BAR_FLAGS, "WindowTransparentForInput"]);
        expect(await overlayInput(() => input.click(inside))).toEqual([]);
        await probe.waitFor((s) => s.activeWindow === idOf(s, "s4-under"), { description: "click reached the window under the frame" });
    });

    it("header tile: a 32 px header needs a lower minimumSize, and its relative height must be recomputed when the stack's top edge moves", async () => {
        const { probe } = ctx;
        const header = (s: ProbeState) => rootOf(s).children[1]!.children[0]!.children[0]!;
        const body = (s: ProbeState) => rootOf(s).children[1]!.children[0]!.children[1]!;
        // A stack in the bottom-left: root (rows) > bottom row (columns) > stack (header over body).
        const build = async () => {
            await probe.invoke("split", { dir: "v" });
            await probe.invoke("split", { at: [1], dir: "h" });
            await probe.invoke("split", { at: [1, 0], dir: "v" });
            await probe.invoke("setGeometry", { at: [1, 0, 0], rel: { x: 0, y: 0.5, width: 0.5, height: HEADER / 800 } });
        };

        // At the default minimum (15% of the output) the header can't go below 120 px.
        await build();
        expect(header(await probe.dump()).abs.height).toBe(120);
        await probe.invoke("reset");
        await probe.invoke("setMinimumSize", { width: 0.02, height: 0.02 });
        await build();
        let s = await probe.dump();
        expect(header(s).abs).toEqual({ x: 0, y: 400, width: 640, height: HEADER });

        // The member fills the body; the bar covers the header.
        await open("s4-member");
        await probe.invoke("manage", { at: [1, 0, 1], caption: "s4-member" });
        s = await probe.waitFor((st) => frameOf(st, "s4-member")!.y === body(st).abs.y + body(st).padding / 2, { description: "member in body" });
        expect(frameOf(s, "s4-member")).toEqual({ x: 4, y: 434, width: 634, height: 362 });

        // Moving the stack's top edge resizes the header, not the body...
        await probe.invoke("resizeByPixels", { at: [0], delta: -100, edge: "bottom" });
        s = await probe.waitFor((st) => header(st).abs.y === 300, { description: "stack grew upwards" });
        expect(header(s).abs.height).toBe(HEADER + 100);
        expect(body(s).abs).toMatchObject({ y: 432, height: 368 });
        // ...so the driver writes the header's relative height back (32 / output height).
        const rel = header(s).rel;
        await probe.invoke("setGeometry", { at: [1, 0, 0], rel: { ...rel, height: HEADER / 800 } });
        s = await probe.waitFor((st) => header(st).abs.height === HEADER && frameOf(st, "s4-member")!.y === 334, { description: "header recomputed" });
        expect(body(s).abs).toMatchObject({ y: 332, height: 468 });
    });

    it("single-tile fallback: KWin keeps a frameGeometry set on a tiled window only until it lays the tile out again", async () => {
        const { probe } = ctx;
        const tile = await tiled("s4-fallback");
        const inset = { x: tile.x + 4, y: tile.y + HEADER + 4, width: tile.width - 8, height: tile.height - HEADER - 8 };
        await probe.invoke("setFrame", { caption: "s4-fallback", rect: inset });
        let s = await probe.waitFor((st) => frameOf(st, "s4-fallback")!.y === inset.y, { description: "frame set" });
        expect(frameOf(s, "s4-fallback")).toEqual(inset);
        expect(windowByCaption(s, "s4-fallback")).toMatchObject({ tiled: true, tile: [0] });

        // Any relayout of the tile (here a resize) puts the window back to the tile's window geometry.
        await probe.invoke("setGeometry", { at: [0], rel: { x: 0, y: 0, width: 0.6, height: 1 } });
        s = await probe.waitFor((st) => frameOf(st, "s4-fallback")!.width === 768 - 6, { description: "relaid out" });
        expect(frameOf(s, "s4-fallback")).toMatchObject({ y: tile.y + 4, height: tile.height - 8 });
    });

    it("header tile: after an output change the header keeps its relative height, so its pixel height changes", async () => {
        const { session, probe } = ctx;
        await probe.invoke("setMinimumSize", { width: 0.02, height: 0.02 });
        await probe.invoke("split", { dir: "h" });
        await probe.invoke("split", { at: [0], dir: "v" });
        await probe.invoke("setGeometry", { at: [0, 0], rel: { x: 0, y: 0, width: 0.5, height: HEADER / 800 } });
        await probe.waitFor((s) => rootOf(s).children[0]!.children[0]?.abs.height === HEADER, { description: "header" });

        // Scale 2 halves the logical size (1280x800 -> 640x400).
        const setScale = async (scale: number) => {
            const child = session.spawnClient("kscreen-doctor", [`output.Virtual-0.scale.${scale}`]);
            expect(await new Promise((resolve) => child.once("exit", resolve))).toBe(0);
            return probe.waitFor((s) => s.screens[0]!.scale === scale && leaves(rootOf(s))[0]!.abs.width === 640 / scale, { description: `scale ${scale}` });
        };
        try {
            let s = await setScale(2);
            expect(rootOf(s).children[0]!.children[0]!.abs.height).toBe(HEADER / 2);
            await probe.invoke("setGeometry", { at: [0, 0], rel: { x: 0, y: 0, width: 0.5, height: HEADER / 400 } });
            s = await probe.waitFor((st) => rootOf(st).children[0]!.children[0]!.abs.height === HEADER, { description: "header recomputed" });
        } finally {
            await setScale(1);
        }
    });
});

for (const scale of [1, 2]) {
    describeWithKWin(`spike S4: tab bar at scale ${scale}`, () => {
        const ctx = useSession(`spike-s4-scale${scale}`, scale);

        it("is placed and sized in logical pixels and renders at the output scale", async () => {
            const { session, probe, input } = ctx;
            await probe.invoke("split", { dir: "h" });
            await input.move({ x: 300, y: 300 });
            ctx.windows.push(await openTestWindow(session, { title: `s4-scale${scale}`, width: 400, height: 300 }, probe));
            await probe.invoke("manage", { at: [0], caption: `s4-scale${scale}` });
            let s = await probe.waitFor((st) => frameOf(st, `s4-scale${scale}`)?.width === 634, { description: "tiled" });
            const rect = topStrip(frameOf(s, `s4-scale${scale}`)!);
            await probe.invoke("createOverlay", { id: "bar", rect, flags: BAR_FLAGS, normalLayer: true });
            s = await probe.waitFor((st) => !!st.overlays.bar?.kwin, { description: "bar mapped" });
            expect(s.screens[0]).toMatchObject({ scale, geometry: { width: 1280, height: 800 } });
            expect(frameOf(s, BAR)).toEqual(rect);
            expect(s.overlays.bar).toMatchObject({ rect, dpr: scale });
            await screenshot(session, `tab-bar-scale${scale}`);
        });
    });
}

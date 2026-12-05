// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Phase 0 spike S7 (hiding stack members around Alt+Tab and Overview). The
// S3 human check found the minimise animation on tab switches strange and
// opacity hiding fine, so S7 asks whether opacity can be lifted while the
// task switcher or Overview is open. Only an effect sees those open, so
// test/fixtures/s7-effect stands in for Tessellate's companion effect, and
// a probe overlay is the "bridge" window the two share (see the effect).
// The probe's stack hooks act like the controller, in modes "raise" (D:
// members only stacked below the visible one), "paint" (E: D, hidden by the
// effect at paint level) and "lift" (A': opacity 0, 1 while a switcher is
// open). Screenshots go to test-artifacts/spike-s7/. Findings: KWIN-NOTES.md,
// entries 58-63 and 65.

import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import {
    inputFor, KWinSession, OVERLAY_PREFIX, openTestWindow, Probe, screenshot, TestEffect, windowByCaption,
    type HideMode, type InputClient, type OverlayFlag, type ProbeHidingEvent, type ProbeState, type TestWindow,
} from "../harness/index.js";
import { describeWithKWin, itWithOpenGL } from "../harness/require-kwin.js";

const COLORS = ["#c0392b", "#27ae60", "#2980b9", "#8e44ad"];
const BAR_FLAGS: OverlayFlag[] = ["FramelessWindowHint", "BypassWindowManagerHint"];
const BRIDGE_FLAGS: OverlayFlag[] = [...BAR_FLAGS, "WindowTransparentForInput"];

/** Captions of the windows that `events` named `sig` are about. */
const about = (events: ProbeHidingEvent[], sig: ProbeHidingEvent["sig"]) => events.filter((e) => e.sig === sig).map((e) => e.caption);

describeWithKWin("spike S7: hiding stack members around Alt+Tab and Overview", () => {
    let session: KWinSession;
    let probe: Probe;
    let input: InputClient;
    let effect: TestEffect;
    let windows: TestWindow[] = [];

    /** The bridge: an input-transparent 1x1 internal window, as the tab bar (or a window of its own) would be. */
    async function bridge(): Promise<void> {
        await probe.invoke("createOverlay", { id: "bridge", rect: { x: 0, y: 0, width: 1, height: 1 }, flags: BRIDGE_FLAGS, bridge: true });
        await probe.waitFor((s) => s.overlays.bridge?.bridge?.attached === true, { description: "the effect attached to the bridge" });
    }

    beforeAll(async () => {
        session = await KWinSession.start({ name: "spike-s7", outputs: 1, width: 1280, height: 800, extraEnv: TestEffect.env() });
        probe = await Probe.load(session);
        input = await inputFor(session);
        effect = await TestEffect.load(session);
        await bridge();
    });

    beforeEach(async () => {
        await probe.invoke("reset");
        await probe.invoke("clearEvents");
    });

    afterEach(async () => {
        await input.key("Alt", false); // a failed test may have left the switcher open
        await probe.invoke("setStackHooks", {});
        await Promise.all(windows.map((w) => w.close()));
        windows = [];
    });

    afterAll(async () => {
        await session?.stop();
    });

    const lastHiding = () => probe.latest().hiding.at(-1)?.n ?? 0;
    const lastEffect = () => effect.latest()?.n ?? 0;
    const since = (s: ProbeState, from: number) => s.hiding.filter((e) => e.n > from);
    const hiddenByEffect = () => [...(effect.latest()?.hidden ?? [])].sort();

    async function open(title: string, extra: { color?: string; minWidth?: number; stubborn?: boolean } = {}): Promise<void> {
        windows.push(await openTestWindow(session, { title, ...extra }, probe));
        await probe.waitFor((s) => s.activeWindow === windowByCaption(s, title)?.id, { description: `${title} active` });
    }

    /** `n` windows in the root tile (opened in that order), hidden by `mode`; the first one shown. */
    async function stack(mode: HideMode, prefix: string, n = 3): Promise<string[]> {
        const members = Array.from({ length: n }, (_, i) => `${prefix}-${i}`);
        for (const [i, title] of members.entries()) {
            await open(title, { color: COLORS[i % COLORS.length] });
            expect(await probe.invoke("manage", { at: [], caption: title })).toBe(true);
        }
        await probe.waitFor((s) => new Set(members.map((c) => JSON.stringify(windowByCaption(s, c)!.frame))).size === 1, { description: "members fill the tile" });
        await probe.invoke("setStackHooks", { members, mode });
        await select(members, members[0]!);
        return members;
    }

    /** Activate a member and wait until the hooks have shown it on top. */
    async function select(members: string[], caption: string): Promise<ProbeState> {
        await probe.invoke("activate", { caption });
        return probe.waitFor((s) => {
            const ids = members.map((c) => windowByCaption(s, c)!.id);
            return s.activeWindow === windowByCaption(s, caption)!.id && s.stackingOrder.filter((id) => ids.includes(id)).at(-1) === s.activeWindow
                && s.hiding.at(-1)?.sig === "shown";
        }, { description: `${caption} shown` });
    }

    /** Hold Alt and press Tab: the switcher opens (after KWin's short delay) on the next window. */
    async function openSwitcher(): Promise<void> {
        const from = lastEffect();
        await input.key("Alt", true);
        await input.keyPress("Tab");
        await effect.waitFor((e) => e.ev === "tabBoxAdded", "the switcher to open", from);
    }

    /** Close the switcher by releasing Alt (selects) or with Escape (cancels). */
    async function closeSwitcher(how: "select" | "cancel"): Promise<void> {
        const from = lastEffect();
        if (how === "cancel") await input.keyPress("Escape");
        await input.key("Alt", false);
        await effect.waitFor((e) => e.ev === "tabBoxClosed", "the switcher to close", from);
    }

    async function toggle(shortcut: "Overview" | "Grid View", open: boolean): Promise<void> {
        const from = lastEffect();
        await session.invokeShortcut(shortcut);
        await effect.waitFor((e) => e.ev === "fullScreenChanged" && e.fullScreen === open, `${shortcut} ${open ? "open" : "closed"}`, from);
    }

    it("detect: the effect sees Alt+Tab open and close, also when cancelled, and tells the script; a script alone sees only the switcher's window", async () => {
        await open("detect-1");
        await open("detect-2");
        for (const how of ["cancel", "select"] as const) {
            const from = lastHiding();
            await openSwitcher();
            // Effect -> bridge -> script, then KWin shows the switcher, an
            // internal window with no caption: the script's handler ran first.
            const shown = since(await probe.waitFor((s) => about(since(s, from), "windowAdded").includes(""), { description: "switcher window" }), from);
            expect(shown.findIndex((e) => e.sig === "switcherOn")).toBeLessThan(shown.findIndex((e) => e.sig === "windowAdded"));
            await closeSwitcher(how);
            const closed = since(await probe.waitFor((s) => since(s, from).some((e) => e.sig === "switcherOff"), { description: "switcherOff" }), from);
            expect(closed.filter((e) => e.sig.startsWith("switcher")).map((e) => e.sig)).toEqual(["switcherOn", "switcherOff"]);
            // Escape keeps the active window; releasing Alt activates the next one.
            const active = how === "cancel" ? "detect-2" : "detect-1";
            await probe.waitFor((s) => s.activeWindow === windowByCaption(s, active)!.id, { description: `${active} active after ${how}` });
        }
    });

    itWithOpenGL("detect: Overview and Grid View are full-screen effects (hasActiveFullScreenEffect); a script alone sees nothing", async () => {
        await open("detect-fs");
        for (const shortcut of ["Overview", "Grid View"] as const) {
            const from = lastHiding();
            await toggle(shortcut, true);
            await probe.waitFor((s) => since(s, from).some((e) => e.sig === "switcherOn"), { description: "switcherOn" });
            await toggle(shortcut, false);
            const events = since(await probe.waitFor((s) => since(s, from).some((e) => e.sig === "switcherOff"), { description: "switcherOff" }), from);
            expect(events.filter((e) => e.sig === "windowAdded" || e.sig === "windowRemoved")).toEqual([]);
        }
    });

    itWithOpenGL("E (paint): hidden members are invisible on screen yet stay normal windows, with full thumbnails in Overview and Alt+Tab", async () => {
        const members = await stack("paint", "paint", 3);
        await effect.waitFor((e) => e.ev === "sync" && e.hidden.length === 2, "two members hidden");
        let s = await probe.dump();
        expect(hiddenByEffect()).toEqual(members.slice(1));
        // KWin's view: three ordinary windows.
        for (const c of members) expect(windowByCaption(s, c)).toMatchObject({ opacity: 1, minimized: false, skipSwitcher: false, skipTaskbar: false });
        expect(s.overlays.bridge!.bridge!.paintHidden).toEqual(members.slice(1).map((c) => windowByCaption(s, c)!.id));
        await screenshot(session, "paint-stack");

        // Overview draws thumbnails, which ignore paint-level opacity: the
        // effect keeps hiding, and every member shows its content.
        await toggle("Overview", true);
        expect(hiddenByEffect()).toEqual(members.slice(1));
        await screenshot(session, "paint-overview");
        await toggle("Overview", false);

        // Alt+Tab: the effect lifts the hiding while the switcher is open,
        // so its highlight can show any member, and restores it on cancel.
        await openSwitcher();
        expect(hiddenByEffect()).toEqual([]);
        await screenshot(session, "paint-alttab");
        await closeSwitcher("cancel");
        expect(hiddenByEffect()).toEqual(members.slice(1));
        s = await probe.dump();
        expect(s.activeWindow).toBe(windowByCaption(s, members[0]!)!.id);

        // Selecting a hidden member in Alt+Tab activates it: it becomes the tab.
        const from = lastEffect();
        await openSwitcher();
        await closeSwitcher("select");
        const after = await effect.waitFor((e) => e.ev === "sync" && e.hidden.length === 2 && e.hidden.includes(members[0]!), "the others hidden", from);
        s = await probe.dump();
        const selected = members.find((c) => windowByCaption(s, c)!.id === s.activeWindow);
        expect(selected).not.toBe(members[0]);
        expect(after.hidden).not.toContain(selected);
        await screenshot(session, "paint-after-alttab");
    });

    itWithOpenGL("A' (lift): opacity 0 goes to 1 before the switcher's window appears, and back when it closes or is cancelled; Overview the same", async () => {
        const members = await stack("lift", "lift", 3);
        const hidden = members.slice(1);
        const opacities = (s: ProbeState) => hidden.map((c) => windowByCaption(s, c)!.opacity);
        expect(opacities(probe.latest())).toEqual([0, 0]);

        let from = lastHiding();
        await openSwitcher();
        const events = since(await probe.waitFor((s) => about(since(s, from), "windowAdded").includes("") && opacities(s).every((o) => o === 1), { description: "lifted" }), from);
        // Every opacity change happened inside the effect's tabBoxAdded, before KWin created the switcher's window.
        const switcherWindow = events.findIndex((e) => e.sig === "windowAdded" && e.caption === "");
        expect(about(events.slice(0, switcherWindow), "opacityChanged").sort()).toEqual(hidden);
        expect(events.findIndex((e) => e.sig === "switcherOn")).toBeLessThan(events.findIndex((e) => e.sig === "opacityChanged"));
        await screenshot(session, "lift-alttab");
        await closeSwitcher("cancel");
        let s = await probe.waitFor((st) => opacities(st).every((o) => o === 0), { description: "hidden again after cancel" });
        expect(s.activeWindow).toBe(windowByCaption(s, members[0]!)!.id);

        await toggle("Overview", true);
        await probe.waitFor((st) => opacities(st).every((o) => o === 1), { description: "lifted for Overview" });
        await screenshot(session, "lift-overview");
        await toggle("Overview", false);
        await probe.waitFor((st) => opacities(st).every((o) => o === 0), { description: "hidden after Overview" });

        // Selecting in Alt+Tab: the selected member shows, the others go back to 0.
        from = lastHiding();
        await openSwitcher();
        await closeSwitcher("select");
        s = await probe.waitFor((st) => since(st, from).some((e) => e.sig === "switcherOff")
            && members.filter((c) => windowByCaption(st, c)!.opacity === 0).length === 2, { description: "one member shown after Alt+Tab" });
        const shown = members.find((c) => windowByCaption(s, c)!.opacity === 1)!;
        expect(windowByCaption(s, shown)!.id).toBe(s.activeWindow);
        expect(shown).not.toBe(members[0]);
    });

    itWithOpenGL("D (raise) and E: a member that can't shrink to its tile peeks out (and takes clicks); a translucent one shows the others", async () => {
        await probe.invoke("split", { dir: "h" });
        const members = ["peek-0", "peek-1"];
        await open(members[0]!, { color: COLORS[0] });
        // Wider than the 640 px half: KWin can't make it fit.
        await open(members[1]!, { color: COLORS[1], minWidth: 900, stubborn: true });
        for (const caption of members) await probe.invoke("manage", { at: [0], caption });
        // KWin centres the window that is too big on its tile.
        const centred = (st: ProbeState, c: string) => {
            const f = windowByCaption(st, c)!.frame;
            const t = st.tiles[st.activeScreen!]!.children[0]!.abs;
            return Math.abs(f.x + f.width / 2 - (t.x + t.width / 2)) <= 1;
        };
        let s = await probe.waitFor((st) => members.every((c) => centred(st, c)) && windowByCaption(st, members[1]!)!.frame.width >= 900,
            { description: "tiled, peek-1 too big" });
        const tile = s.tiles[s.activeScreen!]!.children[0]!.abs;
        const big = windowByCaption(s, members[1]!)!.frame;
        expect(windowByCaption(s, members[0]!)!.frame.width).toBeLessThan(640);
        expect(big.x + big.width).toBeGreaterThan(tile.x + tile.width);

        const hooks = async (mode: HideMode, caption: string) => {
            await probe.invoke("setStackHooks", { members, mode });
            await probe.invoke("showMember", { caption });
        };
        await hooks("raise", members[0]!);
        await screenshot(session, "raise-peek");
        await hooks("paint", members[0]!);
        await effect.waitFor((e) => e.ev === "sync" && e.hidden.includes(members[1]!), "peek-1 hidden");
        await screenshot(session, "paint-peek");
        // Paint-level hiding doesn't stop input: a click where it peeks out activates it, which shows it.
        await probe.invoke("activate", { caption: members[0]! });
        await probe.waitFor((st) => st.activeWindow === windowByCaption(st, members[0]!)!.id, { description: "peek-0 active" });
        await input.click({ x: (tile.x + tile.width + big.x + big.width) / 2, y: tile.y + tile.height / 2 });
        await probe.waitFor((st) => st.activeWindow === windowByCaption(st, members[1]!)!.id, { description: "peek-1 clicked" });

        // A translucent visible member (here window opacity; also apps that draw with alpha).
        for (const mode of ["raise", "paint"] as const) {
            await hooks(mode, members[0]!);
            await probe.invoke("setProps", { caption: members[0]!, props: { opacity: 0.6 } });
            s = await probe.waitFor((st) => windowByCaption(st, members[0]!)!.opacity === 0.6, { description: "translucent" });
            await screenshot(session, `${mode}-translucent`);
        }
    });

    itWithOpenGL("tab bar on one desktop: a script can set an internal window's desktops; KWin then neither draws it nor sends it input elsewhere", async () => {
        const rect = { x: 100, y: 60, width: 400, height: 32 };
        await probe.invoke("createOverlay", { id: "bar", rect, flags: BAR_FLAGS, normalLayer: true });
        await probe.waitFor((s) => !!s.overlays.bar?.kwin, { description: "bar mapped" });
        const home = probe.latest().currentDesktop!;
        const other = await probe.invoke("createDesktop", { name: "S7 other" }) as string;
        try {
            await probe.invoke("setWindowDesktops", { caption: `${OVERLAY_PREFIX}bar`, desktops: [home] });
            const s = await probe.waitFor((st) => st.overlays.bar!.kwin!.onAllDesktops === false, { description: "bar on one desktop" });
            expect(windowByCaption(s, `${OVERLAY_PREFIX}bar`)!.desktops).toEqual([home]);
            await toggle("Overview", true);
            await screenshot(session, "bar-desktops-overview");
            await toggle("Overview", false);

            await probe.invoke("setDesktop", { desktop: other });
            await probe.waitFor((st) => st.currentDesktop === other, { description: "other desktop" });
            const seen = probe.latest().overlayInput.at(-1)?.n ?? 0;
            await input.click({ x: rect.x + 50, y: rect.y + 10 });
            await screenshot(session, "bar-other-desktop");
            expect((await probe.dump()).overlayInput.filter((e) => e.n > seen)).toEqual([]);
        } finally {
            await probe.invoke("setDesktop", { desktop: home });
            await probe.invoke("removeDesktop", { desktop: other });
            await probe.invoke("destroyOverlay", { id: "bar" });
        }
    });

    // Last: it unloads and reloads the probe, and unloads the effect.
    it("crash safety: unloading the script restores opacity (Component.onDestruction); without the bridge or the effect, members are just stacked", async () => {
        let members = await stack("lift", "unload", 3);
        expect(members.slice(1).map((c) => windowByCaption(probe.latest(), c)!.opacity)).toEqual([0, 0]);
        const unloaded = new Promise<string>((resolve) => {
            const off = session.onLine((line) => { if (line.includes("TESSELLATE_PROBE_UNLOADED")) { off(); resolve(line); } });
        });
        const from = lastEffect();
        expect(await session.unloadScript(Probe.pluginName)).toBe(true);
        expect(await unloaded).toContain("TESSELLATE_PROBE_UNLOADED 3");
        // The bridge was the script's window, so the effect let go of it too.
        await effect.waitFor((e) => e.ev === "detached", "the effect detached", from);
        probe = await Probe.load(session);
        const s = await probe.dump();
        for (const c of members) expect(windowByCaption(s, c)).toMatchObject({ opacity: 1, minimized: false });
        await Promise.all(windows.map((w) => w.close()));
        windows = [];

        await bridge();
        members = await stack("paint", "fx-unload", 2);
        await effect.waitFor((e) => e.ev === "sync" && e.hidden.length === 1, "one member hidden");
        await probe.invoke("destroyOverlay", { id: "bridge" });
        await effect.waitFor((e) => e.ev === "sync" && e.hidden.length === 0, "nothing hidden without the bridge");
        await bridge();
        await probe.invoke("showMember", { caption: members[0]! });
        await effect.waitFor((e) => e.ev === "sync" && e.hidden.length === 1, "hidden again");
        await effect.unload();
        // Paint-level hiding lives only in the effect: once it is gone there
        // is nothing to restore, and KWin's view never changed.
        for (const c of members) expect(windowByCaption(await probe.dump(), c)).toMatchObject({ opacity: 1, minimized: false });
        await screenshot(session, "paint-effect-unloaded");
    });
});

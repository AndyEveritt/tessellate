// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The panel applet (applet/, PLAN.md: Panel applet) in Plasma's real
// shell: Tessellate and the applet installed in the session's data folder,
// plasmashell running with its default panel, the applet added to it
// (harness/plasma.ts), all on the accessibility bus. The applet is read as
// a screen reader reads it and driven with emulated input; what Tessellate
// does is asserted with the probe, settings in kwinrc with kreadconfig6.
// Screenshots: test-artifacts/applet/.

import { afterAll, beforeAll, expect, it } from "vitest";
import {
    A11Y_ENV, a11yApp, a11yBus, addToPanel, centreOf, CHECKED, evaluatePlasmaScript, eventually, findA11y, FOCUSED, inputFor, KWinSession, openTestWindow, plasmaUnfocused, Probe, refresh,
    screenshot, setShortcutKeys, showing, startPlasmaShell, windowByCaption,
    type A11yNode, type InputClient, type ProbeState, type SessionBus,
} from "../harness/index.js";
import { APPLET_ID, installApplet, installPackage, run, STARTED, until } from "../harness/package.js";
import { describeWithKWin } from "../harness/require-kwin.js";

/** The applet's own global shortcut, which opens its popup (Plasma's per-applet activation key). */
const OPEN_KEY = ["Meta", "Alt"] as const;
const OPEN_LETTER = "J";
/** KWin::Layer's PopupLayer, where KWin puts menus and tooltips (src/effect/globals.h). */
const POPUP_LAYER = 6;

describeWithKWin("the panel applet", () => {
    let session: KWinSession;
    let probe: Probe;
    let input: InputClient;
    let a11y: SessionBus;
    let shell: A11yNode;
    let icon: A11yNode;
    let mainQml: string;

    const tiled = (n: number) => probe.waitFor((s) => s.windows.filter((w) => w.tile).length === n, { description: `${n} windows tiled` });
    /** Waits until the icon's accessible name says `text` ("on", "off", "isn't running"). */
    const iconSays = (text: string) => eventually(`the icon to say "${text}"`, async () => (await refresh(a11y, icon)).name.includes(text), 15_000);
    const kwinrc = async (key: string) => (await run("kreadconfig6", ["--file", "kwinrc", "--group", "Script-tessellate", "--key", key], { XDG_CONFIG_HOME: session.dirs.config })).trim();
    /** The popup's window (it stays the same object while hidden), once found. */
    let popup: A11yNode | undefined;
    /** The popup's control named `name`, once it shows. Searches the popup's window only: all of plasmashell takes seconds. */
    async function control(name: string): Promise<A11yNode> {
        let found: A11yNode | undefined;
        await eventually(`"${name}" in the popup`, async () => {
            popup ??= await findA11y(a11y, shell, async (n) => n.role === "frame" && showing(n) && (await findA11y(a11y, n, (c) => c.name === "Tile this desktop")) !== undefined, { depth: 1 });
            found = popup && await findA11y(a11y, popup, (n) => n.name === name && showing(n));
            return found !== undefined;
        }, 20_000);
        return found!;
    }
    /** Opens the popup with the applet's own shortcut (which toggles it: only while it is closed). */
    const openPopup = async () => {
        await plasmaUnfocused(a11y, shell);
        await input.keyPress(OPEN_LETTER, [...OPEN_KEY]);
        await control("Tile this desktop");
    };
    const closePopup = async () => {
        const toggle = await control("Tile this desktop");
        await input.keyPress("Escape");
        await eventually("the popup to close", async () => !showing(await refresh(a11y, toggle)));
    };
    const focused = (n: A11yNode) => eventually(`"${n.name}" to have focus`, async () => ((await refresh(a11y, n)).states & FOCUSED) !== 0);

    beforeAll(async () => {
        session = await KWinSession.start({ name: "applet", outputs: 1, width: 1600, height: 900, extraEnv: A11Y_ENV });
        // In the session's own data folder, where the settings page (KWIN-NOTES.md 131) and plasmashell find them.
        mainQml = await installPackage(session.dirs.data);
        await installApplet(session);
        probe = await Probe.load(session);
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => session.lines.some((l) => l.endsWith(STARTED)));
        input = await inputFor(session);
        await startPlasmaShell(session);
        // A floating panel stops floating while a window touches it, and its popup moves with it, a
        // moment after: tiling a window on or off moves the popup by 16 px, under a click aimed at
        // where it was (KWIN-NOTES.md 157). Not floating, the panel and its popup stay put.
        expect(await evaluatePlasmaScript(session, "panels()[0].floating = false; print(panels()[0].floating)")).toBe("false");
        await addToPanel(session, APPLET_ID, `${OPEN_KEY.join("+")}+${OPEN_LETTER}`);
        a11y = await a11yBus(session);
        await eventually("plasmashell on the accessibility bus", async () => (shell = (await a11yApp(a11y, "plasmashell"))!) !== undefined, 60_000);
        await eventually("the applet's icon", async () => {
            icon = (await findA11y(a11y, shell, (n) => n.role === "push button" && n.name.startsWith("Tessellate Tiling: "), { under: showing }))!;
            return icon !== undefined;
        }, 60_000);
        await openTestWindow(session, { title: "a", width: 400, height: 300 }, probe);
        await tiled(1);
    }, 300_000);

    afterAll(async () => {
        await session?.stop();
    });

    it("shows tiling on and off as Meta+Y turns it", async () => {
        await iconSays("Tiling is on for this desktop");
        await screenshot(session, "1-icon-on");
        await input.keyPress("Y", ["Meta"]);
        await tiled(0);
        await iconSays("Tiling is off for this desktop");
        await screenshot(session, "2-icon-off");
        await input.keyPress("Y", ["Meta"]);
        await tiled(1);
        await iconSays("Tiling is on for this desktop");
    });

    it("toggles tiling where it is when clicked", async () => {
        const at = await centreOf(a11y, icon);
        expect(at.y).toBeGreaterThan(800);
        await input.click(at);
        await tiled(0);
        await iconSays("off");
        await input.click(at);
        await tiled(1);
        await iconSays("on");
    });

    it("says it can't tell while Tessellate isn't running", async () => {
        expect(await session.unloadScript("tessellate")).toBe(true);
        await iconSays("Tessellate isn't running");
        await screenshot(session, "3-icon-not-running");
        const starts = session.lines.filter((l) => l.endsWith(STARTED)).length;
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => session.lines.filter((l) => l.endsWith(STARTED)).length > starts);
        await tiled(1);
        await iconSays("Tiling is on for this desktop");
    });

    it("opens its popup from the context menu, and is used with the keyboard", { timeout: 120_000 }, async () => {
        // The menu (a QMenu, not on the accessibility bus) has the applet's actions first: Tiling Options… is the first item.
        // It maps a moment after the click (50-70 ms), and keys pressed before it maps never reach it: wait for its window (KWIN-NOTES.md 157).
        const existing = new Set(probe.latest().windows.map((w) => w.id));
        await input.click(await centreOf(a11y, icon), "right");
        const menuIn = (s: ProbeState) => s.windows.find((w) => !existing.has(w.id) && w.resourceClass === "plasmashell" && w.layer === POPUP_LAYER);
        const menu = menuIn(await probe.waitFor((s) => menuIn(s) !== undefined, { description: "the context menu" }))!;
        await screenshot(session, "4-context-menu");
        await input.keyPress("Down");
        await input.keyPress("Return");
        await probe.waitFor((s) => !s.windows.some((w) => w.id === menu.id), { description: "the context menu to close" });
        const toggle = await control("Tile this desktop");
        expect((await refresh(a11y, toggle)).states & CHECKED).not.toBe(0);
        await focused(toggle);
        await screenshot(session, "5-popup");

        // The switch, with Space.
        await input.keyPress("Space");
        await tiled(0);
        await eventually("the switch off", async () => ((await refresh(a11y, toggle)).states & CHECKED) === 0);
        await input.keyPress("Space");
        await tiled(1);
        await iconSays("on");

        // The gap: kwinrc, then Tessellate moves the window in by the new gap.
        const gap = await control("Gap between windows, in pixels");
        await input.keyPress("Tab");
        await focused(gap);
        const before = windowByCaption(probe.latest(), "a")!.frame;
        await input.keyPress("Up");
        await eventually("gap=9 in kwinrc", async () => (await kwinrc("gap")) === "9");
        await probe.waitFor((s) => windowByCaption(s, "a")?.frame.x === before.x + 1, { description: "the window 1 px further in" });

        await input.keyPress("Tab");
        await focused(await control("Highlight the active window"));
        await input.keyPress("Down");
        await eventually("highlight=DimInactive in kwinrc", async () => (await kwinrc("highlight")) === "DimInactive");

        for (const name of ["Apply Tiling Keys…", "Restore Plasma Shortcuts", "Tessellate's shortcuts"]) {
            await input.keyPress("Tab");
            await focused(await control(name));
        }
        await control("Toggle Tiling on This Desktop: Meta+Y");
        await screenshot(session, "6-popup-settings");
        await closePopup();
    });

    it("lists the shortcuts with the keys they have now", { timeout: 60_000 }, async () => {
        await setShortcutKeys(session.bus, "kwin", "Tessellate Toggle Tiling", ["Meta+T"]);
        try {
            await openPopup();
            await control("Toggle Tiling on This Desktop: Meta+T");
            await screenshot(session, "7-shortcut-list");
            await control("Resize Window or Selection: Meta+Alt+Shift+arrows");
            await control("Focus the Window in That Direction: No key");
        } finally {
            await setShortcutKeys(session.bus, "kwin", "Tessellate Toggle Tiling", ["Meta+Y"]);
        }
        await control("Toggle Tiling on This Desktop: Meta+Y");
        await closePopup();
    });

    it("opens Tessellate's settings page from Configure", { timeout: 60_000 }, async () => {
        await openPopup();
        await input.click(await centreOf(a11y, await control("Configure Tessellate…")));
        await probe.waitFor((s) => s.windows.some((w) => w.caption === "Tessellate" && w.resourceClass === "kcm_kwin4_genericscripted"), { timeoutMs: 30_000, description: "the settings page" });
        await screenshot(session, "8-settings-page");
    });

    it("logs no QML warnings", () => {
        expect(session.lines.filter((l) => l.includes(`/${APPLET_ID}/contents/`))).toEqual([]);
    });
});

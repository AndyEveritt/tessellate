// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The key preset's consent dialog (KeyPresetDialog.qml) on Tessellate's
// first start: a session with the harness's keyPresetDialog option, so its
// tessellaterc doesn't say the dialog was answered. The dialog is read and
// its buttons found on the accessibility bus, and clicked with emulated
// input. Not Now asks again at the next start; Don't Ask Again never asks
// again; neither changes a shortcut; the Apply action still opens the
// dialog, whose Apply applies the preset. Screenshot:
// test-artifacts/key-preset-dialog/.

import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
    A11Y_ENV, a11yBus, centreOf, eventually, tessellateState, descendants, globalShortcuts, inputFor, KWinSession, Probe, rendersWithOpenGL, REPO_ROOT, screenshot, showing, waitForKWinWindow,
    type A11yNode, type InputClient, type SessionBus,
} from "../harness/index.js";
import { installPackage, messagesFromPackage, STARTED, STOPPED, until } from "../harness/package.js";
import { describeWithKWin } from "../harness/require-kwin.js";
import { KEY_PRESET_ACTIONS } from "../../src/controller/keypreset-dbus.js";

const TITLE = "Tessellate: Tiling Keys";

describeWithKWin("the key preset's consent dialog", () => {
    let session: KWinSession;
    let probe: Probe;
    let input: InputClient;
    let a11y: SessionBus;
    let mainQml: string;

    const keysOf = async (action: string) => (await globalShortcuts(session.bus)).find((s) => s.component === "kwin" && s.action === action)?.keys;
    const stateValue = (key: string) => tessellateState(probe, "KeyPreset", key);
    const labels = (dialog: A11yNode) => descendants(dialog).filter((n) => n.role === "label").map((n) => n.name);
    const button = (dialog: A11yNode, name: string) => descendants(dialog).find((n) => n.role === "push button" && n.name === name && showing(n));
    async function click(dialog: A11yNode, name: string): Promise<void> {
        const b = button(dialog, name);
        if (!b) throw new Error(`no ${name} button; the dialog has ${JSON.stringify(descendants(dialog).map((n) => [n.role, n.name]))}`);
        await input.click(await centreOf(a11y, b));
        await waitForKWinWindow(a11y, TITLE, { gone: true });
    }
    async function start(): Promise<void> {
        const from = session.lines.length;
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => session.lines.slice(from).some((l) => l.endsWith(STARTED)));
    }
    async function stop(): Promise<void> {
        const from = session.lines.length;
        await session.unloadScript("tessellate");
        await until(session, STOPPED, () => session.lines.slice(from).some((l) => l.endsWith(STOPPED)));
    }

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, "test-artifacts/.build/key-preset-dialog-data");
        rmSync(data, { recursive: true, force: true });
        mainQml = await installPackage(data);
        session = await KWinSession.start({ name: "key-preset-dialog", outputs: 1, keyPresetDialog: true, extraEnv: A11Y_ENV });
        probe = await Probe.load(session);
        input = await inputFor(session);
        a11y = await a11yBus(session);
        await start();
    });

    afterAll(async () => {
        await session?.stop();
    });

    it("opens on the first start, saying which keys change and what they do now", async () => {
        const dialog = (await waitForKWinWindow(a11y, TITLE))!;
        await screenshot(session, "1-first-run");
        const text = labels(dialog);
        for (const t of ["Meta+Left", "Quick Tile Window to the Left", "Focus the Window to the Left", "Meta+Shift+Left", "Move Window to Previous Screen", "Move Window or Selection Left", "Meta+Shift+Up", "Meta+Ctrl+Left", "Switch One Desktop to the Left", "Switch to the Desktop to the Left"]) {
            expect(text, t).toContain(t);
        }
        expect(button(dialog, "Don't Ask Again")).toBeDefined();
        expect(button(dialog, "Not Now")).toBeDefined();
        expect(button(dialog, "Apply")).toBeDefined();
    });

    it("Not Now changes nothing and asks again at the next start", async () => {
        await click((await waitForKWinWindow(a11y, TITLE))!, "Not Now");
        expect(await keysOf("Tessellate Focus Left")).toEqual([]);
        expect(await keysOf("Window Quick Tile Left")).toEqual(["Meta+Left"]);
        expect(await stateValue("answered")).toBe("");
        await stop();
        await start();
        await waitForKWinWindow(a11y, TITLE);
    });

    it("Don't Ask Again changes nothing and never asks again; the Apply action still opens it, and its Apply applies the preset", async () => {
        await click((await waitForKWinWindow(a11y, TITLE))!, "Don't Ask Again");
        expect(await stateValue("answered")).toBe("true");
        expect(await keysOf("Window Quick Tile Left")).toEqual(["Meta+Left"]);
        await stop();
        await start();
        // Had the first-start dialog opened, the action would find it open: the dialog it opens has no Don't Ask Again.
        await session.invokeShortcut(KEY_PRESET_ACTIONS.apply.name);
        const dialog = (await waitForKWinWindow(a11y, TITLE))!;
        expect(button(dialog, "Don't Ask Again")).toBeUndefined();
        await click(dialog, "Apply");
        // The record is marked complete last.
        await eventually("the preset applied", async () => (await stateValue("record")).includes('"complete":true'));
        expect(await keysOf("Tessellate Focus Left")).toEqual(["Meta+Left"]);
        expect(await keysOf("Window Quick Tile Left")).toEqual([]);
        // Grid View is the Overview effect's, which needs OpenGL.
        if (rendersWithOpenGL()) expect(await keysOf("Grid View")).toEqual(["Meta+G"]);
        expect(messagesFromPackage(session)).toEqual([]);
    });
});

describeWithKWin("the key preset's consent dialog, right to left, high contrast, on a short screen", () => {
    let session: KWinSession;
    let probe: Probe;

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, "test-artifacts/.build/key-preset-dialog-rtl-data");
        rmSync(data, { recursive: true, force: true });
        const mainQml = await installPackage(data);
        session = await KWinSession.start({
            name: "key-preset-dialog-rtl", outputs: 1, width: 1280, height: 600, scale: 2, keyPresetDialog: true, extraEnv: A11Y_ENV,
            extraArgs: ["-reverse"], kdeglobals: readFileSync(path.join(REPO_ROOT, "test/fixtures/high-contrast.colors"), "utf8"),
        });
        probe = await Probe.load(session);
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => session.lines.some((l) => l.endsWith(STARTED)));
    });

    afterAll(async () => {
        await session?.stop();
    });

    it("fits the screen, its table scrolling, with its buttons mirrored", async () => {
        const a11y = await a11yBus(session);
        const dialog = (await waitForKWinWindow(a11y, TITLE))!;
        await screenshot(session, "rtl-high-contrast-scale-2");
        const frame = (await probe.waitFor((s) => !!s.windows.find((w) => w.caption === TITLE), { description: "the dialog" })).windows.find((w) => w.caption === TITLE)!.frame;
        const screen = probe.latest().screens[0]!.geometry;
        expect(frame.y).toBeGreaterThanOrEqual(screen.y);
        expect(frame.y + frame.height).toBeLessThanOrEqual(screen.y + screen.height);
        const at = async (name: string) => centreOf(a11y, descendants(dialog).find((n) => n.role === "push button" && n.name === name && showing(n))!);
        const [apply, notNow, never] = [await at("Apply"), await at("Not Now"), await at("Don't Ask Again")];
        expect(apply.x).toBeLessThan(notNow.x);
        expect(notNow.x).toBeLessThan(never.x);
        expect(apply.y).toBeLessThan(frame.y + frame.height);
        expect(descendants(dialog).some((n) => n.role === "scroll bar" && showing(n))).toBe(true);
    });
});

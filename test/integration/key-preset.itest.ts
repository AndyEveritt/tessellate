// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The key preset with the real KGlobalAccel of a session where
// Plasma's shortcut clients run (spike S5's plasmaSession: plasmashell,
// kded, PowerDevil, the screen locker), so every Plasma binding is the real
// one. The user has customised two of the actions the preset takes keys
// from. Apply goes through the action and the consent dialog's Apply
// (clicked); then the keys work as real key presses, and Restore puts back
// every binding as it was, also after an interrupted apply. Bindings are
// read from KGlobalAccel and kglobalshortcutsrc, never from Tessellate.

import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
    A11Y_ENV, a11yBus, centreOf, descendants, eventually, globalShortcuts, inputFor, openTestWindow, Probe, rendersWithOpenGL, REPO_ROOT, screenshot,
    setShortcutKeys, setTessellateState, showing, tessellateState, waitForKWinWindow, windowByCaption,
    type GlobalShortcut, type InputClient, type KWinSession, type Modifier, type SessionBus,
} from "../harness/index.js";
import { installPackage, messagesFromPackage, STARTED, until } from "../harness/package.js";
import { describeWithKWin } from "../harness/require-kwin.js";
import { plasmaSession } from "../spike/plasma-shortcuts.js";
import { KEY_PRESET_ACTIONS } from "../../src/controller/keypreset-dbus.js";
import { recordFromText } from "../../src/controller/keypreset.js";
import { SHORTCUTS } from "../../src/controller/shortcuts.js";

const TITLE = "Tessellate: Tiling Keys";
/** "component/action" of every Plasma action the preset takes a key from, in a fresh Plasma 6.8 (docs/plasma-shortcuts.md). */
const TAKEN_FROM = [
    "Window Quick Tile Left", "Window Quick Tile Right", "Window Quick Tile Top", "Window Quick Tile Bottom",
    "Window to Previous Screen", "Window to Next Screen",
    "Window One Desktop to the Left", "Window One Desktop to the Right", "Window One Desktop Up", "Window One Desktop Down",
    "Switch One Desktop to the Left", "Switch One Desktop to the Right", "Switch One Desktop Up", "Switch One Desktop Down",
].map((a) => `kwin/${a}`);
const PRESET = SHORTCUTS.filter((s) => s.preset);

type Bindings = Map<string, string[]>;

describeWithKWin("the key preset with Plasma's real shortcuts", () => {
    let session: KWinSession;
    let probe: Probe;
    let input: InputClient;
    let a11y: SessionBus;
    /** Every binding once Tessellate runs, the user's customisations included, before any apply. */
    let before: Bindings;

    const bindings = async (): Promise<Bindings> =>
        new Map((await globalShortcuts(session.bus)).map((s: GlobalShortcut) => [`${s.component}/${s.action}`, [...s.keys].sort()]));
    /** The actions whose keys differ from `before`'s (actions registered since are ignored). */
    const changedSince = (now: Bindings) => [...before].filter(([id, keys]) => JSON.stringify(now.get(id) ?? []) !== JSON.stringify(keys)).map(([id]) => id).sort();
    const record = () => tessellateState(probe, "KeyPreset", "record");
    const shortcutsrc = () => readFileSync(path.join(session.dirs.config, "kglobalshortcutsrc"), "utf8");
    /**
     * Waits until kglobalshortcutsrc has every line. KGlobalAccel saves it 500 ms after a change, so on a slow machine
     * a save can fall between an apply's or a restore's D-Bus calls and hold only some of their changes.
     */
    const saved = (...lines: RegExp[]) =>
        eventually(`kglobalshortcutsrc saved with ${lines.join(", ")}`, async () => { const text = shortcutsrc(); return lines.every((l) => l.test(text)); });
    const press = (key: string, modifiers: Modifier[]) => input.keyPress(key, modifiers);
    const active = (caption: string) => probe.waitFor((s) => windowByCaption(s, caption)?.id === s.activeWindow, { description: `${caption} active` });

    /** The Apply action, then the dialog's Apply; resolves once the record is complete. */
    async function apply(shot?: string): Promise<void> {
        await session.invokeShortcut(KEY_PRESET_ACTIONS.apply.name);
        const dialog = (await waitForKWinWindow(a11y, TITLE))!;
        if (shot) await screenshot(session, shot);
        const button = descendants(dialog).find((n) => n.role === "push button" && n.name === "Apply" && showing(n))!;
        await input.click(await centreOf(a11y, button));
        await waitForKWinWindow(a11y, TITLE, { gone: true });
        await eventually("a complete record", async () => recordFromText(await record())?.complete === true);
    }

    async function restore(): Promise<void> {
        await session.invokeShortcut(KEY_PRESET_ACTIONS.restore.name);
        await eventually("the record removed", async () => (await record()) === "");
    }

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, "test-artifacts/.build/key-preset-data");
        rmSync(data, { recursive: true, force: true });
        const mainQml = await installPackage(data);
        session = await plasmaSession("key-preset", { width: 1600, height: 900, extraEnv: A11Y_ENV });
        // The user's own changes: Quick Tile Left on a second key too, Window to Next Screen on another key.
        await setShortcutKeys(session.bus, "kwin", "Window Quick Tile Left", ["Meta+Left", "Meta+Alt+J"]);
        await setShortcutKeys(session.bus, "kwin", "Window to Next Screen", ["Meta+Shift+Right", "Meta+Alt+N"]);
        probe = await Probe.load(session);
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => session.lines.some((l) => l.endsWith(STARTED)));
        input = await inputFor(session);
        a11y = await a11yBus(session);
        before = await bindings();
    }, 300_000);

    afterAll(async () => {
        await session?.stop();
    });

    it("shows no dialog on start: the session says it was answered (the harness's default)", async () => {
        expect(await tessellateState(probe, "KeyPreset", "answered")).toBe("true");
        expect(await record()).toBe("");
        expect(PRESET.every((s) => before.get(`kwin/${s.name}`)?.length === 0)).toBe(true);
    });

    it("applies: takes exactly the preset's keys from the Plasma actions that have them, keeps their other keys, and saves it", { timeout: 60_000 }, async () => {
        await apply("1-dialog");
        const now = await bindings();
        expect(changedSince(now)).toEqual([...TAKEN_FROM, ...PRESET.map((s) => `kwin/${s.name}`)].sort());
        for (const s of PRESET) expect(now.get(`kwin/${s.name}`), s.name).toEqual([s.preset]);
        expect(now.get("kwin/Window Quick Tile Left")).toEqual(["Meta+Alt+J"]);
        expect(now.get("kwin/Window to Next Screen")).toEqual(["Meta+Alt+N"]);
        expect(now.get("kwin/Window Quick Tile Right")).toEqual([]);
        // Meta+G stays Overview's grid, Meta+F Tessellate's float (its own key, not the preset's).
        // The Overview effect, which has Grid View and Overview, needs OpenGL.
        if (rendersWithOpenGL()) {
            expect(now.get("kwin/Grid View")).toEqual(["Meta+G"]);
            expect(now.get("kwin/Overview")).toEqual(["Meta+W"]);
        }
        expect(now.get("kwin/Tessellate Toggle Float")).toEqual(["Meta+F"]);
        // The record holds every original, the customised ones included.
        const r = recordFromText(await record())!;
        expect(r.changes).toHaveLength(TAKEN_FROM.length + PRESET.length);
        // Saved as System Settings saves a shortcut (KGlobalAccel writes kglobalshortcutsrc within 500 ms).
        await saved(
            /\nWindow Quick Tile Left=Meta\+Alt\+J,Meta\+Left,/, /\nWindow to Next Screen=Meta\+Alt\+N,Meta\+Shift\+Right,/,
            /\nTessellate Focus Right=Meta\+Right,none,/, /\nWindow Quick Tile Right=none,Meta\+Right,/,
        );
    });

    it("then the keys work as real key presses: focus, move, switch desktop and float", { timeout: 60_000 }, async () => {
        for (const title of ["a", "b"]) await openTestWindow(session, { title, width: 400, height: 300 }, probe);
        await probe.waitFor((s) => s.windows.filter((w) => w.tile).length === 2, { description: "a and b tiled" });
        await active("b");
        await press("Left", ["Meta"]);
        await active("a");
        await press("Right", ["Meta"]);
        await active("b");
        const x = (caption: string) => windowByCaption(probe.latest(), caption)!.frame.x;
        await press("Left", ["Meta", "Shift"]);
        await probe.waitFor(() => x("b") < x("a"), { description: "b moved left of a" });
        const second = (await probe.invoke("createDesktop", { name: "Desktop 2" })) as string;
        const first = probe.latest().currentDesktop;
        await press("Right", ["Meta", "Ctrl"]);
        await probe.waitFor((s) => s.currentDesktop === second, { description: "the second desktop shown" });
        await press("Left", ["Meta", "Ctrl"]);
        await probe.waitFor((s) => s.currentDesktop === first && windowByCaption(s, "b")?.id === s.activeWindow, { description: "the first desktop shown, b active" });
        await press("F", ["Meta"]);
        await probe.waitFor((s) => windowByCaption(s, "b")?.tile === null, { description: "b floating" });
        await press("F", ["Meta"]);
        await probe.waitFor((s) => !!windowByCaption(s, "b")?.tile, { description: "b tiled again" });
        expect(messagesFromPackage(session)).toEqual([]);
    });

    it("applied again, changes nothing: no dialog, and the OSD says so", { timeout: 60_000 }, async () => {
        const was = await record();
        const osd = await session.bus.monitor("org.kde.plasmashell", "/org/kde/osdService");
        try {
            await session.invokeShortcut(KEY_PRESET_ACTIONS.apply.name);
            await osd.waitFor((s) => s.member === "org.kde.osdService.osdText" && s.args[1] === "Tiling keys already applied", { timeoutMs: 45_000, description: "the OSD" });
        } finally {
            osd.stop();
        }
        expect(await waitForKWinWindow(a11y, TITLE, { gone: true })).toBeUndefined();
        expect(await record()).toBe(was);
    });

    it("restores every binding as it was, the user's customisations included, and saves it", { timeout: 60_000 }, async () => {
        await restore();
        expect(changedSince(await bindings())).toEqual([]);
        await saved(/\nWindow Quick Tile Right=Meta\+Right,Meta\+Right,/, /\nTessellate Focus Right=none,none,/);
    });

    it("restores exactly after an apply interrupted half way", { timeout: 60_000 }, async () => {
        await apply();
        // As if KWin stopped half way: the record marked incomplete, half of the keys taken from Plasma's
        // actions (steps() takes keys first) and none given to Tessellate's yet.
        const r = recordFromText(await record())!;
        await setTessellateState(probe, "KeyPreset", "record", JSON.stringify({ ...r, complete: false }));
        const undone = r.changes.filter((c, i) => c.id.action.startsWith("Tessellate ") || i % 2 === 0);
        for (const c of undone) await setShortcutKeys(session.bus, c.id.component, c.id.action, before.get(`${c.id.component}/${c.id.action}`)!);
        expect(changedSince(await bindings()).length).toBeGreaterThan(0);
        await restore();
        expect(changedSince(await bindings())).toEqual([]);
    });
});

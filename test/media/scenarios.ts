// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The docs' media, one scenario per feature: each starts its own scene
// (stage.ts), sets it up, and films stills and clips with real windows, key
// presses and drags. A take's name is its file's in docs/images/.

import { addToPanel, evaluatePlasmaScript, sleep, startPlasmaShell, windowByCaption, type ProbeWindow, type Rect } from "../harness/index.js";
import { APPLET_ID, installApplet } from "../harness/package.js";
import { SETTINGS_PAGE } from "../../src/applet/main.js";
import type { DemoWindowOptions } from "./demo.js";
import { titleBar, type Stage, type StageOptions } from "./stage.js";

export interface Scenario {
    name: string;
    /** The stills and clips it makes. */
    takes: string[];
    stage: StageOptions;
    run(stage: Stage): Promise<void>;
}

export const EDITOR: DemoWindowOptions = { kind: "editor", title: "layout.ts — Editor" };
export const TERMINAL: DemoWindowOptions = { kind: "terminal", title: "~/tessellate — Terminal" };
export const NOTES: DemoWindowOptions = { kind: "notes", title: "Release notes — Notes" };
export const FILES: DemoWindowOptions = { kind: "files", title: "tessellate — Files" };

/** Evdev KEY_SLASH: Meta+/ is Tessellate's Next. */
const SLASH = 53;

/** The window's frame and `margin` more on each side (its shadow), within the screen. */
function around(w: ProbeWindow, screen: Rect, margin = 24): Rect {
    const x = Math.max(screen.x, w.frame.x - margin);
    const y = Math.max(screen.y, w.frame.y - margin);
    return {
        x, y,
        width: Math.min(screen.x + screen.width, w.frame.x + w.frame.width + margin) - x,
        height: Math.min(screen.y + screen.height, w.frame.y + w.frame.height + margin) - y,
    };
}

/**
 * Plasma's shell with its default panel, the clock taken off it (it would
 * change every minute), and the plain wallpaper; resolves with the panel's
 * frame once KWin has it (a while after plasmashell answers).
 */
async function plasma(stage: Stage): Promise<Rect> {
    await installApplet(stage.session);
    await startPlasmaShell(stage.session);
    const isPanel = (w: ProbeWindow) => w.resourceClass === "plasmashell" && w.frame.y > stage.screen.height / 2;
    const panel = async (): Promise<Rect> => {
        for (const deadline = Date.now() + 60_000; Date.now() < deadline; await sleep(500)) {
            const found = (await stage.probe.dump()).windows.find(isPanel);
            if (found) return found.frame;
        }
        throw new Error(`plasmashell's panel didn't map\n${stage.session.tail()}`);
    };
    // Changed only once plasmashell has shown its desktop and panel.
    await panel();
    await evaluatePlasmaScript(stage.session, [
        "panels()[0].widgets().forEach(function (w) { if (w.type === 'org.kde.plasma.digitalclock') w.remove(); });",
        "desktops().forEach(function (d) { d.wallpaperPlugin = 'org.kde.color'; d.currentConfigGroup = ['Wallpaper', 'org.kde.color', 'General']; d.writeConfig('Color', '43,58,74'); });",
    ].join("\n"));
    await stage.settle();
    return panel();
}

/** Editor on the left, Terminal over Notes on the right; Notes active. */
async function threeWindows(stage: Stage): Promise<void> {
    for (const w of [EDITOR, TERMINAL, NOTES]) await stage.open(w);
}

export const SCENARIOS: Scenario[] = [
    {
        name: "tiling",
        takes: ["tiling"],
        stage: { name: "tiling" },
        async run(stage) {
            await stage.clip("tiling", stage.screen, async (clip) => {
                await clip.hold(700);
                for (const w of [EDITOR, TERMINAL, NOTES]) {
                    await clip.cue({ text: "New window" });
                    await clip.act(() => stage.open(w));
                }
                await clip.hold(600);
            });
        },
    },
    {
        name: "focus",
        takes: ["focus"],
        stage: { name: "focus" },
        async run(stage) {
            await threeWindows(stage);
            await stage.clip("focus", stage.screen, async (clip) => {
                await clip.hold(500);
                // Meta+Right goes back to the Terminal, where the focus came from, not the Notes.
                for (const key of ["Up", "Left", "Right", "Down"]) await clip.press(key, ["Meta"], 700);
            });
        },
    },
    {
        name: "move",
        takes: ["move"],
        stage: { name: "move" },
        async run(stage) {
            await threeWindows(stage);
            await stage.clip("move", stage.screen, async (clip) => {
                await clip.hold(500);
                // Notes out of its column, past the Editor, then at the layout's edge the others regroup beside it.
                for (const key of ["Left", "Left", "Left"]) await clip.press(key, ["Meta", "Shift"]);
            });
        },
    },
    {
        name: "drag-drop",
        takes: ["drag-drop"],
        stage: { name: "drag-drop" },
        async run(stage) {
            await threeWindows(stage);
            await stage.clip("drag-drop", stage.screen, async (clip) => {
                await clip.hold(500);
                // The Terminal by its title bar onto the Editor's left part: KWin's outline shows where it will go.
                const from = titleBar(stage.window(TERMINAL.title));
                await clip.act(() => stage.glide(from), 0);
                await clip.cue({ text: "Drag" });
                await clip.act(() => stage.drag(from, [{ x: 100, y: 260 }], { release: false }), 900);
                await clip.cue({ text: "Drop" });
                await clip.act(() => stage.input.button("left", false), 1200);
            }, { cursor: true });
        },
    },
    {
        name: "stacks",
        takes: ["stacks"],
        stage: { name: "stacks" },
        async run(stage) {
            await stage.open(EDITOR);
            await stage.open(TERMINAL);
            await stage.clip("stacks", stage.screen, async (clip) => {
                await clip.hold(500);
                await clip.press("S", ["Meta"]);
                // New windows join the active stack.
                for (const w of [NOTES, FILES]) {
                    await clip.cue({ text: "New window" });
                    await clip.act(() => stage.open(w));
                }
                const bar = stage.probe.latest().windows.find((w) => w.caption === "Tabs")!.frame;
                await clip.click({ x: Math.round(bar.x + bar.width / 8), y: Math.round(bar.y + bar.height / 2) });
                await clip.press(SLASH, ["Meta"], 1200);
            }, { cursor: true });
        },
    },
    {
        name: "monocle",
        takes: ["monocle"],
        stage: { name: "monocle" },
        async run(stage) {
            await threeWindows(stage);
            await stage.clip("monocle", stage.screen, async (clip) => {
                await clip.hold(500);
                await clip.press("M", ["Meta"]);
                await clip.press(SLASH, ["Meta"]);
                await clip.press(SLASH, ["Meta"]);
                await clip.press("M", ["Meta"], 1200);
            });
        },
    },
    {
        name: "selection",
        takes: ["selection"],
        stage: { name: "selection" },
        async run(stage) {
            await threeWindows(stage);
            await stage.clip("selection", stage.screen, async (clip) => {
                await clip.hold(500);
                await clip.press("U", ["Meta"]);
                await clip.press("Left", ["Meta", "Shift"], 1200);
            });
        },
    },
    {
        name: "floating",
        takes: ["floating"],
        stage: { name: "floating" },
        async run(stage) {
            await threeWindows(stage);
            await stage.clip("floating", stage.screen, async (clip) => {
                await clip.hold(500);
                await clip.press("F", ["Meta"]);
                // Focus moves between floating and tiled windows; the floating one stays above.
                await clip.press("Left", ["Meta"]);
                await clip.press("Right", ["Meta"]);
                await clip.press("F", ["Meta"], 1200);
            });
        },
    },
    {
        name: "resize",
        takes: ["resize"],
        stage: { name: "resize" },
        async run(stage) {
            await threeWindows(stage);
            await stage.clickTitle(EDITOR.title);
            await stage.moveTo({ x: stage.screen.width - 1, y: Math.round(stage.screen.height / 2) });
            await stage.clip("resize", stage.screen, async (clip) => {
                await clip.hold(500);
                for (const key of ["Right", "Right", "Left"]) await clip.press(key, ["Meta", "Alt", "Shift"], 700);
            });
        },
    },
    {
        name: "toggle",
        takes: ["toggle"],
        stage: { name: "toggle", tessellate: false },
        async run(stage) {
            // Before Tessellate: the Editor snapped to the left half, the others where KWin put them.
            await stage.open({ ...EDITOR, width: 440, height: 340 });
            await stage.session.invokeShortcut("Window Quick Tile Left");
            await stage.until((s) => windowByCaption(s, EDITOR.title)?.quickTile !== null, "the Editor snapped left");
            await stage.open({ ...TERMINAL, width: 400, height: 260 });
            await stage.open({ ...NOTES, width: 380, height: 300 });
            await stage.startTessellate();
            await stage.settle();
            await stage.clip("toggle", stage.screen, async (clip) => {
                await clip.hold(900);
                await clip.press("Y", ["Meta"], 1300);
                await clip.press("Y", ["Meta"], 1300);
            });
        },
    },
    {
        name: "applet",
        takes: ["applet", "applet-popup"],
        stage: { name: "applet", width: 960, height: 640, wallpaper: false },
        async run(stage) {
            const panel = await plasma(stage);
            await addToPanel(stage.session, APPLET_ID, "Meta+Alt+J");
            await stage.open(EDITOR);
            await stage.open(TERMINAL);
            // The applet is the panel's last widget: its icon is at the floating
            // panel's right end. The clip checks that a click there toggles tiling.
            const at = { x: panel.x + panel.width - 29, y: panel.y + Math.round(panel.height / 2) };
            const tiled = (n: number) => stage.until((s) => s.windows.filter((w) => w.tile).length === n, `${n} windows tiled`);
            await stage.clip("applet", stage.screen, async (clip) => {
                await clip.hold(800);
                await clip.click(at, 1200);
                await tiled(0);
                await clip.click(at, 1200);
                await tiled(2);
            }, { cursor: true });
            // The popup: the window plasmashell opens for it.
            const before = new Set(stage.probe.latest().windows.map((w) => w.id));
            await stage.key("J", ["Meta", "Alt"]);
            await stage.until((s) => s.windows.some((w) => !before.has(w.id) && w.frame.height > 200), "the applet's popup");
            const popup = stage.probe.latest().windows.find((w) => !before.has(w.id) && w.frame.height > 200)!;
            await stage.still("applet-popup", around(popup, stage.screen));
        },
    },
    {
        name: "settings",
        takes: ["settings"],
        stage: { name: "settings", width: 1024, height: 768, kwinrc: ["[Script-tessellate]", "floatingClasses=kcm_kwin4_genericscripted"] },
        async run(stage) {
            stage.session.spawnClient("kcmshell6", SETTINGS_PAGE);
            // kcmshell6 takes the module's name as its app id.
            const isPage = (w: ProbeWindow) => w.resourceClass === "kcm_kwin4_genericscripted";
            await stage.until((s) => s.windows.some(isPage), "the settings page");
            const page = stage.probe.latest().windows.find(isPage)!;
            await stage.still("settings", around(page, stage.screen));
        },
    },
    {
        name: "tiling-keys",
        takes: ["tiling-keys"],
        stage: { name: "tiling-keys", width: 1024, height: 768, keyPresetDialog: true, tilingKeys: false },
        async run(stage) {
            await stage.until((s) => windowByCaption(s, "Tessellate: Tiling Keys") !== undefined, "the tiling keys dialog");
            await stage.still("tiling-keys", around(stage.window("Tessellate: Tiling Keys"), stage.screen));
        },
    },
];

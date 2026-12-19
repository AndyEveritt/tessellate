// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The docs' media, one scenario per feature: each starts its own scene
// (stage.ts), sets it up, and films stills and clips with real windows, key
// presses and drags. A take's name is its file's in docs/images/.

import {
    A11Y_ENV, a11yApp, a11yBus, addToPanel, evaluatePlasmaScript, eventually, extentsOf, findA11y, showing, windowByCaption,
    type A11yNode, type Modifier, type ProbeWindow, type Rect,
} from "../harness/index.js";
import { APPLET_ID } from "../harness/package.js";
import { SETTINGS_PAGE } from "../../src/applet/main.js";
import type { DemoWindowOptions } from "./demo.js";
import { titleBar, type Clip, type Stage, type StageOptions } from "./stage.js";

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
/** A second terminal, for a fifth window. */
const SECOND_TERMINAL: DemoWindowOptions = { kind: "terminal", title: "~/tessellate/src — Terminal" };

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

/** Editor on the left, Terminal over Notes on the right; Notes active. */
async function threeWindows(stage: Stage): Promise<void> {
    for (const w of [EDITOR, TERMINAL, NOTES]) await stage.open(w);
}

/** The cue "New window", then the window opens and the layout settles. */
async function newWindow(clip: Clip, stage: Stage, w: DemoWindowOptions, holdMs?: number): Promise<void> {
    await clip.cue({ text: "New window" });
    await clip.act(() => stage.open(w), holdMs);
}

export const SCENARIOS: Scenario[] = [
    {
        // The README's first image: the core features in one clip, brisker than the others.
        name: "overview",
        takes: ["overview"],
        // In Plasma, with its panel, and its OSD showing Tessellate's messages. Moving to another
        // desktop has a clip of its own: each switch would change the whole screen twice.
        stage: { name: "overview", plasma: true },
        async run(stage) {
            await stage.open(EDITOR);
            await stage.open(TERMINAL);
            // The Files at a size of its own, smaller than the screen, to float at.
            const files = { ...FILES, width: 440, height: 300 };
            await stage.clip("overview", stage.screen, async (clip) => {
                await clip.hold(600);
                // A new window splits the active one along its longer side.
                await newWindow(clip, stage, NOTES);
                // Meta+Right goes back to the Notes, where the focus came from, not the Terminal.
                await clip.press("Left", ["Meta"]);
                await clip.press("Right", ["Meta"]);
                // The Terminal and Notes column a quarter turn, a row, and back.
                await clip.press("O", ["Meta"]);
                await clip.press("O", ["Meta", "Shift"]);
                await newWindow(clip, stage, files);
                // The Files out of its corner: a column and the Files side by side, beside the Editor.
                await clip.press("Right", ["Meta", "Shift"]);
                // The column, selected, becomes a stack; Meta+/ shows its other tab.
                await clip.press("Left", ["Meta"]);
                await stage.until((s) => s.activeWindow === windowByCaption(s, TERMINAL.title)?.id, "Meta+Left focused the Terminal");
                await clip.press("U", ["Meta"]);
                await clip.press("S", ["Meta"]);
                await clip.press(SLASH, ["Meta"]);
                await clip.press("M", ["Meta"]);
                await clip.press("M", ["Meta"]);
                // The Files floats, is nudged, and tiles again, placed as a new window is: it splits the stack.
                await clip.press("Right", ["Meta"]);
                await stage.until((s) => s.activeWindow === windowByCaption(s, FILES.title)?.id, "Meta+Right focused the Files");
                await clip.press("F", ["Meta"]);
                await clip.press("Left", ["Meta", "Shift"]);
                await clip.press("F", ["Meta"]);
                // The Files by its title bar onto the Editor's upper part: the Editor makes room below, and the Files takes the space's shape.
                await clip.drag(titleBar(stage.window(FILES.title)), [{ x: 210, y: 70 }], 1500, { dropAfterMs: 600 });
            }, { holdMs: 450, cursor: true });
        },
    },
    {
        name: "tiling",
        takes: ["tiling"],
        stage: { name: "tiling" },
        async run(stage) {
            await stage.clip("tiling", stage.screen, async (clip) => {
                await clip.hold(700);
                for (const w of [EDITOR, TERMINAL, NOTES]) await newWindow(clip, stage, w);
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
                for (const key of ["Up", "Left", "Right", "Down"]) await clip.press(key, ["Meta"]);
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
                await clip.press("Left", ["Meta", "Shift"]);
                await clip.press("Left", ["Meta", "Shift"]);
                await clip.press("Left", ["Meta", "Shift"], 1200);
            });
        },
    },
    {
        name: "layouts",
        takes: ["layouts"],
        stage: { name: "layouts" },
        async run(stage) {
            // Each new window halves the active one: the Editor, the Terminal over the Notes and the Files; the Files active.
            for (const w of [EDITOR, TERMINAL, NOTES, FILES]) await stage.open(w);
            await stage.clip("layouts", stage.screen, async (clip) => {
                await clip.hold(500);
                // The Files out of its corner to the right edge: three side by side, the middle one a column.
                await clip.press("Right", ["Meta", "Shift"], 600, { times: 2 });
                // The Terminal across the top, over the other three side by side.
                await clip.press("Left", ["Meta"]);
                await stage.until((s) => s.activeWindow === windowByCaption(s, TERMINAL.title)?.id, "Meta+Left focused the Terminal");
                await clip.press("Up", ["Meta", "Shift"]);
                // A new window splits the Terminal: two over three.
                await newWindow(clip, stage, SECOND_TERMINAL);
                // The new window swaps with the one below it, each tile keeping its size.
                await clip.press("Down", ["Meta", "Ctrl", "Alt", "Shift"], 1200);
            });
        },
    },
    {
        name: "rotate",
        takes: ["rotate"],
        stage: { name: "rotate" },
        async run(stage) {
            await threeWindows(stage);
            await stage.clip("rotate", stage.screen, async (clip) => {
                await clip.hold(500);
                // The Terminal and Notes column a quarter turn clockwise, twice: a row, then a column upside down.
                await clip.press("O", ["Meta"]);
                await clip.press("O", ["Meta"]);
                // Counterclockwise twice turns it back.
                await clip.press("O", ["Meta", "Shift"], 600, { times: 2 });
                // With the column selected, the group around it turns: the Editor goes above it.
                await clip.press("U", ["Meta"]);
                await clip.press("O", ["Meta"]);
                // And back.
                await clip.press("O", ["Meta", "Shift"], 1200);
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
                // The Terminal by its title bar onto the Editor's left part: the Editor makes room, and the Terminal takes the space's shape.
                await clip.drag(titleBar(stage.window(TERMINAL.title)), [{ x: 100, y: 260 }], 1200, { dropAfterMs: 700 });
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
                const tab = (i: number) => ({ x: Math.round(bar.x + (bar.width * (2 * i + 1)) / 6), y: Math.round(bar.y + bar.height / 2) });
                await clip.click(tab(0));
                await clip.press(SLASH, ["Meta"]);
                // The Files tab out of the bar onto the Editor's lower part: KWin's outline shows it going below the Editor.
                await clip.drag(tab(2), [{ x: 200, y: 430 }], 1200, { dropAfterMs: 700 });
            }, { cursor: true });
        },
    },
    {
        name: "stacks-move",
        takes: ["stacks-move"],
        stage: { name: "stacks-move" },
        async run(stage) {
            await threeWindows(stage);
            await stage.clip("stacks-move", stage.screen, async (clip) => {
                await clip.hold(500);
                // The right column selected, then stacked: each of its windows a tab, the first one shown.
                await clip.press("U", ["Meta"]);
                await clip.press("S", ["Meta"]);
                // The Editor moved into the stack, its only neighbour, as the first tab (docs/cosmic-tiling-rules.md M3),
                // then out of it below: Up and Down always take the tab out (S2).
                await clip.press("Left", ["Meta"]);
                await clip.press("Right", ["Meta", "Shift"]);
                await clip.press("Down", ["Meta", "Shift"], 1200);
            });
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
                // The right column, then the next group up (the whole layout), then back down to the column.
                await clip.press("U", ["Meta"]);
                await clip.press("U", ["Meta"]);
                await clip.press("U", ["Meta", "Shift"]);
                // The column moves as one.
                await clip.press("Left", ["Meta", "Shift"], 1200);
            });
        },
    },
    {
        name: "floating",
        takes: ["floating"],
        stage: { name: "floating" },
        async run(stage) {
            // The Notes smaller than the others: floated, it gets back its size from before it tiled, and leaves room around it.
            for (const w of [EDITOR, TERMINAL, { ...NOTES, width: 400, height: 250 }]) await stage.open(w);
            const resize: Modifier[] = ["Meta", "Alt", "Shift"];
            await stage.clip("floating", stage.screen, async (clip) => {
                await clip.hold(500);
                await clip.press("F", ["Meta"]);
                // Nudged left, then dragged by its title bar (KWin's own move) to the bottom left, above the tiled windows.
                await clip.press("Left", ["Meta", "Shift"], 600, { times: 3 });
                const notes = stage.window(NOTES.title).frame;
                const from = titleBar({ frame: notes });
                await clip.drag(from, [{ x: from.x + 32 - notes.x, y: from.y + stage.screen.height - 32 - notes.y - notes.height }], 600, { steps: 30, stepMs: 60 });
                // Wider, then shorter; then tiled again.
                await clip.press("Right", resize, 600, { times: 2 });
                await clip.press("Up", resize);
                await clip.press("F", ["Meta"], 1200);
            }, { cursor: true });
        },
    },
    {
        name: "resize",
        // Two clips: a step that resizes every window costs about 600 KiB of
        // GIF (each frame of its animation changes the whole screen), so one
        // clip with them all would be twice the size of the others.
        takes: ["resize", "resize-drag"],
        // Smaller minimum window sizes than the defaults (360x240): on this
        // 832x520 screen those leave a window a step or two to grow, and the
        // clip would show the resize stop almost at once.
        stage: { name: "resize", kwinrc: ["[Script-tessellate]", "minimumWindowWidth=160", "minimumWindowHeight=100"] },
        async run(stage) {
            await threeWindows(stage);
            await stage.clickTitle(EDITOR.title);
            await stage.park();
            const resize: Modifier[] = ["Meta", "Alt", "Shift"];
            await stage.clip("resize", stage.screen, async (clip) => {
                await clip.hold(500);
                // The Editor wider, step by step; the opposite arrow takes the last step back.
                await clip.press("Right", resize, 600, { times: 2 });
                await clip.press("Left", resize);
                // Over to the right column: from the full-height Editor, focus goes to the upper of
                // the two (the tie goes up, docs/cosmic-tiling-rules.md §4), and the Terminal grows down.
                await clip.press("Right", ["Meta"]);
                await stage.until((s) => s.activeWindow === windowByCaption(s, TERMINAL.title)?.id, "Meta+Right focused the Terminal");
                await clip.press("Down", resize, 1200);
            });
            // The edge between the Editor and the right column, dragged with the mouse.
            const [editor, right] = [stage.window(EDITOR.title).frame, stage.window(TERMINAL.title).frame];
            const edge = { x: Math.round((editor.x + editor.width + right.x) / 2), y: Math.round(stage.screen.height * 0.4) };
            await stage.clip("resize-drag", stage.screen, async (clip) => {
                await clip.hold(500);
                await clip.drag(edge, [{ x: edge.x - 160, y: edge.y }], 1200, { steps: 20, stepMs: 40 });
            }, { cursor: true });
        },
    },
    {
        // The largest tiled window on a wide screen (21:9, shown smaller in the README):
        // one window opens centred at that width, a second widens the layout to two, and a
        // third fills the screen.
        name: "wide",
        takes: ["wide"],
        stage: { name: "wide", width: 1248, height: 520, kwinrc: ["[Script-tessellate]", "limitWindowWidth=true", "maxWindowWidth=440"] },
        async run(stage) {
            await stage.clip("wide", stage.screen, async (clip) => {
                await clip.hold(700);
                for (const w of [EDITOR, TERMINAL, NOTES]) await newWindow(clip, stage, w);
                await clip.hold(600);
            });
        },
    },
    {
        name: "screens",
        takes: ["screens"],
        // Two screens side by side, filmed together.
        stage: { name: "screens", layout: [{ x: 0, y: 0, width: 640, height: 400 }, { x: 640, y: 0, width: 640, height: 400 }] },
        async run(stage) {
            // The Files on the right screen (a new window opens on the pointer's, KWIN-NOTES.md 173), the others on the left; Notes active.
            const right = stage.outputs[1]!;
            await stage.moveTo({ x: right.x + right.width / 2, y: right.y + right.height / 2 });
            await stage.open(FILES);
            await stage.park();
            await threeWindows(stage);
            await stage.clip("screens", stage.screen, async (clip) => {
                await clip.hold(600);
                // Past the layout's edge the focus goes on to the other screen, and back.
                await clip.press("Right", ["Meta"]);
                await clip.press("Left", ["Meta"]);
                // The selected column over, keeping its shape; stacked there, and the stack, selected, back.
                await clip.press("U", ["Meta"]);
                await clip.press("Right", ["Meta", "Ctrl", "Alt"], 800);
                await clip.press("S", ["Meta"], 800);
                await clip.press("U", ["Meta"]);
                await clip.press("Left", ["Meta", "Ctrl", "Alt"], 1200);
            });
        },
    },
    {
        name: "desktops",
        takes: ["desktops"],
        stage: { name: "desktops", plasma: true, desktops: 2 },
        async run(stage) {
            await threeWindows(stage);
            await stage.clip("desktops", stage.screen, async (clip) => {
                await clip.hold(700);
                // Tessellate follows the window to desktop 2, where it fills the screen, and back.
                await clip.press("Right", ["Meta", "Ctrl", "Shift"], 1000);
                await clip.press("Left", ["Meta", "Ctrl", "Shift"], 1000);
                // The selected column goes over, keeping its shape; the pager shows each desktop's windows.
                await clip.press("U", ["Meta"]);
                await clip.press("Right", ["Meta", "Ctrl", "Shift"], 1500);
            });
        },
    },
    {
        // The dynamicDesktops setting: the pager grows a column, then a row, as
        // the Files moves past the grid's edge, and shrinks back as it returns.
        name: "dynamic-desktops",
        takes: ["dynamic-desktops"],
        stage: { name: "dynamic-desktops", plasma: true, desktops: 3, kwinrc: ["[Script-tessellate]", "dynamicDesktops=true"] },
        async run(stage) {
            // The pager is the clip's subject. In the default panel a grid of
            // two rows is too small to read, and a taller panel at the bottom
            // would put the pager under the cues. So the panel goes to the top
            // and is made taller, as its edit mode can do.
            await evaluatePlasmaScript(stage.session, "var p = panels()[0]; p.location = 'top'; p.height = 64;");
            await stage.until((s) => s.windows.some((w) => w.resourceClass === "plasmashell" && w.frame.y < 20 && w.frame.height >= 60), "the panel at the top");
            await stage.settle();
            // The Editor and Terminal on desktop 1, the Notes on 2, and the Files alone on 3, so each desktop it leaves is empty.
            const show = async (n: number) => {
                const desktop = stage.probe.latest().desktops[n - 1]!.id;
                await stage.probe.invoke("setDesktop", { desktop });
                await stage.until((s) => s.currentDesktop === desktop, `desktop ${n} shown`);
            };
            await stage.open(EDITOR);
            await stage.open(TERMINAL);
            await show(2);
            await stage.open(NOTES);
            await show(3);
            await stage.open(FILES);
            // The grid has `columns` and `rows`, and the Files is on its desktop `n`, shown.
            const grid = (columns: number, rows: number, n: number) => stage.until((s) => {
                const files = windowByCaption(s, FILES.title);
                return s.desktopGrid.columns === columns && s.desktopGrid.rows === rows && s.desktops.length === columns * rows
                    && files?.desktops.join() === s.desktops[n - 1]!.id && s.currentDesktop === s.desktops[n - 1]!.id;
            }, `${columns}x${rows} desktops, the Files on desktop ${n}`);
            await grid(3, 1, 3);
            await stage.clip("dynamic-desktops", stage.screen, async (clip) => {
                await clip.hold(800);
                // A column on the right, then a row below: the Files on desktop 4, then 8.
                await clip.press("Right", ["Meta", "Ctrl", "Shift"], 1200);
                await grid(4, 1, 4);
                await clip.press("Down", ["Meta", "Ctrl", "Shift"], 1200);
                await grid(4, 2, 8);
                // Back left to desktop 7, which is 6 once the empty column on the right goes; then up to desktop 3, and the empty row goes.
                await clip.press("Left", ["Meta", "Ctrl", "Shift"], 1200);
                await grid(3, 2, 6);
                await clip.press("Up", ["Meta", "Ctrl", "Shift"], 1500);
                await grid(3, 1, 3);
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
                await clip.hold(700);
                await clip.press("Y", ["Meta"], 1000);
                await clip.press("Y", ["Meta"], 1200);
            });
        },
    },
    {
        // The README's Installing and Turning it on sections. Tessellate is
        // downloaded but not installed. The clip opens System Settings from the
        // application launcher and goes to the KWin Scripts page. There it
        // installs the file from ~/Downloads, ticks Tessellate and applies,
        // and every window tiles, System Settings too.
        name: "installing",
        takes: ["installing"],
        stage: {
            name: "installing", width: 1024, height: 800, plasma: true, tessellate: false, downloaded: true,
            // The accessibility bus finds the controls to click. Without the
            // Plasma session's variables, the apps don't use Plasma's dialogs
            // and the KWin Scripts list draws no checkboxes.
            extraEnv: { ...A11Y_ENV, XDG_CURRENT_DESKTOP: "KDE", KDE_FULL_SESSION: "true", KDE_SESSION_VERSION: "6" },
            // A blinking text cursor in the search fields would keep the screen from settling.
            kdeglobals: ["[KDE]", "CursorBlinkRate=0"],
        },
        async run(stage) {
            await stage.open({ ...EDITOR, width: 440, height: 340 });
            await stage.open({ ...TERMINAL, width: 400, height: 260 });
            const a11y = await a11yBus(stage.session);
            const app = async (name: string): Promise<A11yNode> => {
                let found: A11yNode | undefined;
                await eventually(`${name} on the accessibility bus`, async () => (found = await a11yApp(a11y, name)) !== undefined, 60_000);
                return found!;
            };
            // A control's rectangle on screen. Its extents are relative to the
            // client area of its window, except for plasmashell's, which
            // knows where its windows are.
            const control = async (what: string, from: A11yNode, match: (n: A11yNode) => boolean, window?: (w: ProbeWindow) => boolean): Promise<Rect> => {
                let found: A11yNode | undefined;
                await eventually(what, async () => (found = await findA11y(a11y, from, (n) => match(n) && showing(n), { under: showing })) !== undefined, 30_000);
                const e = await extentsOf(a11y, found!);
                const client = window === undefined ? { x: 0, y: 0 } : stage.probe.latest().windows.find(window)!.client;
                return { x: Math.round(client.x) + e.x, y: Math.round(client.y) + e.y, width: e.width, height: e.height };
            };
            const named = (role: string, name: string) => (n: A11yNode) => n.role === role && n.name === name;
            const find = (from: A11yNode, role: string, name: string, window?: (w: ProbeWindow) => boolean) => control(`${role} "${name}"`, from, named(role, name), window);
            const centre = (r: Rect) => ({ x: r.x + Math.round(r.width / 2), y: r.y + Math.round(r.height / 2) });
            const isSettings = (w: ProbeWindow) => w.resourceClass === "systemsettings";
            const isDialog = (w: ProbeWindow) => isSettings(w) && w.caption.startsWith("Import KWin Script");
            const main = (w: ProbeWindow) => isSettings(w) && !isDialog(w);
            const shell = await app("plasmashell");
            const launcher = await control("the application launcher", shell, (n) => n.name === "Application Launcher");
            await stage.clip("installing", stage.screen, async (clip) => {
                await clip.hold(600);
                await clip.click(centre(launcher), 400);
                await clip.type("settings", 400);
                await clip.press("Return", [], 0);
                await stage.until((s) => s.windows.some((w) => isSettings(w) && w.caption.endsWith("System Settings")), "System Settings");
                await stage.settle();
                await clip.hold(500);
                const settings = await app("systemsettings");
                // Window Management is further down the sidebar.
                const sidebar = await find(settings, "list item", "Keyboard", main);
                await clip.scroll(centre(sidebar), 5, 400);
                // The list items scrolled into view aren't on the accessibility
                // bus, but their section's heading is: Window Management is the
                // third item under it, each item as tall as Keyboard's.
                const heading = await control("the heading Apps & Windows", settings, (n) => n.role === "heading" && n.name.replace(/\s+/g, " ") === "Apps Windows", main);
                await clip.click({ x: sidebar.x + Math.round(sidebar.width / 2), y: heading.y + heading.height + Math.round(2.5 * sidebar.height) }, 500);
                await clip.click(centre(await find(settings, "list item", "KWin Scripts", main)), 500);
                await clip.click(centre(await find(settings, "push button", "Install from File…", main)), 500);
                await stage.until((s) => s.windows.some(isDialog), "the file dialog");
                // The dialog opens in the home folder. Return opens the selected Downloads folder.
                await clip.click(centre(await find(settings, "tree item", "Downloads", isDialog)), 300);
                await clip.press("Return", [], 400);
                await clip.click(centre(await find(settings, "tree item", "tessellate.kwinscript", isDialog)), 400);
                await clip.click(centre(await find(settings, "push button", "Open", isDialog)), 800);
                // The checkbox is at the start of Tessellate's row.
                const row = await find(settings, "check box", "Tessellate", main);
                await clip.click({ x: row.x + 20, y: row.y + Math.round(row.height / 2) }, 500);
                // Every window tiles, System Settings too, and the clip ends once all of them have settled.
                await clip.click(centre(await find(settings, "push button", "Apply", main)), 0);
                await stage.until((s) => s.windows.filter((w) => w.normal && w.tile).length === 3, "all three windows tiled");
                await stage.settle();
                await clip.hold(2000);
            }, { cursor: true });
        },
    },
    {
        name: "applet",
        takes: ["applet", "applet-popup"],
        stage: { name: "applet", width: 960, height: 640, plasma: true },
        async run(stage) {
            const panel = stage.panel!;
            await addToPanel(stage.session, APPLET_ID, "Meta+Alt+J");
            await stage.open(EDITOR);
            await stage.open(TERMINAL);
            // The applet is the panel's last widget: its icon is at the floating
            // panel's right end. The clip checks that a click there toggles tiling.
            const at = { x: panel.x + panel.width - 29, y: panel.y + Math.round(panel.height / 2) };
            const tiled = (n: number) => stage.until((s) => s.windows.filter((w) => w.tile).length === n, `${n} windows tiled`);
            await stage.clip("applet", stage.screen, async (clip) => {
                await clip.hold(800);
                await clip.click(at, 1000);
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
        // Plasma's Animations page with Window minimize set to None, as the
        // README recommends: the same kwinrc keys its terminal commands write.
        name: "minimise-animation",
        takes: ["minimise-animation"],
        stage: {
            // At normal speed: the page shows KWin's animation speed, which a slowed stage would set to Slow.
            name: "minimise-animation", width: 1024, height: 768, slowdown: 1,
            kwinrc: ["[Plugins]", "squashEnabled=false", "magiclampEnabled=false", "[Script-tessellate]", "floatingClasses=kcm_animations"],
        },
        async run(stage) {
            stage.session.spawnClient("kcmshell6", ["kcm_animations"]);
            // kcmshell6 takes the module's name as its app id.
            const isPage = (w: ProbeWindow) => w.resourceClass === "kcm_animations";
            await stage.until((s) => s.windows.some(isPage), "the animations page");
            const page = stage.probe.latest().windows.find(isPage)!;
            await stage.still("minimise-animation", around(page, stage.screen));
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

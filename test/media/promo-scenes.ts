// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The release video's footage (promo.ts): a few sessions, each a scene of
// its own (stage.ts) that films a chain of takes, one per shot. Each take
// starts where the one before it ended, on the same windows, so the cut
// flows; a window only appears when it opens on camera. Filmed at
// 1920x1080 device pixels (1280x720 logical at scale 1.5), or square at
// 1080x1080 for the teaser. The choreography follows the README's
// scenarios (scenarios.ts), with shorter holds so the video moves briskly.

import {
    a11yApp, a11yBus, A11Y_ENV, addToPanel, eventually, extentsOf, findA11y, showing, sleep, windowByCaption,
    type A11yNode, type Point, type ProbeState, type ProbeWindow, type Rect,
} from "../harness/index.js";
import { APPLET_ID, run } from "../harness/package.js";
import type { DemoWindowOptions } from "./demo.js";
import { EDITOR, FILES, NOTES, TERMINAL } from "./scenarios.js";
import { titleBar, type Clip, type Stage, type StageOptions } from "./stage.js";

/** One session: its stage, and the takes it films, in order (each `promo-<name>`). */
export interface PromoScene {
    name: string;
    stage: StageOptions;
    takes: string[];
    run(stage: Stage): Promise<void>;
}

/** The desktop's logical size at SCALE: 1920x1080 device pixels. */
const WIDE = { width: 1280, height: 720 };
/** The teaser's: 1080x1080 device pixels. */
const SQUARE = { width: 720, height: 720 };
const SCALE = 1.5;
/** How long each step's result shows before the next cue, in playback ms: brisker than the README's clips. */
const HOLD_MS = 300;
/** Where the chaos take's snap starts, in ms of playback: on a bar (promo.ts cuts on it). */
export const SNAP_MS = 4000;
/** How long a cue shows before its input, in playback ms: shorter than the README's clips (the cue stays up through the result). */
const CUE_MS = 300;
/** Every clip's pace. */
const PACE = { holdMs: HOLD_MS, cueMs: CUE_MS };
/**
 * KDE's minimise animations off, as the README recommends (The minimise
 * animation): stacks and monocle minimise windows, which would play them.
 */
const NO_MINIMISE_ANIMATION = ["[Plugins]", "squashEnabled=false", "magiclampEnabled=false"];
/** Smaller minimum window sizes than the defaults, so a resize has room on this screen (as the README's resize scenario). */
const SMALL_MINIMUMS = ["minimumWindowWidth=160", "minimumWindowHeight=100"];

const SECOND_TERMINAL: DemoWindowOptions = { kind: "terminal", title: "~/tessellate/src — Terminal" };
const SECOND_NOTES: DemoWindowOptions = { kind: "notes", title: "Ideas — Notes" };
const SECOND_FILES: DemoWindowOptions = { kind: "files", title: "Downloads — Files" };
/** Evdev KEY_SLASH: Meta+/ is Tessellate's Next. */
const SLASH = 53;

export const take = (name: string) => `promo-${name}`;

/** The cue "New window", then the window opens and the layout settles. */
async function newWindow(clip: Clip, stage: Stage, w: DemoWindowOptions, holdMs?: number): Promise<void> {
    await clip.cue({ text: "New window" });
    await clip.act(() => stage.open(w), holdMs);
}

/** The screen less Plasma's panel, if any. */
function workArea(stage: Stage): Rect {
    const panel = stage.panel;
    return panel ? { ...stage.screen, height: panel.y - stage.screen.y } : stage.screen;
}

/** The tiled windows on the current desktop. */
function tiled(s: ProbeState): ProbeWindow[] {
    return s.windows.filter((w) => w.normal && w.tile !== null && !w.minimized && (s.currentDesktop === null || w.desktops.includes(s.currentDesktop)));
}

/**
 * Opens the windows with tiling turned off on the desktop (Meta+Y after the
 * first), each at its place and size in fractions of the work area
 * ([x, y, width, height]), each above the one before; the last one is active.
 */
async function untiled(stage: Stage, windows: [DemoWindowOptions, [number, number, number, number]][]): Promise<void> {
    const area = workArea(stage);
    for (const [i, [w]] of windows.entries()) {
        await stage.open(w);
        if (i > 0) continue;
        // Tiling off on this desktop, so the others open where KWin puts them.
        await stage.key("Y", ["Meta"]);
        await stage.until((s) => windowByCaption(s, w.title)?.tile === null, "tiling off");
    }
    for (const [w, [x, y, width, height]] of windows) {
        const rect = { x: Math.round(area.x + x * area.width), y: Math.round(area.y + y * area.height), width: Math.round(width * area.width), height: Math.round(height * area.height) };
        await stage.probe.invoke("setFrame", { caption: w.title, rect });
    }
    // Activated in order, so each is above the one before (a click on a title bar could land on another window).
    for (const [w] of windows) {
        await stage.probe.invoke("activate", { caption: w.title });
        await stage.until((s) => s.activeWindow === windowByCaption(s, w.title)?.id, `${w.title} active`);
    }
}

/** Four windows overlapping at assorted sizes and places, tiling off; the clip's Meta+Y tiles them all at SNAP_MS. */
async function chaos(stage: Stage, name: string): Promise<void> {
    await untiled(stage, [
        [EDITOR, [0.04, 0.05, 0.5, 0.62]],
        [NOTES, [0.6, 0.07, 0.36, 0.56]],
        [FILES, [0.14, 0.42, 0.44, 0.5]],
        [TERMINAL, [0.46, 0.36, 0.46, 0.5]],
    ]);
    await stage.park();
    // Until Plasma's OSD from turning tiling off has gone: it isn't a window the probe sees, so the screen must stay still for a while.
    await stage.settle(stage.screen, 5000);
    await stage.clip(take(name), stage.screen, async (clip) => {
        await clip.hold(SNAP_MS - CUE_MS);
        await clip.press("Y", ["Meta"], 1500);
    }, PACE);
}

/** The active window's group stacked as tabs, and the next tab shown. */
async function stacks(stage: Stage, name: string): Promise<void> {
    await stage.clip(take(name), stage.screen, async (clip) => {
        await clip.hold(200);
        await clip.press("U", ["Meta"]);
        await clip.press("S", ["Meta"], 500);
        await clip.press(SLASH, ["Meta"], 500);
    }, PACE);
}

/** Monocle on (Plasma's OSD says which window of how many), then unless `short`, the next window and monocle off again. */
async function monocle(stage: Stage, name: string, short = false): Promise<void> {
    await stage.clip(take(name), stage.screen, async (clip) => {
        await clip.hold(200);
        await clip.press("M", ["Meta"], 700);
        if (short) return;
        await clip.press(SLASH, ["Meta"], 600);
        await clip.press("M", ["Meta"], 500);
    }, PACE);
}

/** Over to desktop 2, empty, where new windows tile as they open. */
async function newDesktop(stage: Stage, name: string, windows: DemoWindowOptions[]): Promise<void> {
    const second = stage.probe.latest().desktops[1]!.id;
    await stage.clip(take(name), stage.screen, async (clip) => {
        await clip.hold(200);
        await clip.press("Right", ["Meta", "Ctrl"], 300);
        await stage.until((s) => s.currentDesktop === second, "desktop 2");
        for (const w of windows) await newWindow(clip, stage, w, 250);
        await clip.hold(300);
    }, PACE);
}

/** A rectangle's centre. */
const centre = (r: Rect): Point => ({ x: r.x + Math.round(r.width / 2), y: r.y + Math.round(r.height / 2) });

/** Writes one of Tessellate's settings into the session's kwinrc, as the settings page or kwriteconfig6 does; Tessellate reads it within a second. */
async function setting(stage: Stage, key: string, value: string): Promise<void> {
    await run("kwriteconfig6", ["--file", "kwinrc", "--group", "Script-tessellate", "--key", key, value], { XDG_CONFIG_HOME: stage.session.dirs.config });
}

/**
 * The main video's session: Plasma with its panel (the applet on it) and two
 * desktops. Four windows untiled, tiled with Meta+Y; driven with keys and
 * the mouse; stacked, monocle, floated, without title bars; then desktop 2,
 * where new windows tile and one moves back to desktop 1; and the applet's
 * popup, whose gap setting changes the layout as it is clicked.
 */
const DESKTOP: PromoScene = {
    name: "desktop",
    takes: ["chaos", "keyboard", "mouse", "stacks", "monocle", "floating", "title-bars", "new-windows", "desktops", "applet"].map(take),
    stage: {
        name: take("desktop"), ...WIDE, scale: SCALE, plasma: true, desktops: 2,
        kwinrc: [...NO_MINIMISE_ANIMATION, "[Script-tessellate]", ...SMALL_MINIMUMS],
        // The accessibility bus finds the applet popup's gap control.
        extraEnv: A11Y_ENV,
    },
    async run(stage) {
        await addToPanel(stage.session, APPLET_ID, "Meta+Alt+J");
        await chaos(stage, "chaos");

        await stage.clip(take("keyboard"), stage.screen, async (clip) => {
            await clip.hold(200);
            for (const key of ["Left", "Up", "Right"]) await clip.press(key, ["Meta"]);
            await clip.press("Left", ["Meta", "Shift"], 500);
            await clip.press("O", ["Meta"], 500);
            await clip.press("Right", ["Meta", "Alt", "Shift"], 500, { times: 2, betweenMs: 150 });
        }, PACE);

        await stage.clip(take("mouse"), stage.screen, async (clip) => {
            await clip.hold(200);
            // The rightmost window by its title bar onto the leftmost one's left part: the leftmost makes room.
            const windows = tiled(stage.probe.latest());
            const byX = [...windows].sort((a, b) => a.frame.x - b.frame.x || a.frame.y - b.frame.y);
            const [target, moved] = [byX[0]!, byX.at(-1)!];
            const to = { x: Math.round(target.frame.x + target.frame.width * 0.12), y: centre(target.frame).y };
            await clip.drag(titleBar(moved), [to], 500, { dropAfterMs: 400 });
            await stage.until((s) => windowByCaption(s, moved.caption)!.frame.x < target.frame.x + target.frame.width / 2, `${moved.caption} dropped`);
            await stage.settle();
            // The border between the two widest windows side by side, dragged into the wider one: both resize.
            const { a, b, edge } = border(tiled(stage.probe.latest()));
            const dx = a.frame.width > b.frame.width ? -180 : 180;
            await clip.drag(edge, [{ x: edge.x + dx, y: edge.y }], 700, { steps: 20, stepMs: 35 });
            await stage.until((s) => Math.abs(windowByCaption(s, a.caption)!.frame.width - a.frame.width) > 100, "the border dragged");
        }, { ...PACE, cursor: true });
        await stage.park();

        await stacks(stage, "stacks");
        await monocle(stage, "monocle");

        await stage.clip(take("floating"), stage.screen, async (clip) => {
            await clip.hold(200);
            await clip.press("F", ["Meta"], 400);
            await clip.press("Left", ["Meta", "Shift"], HOLD_MS, { times: 3, betweenMs: 80 });
            await clip.press("F", ["Meta"], 500);
        }, PACE);

        await stage.clip(take("title-bars"), stage.screen, async (clip) => {
            await clip.hold(200);
            const count = tiled(stage.probe.latest()).length;
            const bars = (hidden: boolean) => stage.until((s) => tiled(s).filter((w) => w.noBorder === hidden).length === count, hidden ? "title bars hidden" : "title bars back");
            await clip.cue({ text: "Setting: Hide title bars" });
            await clip.act(async () => {
                await setting(stage, "hideTitleBars", "true");
                await bars(true);
            }, 900);
            await clip.cue({ text: "Setting: Show title bars" });
            await clip.act(async () => {
                await setting(stage, "hideTitleBars", "false");
                await bars(false);
            }, 400);
        }, PACE);

        await newDesktop(stage, "new-windows", [SECOND_TERMINAL, SECOND_NOTES, SECOND_FILES]);

        // The active window to desktop 1; Tessellate follows it there, where it joins the others.
        const first = stage.probe.latest().desktops[0]!.id;
        await stage.clip(take("desktops"), stage.screen, async (clip) => {
            await clip.hold(200);
            await clip.press("Left", ["Meta", "Ctrl", "Shift"], 900);
            await stage.until((s) => s.currentDesktop === first, "back on desktop 1");
        }, PACE);

        // The applet's popup, then its gap made wider a pixel a click: the layout follows each change.
        const a11y = await a11yBus(stage.session);
        let shell: A11yNode | undefined;
        await eventually("plasmashell on the accessibility bus", async () => (shell = await a11yApp(a11y, "plasmashell")) !== undefined, 60_000);
        await stage.clip(take("applet"), stage.screen, async (clip) => {
            await clip.hold(200);
            await clip.press("J", ["Meta", "Alt"], 500);
            let gap: A11yNode | undefined;
            await eventually("the gap control", async () => (gap = await findA11y(a11y, shell!, (n) => n.name === "Gap between windows, in pixels" && showing(n), { under: showing })) !== undefined, 30_000);
            const box = await extentsOf(a11y, gap!);
            // The spin box's + is at its right end.
            const plus = { x: box.x + box.width - Math.round(box.height / 2), y: box.y + Math.round(box.height / 2) };
            clip.segments.push({ kind: "cue", cue: null });
            await clip.act(() => stage.glide(plus), 0);
            await clip.cue({ text: "Click ×12" });
            await clip.act(async () => {
                for (let i = 0; i < 12; i++) {
                    await stage.input.click(plus);
                    await sleep(120);
                }
            }, 1200);
        }, { ...PACE, cursor: true });
    },
};

/** The border between the two windows side by side that share the longest edge: the two, and a point in its middle. */
function border(windows: ProbeWindow[]): { a: ProbeWindow; b: ProbeWindow; edge: Point } {
    let best: { a: ProbeWindow; b: ProbeWindow; edge: Point; length: number } | undefined;
    for (const a of windows) {
        for (const b of windows) {
            const gap = b.frame.x - (a.frame.x + a.frame.width);
            if (gap < 0 || gap > 40) continue;
            const top = Math.max(a.frame.y, b.frame.y);
            const length = Math.min(a.frame.y + a.frame.height, b.frame.y + b.frame.height) - top;
            if (length > 100 && length > (best?.length ?? 0)) {
                best = { a, b, length, edge: { x: Math.round(a.frame.x + a.frame.width + gap / 2), y: top + Math.round(length * 0.6) } };
            }
        }
    }
    if (!best) throw new Error("no two windows side by side");
    return best;
}

/**
 * Two screens side by side, 900x1080 device pixels each (promo.ts puts a
 * bezel between them): windows open on the left one, then one more on the
 * right; focus goes to the left one's other window, which then moves out
 * of its column and over to the right one with the keyboard, focus with it.
 */
const SCREENS: PromoScene = {
    name: "screens",
    takes: [take("screens")],
    stage: {
        name: take("screens"),
        layout: [{ x: 0, y: 0, width: 600, height: 720, scale: SCALE }, { x: 600, y: 0, width: 600, height: 720, scale: SCALE }],
        kwinrc: [...NO_MINIMISE_ANIMATION, "[Script-tessellate]", "moveCrossesScreens=true"],
    },
    async run(stage) {
        const right = stage.outputs[1]!;
        await stage.clip(take("screens"), stage.screen, async (clip) => {
            await clip.hold(150);
            // A new window opens on the pointer's screen (KWIN-NOTES.md 173).
            for (const w of [EDITOR, TERMINAL]) await newWindow(clip, stage, w, 150);
            await stage.moveTo({ x: right.x + right.width / 2, y: right.y + right.height / 2 });
            await newWindow(clip, stage, FILES, 150);
            await stage.park();
            await clip.press("Left", ["Meta"]);
            // Out of its column beside the Editor, then past the layout's edge to the other screen.
            await clip.press("Right", ["Meta", "Shift"], 700, { times: 2, betweenMs: 300 });
        }, PACE);
    },
};

/**
 * An ultrawide screen (2520x1080 device pixels), each window's share at most
 * 400 wide: one window opens centred, a second and a third widen the layout,
 * which stays centred with wallpaper on both sides (three at most 1200 of
 * the 1680).
 */
const ULTRAWIDE: PromoScene = {
    name: "wide",
    takes: [take("wide")],
    stage: {
        name: take("wide"), width: 1680, height: 720, scale: SCALE,
        kwinrc: [...NO_MINIMISE_ANIMATION, "[Script-tessellate]", "limitWindowWidth=true", "maxWindowWidth=400"],
    },
    async run(stage) {
        await stage.clip(take("wide"), stage.screen, async (clip) => {
            await clip.hold(300);
            for (const w of [EDITOR, TERMINAL, NOTES]) await newWindow(clip, stage, w, 500);
            await clip.hold(500);
        }, PACE);
    },
};

/** The teaser's session, square: chaos and the snap, stacks, monocle on (and left on), and new windows on desktop 2. */
const SQUARE_DESKTOP: PromoScene = {
    name: "square",
    takes: ["chaos-square", "stacks-square", "monocle-square", "new-windows-square"].map(take),
    stage: { name: take("square"), ...SQUARE, scale: SCALE, plasma: true, desktops: 2, kwinrc: NO_MINIMISE_ANIMATION },
    async run(stage) {
        await chaos(stage, "chaos-square");
        await stacks(stage, "stacks-square");
        await monocle(stage, "monocle-square", true);
        await newDesktop(stage, "new-windows-square", [SECOND_TERMINAL, SECOND_NOTES]);
    },
};

export const PROMO_SCENES: PromoScene[] = [DESKTOP, SCREENS, ULTRAWIDE, SQUARE_DESKTOP];

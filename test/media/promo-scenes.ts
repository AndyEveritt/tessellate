// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The release video's desktop footage (promo.ts): one clip per scene, each
// in a scene of its own (stage.ts), filmed at 1920x1080 device pixels
// (1280x720 logical at scale 1.5), or square at 1080x1080 for the teaser.
// The choreography follows the README's scenarios (scenarios.ts), with
// shorter holds so the video moves briskly.

import { addToPanel, windowByCaption, type Modifier, type Rect } from "../harness/index.js";
import { APPLET_ID } from "../harness/package.js";
import type { DemoWindowOptions } from "./demo.js";
import { EDITOR, FILES, NOTES, TERMINAL } from "./scenarios.js";
import { titleBar, type Clip, type Stage, type StageOptions } from "./stage.js";

/** One clip of footage: its take's name is `promo-<name>`. */
export interface PromoScene {
    name: string;
    stage: StageOptions;
    run(stage: Stage, take: string): Promise<void>;
}

/** The desktop's logical size at SCALE: 1920x1080 device pixels. */
const WIDE = { width: 1280, height: 720 };
/** The teaser's: 1080x1080 device pixels. */
const SQUARE = { width: 720, height: 720 };
const SCALE = 1.5;
/** How long each step's result shows before the next cue, in playback ms: brisker than the README's clips. */
const HOLD_MS = 300;
/** Where the chaos clip's snap starts, in ms of playback: on a bar (promo.ts cuts on it). */
export const SNAP_MS = 4000;
/** How long a cue shows before its input, in playback ms: shorter than the README's clips (the cue stays up through the result). */
const CUE_MS = 300;

const SECOND_TERMINAL: DemoWindowOptions = { kind: "terminal", title: "~/tessellate/src — Terminal" };
const SECOND_NOTES: DemoWindowOptions = { kind: "notes", title: "Ideas — Notes" };
/** Evdev KEY_SLASH: Meta+/ is Tessellate's Next. */
const SLASH = 53;

export const take = (name: string) => `promo-${name}`;

/** The cue "New window", then the window opens and the layout settles. */
async function newWindow(clip: Clip, stage: Stage, w: DemoWindowOptions, holdMs?: number): Promise<void> {
    await clip.cue({ text: "New window" });
    await clip.act(() => stage.open(w), holdMs);
}

/** Waits until the window is the active one. */
function focused(stage: Stage, w: DemoWindowOptions, why: string): Promise<void> {
    return stage.until((s) => s.activeWindow === windowByCaption(s, w.title)?.id, why);
}

/** The screen less Plasma's panel, if any. */
function workArea(stage: Stage): Rect {
    const panel = stage.panel;
    return panel ? { ...stage.screen, height: panel.y - stage.screen.y } : stage.screen;
}

/**
 * Five windows tiling turned off, overlapping at assorted sizes and places
 * (fractions of the work area); then Meta+Y tiles them all at SNAP_MS.
 */
function chaos(name: string, size: { width: number; height: number }): PromoScene {
    return {
        name,
        stage: { name: take(name), ...size, scale: SCALE, plasma: true },
        async run(stage, clipName) {
            const windows: [DemoWindowOptions, [number, number, number, number]][] = [
                [EDITOR, [0.04, 0.05, 0.5, 0.6]],
                [TERMINAL, [0.34, 0.3, 0.45, 0.48]],
                [NOTES, [0.62, 0.08, 0.34, 0.55]],
                [FILES, [0.12, 0.45, 0.42, 0.46]],
                [SECOND_TERMINAL, [0.55, 0.5, 0.4, 0.42]],
            ];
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
            await stage.clickTitle(SECOND_TERMINAL.title);
            await stage.park();
            await stage.settle();
            await stage.clip(clipName, stage.screen, async (clip) => {
                await clip.hold(SNAP_MS - CUE_MS);
                await clip.press("Y", ["Meta"], 1500);
            }, { cueMs: CUE_MS });
        },
    };
}

/** Windows opening one after another on an empty desktop, each splitting the active one. */
function tiling(name: string, size: { width: number; height: number }, windows: DemoWindowOptions[]): PromoScene {
    return {
        name,
        stage: { name: take(name), ...size, scale: SCALE, plasma: true },
        async run(stage, clipName) {
            await stage.clip(clipName, stage.screen, async (clip) => {
                await clip.hold(300);
                for (const w of windows) await newWindow(clip, stage, w, 150);
                await clip.hold(300);
            }, { holdMs: HOLD_MS, cueMs: CUE_MS });
        },
    };
}

/** Stacks and monocle: the right column stacked, a tab switched, (a window dropped on the stack's middle,) then monocle on and off. */
function stacks(name: string, size: { width: number; height: number }, drop: boolean): PromoScene {
    return {
        name,
        stage: { name: take(name), ...size, scale: SCALE, plasma: true },
        async run(stage, clipName) {
            // The Editor over the Files on the left, the Terminal over the Notes on the right; the Notes active.
            for (const w of [EDITOR, TERMINAL, NOTES]) await stage.open(w);
            if (drop) {
                await stage.clickTitle(EDITOR.title);
                await stage.open(FILES);
                await stage.clickTitle(NOTES.title);
            }
            await stage.park();
            await stage.settle();
            await stage.clip(clipName, stage.screen, async (clip) => {
                await clip.hold(300);
                await clip.press("U", ["Meta"]);
                await clip.press("S", ["Meta"]);
                await clip.press(SLASH, ["Meta"]);
                if (drop) {
                    // The Files by its title bar onto the stack's middle: it becomes the stack's third tab.
                    const notes = stage.window(NOTES.title).frame;
                    const middle = { x: Math.round(notes.x + notes.width / 2), y: Math.round(notes.y + notes.height / 2) };
                    await clip.drag(titleBar(stage.window(FILES.title)), [middle], HOLD_MS, { dropAfterMs: 300 });
                    await stage.park();
                }
                await clip.press("M", ["Meta"], 700);
                await clip.press("M", ["Meta"], 400);
            }, { holdMs: HOLD_MS, cueMs: CUE_MS, cursor: drop });
        },
    };
}

export const PROMO_SCENES: PromoScene[] = [
    chaos("chaos", WIDE),
    tiling("tiling", WIDE, [EDITOR, TERMINAL, NOTES, FILES, SECOND_TERMINAL, SECOND_NOTES]),
    {
        name: "keyboard",
        stage: { name: take("keyboard"), ...WIDE, scale: SCALE, plasma: true, kwinrc: ["[Script-tessellate]", "minimumWindowWidth=200", "minimumWindowHeight=120"] },
        async run(stage, clipName) {
            // The Editor, the Terminal over the Notes and the Files; the Files active.
            for (const w of [EDITOR, TERMINAL, NOTES, FILES]) await stage.open(w);
            const resize: Modifier[] = ["Meta", "Alt", "Shift"];
            await stage.clip(clipName, stage.screen, async (clip) => {
                await clip.hold(300);
                await clip.press("Left", ["Meta"]);
                await clip.press("Up", ["Meta"]);
                await clip.press("Left", ["Meta"]);
                await focused(stage, EDITOR, "Meta+Left focused the Editor");
                await clip.press("Right", ["Meta", "Shift"]);
                await clip.press("O", ["Meta"]);
                await clip.press("Right", resize, HOLD_MS, { times: 2, betweenMs: 150 });
            }, { holdMs: HOLD_MS, cueMs: CUE_MS });
        },
    },
    {
        name: "mouse",
        stage: { name: take("mouse"), ...WIDE, scale: SCALE, plasma: true },
        async run(stage, clipName) {
            for (const w of [EDITOR, TERMINAL, NOTES]) await stage.open(w);
            await stage.park();
            await stage.clip(clipName, stage.screen, async (clip) => {
                await clip.hold(300);
                // The Terminal by its title bar onto the Editor's left part: the Editor makes room.
                const editor = stage.window(EDITOR.title).frame;
                const target = { x: Math.round(editor.x + editor.width * 0.12), y: Math.round(editor.y + editor.height / 2) };
                await clip.drag(titleBar(stage.window(TERMINAL.title)), [target], HOLD_MS, { dropAfterMs: 500 });
                // The split between the Editor and the Notes, dragged to the left.
                const [left, right] = [stage.window(EDITOR.title).frame, stage.window(NOTES.title).frame];
                const edge = { x: Math.round((left.x + left.width + right.x) / 2), y: Math.round(right.y + right.height * 0.6) };
                await clip.drag(edge, [{ x: edge.x - 160, y: edge.y }], 400, { steps: 16, stepMs: 35 });
            }, { holdMs: HOLD_MS, cueMs: CUE_MS, cursor: true });
        },
    },
    stacks("stacks", WIDE, true),
    {
        name: "floating",
        stage: { name: take("floating"), ...WIDE, scale: SCALE, plasma: true },
        async run(stage, clipName) {
            // The Notes smaller than the others: floated, it gets back its own size.
            for (const w of [EDITOR, TERMINAL, { ...NOTES, width: 460, height: 300 }]) await stage.open(w);
            await stage.clip(clipName, stage.screen, async (clip) => {
                await clip.hold(300);
                await clip.press("F", ["Meta"], 400);
                await clip.press("Left", ["Meta", "Shift"], HOLD_MS, { times: 3, betweenMs: 120 });
                await clip.press("F", ["Meta"], 500);
            }, { holdMs: HOLD_MS, cueMs: CUE_MS });
        },
    },
    {
        // Two screens side by side, 960x1080 device pixels each, filmed as one 1920x1080 picture.
        name: "screens",
        stage: {
            name: take("screens"),
            layout: [{ x: 0, y: 0, width: 640, height: 720, scale: SCALE }, { x: 640, y: 0, width: 640, height: 720, scale: SCALE }],
            kwinrc: ["[Script-tessellate]", "moveCrossesScreens=true"],
        },
        async run(stage, clipName) {
            // The Files on the right screen (a new window opens on the pointer's), the Editor over the Terminal on the left; the Terminal active.
            const right = stage.outputs[1]!;
            await stage.moveTo({ x: right.x + right.width / 2, y: right.y + right.height / 2 });
            await stage.open(FILES);
            await stage.park();
            for (const w of [EDITOR, TERMINAL]) await stage.open(w);
            await stage.clip(clipName, stage.screen, async (clip) => {
                await clip.hold(300);
                await clip.press("Right", ["Meta", "Shift"], 500);
                await clip.press("Left", ["Meta", "Shift"], 500);
            }, { holdMs: HOLD_MS, cueMs: CUE_MS });
        },
    },
    {
        // An ultrawide screen (2520x1080 device pixels): each window at most 560 wide, the layout centred.
        name: "wide",
        stage: { name: take("wide"), width: 1680, height: 720, scale: SCALE, kwinrc: ["[Script-tessellate]", "limitWindowWidth=true", "maxWindowWidth=560"] },
        async run(stage, clipName) {
            await stage.clip(clipName, stage.screen, async (clip) => {
                await clip.hold(300);
                for (const w of [EDITOR, TERMINAL, NOTES]) await newWindow(clip, stage, w, 150);
                await clip.hold(500);
            }, { holdMs: HOLD_MS, cueMs: CUE_MS });
        },
    },
    {
        // The panel applet: a click turns tiling off and on, then its popup.
        name: "looks",
        stage: { name: take("looks"), ...WIDE, scale: SCALE, plasma: true },
        async run(stage, clipName) {
            const panel = stage.panel!;
            await addToPanel(stage.session, APPLET_ID, "Meta+Alt+J");
            await stage.open(EDITOR);
            await stage.open(TERMINAL);
            await stage.open(NOTES);
            await stage.settle();
            // The applet is the panel's last widget, at the floating panel's right end.
            const at = { x: panel.x + panel.width - 29, y: panel.y + Math.round(panel.height / 2) };
            const tiled = (n: number) => stage.until((s) => s.windows.filter((w) => w.tile).length === n, `${n} windows tiled`);
            await stage.clip(clipName, stage.screen, async (clip) => {
                await clip.hold(300);
                await clip.click(at, 500);
                await tiled(0);
                await clip.click(at, 500);
                await tiled(3);
                await stage.park();
                await clip.press("J", ["Meta", "Alt"], 1200);
            }, { holdMs: HOLD_MS, cueMs: CUE_MS, cursor: true });
        },
    },
    chaos("chaos-square", SQUARE),
    tiling("tiling-square", SQUARE, [EDITOR, TERMINAL, NOTES, FILES]),
    stacks("stacks-square", SQUARE, false),
];

// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Scenarios for comparing two animation effects side by side (compare.ts):
// each runs once per side, with the same windows and keys, and marks the
// area to watch. Captions say what to look at, not which side is better.

import { windowByCaption, type Rect } from "../harness/index.js";
import { EDITOR, FILES, NOTES, TERMINAL } from "./scenarios.js";
import type { Clip, Stage } from "./stage.js";

export interface Comparison {
    name: string;
    title: string;
    caption: string;
    /** The right side loads both effects (Tessellate's own and the other). */
    both?: boolean;
    /** Sets the scene and films one clip named `clip`, its highlight set. */
    run(stage: Stage, clip: string): Promise<void>;
}

/** The smallest rectangle holding both, grown by `by`, within the screen. */
function union(screen: Rect, rects: Rect[], by = 10): Rect {
    const x = Math.max(screen.x, Math.min(...rects.map((r) => r.x)) - by);
    const y = Math.max(screen.y, Math.min(...rects.map((r) => r.y)) - by);
    const right = Math.min(screen.x + screen.width, Math.max(...rects.map((r) => r.x + r.width)) + by);
    const bottom = Math.min(screen.y + screen.height, Math.max(...rects.map((r) => r.y + r.height)) + by);
    return { x, y, width: right - x, height: bottom - y };
}

/** Collects a window's frames (or the tab bars') as the clip goes, for its highlight. */
class Marks {
    readonly rects: Rect[] = [];
    constructor(private readonly stage: Stage) {}
    window(title: string): void {
        const w = windowByCaption(this.stage.probe.latest(), title);
        if (w) this.rects.push(w.frame);
    }
    bars(): void {
        for (const w of this.stage.probe.latest().windows) if (w.caption === "Tabs" && !w.minimized) this.rects.push(w.frame);
    }
    set(clip: Clip): void {
        clip.highlight = union(this.stage.screen, this.rects);
    }
}

const SLASH = 53;
const threeWindows = async (stage: Stage) => { for (const w of [EDITOR, TERMINAL, NOTES]) await stage.open(w); };
/** Editor beside a stack of the Terminal and Notes, Notes shown. */
async function editorAndStack(stage: Stage): Promise<void> {
    await stage.open(EDITOR);
    await stage.open(TERMINAL);
    await stage.key("S", ["Meta"]);
    await stage.open(NOTES);
    await stage.settle();
}

export const COMPARISONS: Comparison[] = [
    {
        name: "1-move-swap-resize",
        title: "Keyboard move, swap and resize",
        caption: "The orange box: the focus border round the Notes window, when it shows, where, and how wide, as the window moves.",
        async run(stage, name) {
            await threeWindows(stage);
            const marks = new Marks(stage);
            await stage.clip(name, stage.screen, async (clip) => {
                marks.window(NOTES.title);
                await clip.hold(600);
                await clip.press("Left", ["Meta", "Shift"]);
                marks.window(NOTES.title);
                await clip.press("Right", ["Meta", "Ctrl", "Alt", "Shift"]);
                marks.window(NOTES.title);
                await clip.press("Left", ["Meta", "Alt", "Shift"]);
                marks.window(NOTES.title);
                marks.set(clip);
            });
        },
    },
    {
        name: "2-stack-swap",
        title: "A stack's tab switch and swap",
        caption: "The orange box: the focus border round the stack, against the windows, while the stack switches tabs and swaps places.",
        async run(stage, name) {
            await editorAndStack(stage);
            const marks = new Marks(stage);
            await stage.clip(name, stage.screen, async (clip) => {
                marks.window(NOTES.title);
                await clip.hold(600);
                await clip.press(SLASH, ["Meta"]);
                await clip.press("Left", ["Meta", "Ctrl", "Alt", "Shift"]);
                marks.window(TERMINAL.title);
                marks.set(clip);
            });
        },
    },
    {
        name: "3-move-indicator",
        title: "The move indicator",
        caption: "The orange box: the group the Editor moves into, and when the tint over it shows against the windows arriving.",
        async run(stage, name) {
            await threeWindows(stage);
            await stage.clickTitle(EDITOR.title);
            await stage.moveTo({ x: stage.screen.width - 1, y: Math.round(stage.screen.height / 2) });
            const marks = new Marks(stage);
            await stage.clip(name, stage.screen, async (clip) => {
                marks.window(TERMINAL.title);
                marks.window(NOTES.title);
                await clip.hold(600);
                await clip.press("Right", ["Meta", "Shift"]);
                // The group it went into, as it is now.
                for (const w of [EDITOR, TERMINAL, NOTES]) marks.window(w.title);
                marks.set(clip);
            });
        },
    },
    {
        name: "4-change-mid-glide",
        title: "A second change while windows glide",
        caption: "The orange box: Notes' path when the opposite key comes while it is still moving.",
        async run(stage, name) {
            await threeWindows(stage);
            const marks = new Marks(stage);
            await stage.clip(name, stage.screen, async (clip) => {
                marks.window(NOTES.title);
                await clip.hold(600);
                await clip.cue({ text: "Meta+Shift+←, then at once Meta+Shift+→" });
                await clip.act(async () => {
                    await stage.key("Left", ["Meta", "Shift"]);
                    marks.window(NOTES.title);
                    await stage.key("Right", ["Meta", "Shift"]);
                });
                marks.window(NOTES.title);
                marks.set(clip);
            });
        },
    },
    {
        name: "5-new-window",
        title: "A new window opening",
        caption: "The orange box: the new Files window, from where it opens to its tile.",
        async run(stage, name) {
            await threeWindows(stage);
            await stage.clip(name, stage.screen, async (clip) => {
                await clip.hold(600);
                await clip.cue({ text: "New window" });
                await clip.act(() => stage.open(FILES));
                const marks = new Marks(stage);
                marks.window(FILES.title);
                marks.set(clip);
            });
        },
    },
    {
        name: "6-maximise-fullscreen",
        title: "Maximise and restore, fullscreen and back",
        caption: "The orange box: the Editor's tile, which the window leaves and comes back to.",
        async run(stage, name) {
            await threeWindows(stage);
            await stage.clickTitle(EDITOR.title);
            await stage.moveTo({ x: stage.screen.width - 1, y: Math.round(stage.screen.height / 2) });
            const marks = new Marks(stage);
            await stage.clip(name, stage.screen, async (clip) => {
                marks.window(EDITOR.title);
                await clip.hold(600);
                for (const [text, action] of [["Maximise", "Window Maximize"], ["Restore", "Window Maximize"], ["Fullscreen", "Window Fullscreen"], ["Leave fullscreen", "Window Fullscreen"]] as const) {
                    await clip.cue({ text });
                    await clip.act(() => stage.session.invokeShortcut(action));
                }
                marks.set(clip);
            });
        },
    },
    {
        name: "7-monocle-next",
        title: "Monocle, and the next window shown",
        caption: "The orange box: the whole layout, as monocle starts and Meta+/ shows the next window.",
        async run(stage, name) {
            await threeWindows(stage);
            await stage.clip(name, stage.screen, async (clip) => {
                await clip.hold(600);
                await clip.press("M", ["Meta"]);
                await clip.press(SLASH, ["Meta"]);
                clip.highlight = union(stage.screen, [{ x: 8, y: 8, width: stage.screen.width - 16, height: stage.screen.height - 16 }], 0);
            });
        },
    },
    {
        name: "8-tab-bar",
        title: "A stack's tab bar while the stack moves",
        caption: "The orange box: the tab bar above the stack, from where it was to where the stack goes.",
        async run(stage, name) {
            await editorAndStack(stage);
            const marks = new Marks(stage);
            await stage.clip(name, stage.screen, async (clip) => {
                marks.bars();
                await clip.hold(600);
                // A swap moves the whole stack; Meta+Shift+Left would move the tab within it.
                await clip.press("Left", ["Meta", "Ctrl", "Alt", "Shift"]);
                marks.bars();
                marks.set(clip);
            });
        },
    },
    {
        name: "9-both-loaded",
        title: "Both effects loaded at once",
        caption: "The orange box: where the Notes window goes on its way to its new place.",
        both: true,
        async run(stage, name) {
            await threeWindows(stage);
            const marks = new Marks(stage);
            await stage.clip(name, stage.screen, async (clip) => {
                marks.window(NOTES.title);
                await clip.hold(600);
                await clip.press("Left", ["Meta", "Shift"]);
                marks.window(NOTES.title);
                marks.set(clip);
            });
        },
    },
];

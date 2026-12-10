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
    a11yApp, a11yBus, A11Y_ENV, addToPanel, evaluatePlasmaScript, eventually, extentsOf, findA11y, showing, sleep, windowByCaption,
    type A11yNode, type Point, type ProbeState, type ProbeWindow, type Rect,
} from "../harness/index.js";
import { APPLET_ID, run } from "../harness/package.js";
import type { DemoWindowOptions } from "./demo.js";
import { EDITOR, FILES, NOTES, TERMINAL } from "./scenarios.js";
import { titleBar, type Clip, type Stage, type StageOptions } from "./stage.js";
import { timeline } from "./timeline.js";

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
export const SNAP_MS = 2500;
/** Where the teaser's stacks clip presses Meta+S, ms of playback: its second shot starts there. */
export const STACK_MS = 2000;
/** How long a cue shows before its input, in playback ms: shorter than the README's clips (the cue stays up through the result). */
const CUE_MS = 300;
/** Every clip's pace. */
const PACE = { holdMs: HOLD_MS, cueMs: CUE_MS };
/** How long a step with Plasma's OSD is recorded (playback ms): its layout has settled and the OSD shown; the next step doesn't wait for the OSD to fade. */
const OSD_MS = 450;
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

/** The tiled windows on the current desktop. */
function tiled(s: ProbeState): ProbeWindow[] {
    return s.windows.filter((w) => w.normal && w.tile !== null && !w.minimized && (s.currentDesktop === null || w.desktops.includes(s.currentDesktop)));
}

/**
 * The first output's tile tree as text, each window by the last word of its
 * caption: "row[Editor, col[Notes, Files]]". For checking that a sequence of
 * moves made the layout it should.
 */
function shape(s: ProbeState): string {
    interface Tile { dir: string; windows: string[]; children: Tile[] }
    const name = (id: string) => s.windows.find((w) => w.id === id)?.caption.split(" ").at(-1) ?? "?";
    const text = (t: Tile): string => t.children.length > 0 ? `${t.dir === "h" ? "row" : "col"}[${t.children.map(text).join(", ")}]` : t.windows.map(name).join("+");
    const root = Object.values(s.tiles)[0] as unknown as Tile | undefined;
    return root ? text(root) : "";
}

/** The leaves of shape(s): each a window's name, or a stack's names joined by "+". */
function leaves(s: ProbeState): string[] {
    return shape(s).split(/[[\], ]+/).filter((n) => n !== "" && n !== "row" && n !== "col");
}

/** How long the clip plays so far, ms. */
function playback(clip: Clip, stage: Stage): number {
    return timeline(clip.segments, stage.slowdown).reduce((sum, f) => sum + f.ms, 0);
}

/**
 * The cold open: with tiling off on the empty desktop, four windows open one
 * after another, landing on top of each other where KWin places them; then
 * Meta+Y tiles them all, its motion starting at SNAP_MS, on the beat after
 * the last one.
 */
async function chaos(stage: Stage, name: string): Promise<void> {
    await stage.key("Y", ["Meta"]);
    // Until Plasma's OSD from turning tiling off has gone: it isn't a window the probe sees, so the screen must stay still for a while.
    await stage.settle(stage.screen, 5000);
    const windows = [{ ...EDITOR, width: 640, height: 440 }, { ...NOTES, width: 460, height: 400 }, { ...FILES, width: 560, height: 380 }, { ...TERMINAL, width: 600, height: 360 }];
    await stage.clip(take(name), stage.screen, async (clip) => {
        // One window a beat, all in one recording: a cue, a step and a hold for each would take twice as long.
        await clip.cue({ text: "New window" });
        const beat = 500 * stage.slowdown;
        await clip.act(() => Promise.all(windows.map(async (w, i) => {
            await new Promise((resolve) => setTimeout(resolve, i * beat));
            await stage.open(w);
        })).then(() => undefined), 0);
        const wait = SNAP_MS - CUE_MS - playback(clip, stage);
        if (wait < 0) throw new Error(`the windows took ${-wait} ms too long to open before the snap`);
        await clip.hold(wait);
        await clip.press("Y", ["Meta"], 1500);
    }, PACE);
}

/**
 * Two clips. `name`-select: Meta+U selects the active window's group of two,
 * and again the group of three around it, each held so the highlight reads;
 * then Meta+Shift+`move` moves the group of three as one, past the fourth
 * window, still selected. `name`: Meta+S stacks those three, the fourth window still tiled beside the
 * stack; then Meta+/ shows each tab in turn, back to the first.
 */
async function stacks(stage: Stage, name: string, move: "Right" | "Up"): Promise<void> {
    await stage.clip(take(`${name}-select`), stage.screen, async (clip) => {
        await clip.hold(100);
        // Recorded only until the highlight has settled: Plasma's "N windows selected" message fades on its own.
        await clip.press("U", ["Meta"], 400, { forMs: OSD_MS });
        await clip.press("U", ["Meta"], 400, { forMs: OSD_MS });
        // The group of three to the other side of the fourth window: the same order, the fourth at the other end.
        const before = leaves(stage.probe.latest());
        await clip.press(move, ["Meta", "Shift"], 500);
        await stage.until((s) => {
            const after = leaves(s).join();
            return after === [before[3], ...before.slice(0, 3)].join() || after === [...before.slice(1), before[0]].join();
        }, "the selected group moved past the fourth window");
    }, PACE);
    await stage.clip(take(name), stage.screen, async (clip) => {
        await clip.press("S", ["Meta"], 400);
        // One stack of three and one window beside it, whichever side.
        await stage.until((s) => leaves(s).map((l) => l.split("+").length).sort().join() === "1,3", "three windows stacked, the fourth beside them");
        for (let i = 0; i < 3; i++) await clip.press(SLASH, ["Meta"], 450);
        // The last tab out of the bar onto the lower part of the window beside the stack: it tiles there on its own,
        // under that window, and the stack keeps two tabs (as the README's stacks scenario drags one).
        const bar = stage.probe.latest().windows.find((w) => w.caption === "Tabs")!.frame;
        const alone = leaves(stage.probe.latest()).find((l) => !l.includes("+"))!;
        const other = stage.probe.latest().windows.find((w) => w.caption.endsWith(` ${alone}`))!;
        const tab = { x: Math.round(bar.x + (bar.width * 5) / 6), y: Math.round(bar.y + bar.height / 2) };
        await clip.drag(tab, [{ x: centre(other.frame).x, y: Math.round(other.frame.y + other.frame.height * 0.8) }], 500);
        // Two tabs left, and two windows tiled on their own.
        await stage.until((s) => leaves(s).map((l) => l.split("+").length).sort().join() === "1,1,2", "a tab dragged out beside the stack");
    }, { ...PACE, cursor: true });
    await stage.park();
}

/**
 * The teaser's short stacks: Meta+U twice, under one cue, selects the active window's group
 * of two, then of three; Meta+S, on the bar at STACK_MS, stacks them, and
 * Meta+/ twice shows the other tabs. One clip, cut in two at STACK_MS.
 */
async function quickStacks(stage: Stage, name: string): Promise<void> {
    await stage.clip(take(name), stage.screen, async (clip) => {
        // Both presses under one cue: Plasma's "windows selected" message takes a while to fade after each.
        await clip.press("U", ["Meta"], 400, { times: 2, betweenMs: 400, forMs: OSD_MS });
        const wait = STACK_MS - CUE_MS - playback(clip, stage);
        if (wait < 0) throw new Error(`the selection took ${-wait} ms too long before the stack`);
        await clip.hold(wait);
        await clip.press("S", ["Meta"], 400);
        await stage.until((s) => leaves(s).map((l) => l.split("+").length).sort().join() === "1,3", "three windows stacked, the fourth beside them");
        for (let i = 0; i < 2; i++) await clip.press(SLASH, ["Meta"], 600);
    }, PACE);
}

/**
 * Monocle on (Plasma's OSD says which window of how many), then unless
 * `short`, the previous window (Meta+?) and monocle off again. Previous, not
 * next: the floating shot floats the window it ends on, and Meta+F tiles that
 * window again beside the one focused before it, which should have room.
 */
async function monocle(stage: Stage, name: string, short = false): Promise<void> {
    await stage.clip(take(name), stage.screen, async (clip) => {
        await clip.hold(200);
        // Plasma's OSD says which window of how many: recorded until it has shown, not until it has faded.
        await clip.press("M", ["Meta"], 500, { forMs: OSD_MS });
        if (short) return;
        await clip.press(SLASH, ["Meta", "Shift"], 400, { forMs: OSD_MS });
        await clip.press("M", ["Meta"], 400, { forMs: OSD_MS });
    }, PACE);
}

/** Over to desktop 2, empty, where new windows tile as they open. */
async function newDesktop(stage: Stage, name: string, windows: DemoWindowOptions[]): Promise<void> {
    const second = stage.probe.latest().desktops[1]!.id;
    await stage.clip(take(name), stage.screen, async (clip) => {
        await clip.hold(100);
        await clip.press("Right", ["Meta", "Ctrl"], 300);
        await stage.until((s) => s.currentDesktop === second, "desktop 2");
        for (const w of windows) await newWindow(clip, stage, w, 150);
        await clip.hold(200);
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
 * the mouse; stacked, monocle, floated, without title bars (left hidden from then on); then desktop 2,
 * where new windows tile and one moves back to desktop 1; and the applet's
 * popup, whose gap setting changes the layout as it is clicked.
 */
const DESKTOP: PromoScene = {
    name: "desktop",
    takes: ["chaos", "arrange", "mouse", "stacks-select", "stacks", "monocle", "floating", "title-bars", "new-windows", "desktops", "applet"].map(take),
    stage: {
        name: take("desktop"), ...WIDE, scale: SCALE, plasma: true, desktops: 2,
        kwinrc: [...NO_MINIMISE_ANIMATION, "[Script-tessellate]", ...SMALL_MINIMUMS],
        // The accessibility bus finds the applet popup's gap control.
        extraEnv: A11Y_ENV,
    },
    async run(stage) {
        await addToPanel(stage.session, APPLET_ID, "Meta+Alt+J");
        await chaos(stage, "chaos");

        // The same four windows rearranged with the keyboard into one layout after another, each held a
        // moment; every step's tree is checked (docs/cosmic-tiling-rules.md §3 says why each move does what it does).
        const layout = (want: string) => stage.until((s) => shape(s) === want, want);
        await layout("row[Editor, col[Notes, row[Files, Terminal]]]");
        await stage.clip(take("arrange"), stage.screen, async (clip) => {
            await clip.hold(100);
            // The Terminal down out of its row: one big window on the left, three stacked on the right.
            await clip.press("Down", ["Meta", "Shift"], 400);
            await layout("row[Editor, col[Notes, col[Files, Terminal]]]");
            // Up to the Notes, then left twice: three columns, the last one split.
            await clip.press("Up", ["Meta"], 150, { times: 2, betweenMs: 120 });
            await clip.press("Left", ["Meta", "Shift"], 400, { times: 2, betweenMs: 200 });
            await layout("row[Editor, Notes, col[Files, Terminal]]");
            // Left again, beside the Editor, then down under it: a 2x2 grid.
            await clip.press("Left", ["Meta", "Shift"], 150);
            await clip.press("Down", ["Meta", "Shift"], 400);
            await layout("row[col[Editor, Notes], col[Files, Terminal]]");
            // The Notes swaps places with the Terminal, then the left column grows.
            await clip.press("Right", ["Meta", "Ctrl", "Alt", "Shift"], 300);
            await layout("row[col[Editor, Terminal], col[Files, Notes]]");
            await clip.press("Right", ["Meta", "Alt", "Shift"], 400, { times: 2, betweenMs: 150 });
        }, PACE);

        await stage.clip(take("mouse"), stage.screen, async (clip) => {
            await clip.hold(100);
            // The Files window by its title bar onto the Terminal's right part: the Terminal makes room beside it,
            // so the two are a group of their own, for the stacks shot to select.
            const moved = stage.window(FILES.title);
            const target = stage.window(TERMINAL.title);
            const to = { x: Math.round(target.frame.x + target.frame.width * 0.8), y: centre(target.frame).y };
            await clip.drag(titleBar(moved), [to], 300);
            await layout("row[col[Editor, row[Terminal, Files]], Notes]");
            await stage.settle();
            // The border between the left column and the Notes, dragged right: the column grows, the Notes shrinks.
            const { a, b, edge } = border(tiled(stage.probe.latest()).filter((w) => w.caption === EDITOR.title || w.caption === NOTES.title));
            await clip.drag(edge, [{ x: edge.x + 150, y: edge.y }], 300, { steps: 20, stepMs: 35 });
            const change = (s: ProbeState, w: ProbeWindow) => Math.abs(windowByCaption(s, w.caption)!.frame.width - w.frame.width);
            await stage.until((s) => change(s, a) + change(s, b) > 150, "the border dragged");
            // A click on the Files window: the stacks shot selects its group from there.
            await clip.click(centre(stage.window(FILES.title).frame), 200);
            await stage.until((s) => s.activeWindow === stage.window(FILES.title).id, "the Files window active");
        }, { ...PACE, cursor: true });
        await stage.park();

        await stacks(stage, "stacks", "Right");
        await monocle(stage, "monocle");

        await stage.clip(take("floating"), stage.screen, async (clip) => {
            await clip.hold(200);
            const s0 = stage.probe.latest();
            await clip.press("F", ["Meta"], 400);
            await clip.press("Left", ["Meta", "Shift"], HOLD_MS, { times: 3, betweenMs: 80 });
            await clip.press("F", ["Meta"], 400);
            // Tiled again with room: no window under a quarter of the screen's width.
            const floated = s0.activeWindow;
            await stage.until((s) => tiled(s).some((w) => w.id === floated) && tiled(s).every((w) => w.frame.width >= stage.screen.width / 4), "the window tiled again, every tiled window at least a quarter of the screen wide");
        }, PACE);

        await stage.clip(take("title-bars"), stage.screen, async (clip) => {
            await clip.hold(200);
            const count = tiled(stage.probe.latest()).length;
            // Left hidden for the rest of the session: the later shots show tiled windows without them.
            await clip.cue({ text: "Setting: Hide title bars" });
            await clip.act(async () => {
                await setting(stage, "hideTitleBars", "true");
                await stage.until((s) => tiled(s).filter((w) => w.noBorder).length === count, "title bars hidden");
            }, 600);
        }, PACE);

        await newDesktop(stage, "new-windows", [SECOND_TERMINAL, SECOND_NOTES, SECOND_FILES]);

        // The active window to desktop 1; Tessellate follows it there, where it joins the others.
        const first = stage.probe.latest().desktops[0]!.id;
        await stage.clip(take("desktops"), stage.screen, async (clip) => {
            await clip.hold(200);
            await clip.press("Left", ["Meta", "Ctrl", "Shift"], 500);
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
            }, 600);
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
 * A panel on the second screen too, as on the first: Plasma's shell gives a
 * new screen none of its own. The launcher, the pager and the task manager,
 * at the bottom; resolves once KWin has it and the screen has settled.
 */
async function secondPanel(stage: Stage, screen: Rect): Promise<void> {
    await evaluatePlasmaScript(stage.session, [
        "var p = new Panel;",
        "p.screen = 1;",
        "p.location = 'bottom';",
        "['org.kde.plasma.kickoff', 'org.kde.plasma.pager', 'org.kde.plasma.icontasks'].forEach(function (w) { p.addWidget(w); });",
    ].join("\n"));
    await stage.until((s) => s.windows.some((w) => w.resourceClass === "plasmashell" && w.frame.x >= screen.x && w.frame.y > screen.y + screen.height / 2), "the second screen's panel");
    await stage.settle();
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
        plasma: true,
        kwinrc: [...NO_MINIMISE_ANIMATION, "[Script-tessellate]", "moveCrossesScreens=true"],
    },
    async run(stage) {
        const right = stage.outputs[1]!;
        await secondPanel(stage, right);
        await stage.clip(take("screens"), stage.screen, async (clip) => {
            await clip.hold(150);
            // A new window opens on the pointer's screen (KWIN-NOTES.md 173).
            for (const w of [EDITOR, TERMINAL]) await newWindow(clip, stage, w, 150);
            await stage.moveTo({ x: right.x + right.width / 2, y: right.y + right.height / 2 });
            await newWindow(clip, stage, FILES, 150);
            await stage.park();
            await clip.press("Left", ["Meta"]);
            // Out of its column beside the Editor, then past the layout's edge to the other screen.
            await clip.press("Right", ["Meta", "Shift"], 500, { times: 2, betweenMs: 300 });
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
        name: take("wide"), width: 1680, height: 720, scale: SCALE, plasma: true,
        kwinrc: [...NO_MINIMISE_ANIMATION, "[Script-tessellate]", "limitWindowWidth=true", "maxWindowWidth=400"],
    },
    async run(stage) {
        await stage.clip(take("wide"), stage.screen, async (clip) => {
            await clip.hold(300);
            for (const w of [EDITOR, TERMINAL, NOTES]) await newWindow(clip, stage, w, 300);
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
        await quickStacks(stage, "stacks-square");
        await monocle(stage, "monocle-square", true);
        await newDesktop(stage, "new-windows-square", [SECOND_TERMINAL, SECOND_NOTES]);
    },
};

export const PROMO_SCENES: PromoScene[] = [DESKTOP, SCREENS, ULTRAWIDE, SQUARE_DESKTOP];

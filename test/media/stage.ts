// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// A scene for the docs' media: a headless KWin with Plasma's look
// (demo.ts), Tessellate installed and running with Geometry Change, the
// animation effect it recommends (test/harness/geometry-change.ts),
// the tiling keys applied, and the screen recorder. A scenario
// (scenarios.ts) opens windows, presses keys and drags, and films it:
// `still` saves one frame, `clip` a sequence of holds and recorded actions,
// which make.ts turns into the PNGs and GIFs in docs/images/.
//
// KWin's animations run SLOWDOWN (or the stage's slowdown) times slower than normal, so a recording
// catches several frames of each step; make.ts plays them back at normal
// speed from the frames' real times.

import { renameSync, rmSync } from "node:fs";
import path from "node:path";
import {
    evaluatePlasmaScript, GEOMETRY_CHANGE, globalShortcuts, gvString, installGeometryChange, inputFor, KWinSession, Probe, recorderFor, REPO_ROOT, setShortcutKeys, sleep, startPlasmaShell, tilesFilled, untilStill, windowByCaption,
    type InputClient, type Modifier, type OutputLayout, type Point, type ProbeState, type ProbeWindow, type Rect, type ScreenRecorder,
} from "../harness/index.js";
import { downloadPackage, installApplet, installPackage, run, STARTED, until } from "../harness/package.js";
import { SHORTCUTS } from "../../src/controller/shortcuts.js";
import { installDemoApps, KDEGLOBALS, openDemoWindow, startWallpaper, type DemoWindowOptions } from "./demo.js";
import { neededRate, tooSlow, type Cue, type Segment } from "./timeline.js";

/** How much slower than normal KWin animates while filming (kdeglobals AnimationDurationFactor), unless a stage says. */
export const SLOWDOWN = 3;
/**
 * How long the screen must stay the same before a step counts as done, in
 * ms at normal speed: well past the move indicator's flash, which holds
 * still for Kirigami's veryLongDuration (400 ms; KWIN-NOTES.md 134).
 */
const QUIET_MS = 800;
/** How long a clip shows the input's cue before sending the input, in playback ms. */
const CUE_MS = 450;
/**
 * How long a step's result shows before the next cue, unless the clip or
 * step says, in playback ms: with the next cue's CUE_MS, long enough to see it.
 */
const HOLD_MS = 600;
/** How long a press repeated under one cue (Clip.press's `times`) shows each result before the next, in playback ms. */
const BETWEEN_MS = 200;
/** Evdev codes the cue names otherwise: KEY_SLASH. */
const KEY_NAMES: Record<number, string> = { 53: "/" };

/** Where frames and timelines go before make.ts assembles them. */
export const WORK_DIR = path.join(REPO_ROOT, "test-artifacts/media");


/** What a scenario made: stills and clips, by name (their file names in docs/images/). */
export interface Take {
    name: string;
    kind: "still" | "clip";
    /** Device pixels. */
    width: number;
    height: number;
    segments: Segment[];
    /** The animation factor it was filmed at. */
    slowdown: number;
    /** Device pixels per logical pixel (the stage's scale), if not 1. */
    scale?: number;
    /** An area to draw attention to (comparisons), in the take's pixels. */
    highlight?: Rect;
}

export interface StageOptions {
    name: string;
    /** Logical size of the one output. Default 832x520: about as wide as GitHub shows a README image, so it shows 1:1, and small enough for small GIFs. */
    width?: number;
    height?: number;
    /** The output's scale: frames are its logical size times this, in device pixels. Default 1. */
    scale?: number;
    /** Several outputs instead, each at its place and size (KWinSession's layout); the stage films them all. */
    layout?: OutputLayout[];
    /** Virtual desktops, in one row. Default 1. */
    desktops?: number;
    /**
     * Run Plasma's shell with its default panel (task manager, pager), the
     * clock taken off it (it would change every minute), and the plain
     * wallpaper's colour, instead of wallpaper.qml. Default false.
     */
    plasma?: boolean;
    /** Load Tessellate. Default true. */
    tessellate?: boolean;
    /**
     * Don't install Tessellate. Put the downloaded file, tessellate.kwinscript,
     * in the session's ~/Downloads instead, for the scenario to install.
     * Needs `tessellate: false`. Default false.
     */
    downloaded?: boolean;
    /** Apply the tiling keys (Meta+arrows and so on). Default true. */
    tilingKeys?: boolean;
    /** Show wallpaper.qml. Default true; plasmashell draws its own. */
    wallpaper?: boolean;
    /** Extra session options. */
    keyPresetDialog?: boolean;
    kwinrc?: string[];
    /** Lines added to the stage's kdeglobals (demo.ts's KDEGLOBALS). */
    kdeglobals?: string[];
    extraEnv?: Record<string, string>;
    /** The effect that animates layout changes. Default Geometry Change. */
    effect?: Effect;
    /** How much slower than normal KWin animates. Default SLOWDOWN. */
    slowdown?: number;
    /** A folder with another build's tessellate.kwinscript to film. Default this checkout's (make package). */
    build?: string;
}

/** The animation effect the docs' media show: Geometry Change, as users run it (README.md, Animations). */
export const DEFAULT_EFFECT = GEOMETRY_CHANGE.id;

/**
 * The KWin effect that animates layout changes, by its id ("none": none at
 * all), and its package (a directory or archive) if it isn't installed in
 * the image. Geometry Change needs none: it is fetched at its pinned release.
 */
export interface Effect {
    id: string;
    package?: string;
}

export class Stage {
    readonly takes: Take[] = [];
    /** Plasma's panel, on a `plasma` stage. */
    panel?: Rect;
    private recordingClip = false;
    /** Where the pointer is. */
    private pointer: Point = { x: 0, y: 0 };

    private constructor(
        readonly name: string,
        readonly session: KWinSession,
        readonly probe: Probe,
        readonly input: InputClient,
        readonly recorder: ScreenRecorder,
        /** The whole filmed area: the outputs' bounding box. */
        readonly screen: Rect,
        /** Each output's geometry, in KWin's order (Virtual-0, Virtual-1, ...). */
        readonly outputs: Rect[],
        private readonly mainQml: string,
        readonly slowdown: number,
        /** Device pixels per logical pixel: the outputs' scale. */
        readonly scale: number,
    ) {}

    static async start(o: StageOptions): Promise<Stage> {
        const data = path.join(REPO_ROOT, `test-artifacts/.build/media-${o.name}-data`);
        rmSync(data, { recursive: true, force: true });
        if (o.downloaded && (o.tessellate ?? true)) throw new Error("a downloaded stage needs tessellate: false");
        let mainQml = "";
        if (o.downloaded) {
            // Installed later, if at all, into the session's own data folder (below).
        } else if (o.build) {
            await run("kpackagetool6", ["--type=KWin/Script", "--install", path.join(o.build, "tessellate.kwinscript")], { XDG_DATA_HOME: data });
            mainQml = path.join(data, "kwin/scripts/tessellate/contents/ui/main.qml");
        } else {
            mainQml = await installPackage(data);
        }
        const effect = o.effect ?? { id: DEFAULT_EFFECT };
        const slowdown = o.slowdown ?? SLOWDOWN;
        if (effect.package) await run("kpackagetool6", ["--type=KWin/Effect", "--install", effect.package], { XDG_DATA_HOME: data });
        else if (effect.id === GEOMETRY_CHANGE.id) await installGeometryChange(data);
        const outputs = o.layout?.map(({ x, y, width, height }) => ({ x, y, width, height })) ?? [{ x: 0, y: 0, width: o.width ?? 832, height: o.height ?? 520 }];
        const screen = boundingBox(outputs);
        // KWin lays desktops out in two rows unless told (Rows; KWIN-NOTES.md 172).
        const desktops = o.desktops ? ["[Desktops]", `Number=${o.desktops}`, "Rows=1", ""] : [];
        const session = await KWinSession.start({
            name: `media-${o.name}`, animations: slowdown,
            ...(o.layout ? { layout: o.layout } : { outputs: 1, width: screen.width, height: screen.height, scale: o.scale }),
            kdeglobals: [KDEGLOBALS, ...(o.kdeglobals ?? [])].join("\n"), keyPresetDialog: o.keyPresetDialog, kwinrc: [...desktops, ...(o.kwinrc ?? [])],
            // Installed packages are listed when KWin starts (KWIN-NOTES.md 61): the effect must be there by then.
            extraEnv: { XDG_DATA_DIRS: `${data}:${process.env.XDG_DATA_DIRS ?? "/usr/local/share:/usr/share"}`, ...o.extraEnv },
        });
        try {
            if (o.downloaded) {
                await downloadPackage(path.join(session.dirs.home, "Downloads"));
                mainQml = path.join(session.dirs.data, "kwin/scripts/tessellate/contents/ui/main.qml");
            }
            installDemoApps(session);
            const probe = await Probe.load(session);
            const input = await inputFor(session);
            const stage = new Stage(o.name, session, probe, input, await recorderFor(session), screen, outputs, mainQml, slowdown, o.layout?.[0]?.scale ?? o.scale ?? 1);
            if (effect.id !== "none") {
                const [loaded] = await session.bus.call("org.kde.KWin", "/Effects", "org.kde.kwin.Effects.loadEffect", [gvString(effect.id)]);
                if (loaded !== true) throw new Error(`KWin didn't load the effect ${effect.id}: is it installed? (--effect ${effect.id}=<package>)`);
            }
            if (!o.plasma && (o.wallpaper ?? true)) await startWallpaper(session, probe);
            await stage.park();
            if (o.tessellate ?? true) await stage.startTessellate();
            // Once Tessellate has registered its actions.
            if ((o.tessellate ?? true) && (o.tilingKeys ?? true)) await applyTilingKeys(session);
            if (o.plasma) stage.panel = await stage.startPlasma();
            return stage;
        } catch (err) {
            await session.stop();
            throw err;
        }
    }

    async startTessellate(): Promise<void> {
        const from = this.session.lines.length;
        await this.session.loadScript(this.mainQml, "tessellate");
        await until(this.session, "Tessellate started", () => this.session.lines.slice(from).some((l) => l.endsWith(STARTED)));
    }

    /**
     * Plasma's shell with its default panel, the clock taken off it, and the
     * plain wallpaper; resolves with the panel's frame once KWin has it (a
     * while after plasmashell answers). The panel applet is installed, for
     * a scenario to add (addToPanel).
     */
    private async startPlasma(): Promise<Rect> {
        await installApplet(this.session);
        await startPlasmaShell(this.session);
        const isPanel = (w: ProbeWindow) => w.resourceClass === "plasmashell" && w.frame.y > this.screen.height / 2;
        const panel = async (): Promise<Rect> => {
            for (const deadline = Date.now() + 60_000; Date.now() < deadline; await sleep(500)) {
                const found = (await this.probe.dump()).windows.find(isPanel);
                if (found) return found.frame;
            }
            throw new Error(`plasmashell's panel didn't map\n${this.session.tail()}`);
        };
        // Changed only once plasmashell has shown its desktop and panel.
        await panel();
        await evaluatePlasmaScript(this.session, [
            "panels()[0].widgets().forEach(function (w) { if (w.type === 'org.kde.plasma.digitalclock') w.remove(); });",
            "desktops().forEach(function (d) { d.wallpaperPlugin = 'org.kde.color'; d.currentConfigGroup = ['Wallpaper', 'org.kde.color', 'General']; d.writeConfig('Color', '43,58,74'); });",
        ].join("\n"));
        await this.settle();
        return panel();
    }

    /** Moves the pointer out of the way: onto the first output's right edge, which has no action, so new windows open there. */
    async park(): Promise<void> {
        const first = this.outputs[0]!;
        await this.moveTo({ x: first.x + first.width - 1, y: first.y + Math.round(first.height / 2) });
    }

    async stop(): Promise<void> {
        await this.session.stop();
    }

    /** Moves the pointer to `to` in steps, `stepMs` real ms apart, as a hand would. */
    async glide(to: Point, steps = 16, stepMs = 25): Promise<void> {
        const from = this.pointer;
        for (let i = 1; i <= steps; i++) {
            await this.moveTo({ x: Math.round(from.x + ((to.x - from.x) * i) / steps), y: Math.round(from.y + ((to.y - from.y) * i) / steps) });
            await sleep(stepMs);
        }
    }

    /** Moves the pointer at once. */
    async moveTo(to: Point): Promise<void> {
        await this.input.move(to);
        this.pointer = to;
    }

    /** Opens a demo window and waits until the screen has settled. */
    async open(o: DemoWindowOptions): Promise<void> {
        await openDemoWindow(this.session, this.probe, o);
        await this.probe.waitFor((s) => tilesFilled(s), { description: `${o.title} placed` });
    }

    /** The probe's latest view of a window, by caption. */
    window(title: string): ProbeState["windows"][number] {
        const w = windowByCaption(this.probe.latest(), title);
        if (!w) throw new Error(`no window "${title}"`);
        return w;
    }

    /** Waits until `pred` holds in KWin's state. */
    async until(pred: (s: ProbeState) => boolean, description: string): Promise<void> {
        await this.probe.waitFor(pred, { description, timeoutMs: 20_000 });
    }

    /** Presses a key with modifiers, as a person would. */
    async key(key: string | number, modifiers: Modifier[] = []): Promise<void> {
        await this.input.keyPress(key, modifiers);
    }

    /**
     * Drags with the left button from `from` through each point of `path`,
     * at a hand's pace (`stepMs` real ms a step, played back SLOWDOWN times
     * faster), holding `modifiers`; `release` false keeps the button down.
     */
    async drag(from: Point, path: Point[], opts: { steps?: number; stepMs?: number; release?: boolean } = {}): Promise<void> {
        const steps = opts.steps ?? 12;
        await this.moveTo(from);
        await this.input.button("left", true);
        let at = from;
        for (const to of path) {
            for (let i = 1; i <= steps; i++) {
                await this.moveTo({ x: Math.round(at.x + ((to.x - at.x) * i) / steps), y: Math.round(at.y + ((to.y - at.y) * i) / steps) });
                await sleep(opts.stepMs ?? 30);
            }
            at = to;
        }
        if (opts.release ?? true) await this.input.button("left", false);
    }

    /** Clicks the window's title bar, away from its buttons. */
    async clickTitle(title: string): Promise<void> {
        const at = titleBar(this.window(title));
        await this.moveTo(at);
        await this.input.click(at);
        await this.until((s) => s.activeWindow === windowByCaption(s, title)?.id, `${title} active`);
    }

    /** Waits until the screen (the area) shows the same frame for QUIET_MS (at normal speed: times the slowdown). */
    async settle(area: Rect = this.screen, quietMs = QUIET_MS * this.slowdown): Promise<void> {
        await this.recorder.settle(area, path.join(WORK_DIR, ".settle"), quietMs);
    }

    /** A length in logical pixels as device pixels. */
    private px(logical: number): number {
        return Math.round(logical * this.scale);
    }

    /** Saves one frame of the area, once the screen has settled. */
    async still(name: string, area: Rect = this.screen, opts: { cursor?: boolean } = {}): Promise<void> {
        rmSync(path.join(WORK_DIR, name), { recursive: true, force: true });
        await this.settle(area);
        const hash = await shotInto(this.recorder, area, path.join(WORK_DIR, name, "frames"), opts);
        this.takes.push({ name, kind: "still", width: this.px(area.width), height: this.px(area.height), segments: [{ kind: "hold", hash, ms: 0 }], slowdown: this.slowdown, ...(this.scale === 1 ? {} : { scale: this.scale }) });
    }

    /** Films a clip of the area: `body` holds frames and records actions on the Clip it is given. */
    async clip(name: string, area: Rect, body: (clip: Clip) => Promise<void>, opts: { cursor?: boolean; holdMs?: number; cueMs?: number } = {}): Promise<void> {
        if (this.recordingClip) throw new Error("clips don't nest");
        this.recordingClip = true;
        rmSync(path.join(WORK_DIR, name), { recursive: true, force: true });
        const clip = new Clip(this, name, area, opts.cursor ?? false, opts.holdMs ?? HOLD_MS, opts.cueMs ?? CUE_MS);
        try {
            await this.settle(area);
            await body(clip);
        } finally {
            this.recordingClip = false;
        }
        this.takes.push({ name, kind: "clip", width: this.px(area.width), height: this.px(area.height), segments: clip.segments, slowdown: this.slowdown, ...(this.scale === 1 ? {} : { scale: this.scale }), highlight: clip.highlight });
    }
}

export class Clip {
    readonly segments: Segment[] = [];
    /** An area to draw attention to, in the clip's pixels (comparisons). */
    highlight?: Rect;
    private readonly dir: string;

    constructor(
        private readonly stage: Stage, readonly name: string, readonly area: Rect, private readonly cursor: boolean,
        /** How long a step's result shows before the next cue, unless the step says. */
        readonly holdMs = HOLD_MS,
        /** How long a cue shows before its input. */
        readonly cueMs = CUE_MS,
    ) {
        this.dir = path.join(WORK_DIR, name, "frames");
    }

    /** Shows what is on screen now for `ms` (of playback: the screen needn't stay so). */
    async hold(ms: number): Promise<void> {
        const hash = await shotInto(this.stage.recorder, this.area, this.dir, { cursor: this.cursor });
        this.segments.push({ kind: "hold", hash, ms });
    }

    /**
     * Presses a key with modifiers as a person would: the cue shows the
     * keys first, then the press is recorded until the screen settles, and
     * the result held for `holdMs`. With `times`, it is pressed that many
     * times under the one cue (which shows the count), each result held
     * `betweenMs` before the next press. With `forMs`, each press is
     * recorded for that long (playback ms) instead (act says why).
     */
    async press(key: string | number, modifiers: Modifier[] = [], holdMs = this.holdMs, opts: { times?: number; betweenMs?: number; forMs?: number } = {}): Promise<void> {
        const name = typeof key === "number" ? (KEY_NAMES[key] ?? String(key)) : key;
        const times = opts.times ?? 1;
        await this.cue({ keys: [...modifiers, name].join("+"), ...(times > 1 ? { times } : {}) });
        for (let i = 1; i <= times; i++) await this.act(() => this.stage.key(key, modifiers), i < times ? (opts.betweenMs ?? BETWEEN_MS) : holdMs, opts.forMs);
    }

    /** The pointer glides to `at`, the cue says "Click", then the click, recorded until the screen settles. */
    async click(at: Point, holdMs = this.holdMs): Promise<void> {
        this.segments.push({ kind: "cue", cue: null });
        await this.act(() => this.stage.glide(at), 0);
        await this.cue({ text: "Click" });
        await this.act(async () => {
            await this.stage.input.click(at);
        }, holdMs);
    }

    /** The pointer glides to `at`, the cue says "Scroll", then the wheel turns `notches` (positive scrolls down), recorded until the screen settles. */
    async scroll(at: Point, notches: number, holdMs = this.holdMs): Promise<void> {
        this.segments.push({ kind: "cue", cue: null });
        await this.act(() => this.stage.glide(at), 0);
        await this.cue({ text: "Scroll" });
        await this.act(() => this.stage.input.scroll(notches), holdMs);
    }

    /** The cue shows the text, then it is typed a key at a time, recorded until the screen settles. Letters and spaces only. */
    async type(text: string, holdMs = this.holdMs): Promise<void> {
        if (!/^[a-z ]+$/i.test(text)) throw new Error(`can only type letters and spaces, not "${text}"`);
        await this.cue({ text: `Type "${text}"` });
        await this.act(async () => {
            for (const c of text) {
                await this.stage.key(c === " " ? "Space" : c.toUpperCase());
                await sleep(60);
            }
        }, holdMs);
    }

    /**
     * The pointer glides to `from` (with no cue: any shown ends), the cue
     * says "Drag", then it drags with the left button through `path`
     * (Stage.drag), recorded until the screen settles. With `dropAfterMs`,
     * the button stays down while that drag's result shows for so long
     * (the layout making room and the window in its new place's shape, or
     * for a tab KWin's outline of where it will go), then the cue says
     * "Drop" and it is let go, recorded until the screen settles.
     */
    async drag(from: Point, path: Point[], holdMs = this.holdMs, opts: { steps?: number; stepMs?: number; dropAfterMs?: number } = {}): Promise<void> {
        const shown = [...this.segments].reverse().find((s) => s.kind === "cue");
        if (shown?.kind === "cue" && shown.cue) this.segments.push({ kind: "cue", cue: null });
        await this.act(() => this.stage.glide(from), 0);
        await this.cue({ text: "Drag" });
        const { dropAfterMs, ...steps } = opts;
        if (dropAfterMs === undefined) {
            await this.act(() => this.stage.drag(from, path, steps), holdMs);
            return;
        }
        await this.act(() => this.stage.drag(from, path, { ...steps, release: false }), dropAfterMs);
        await this.cue({ text: "Drop" });
        await this.act(() => this.stage.input.button("left", false), holdMs);
    }

    /**
     * Shows at the bottom of the screen what causes the next change, instead
     * of any cue before (make.ts lays cue.qml's picture over the frames),
     * and holds the clip's cueMs (CUE_MS unless it says) before it.
     */
    async cue(cue: Cue): Promise<void> {
        this.segments.push({ kind: "cue", cue });
        await this.hold(this.cueMs);
    }

    /**
     * Records `action` and what follows until the screen has settled, then
     * holds the result for `holdMs`. With `forMs`, it records for that long
     * (playback ms) after the action instead, whether or not the screen has
     * settled: for a step whose layout settles while something else still
     * moves, such as Plasma's OSD fading out, which the next step needn't wait for.
     */
    async act(action: () => Promise<void>, holdMs = this.holdMs, forMs?: number): Promise<void> {
        const recording = this.stage.recorder.record(this.area, this.dir, { cursor: this.cursor });
        try {
            await action();
            if (forMs === undefined) await untilStill(recording.frames, QUIET_MS * this.stage.slowdown);
            else await sleep(forMs * this.stage.slowdown);
        } finally {
            await recording.stop();
        }
        // The recorder's rate falls with the machine's load (test/integration/recorder.itest.ts): filming needs it to itself.
        const rate = tooSlow(recording.frames, this.stage.slowdown);
        if (rate !== null) {
            throw new Error(`${this.name}: recorded at ${rate.toFixed(1)} frames a second, under the ${neededRate(this.stage.slowdown).toFixed(1)} it needs; is something else busy?`);
        }
        this.segments.push({ kind: "motion", frames: [...recording.frames] });
        if (holdMs > 0) await this.hold(holdMs);
    }
}

/** The smallest rectangle holding every one of `rects`. */
function boundingBox(rects: Rect[]): Rect {
    const x = Math.min(...rects.map((r) => r.x));
    const y = Math.min(...rects.map((r) => r.y));
    return { x, y, width: Math.max(...rects.map((r) => r.x + r.width)) - x, height: Math.max(...rects.map((r) => r.y + r.height)) - y };
}

/** Saves one frame of the area into `dir` as <hash>.ppm, as recordings name theirs; returns the hash. */
async function shotInto(recorder: ScreenRecorder, area: Rect, dir: string, opts: { cursor?: boolean }): Promise<string> {
    const file = path.join(dir, "shot.ppm");
    const { hash } = await recorder.shot(area, file, opts);
    renameSync(file, path.join(dir, `${hash}.ppm`));
    return hash;
}

/** A point on the window's title bar, left of its middle, away from its buttons and caption. */
export function titleBar(w: { frame: Rect }): Point {
    return { x: Math.round(w.frame.x + w.frame.width * 0.3), y: w.frame.y + 12 };
}

/**
 * Gives Tessellate the tiling keys (Meta+arrows, Meta+Shift+arrows, ...)
 * as the key preset's Apply does: each taken from whatever action has it.
 */
export async function applyTilingKeys(session: KWinSession): Promise<void> {
    const all = await globalShortcuts(session.bus);
    for (const s of SHORTCUTS) {
        if (!s.preset) continue;
        for (const other of all.filter((o) => o.keys.includes(s.preset!) && o.action !== s.name)) {
            await setShortcutKeys(session.bus, other.component, other.action, other.keys.filter((k) => k !== s.preset));
        }
        await setShortcutKeys(session.bus, "kwin", s.name, [s.preset]);
    }
}

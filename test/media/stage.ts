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
    GEOMETRY_CHANGE, globalShortcuts, gvString, installGeometryChange, inputFor, KWinSession, Probe, recorderFor, REPO_ROOT, setShortcutKeys, sleep, tilesFilled, windowByCaption,
    type InputClient, type Modifier, type Point, type ProbeState, type Rect, type RecordedFrame, type ScreenRecorder,
} from "../harness/index.js";
import { installPackage, run, STARTED, until } from "../harness/package.js";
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
    /** An area to draw attention to (comparisons), in the take's pixels. */
    highlight?: Rect;
}

export interface StageOptions {
    name: string;
    /** Logical size of the one output. Default 832x520: about as wide as GitHub shows a README image, so it shows 1:1, and small enough for small GIFs. */
    width?: number;
    height?: number;
    /** Load Tessellate. Default true. */
    tessellate?: boolean;
    /** Apply the tiling keys (Meta+arrows and so on). Default true. */
    tilingKeys?: boolean;
    /** Show wallpaper.qml. Default true; plasmashell draws its own. */
    wallpaper?: boolean;
    /** Extra session options. */
    keyPresetDialog?: boolean;
    kwinrc?: string[];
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
    private recordingClip = false;
    /** Where the pointer is. */
    private pointer: Point = { x: 0, y: 0 };

    private constructor(
        readonly name: string,
        readonly session: KWinSession,
        readonly probe: Probe,
        readonly input: InputClient,
        readonly recorder: ScreenRecorder,
        readonly screen: Rect,
        private readonly mainQml: string,
        readonly slowdown: number,
    ) {}

    static async start(o: StageOptions): Promise<Stage> {
        const data = path.join(REPO_ROOT, `test-artifacts/.build/media-${o.name}-data`);
        rmSync(data, { recursive: true, force: true });
        let mainQml: string;
        if (o.build) {
            await run("kpackagetool6", ["--type=KWin/Script", "--install", path.join(o.build, "tessellate.kwinscript")], { XDG_DATA_HOME: data });
            mainQml = path.join(data, "kwin/scripts/tessellate/contents/ui/main.qml");
        } else {
            mainQml = await installPackage(data);
        }
        const effect = o.effect ?? { id: DEFAULT_EFFECT };
        const slowdown = o.slowdown ?? SLOWDOWN;
        if (effect.package) await run("kpackagetool6", ["--type=KWin/Effect", "--install", effect.package], { XDG_DATA_HOME: data });
        else if (effect.id === GEOMETRY_CHANGE.id) await installGeometryChange(data);
        const screen = { x: 0, y: 0, width: o.width ?? 832, height: o.height ?? 520 };
        const session = await KWinSession.start({
            name: `media-${o.name}`, outputs: 1, width: screen.width, height: screen.height, animations: slowdown,
            kdeglobals: KDEGLOBALS, keyPresetDialog: o.keyPresetDialog, kwinrc: o.kwinrc,
            // Installed packages are listed when KWin starts (KWIN-NOTES.md 61): the effect must be there by then.
            extraEnv: { XDG_DATA_DIRS: `${data}:${process.env.XDG_DATA_DIRS ?? "/usr/local/share:/usr/share"}`, ...o.extraEnv },
        });
        try {
            installDemoApps(session);
            const probe = await Probe.load(session);
            const input = await inputFor(session);
            const stage = new Stage(o.name, session, probe, input, await recorderFor(session), screen, mainQml, slowdown);
            if (effect.id !== "none") {
                const [loaded] = await session.bus.call("org.kde.KWin", "/Effects", "org.kde.kwin.Effects.loadEffect", [gvString(effect.id)]);
                if (loaded !== true) throw new Error(`KWin didn't load the effect ${effect.id}: is it installed? (--effect ${effect.id}=<package>)`);
            }
            if (o.wallpaper ?? true) await startWallpaper(session, probe);
            // Out of the way: on the wallpaper's right edge, which has no action.
            await stage.moveTo({ x: screen.width - 1, y: Math.round(screen.height / 2) });
            if (o.tessellate ?? true) await stage.startTessellate();
            // Once Tessellate has registered its actions.
            if ((o.tessellate ?? true) && (o.tilingKeys ?? true)) await applyTilingKeys(session);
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
        const dir = path.join(WORK_DIR, ".settle");
        const recording = this.recorder.record(area, dir);
        try {
            await quiet(recording.frames, quietMs);
        } finally {
            await recording.stop();
            rmSync(dir, { recursive: true, force: true });
        }
    }

    /** Saves one frame of the area, once the screen has settled. */
    async still(name: string, area: Rect = this.screen, opts: { cursor?: boolean } = {}): Promise<void> {
        rmSync(path.join(WORK_DIR, name), { recursive: true, force: true });
        await this.settle(area);
        const hash = await shotInto(this.recorder, area, path.join(WORK_DIR, name, "frames"), opts);
        this.takes.push({ name, kind: "still", width: area.width, height: area.height, segments: [{ kind: "hold", hash, ms: 0 }], slowdown: this.slowdown });
    }

    /** Films a clip of the area: `body` holds frames and records actions on the Clip it is given. */
    async clip(name: string, area: Rect, body: (clip: Clip) => Promise<void>, opts: { cursor?: boolean } = {}): Promise<void> {
        if (this.recordingClip) throw new Error("clips don't nest");
        this.recordingClip = true;
        rmSync(path.join(WORK_DIR, name), { recursive: true, force: true });
        const clip = new Clip(this, name, area, opts.cursor ?? false);
        try {
            await this.settle(area);
            await body(clip);
        } finally {
            this.recordingClip = false;
        }
        this.takes.push({ name, kind: "clip", width: area.width, height: area.height, segments: clip.segments, slowdown: this.slowdown, highlight: clip.highlight });
    }
}

export class Clip {
    readonly segments: Segment[] = [];
    /** An area to draw attention to, in the clip's pixels (comparisons). */
    highlight?: Rect;
    private readonly dir: string;

    constructor(private readonly stage: Stage, readonly name: string, readonly area: Rect, private readonly cursor: boolean) {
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
     * the result held for `holdMs`.
     */
    async press(key: string | number, modifiers: Modifier[] = [], holdMs = 900): Promise<void> {
        const name = typeof key === "number" ? (KEY_NAMES[key] ?? String(key)) : key;
        await this.cue({ keys: [...modifiers, name].join("+") });
        await this.act(() => this.stage.key(key, modifiers), holdMs);
    }

    /** The pointer glides to `at`, the cue says "Click", then the click, recorded until the screen settles. */
    async click(at: Point, holdMs = 900): Promise<void> {
        this.segments.push({ kind: "cue", cue: null });
        await this.act(() => this.stage.glide(at), 0);
        await this.cue({ text: "Click" });
        await this.act(async () => {
            await this.stage.input.click(at);
        }, holdMs);
    }

    /**
     * Shows at the bottom of the screen what causes the next change, instead
     * of any cue before (make.ts lays cue.qml's picture over the frames),
     * and holds CUE_MS before it.
     */
    async cue(cue: Cue): Promise<void> {
        this.segments.push({ kind: "cue", cue });
        await this.hold(CUE_MS);
    }

    /** Records `action` and what follows until the screen has settled, then holds the result for `holdMs`. */
    async act(action: () => Promise<void>, holdMs = 900): Promise<void> {
        const recording = this.stage.recorder.record(this.area, this.dir, { cursor: this.cursor });
        try {
            await action();
            await quiet(recording.frames, QUIET_MS * this.stage.slowdown);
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

/** Resolves once the last frame has stayed the same for `quietMs` (at most 30 s). */
async function quiet(frames: RecordedFrame[], quietMs: number, timeoutMs = 30_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
        const last = frames.at(-1);
        if (last) {
            let i = frames.length - 1;
            while (i > 0 && frames[i - 1]!.hash === last.hash) i--;
            if (last.ms - frames[i]!.ms >= quietMs) return;
        }
        if (Date.now() > deadline) throw new Error(`the screen didn't settle in ${timeoutMs} ms`);
        await sleep(50);
    }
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

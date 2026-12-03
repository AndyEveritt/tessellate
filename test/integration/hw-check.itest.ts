// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// test/hw-check (the real-hardware checklist) against a headless KWin: its
// Python probe driver, then the whole script answered through stdin, checking
// at each question that the step's scenario is set up (from the reports of
// the script's own probe) and at the end that nothing is left behind.

import { execFile, spawn } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
    A11Y_ENV, a11yBus, centreOf, descendants, inputFor, KWinSession, openTestWindow, OVERLAY_PREFIX, Probe, REPO_ROOT, showing,
    waitForKWinWindow, windowByCaption, type ProbeState, type TestWindow,
} from "../harness/index.js";
import { installApplet, installPackage, LOCKING_ENV } from "../harness/package.js";
import { describeWithKWin } from "../harness/require-kwin.js";
import { KEY_PRESET_ACTIONS } from "../../src/controller/keypreset-dbus.js";

const RUN = path.join(REPO_ROOT, "test/hw-check/run.py");
const FOREIGN = "hw-foreign-app";
/** Stands in for the terminal the script runs in: the active window when it starts. */
const TERMINAL = "hw-terminal";
/** The terminal as the script keeps it, once confirmed: above, on all desktops. */
const kept = (s: ProbeState) => windowByCaption(s, TERMINAL)?.keepAbove === true && windowByCaption(s, TERMINAL)?.desktops.length === 0;
const BAR = `${OVERLAY_PREFIX}bar`;
const TILED = "tessellate-hw-tiled";

const hwDesktop = (s: ProbeState) => s.desktops.find((d) => d.name === "Tessellate hw-check")?.id;
const frameOf = (s: ProbeState, caption: string) => windowByCaption(s, caption)?.frame;

/** `n` windows tessellate-hw-<name>-<i> on the check's desktop, only the first shown, hidden by `mode`. */
function stack(s: ProbeState, name: string, n: number, mode: "minimize" | "opacity" = "minimize"): boolean {
    const members = s.windows.filter((w) => w.caption.startsWith(`tessellate-hw-${name}-`));
    const hidden = members.filter((w) => (mode === "minimize" ? w.minimized : w.opacity === 0));
    return members.length === n && hidden.length === n - 1 && !hidden.some((w) => w.caption.endsWith("-1"))
        && s.currentDesktop === hwDesktop(s) && members.every((w) => w.desktops.join() === hwDesktop(s));
}

/** The tab bar covers the top 32 px of the tiled window and follows it, in the normal layer. */
function tabBar(s: ProbeState, floating = false): boolean {
    const tiled = windowByCaption(s, TILED);
    return !!tiled && s.overlays.bar?.kwin?.layer === 2 && s.overlays.bar.follows === tiled.id
        && !!frameOf(s, "tessellate-hw-floating") === floating
        && JSON.stringify(frameOf(s, BAR)) === JSON.stringify({ ...tiled.frame, height: 32 });
}

/** Tessellate's focus frame `overlay` (FocusFrame.qml) shown on the check's desktop, directly above `caption`. */
function focusFrame(s: ProbeState, overlay: string, caption: string): boolean {
    const frame = windowByCaption(s, OVERLAY_PREFIX + overlay);
    const order = s.stackingOrder.map((id) => s.windows.find((w) => w.id === id)?.caption);
    return !!frame && s.overlays[overlay]?.kwin?.layer === 2 && frame.desktops.join() === hwDesktop(s)
        && order[order.indexOf(frame.caption) - 1] === caption;
}
const framesOnBothOutputs = (s: ProbeState) => ["Virtual-0", "Virtual-1"].every((o) => focusFrame(s, `frame-${o}`, `tessellate-hw-focus-${o}`)
    && windowByCaption(s, `tessellate-hw-focus-${o}`)!.output === o);

/** Tessellate (loaded by the step) has tiled the step's three windows on the check's desktop, side by side. */
function tessellateTiling(s: ProbeState): boolean {
    const windows = [1, 2, 3].map((i) => windowByCaption(s, `tessellate-hw-drag-${i}`));
    return windows.every((w) => !!w?.tile && w.desktops.join() === hwDesktop(s)) && new Set(windows.map((w) => w!.frame.x)).size > 1;
}

/** The environment step's four windows, tiled on the check's desktop and shown. */
function envTiled(s: ProbeState): boolean {
    const windows = [1, 2, 3, 4].map((i) => windowByCaption(s, `tessellate-hw-env-${i}`));
    return windows.every((w) => !!w?.tile && !w.minimized && w.desktops.join() === hwDesktop(s));
}

/** Tessellate's stack of three on the check's desktop: every member in one tile, one shown; in monocle, filling the screen. */
function tessellateStack(s: ProbeState, monocle = false): boolean {
    const members = [1, 2, 3].map((i) => windowByCaption(s, `tessellate-hw-stack-${i}`));
    const shown = members.filter((w) => w && !w.minimized);
    return members.every((w) => !!w?.tile && w.desktops.join() === hwDesktop(s) && w.tile.join() === members[0]!.tile!.join())
        && shown.length === 1 && shown[0]!.frame.width > 1200 === monocle;
}

/**
 * Tessellate (loaded by the step) has stacked the step's three windows on the check's desktop, one shown,
 * and its tab bar (TabBar.qml) is on that desktop, in the normal layer, right on the shown one's frame.
 */
function tessellateTabBar(s: ProbeState): boolean {
    const members = [1, 2, 3].map((i) => windowByCaption(s, `tessellate-hw-tabs-${i}`));
    const bars = s.windows.filter((w) => w.caption === "Tabs");
    const shown = members.filter((w) => w && !w.minimized);
    const frame = shown.length === 1 ? shown[0]!.frame : undefined;
    return members.every((w) => !!w?.tile && w.tile.join() === members[0]!.tile!.join() && w.desktops.join() === hwDesktop(s))
        && bars.length === 1 && bars[0]!.desktops.join() === hwDesktop(s) && bars[0]!.layer === 2 && !!frame
        && bars[0]!.frame.x === frame.x && bars[0]!.frame.width === frame.width && bars[0]!.frame.y + bars[0]!.frame.height === frame.y;
}

/** Tessellate (loaded by the step) tiles the step's three windows on the check's desktop, none hidden: tiling on, monocle off again. */
function tessellateOsd(s: ProbeState): boolean {
    const windows = [1, 2, 3].map((i) => windowByCaption(s, `tessellate-hw-osd-${i}`));
    return windows.every((w) => !!w?.tile && !w.minimized && w.desktops.join() === hwDesktop(s)) && new Set(windows.map((w) => w!.frame.x)).size > 1;
}

/** Tessellate (loaded by the step) has tiled the step's first n windows on the check's desktop. */
function tessellateAnim(s: ProbeState, n: number): boolean {
    const windows = s.windows.filter((w) => w.caption.startsWith("tessellate-hw-anim-"));
    return windows.length === n && windows.every((w) => !!w.tile && w.desktops.join() === hwDesktop(s)) && new Set(windows.map((w) => JSON.stringify(w.frame))).size === n;
}

/**
 * Tessellate (loaded by the step) has tiled the step's left and right windows on the check's desktop,
 * the left one's dialog and the floated window float, and both are stacked above the tiled ones.
 */
function tessellateFloating(s: ProbeState): boolean {
    const [left, right, floating, dialog] = ["left", "right", "float", "left (dialog)"].map((n) => windowByCaption(s, `tessellate-hw-floating-${n}`));
    const at = (id: string | undefined) => s.stackingOrder.indexOf(id ?? "");
    return !!left?.tile && !!right?.tile && left.desktops.join() === hwDesktop(s) && floating?.tile === null && floating.frame.width === 400 && dialog?.tile === null
        && [floating, dialog].every((f) => [left, right].every((t) => at(f.id) > at(t.id)));
}

/** Tessellate (loaded by the step with a highlight setting) has tiled the step's two windows, with its focus frame or not. */
function tessellateHighlight(s: ProbeState, frame: boolean): boolean {
    const windows = [1, 2].map((i) => windowByCaption(s, `tessellate-hw-highlight-${i}`));
    return windows.every((w) => !!w?.tile && w.desktops.join() === hwDesktop(s)) && !!windowByCaption(s, "Tessellate focus frame") === frame;
}

/** Tessellate (loaded by the border step) has tiled the step's two windows, with its focus frame. */
function tessellateBorder(s: ProbeState): boolean {
    return [1, 2].every((i) => !!windowByCaption(s, `tessellate-hw-border-${i}`)?.tile) && !!windowByCaption(s, "Tessellate focus frame");
}

/** Tessellate (loaded by the settings step) has tiled the step's two windows. */
function tessellateSettings(s: ProbeState): boolean {
    return [1, 2].every((i) => !!windowByCaption(s, `tessellate-hw-settings-${i}`)?.tile);
}

/** Tessellate (loaded by the key preset step) has tiled the step's two windows. */
function tessellateKeys(s: ProbeState): boolean {
    return [1, 2].every((i) => !!windowByCaption(s, `tessellate-hw-keys-${i}`)?.tile);
}

/** Tessellate (loaded by the applet step) has tiled the step's two windows. */
function tessellateApplet(s: ProbeState): boolean {
    return [1, 2].every((i) => !!windowByCaption(s, `tessellate-hw-applet-${i}`)?.tile);
}

/** What each question's scenario looks like to the probe. */
const SCENARIOS: Record<string, (s: ProbeState) => boolean> = {
    "s3-anim-half": (s) => stack(s, "half", 3) && frameOf(s, "tessellate-hw-half-1")!.width < 700,
    "s3-anim-opacity": (s) => stack(s, "opacity", 3, "opacity"),
    "s3-anim-monocle": (s) => stack(s, "monocle", 5) && frameOf(s, "tessellate-hw-monocle-1")!.width > 1200,
    "s3-taskbar": (s) => stack(s, "tasks", 3),
    "s3-screencast": (s) => stack(s, "cast", 3),
    "s3-orca": (s) => stack(s, "orca", 3),
    "s3-krunner": (s) => stack(s, "krunner", 3),
    "s3-show-desktop": (s) => stack(s, "krunner", 3),
    "s3-real-apps-size": (s) => windowByCaption(s, FOREIGN)?.minimized === false && windowByCaption(s, "tessellate-hw-refit")?.minimized === true,
    "s3-real-apps-refit": (s) => windowByCaption(s, FOREIGN)?.tile?.join() === "0",
    "s4-blink": (s) => tabBar(s, true),
    "s4-scale-mixed": (s) => !!s.overlays["bar-Virtual-0"]?.kwin && !!s.overlays["bar-Virtual-1"]?.kwin,
    "s4-scale-runtime-kept": (s) => tabBar(s),
    "s4-scale-runtime-new": (s) => tabBar(s),
    "s4-overview": (s) => tabBar(s) && windowByCaption(s, BAR)!.desktops.join() === hwDesktop(s),
    "s4-screencast": (s) => tabBar(s),
    "s4-pointer": (s) => tabBar(s, true),
    "s4-orca": (s) => tabBar(s),
    "ui-focus-frame-look": framesOnBothOutputs,
    "ui-focus-frame-scale": framesOnBothOutputs,
    "ui-focus-frame-content": framesOnBothOutputs,
    "ui-selection": (s) => !!windowByCaption(s, `${OVERLAY_PREFIX}selection`) && !!s.overlays.selection?.kwin
        && windowByCaption(s, "tessellate-hw-focus-second")?.tile?.join() === "1",
    // Flashed (gone again after 400 ms here, with no animations), the selection hidden.
    "ui-move-indicator": (s) => !!s.overlays.destination && !windowByCaption(s, `${OVERLAY_PREFIX}selection`),
    "ui-drag-fit": tessellateTiling,
    "ui-drag-reflow": tessellateTiling,
    "ui-drag-band": tessellateTiling,
    "ui-drag-kwin-snaps": tessellateTiling,
    "ui-drag-feel": tessellateTiling,
    "ui-stacks-switch": (s) => tessellateStack(s),
    "ui-stacks-taskbar": (s) => tessellateStack(s),
    "ui-stacks-monocle": (s) => tessellateStack(s, true),
    "ui-tab-bar-look": tessellateTabBar,
    "ui-tab-bar-scale": tessellateTabBar,
    "ui-tab-bar-drag": tessellateTabBar,
    "ui-tab-bar-drag-out": tessellateTabBar,
    "ui-tab-bar-ghost-trail": tessellateTabBar,
    "ui-tab-bar-close": tessellateTabBar,
    "ui-osd-look": tessellateOsd,
    "ui-osd-when": tessellateOsd,
    "ui-animations-smooth": (s) => tessellateAnim(s, 3),
    "ui-animations-speed": (s) => tessellateAnim(s, 3),
    "ui-animations-many": (s) => tessellateAnim(s, 6),
    "ui-animations-drag": (s) => tessellateAnim(s, 6),
    "ui-floating-above": tessellateFloating,
    "ui-floating-focus": tessellateFloating,
    // The focus frame right above the floating window, which has focus.
    "ui-floating-frame": (s) => {
        const order = s.stackingOrder.map((id) => s.windows.find((w) => w.id === id)?.caption);
        return tessellateFloating(s) && s.activeWindow === windowByCaption(s, "tessellate-hw-floating-float")?.id
            && order[order.indexOf("Tessellate focus frame") - 1] === "tessellate-hw-floating-float";
    },
    "ui-floating-tiling-off": tessellateFloating,
    "ui-highlight-diminactive": (s) => tessellateHighlight(s, false),
    "ui-highlight-both": (s) => tessellateHighlight(s, true),
    "ui-highlight-off": (s) => tessellateHighlight(s, false),
    "ui-highlight-restored": (s) => [1, 2].every((i) => windowByCaption(s, `tessellate-hw-highlight-${i}`)?.tile === null)
        && !windowByCaption(s, "Tessellate focus frame"),
    "ui-border-match": tessellateBorder,
    "ui-frame-motion": tessellateBorder,
    "ui-border-custom": tessellateBorder,
    "ui-settings-page": tessellateSettings,
    "ui-settings-apply": tessellateSettings,
    "ui-key-preset-dialog": tessellateKeys,
    "ui-key-preset-keys": tessellateKeys,
    "ui-key-preset-restored": (s) => tessellateKeys(s) && !windowByCaption(s, "Tessellate: Tiling Keys"),
    "ui-applet-icon": tessellateApplet,
    "ui-applet-click": tessellateApplet,
    "ui-applet-popup": tessellateApplet,
    "ui-applet-look": tessellateApplet,
    "env-hotplug": envTiled,
    "env-lock-suspend": envTiled,
};

/** Answers; the others are "ok". */
const ANSWERS: Record<string, string> = {
    "s3-anim-half": "problem flickers | badly",
    "s4-orca": "skip no Orca here",
};

describeWithKWin("hw-check: the real-hardware checklist", () => {
    let session: KWinSession;
    let foreign: TestWindow | undefined;
    let terminal: TestWindow | undefined;

    beforeAll(async () => {
        // The drag step loads Tessellate from build/ (tools/kwinscript.py), as on a person's desktop.
        const data = path.join(REPO_ROOT, "test-artifacts/.build/hw-check-data");
        rmSync(data, { recursive: true, force: true });
        await installPackage(data);
        // On the accessibility bus, so the key preset step's dialog can be clicked as the person would.
        session = await KWinSession.start({ name: "hw-check-itest", outputs: 2, width: 1280, height: 800, extraEnv: A11Y_ENV });
        // Installed too, in the session's own data folder, for the settings step's page (disabled, so KWin doesn't load it),
        // and the panel applet, which the applet step needs installed from this build.
        await installPackage(session.dirs.data);
        await installApplet(session);
    });

    afterAll(async () => {
        await foreign?.close();
        await terminal?.close();
        await session?.stop();
    });

    const busCall = (...args: string[]) => promisify(execFile)("gdbus", ["call", "--session", ...args], { env: session.clientEnv });
    const loaded = async (name: string) => (await busCall("--dest", "org.kde.KWin", "--object-path", "/Scripting",
        "--method", "org.kde.kwin.Scripting.isScriptLoaded", name)).stdout.trim() === "(true,)";
    const probeLoaded = () => loaded("tessellate-probe");

    it("probe.py loads the probe, passes any text, reports errors and unloads it", async () => {
        const script = [
            "import json, os, sys", "sys.path.insert(0, 'test/hw-check')", "from probe import Probe, ProbeError, kwin_shortcut",
            "p = Probe()", "p.load()", "print(json.dumps(p.invoke('tree'))[:20])",
            "try:", "    p.invoke('activate', {'caption': 'no \"such\", \\\\window; x=1 [\u00e9]'})",
            "except ProbeError as e:", "    print(e)",
            "p.unload()", "p.remove_files()",
            // A tool that can't run is a ProbeError too, which cleanup relies on.
            "os.environ['PATH'] = ''",
            "try:", "    kwin_shortcut('x')",
            "except ProbeError as e:", "    print('ProbeError', e)",
        ].join("\n");
        const { stdout } = await promisify(execFile)("python3", ["-c", script], { env: session.clientEnv, cwd: REPO_ROOT });
        expect(stdout.split("\n")[0]).toMatch(/^\{"dir": "[hvf]", "rel"/);
        expect(stdout).toContain('failed: Error: no window no "such", \\window; x=1 [\u00e9]\n');
        expect(stdout).toContain("ProbeError org.kde.kglobalaccel.Component.invokeShortcut: [Errno 2]");
        expect(await probeLoaded()).toBe(false);
    });

    it("sets up every step's scenario, records the answers and cleans up", { timeout: 180_000 }, async () => {
        // The script's own probe, once it has loaded it.
        const script = Probe.attach(session);
        terminal = await openTestWindow(session, { title: TERMINAL, width: 300, height: 200 });
        const report = path.join(session.artifactsDir, "report.md");
        // Its drag step copies build/tessellate/ under the package lock, as tools/kwinscript.py takes it here.
        const child = spawn("python3", [RUN, "--report", report], { env: { ...session.clientEnv, ...LOCKING_ENV }, stdio: ["pipe", "pipe", "inherit"] });
        child.stdin.on("error", () => { /* the script may exit before reading everything */ });
        const exit = new Promise<number | null>((resolve) => child.once("exit", resolve));
        const asked: string[] = [];
        const confirmed: string[] = [];
        let keyPresetPauses = 0;
        for await (const line of createInterface({ input: child.stdout })) {
            const [marker, id = ""] = line.split(" ");
            // The key preset step asks the person to press Apply in its dialog, then to run Restore from KRunner.
            if (marker === "HW_CHECK_PAUSE" && id === "ui-key-preset") keyPresetPauses++;
            if (marker === "HW_CHECK_PAUSE" && id === "ui-key-preset" && keyPresetPauses === 2) {
                await session.invokeShortcut(KEY_PRESET_ACTIONS.restore.name);
            } else if (marker === "HW_CHECK_PAUSE" && id === "ui-key-preset") {
                const a11y = await a11yBus(session);
                const dialog = (await waitForKWinWindow(a11y, "Tessellate: Tiling Keys"))!;
                const apply = descendants(dialog).find((n) => n.role === "push button" && n.name === "Apply" && showing(n))!;
                await (await inputFor(session)).click(await centreOf(a11y, apply));
            }
            if (marker === "HW_CHECK_PAUSE" && id === "s3-real-apps" && !foreign) {
                foreign = await openTestWindow(session, { title: FOREIGN, width: 300, height: 200 });
                await script.waitFor((s) => !!windowByCaption(s, FOREIGN), { description: "the foreign window" });
            }
            if (marker === "HW_CHECK_ASK") {
                asked.push(id);
                expect(SCENARIOS[id], id).toBeDefined();
                const s = await script.waitFor((st) => SCENARIOS[id]!(st) && kept(st), { description: `scenario ${id}, terminal kept` });
                // The tiled window moves after its bar is placed (to the other output, as on a person's
                // desktop it went from where it opened to its tile): the bar follows it.
                if (id === "s4-screencast") {
                    const other = s.screens.find((o) => o.name !== windowByCaption(s, TILED)!.output)!;
                    await script.invoke("manage", { output: other.name, desktop: hwDesktop(s)!, at: [], caption: TILED });
                    await script.waitFor((st) => windowByCaption(st, TILED)!.output === other.name
                        && frameOf(st, TILED)!.width > 1200 && tabBar(st), { description: "the bar following its window" });
                }
                // Something outside the check removes its desktop: the next step makes a new one.
                if (id === "s3-anim-half") await busCall("--dest", "org.kde.KWin", "--object-path", "/VirtualDesktopManager",
                    "--method", "org.kde.KWin.VirtualDesktopManager.removeDesktop", hwDesktop(s)!);
            }
            if (marker === "HW_CHECK_CONFIRM") {
                confirmed.push(id);
                child.stdin.write("y\n");
                await script.waitFor(kept, { description: "terminal kept above, on all desktops" });
            } else if (marker?.startsWith("HW_CHECK_")) {
                child.stdin.write(`${(marker === "HW_CHECK_ASK" && ANSWERS[id]) || "ok"}\n`);
            }
        }
        expect(await exit).toBe(0);
        expect(asked).toEqual(Object.keys(SCENARIOS));
        expect(confirmed).toEqual(["terminal"]);

        const text = readFileSync(report, "utf8");
        expect(text).toMatch(/^- KWin 6\.\d+\.\d+ \(Qt 6\./m);
        expect(text).toMatch(/^- Outputs \(logical size\): Virtual-0 1280x800\+0\+0 at scale 1; Virtual-1 1280x800\+1280\+0 at scale 1$/m);
        expect(text).toContain("| s3-anim-half | Minimise animation on tab switches, half-screen stack | **problem** | flickers \\| badly |");
        expect(text).toContain("| s4-orca | Orca and the bar | **skip** | no Orca here |");
        expect(text).toMatch(/\| s4-pointer \| .* \| \*\*ok\*\* \| auto: the bar got no events \|/);
        expect(text).not.toMatch(/\*\*error\*\*|Stopped|Interrupted/);
        expect(text).toContain("Note: the check's desktop was removed by something else before s3-anim-opacity; made a new one");

        // Nothing left: the probe, its shortcuts, windows, overlays and the desktop.
        expect(await probeLoaded()).toBe(false);
        expect(await loaded("tessellate")).toBe(false);
        const shortcuts = await busCall("--dest", "org.kde.kglobalaccel", "--object-path", "/component/kwin",
            "--method", "org.kde.kglobalaccel.Component.shortcutNames");
        expect(shortcuts.stdout).not.toContain("TessellateProbe");
        // The highlight and settings steps' settings put back (unset), and Dim Inactive unloaded, as it was.
        const settings = await promisify(execFile)("kreadconfig6", ["--file", "kwinrc", "--group", "Script-tessellate", "--key", "highlight"], { env: session.clientEnv });
        expect(settings.stdout.trim()).toBe("");
        expect(readFileSync(path.join(session.dirs.config, "kwinrc"), "utf8")).not.toMatch(/\[Script-tessellate\]\n[^[]/);
        const dim = await busCall("--dest", "org.kde.KWin", "--object-path", "/Effects", "--method", "org.kde.kwin.Effects.isEffectLoaded", "diminactive");
        expect(dim.stdout.trim()).toBe("(false,)");
        const probe = await Probe.load(session);
        const s = await probe.dump();
        expect(s.desktops).toHaveLength(1);
        expect(s.currentDesktop).toBe(s.desktops[0]!.id);
        expect(s.windows.map((w) => w.caption)).toEqual([TERMINAL, FOREIGN]);
        expect(windowByCaption(s, FOREIGN)).toMatchObject({ minimized: false, tiled: false, opacity: 1 });
        // Restored: on its own desktop only, not kept above.
        expect(windowByCaption(s, TERMINAL)).toMatchObject({ desktops: [s.desktops[0]!.id], keepAbove: false });
    });
});

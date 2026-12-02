// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-FileCopyrightText: 2012 Martin Gräßlin <mgraesslin@kde.org>
// SPDX-License-Identifier: GPL-2.0-or-later
//
// tessellate-anim: a KWin JavaScript effect that animates windows from their
// old frame to the new one when it changes (anim.ts says which changes).
// Bundled by `make build` into build/effect.js (an IIFE: KWin evaluates an
// effect as a plain script, not a module), which `make package` ships as
// contents/code/main.js of the package-anim/ package. The Size and centre
// animations, their OutCubic curve and 250 ms default follow KWin's maximise
// effect (src/plugins/maximize/package/contents/code/main.js); the length
// follows the global animation speed (animationTime). With the Debug
// setting (kwinrc [Effect-tessellate-anim] Debug=true, package-anim's
// contents/config/main.xml) every decision is logged as
// "TESSELLATE_ANIM <json>" (test/integration/anim-effect.itest.ts).

import { Animator, type AnimHost, type AnimWindow, type Rect } from "./anim.js";

// The parts of KWin's scripted-effect API used here (KWin's
// scripting/scriptedeffect.cpp and effect/effectwindow.h).
interface Signal<A extends unknown[]> {
    connect(handler: (...args: A) => void): void;
}
interface EffectWindow extends AnimWindow {
    windowFrameGeometryChanged: Signal<[EffectWindow, Rect]>;
    windowStartUserMovedResized: Signal<[EffectWindow]>;
    windowFinishUserMovedResized: Signal<[EffectWindow]>;
    windowMaximizedStateAboutToChange: Signal<[EffectWindow, boolean, boolean]>;
    windowFullScreenChanged: Signal<[EffectWindow]>;
    minimizedChanged: Signal<[EffectWindow]>;
}
interface Pair {
    value1: number;
    value2: number;
}
interface AnimationSpec {
    type: number;
    from: Pair;
    to: Pair;
    curve: number;
}
declare const effects: {
    readonly stackingOrder: EffectWindow[];
    windowAdded: Signal<[EffectWindow]>;
    windowClosed: Signal<[EffectWindow]>;
};
declare const effect: {
    readConfig(key: string, defaultValue: unknown): unknown;
    configChanged: Signal<[]>;
    animationEnded: Signal<[EffectWindow, number]>;
};
declare const Effect: { readonly Size: number; readonly Position: number };
declare const QEasingCurve: { readonly OutCubic: number };
declare function animationTime(defaultMs: number): number;
declare function animate(spec: { window: EffectWindow; duration: number; keepAlive: boolean; animations: AnimationSpec[] }): number[];
declare function retarget(id: number, target: Pair, remainingMs: number): boolean;
declare function cancel(id: number): boolean;
declare const console: { log(message: string): void };

const MARKER = "TESSELLATE_ANIM ";
/** KWin's maximise effect's length at normal speed. */
const DURATION_MS = 250;

const size = (r: Rect): Pair => ({ value1: r.width, value2: r.height });
const centre = (r: Rect): Pair => ({ value1: r.x + r.width / 2, value2: r.y + r.height / 2 });

let debug = false;
function loadConfig(): void {
    debug = effect.readConfig("Debug", false) === true;
}

const host: AnimHost<EffectWindow> = {
    now: () => Date.now(),
    duration: () => animationTime(DURATION_MS),
    animate(window, from, to, duration) {
        // Size scales the window about its centre; Position (anchors unset) puts the centre at an
        // absolute point (KWin's AnimationEffect::paintWindow).
        const ids = animate({
            window,
            duration,
            keepAlive: false,
            animations: [
                { type: Effect.Size, from: size(from), to: size(to), curve: QEasingCurve.OutCubic },
                { type: Effect.Position, from: centre(from), to: centre(to), curve: QEasingCurve.OutCubic },
            ],
        });
        return [Number(ids[0]), Number(ids[1])];
    },
    retarget(ids, to, duration) {
        return retarget(ids[0] as number, size(to), duration) && retarget(ids[1] as number, centre(to), duration);
    },
    cancel(ids) {
        for (const id of ids) cancel(id);
    },
    log(event, window, extra) {
        const entry: Record<string, unknown> = { ev: event, window: window.caption };
        for (const key of Object.keys(extra)) entry[key] = extra[key];
        debugLog(entry);
    },
};

function debugLog(entry: Record<string, unknown>): void {
    if (debug) console.log(MARKER + JSON.stringify(entry));
}

const animator = new Animator(host);

function manage(window: EffectWindow): void {
    window.windowFrameGeometryChanged.connect((w, old) => animator.geometryChanged(w, old));
    window.windowStartUserMovedResized.connect((w) => animator.interactiveStarted(w));
    window.windowFinishUserMovedResized.connect((w) => animator.interactiveFinished(w));
    // Before KWin changes the frame (KWIN-NOTES.md 123).
    window.windowMaximizedStateAboutToChange.connect((w) => animator.mark(w, "maximize"));
    window.windowFullScreenChanged.connect((w) => animator.mark(w, "fullScreenChange"));
    window.minimizedChanged.connect((w) => {
        if (w.minimized) animator.cancel(w, "hidden");
        else animator.mark(w, "unminimize");
    });
}

loadConfig();
// Also when the animation speed changes (KWIN-NOTES.md 124).
effect.configChanged.connect(() => {
    loadConfig();
    debugLog({ ev: "config", duration: host.duration() });
});
effect.animationEnded.connect((w) => animator.ended(w));
effects.windowAdded.connect((w) => {
    manage(w);
    animator.mark(w, "added");
});
effects.windowClosed.connect((w) => animator.closed(w));
for (const w of effects.stackingOrder) manage(w);
debugLog({ ev: "loaded", duration: host.duration() });

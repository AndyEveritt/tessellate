// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Spike S7 test effect: what a companion effect of Tessellate's would add
// for hiding stack members (Tessellate ships none; the findings are
// KWIN-NOTES.md 57-65). A KWin JavaScript effect sees what a script
// can't (the task switcher opening and closing, full-screen effects such as
// Overview) and a script sees what an effect can't (tiles, stacks). They
// meet in a "bridge": an internal QML window the script creates, whose
// QWindow an effect reaches through EffectWindow.internalWindow. Its
// properties (declared in the probe's overlay component):
//   tessellateBridge  true on the bridge window
//   paintHidden       JSON array of window ids ("{uuid}") to hide; written by the script
//   switcherActive    the switcher or a full-screen effect is open; written here
//   effectAttached    written here, so the script knows the effect runs
// Approach E hides the paintHidden windows at paint level (opacity 0 while
// painting the screen, the windows' own opacity untouched), lifted while the
// task switcher is open. Approach A' (the user's idea) has the script set
// window opacity itself, from switcherActive.
// Every event is logged as "TESSELLATE_EFFECT <json>" (test/harness/effect.ts).

"use strict";

const MARKER = "TESSELLATE_EFFECT ";
let tabBox = false;
let bridge = null;
/** EffectWindow -> ids of the set() animation that hides it. */
const hidden = new Map();

function log(ev, extra) {
    const entry = Object.assign({
        ev: ev,
        tabBox: tabBox,
        fullScreen: effects.hasActiveFullScreenEffect,
        hidden: Array.from(hidden.keys()).map((w) => w.caption),
    }, extra || {});
    console.log(MARKER + JSON.stringify(entry));
}

function bridgeWindow() {
    return bridge ? bridge.internalWindow : null;
}

/** Effect to script: the switcher or a full-screen effect is open. */
function publish() {
    const q = bridgeWindow();
    if (q) {
        q.switcherActive = tabBox || effects.hasActiveFullScreenEffect;
    }
}

/** The windows to hide: the bridge's list, except while the task switcher is open. */
function wanted() {
    const out = new Set();
    const q = bridgeWindow();
    if (!q || tabBox) {
        return out;
    }
    let ids = [];
    try {
        ids = JSON.parse(q.paintHidden || "[]");
    } catch (e) {
        log("badState", { error: String(e) });
    }
    for (const id of ids) {
        const w = effects.findWindow(id);
        if (w && !w.deleted) {
            out.add(w);
        }
    }
    return out;
}

function sync() {
    const want = wanted();
    for (const [w, ids] of Array.from(hidden)) {
        if (!want.has(w)) {
            cancel(ids);
            hidden.delete(w);
        }
    }
    for (const w of want) {
        if (!hidden.has(w)) {
            hidden.set(w, set({
                window: w,
                duration: 1,
                keepAlive: false,
                animations: [{ type: Effect.Opacity, from: 0, to: 0 }],
            }));
        }
    }
    effects.addRepaintFull();
    log("sync");
}

function attach(w) {
    const q = w.internalWindow;
    if (!q || q.tessellateBridge !== true || bridge) {
        return;
    }
    bridge = w;
    q.paintHiddenChanged.connect(sync);
    q.effectAttached = true;
    publish();
    sync();
    log("attached", { bridge: w.caption });
}

function detach(w) {
    if (hidden.has(w)) {
        hidden.delete(w);
    }
    if (w === bridge) {
        bridge = null;
        sync();
        log("detached", { bridge: w.caption });
    }
}

effects.windowAdded.connect(attach);
effects.windowClosed.connect(detach);
// Each event is logged after it has been handled, with the state it left.
effects.tabBoxAdded.connect(function (mode) {
    tabBox = true;
    publish();
    sync();
    log("tabBoxAdded", { mode: mode });
});
effects.tabBoxClosed.connect(function () {
    tabBox = false;
    publish();
    sync();
    log("tabBoxClosed");
});
effects.hasActiveFullScreenEffectChanged.connect(function () {
    publish();
    log("fullScreenChanged");
});

for (const w of effects.stackingOrder) {
    attach(w);
}
log("loaded");

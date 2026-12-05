// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The active-window highlight and, with `selection`, the selection highlight
// (PLAN.md, Visual integration). It owns one KWin internal window and draws
// a border around a rectangle in global logical coordinates, in the accent
// colour or the one set (borderColor), its corners round the windows' own
// or as set (cornerStyle):
//   - focus: a `borderWidth` band just outside the rectangle, so inside the
//     gap and never over the window's content;
//   - selection: a band twice as thick (the outer half in the gap, the inner
//     half over the selection's edge) and a translucent accent fill;
//   - selection without `bordered`: the fill alone, over the rectangle
//     exactly, its corners the windows' own (the move indicator).
// The controller drives it through src/ui (Highlight): show(rect, desktops,
// above) and hide(); the move indicator, a third instance in the selection
// look with no band, through flash(rect, desktops, above) (src/ui Flash), which shows it
// for flashTime and then fades it out over Kirigami's longDuration. The window (KWIN-NOTES.md 9, 38-41, 46, 65, 74):
//   - frameless, placed exactly (BypassWindowManagerHint) and
//     input-transparent, so clicks reach the windows under it;
//   - a tooltip to KWin (a popup window), which KWin's Dim Inactive effect
//     never dims, so the highlight keeps its colour beside it (128);
//   - never activated and not in Alt+Tab, Overview or the task manager;
//   - in the normal layer (the outline marker) and kept by
//     workspace.constrain directly above the windows it highlights, so a
//     window raised over them covers it too; KWin adds it on top of the
//     layer each time it is shown, so it is moved down onto them then,
//     and whenever it is kept above other windows (Stacking.qml);
//   - on the given desktops only; KWin makes a new internal window, on all
//     desktops and with no constraints, each time it is shown, so both are
//     applied again whenever KWin adds it;
//   - recreated when the largest output scale changes: an internal window
//     renders at the scale it was created with;
//   - never travelling: it follows the same windows in one geometry change,
//     and is shown afresh around others elsewhere, fading in there (144).

import QtQuick
import QtQuick.Window
import org.kde.kirigami as Kirigami
import org.kde.kwin as KWin

QtObject {
    id: frame

    /** The selection highlight instead of the focus frame. */
    property bool selection: false
    /** The band; without it the selection look is its fill alone, over the rectangle exactly (the move indicator). */
    property bool bordered: true
    /**
     * Border width in logical pixels: the borderWidth setting (main.qml), so
     * a pixel-exact width rather than a Kirigami unit; it is drawn in whole
     * device pixels at any scale. The gap is at least this plus 2.
     */
    property int borderWidth: 3
    /** The colour: the borderColor setting (main.qml), or "" for the accent colour (Kirigami's highlight, following the colour scheme). */
    property string borderColor: ""
    /**
     * The corners: `cornersFor(rect, windows, cornerStyle)` (main.qml gives
     * src/controller/corners.ts's frameCorners and the setting) gives the
     * radius of each corner of the rectangle: the windows' own, which the
     * band goes round. Without them the corners are square.
     */
    property var cornerStyle: null
    property var cornersFor: null
    /** The rectangle shown last, and its corners (Corners, logical px). */
    property var shownRect: null
    property var corners: ({ topLeft: 0, topRight: 0, bottomRight: 0, bottomLeft: 0 })

    /** Caption of the internal window. */
    property string title: selection ? "Tessellate selection" : "Tessellate focus frame"

    /**
     * Whether animations are off (Instant): Kirigami's shortDuration is then
     * 0 (its longDuration 1 and veryLongDuration 2; KWIN-NOTES.md 134).
     */
    readonly property bool instant: Kirigami.Units.shortDuration <= 0
    /**
     * How long flash() shows it before it fades out, in ms: Kirigami's
     * veryLongDuration, so it follows the animation speed. With animations
     * off it still shows, for 400 ms (that duration at normal speed), and
     * then goes at once.
     */
    readonly property int flashTime: instant ? 400 : Kirigami.Units.veryLongDuration
    /** How long the next fade takes, in ms: shortDuration, except longDuration for a flash's fade out. */
    property int fadeTime: Kirigami.Units.shortDuration

    /** Whether show() was called last (the window may still be fading out). */
    property bool shown: false
    /** The internal window: a Window, replaced after an output scale change. */
    property var window: null

    // KWin's Window for `window` while KWin has it, the desktops it goes on
    // ([] = all) and the windows it is kept above, as last shown, and the
    // windows it is constrained above now.
    property var kwinWindow: null
    property var desktops: []
    property var above: []
    property var constrained: []

    readonly property Stacking stacking: Stacking {}

    /**
     * Shows the highlight around `rect` (x, y, width, height: global logical
     * pixels), on `onDesktops` (VirtualDesktops; empty = all), directly above
     * each of `aboveWindows` (KWin Windows). Call it again whenever any of
     * them changes: around the same windows it follows them at once; around
     * others somewhere else it never travels there, it fades in in place
     * (KWIN-NOTES.md 144).
     */
    function show(rect, onDesktops, aboveWindows) {
        flashTimer.stop();
        fadeTime = Kirigami.Units.shortDuration;
        if (!window || window.renderScale !== stacking.renderScale()) {
            recreate();
        }
        const next = stacking.toArray(aboveWindows);
        const same = next.length === above.length && next.every(w => above.indexOf(w) >= 0);
        desktops = stacking.toArray(onDesktops);
        above = next;
        shownRect = { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
        updateCorners();
        // Whole logical pixels, rounded outwards, so the band never covers the rectangle. An
        // edge a rounding error off a whole pixel (KWin before 6.8 reports such frames, as
        // 784.0000000000001 px high, KWIN-NOTES.md 202) is on it.
        const m = window.margin;
        const whole = v => Math.abs(v - Math.round(v)) < 1e-6 ? Math.round(v) : v;
        const x = Math.floor(whole(rect.x)) - m;
        const y = Math.floor(whole(rect.y)) - m;
        const width = Math.ceil(whole(rect.x + rect.width)) + m - x;
        const height = Math.ceil(whole(rect.y + rect.height)) + m - y;
        const moved = x !== window.x || y !== window.y || width !== window.width || height !== window.height;
        // Elsewhere around other windows, or hidden: a new KWin window, which KWin adds with its
        // first frame, there and transparent; the old one goes at once, with no closing effect.
        if (window.visible && moved && (!shown || !same)) {
            window.visible = false;
        }
        stacking.place(window, x, y, width, height);
        if (!window.visible) {
            window.level = 0;
        }
        shown = true;
        window.visible = true;
        window.fade(1);
        apply();
    }

    /**
     * Shows it as show() does, then after flashTime fades it out. Called
     * again meanwhile, it goes round the new windows as show() does (fading
     * back in if it was fading out) and starts its time again.
     */
    function flash(rect, onDesktops, aboveWindows) {
        show(rect, onDesktops, aboveWindows);
        flashTimer.restart();
    }

    function updateCorners() {
        const square = { topLeft: 0, topRight: 0, bottomRight: 0, bottomLeft: 0 };
        corners = cornersFor && cornerStyle && shownRect ? cornersFor(shownRect, above, cornerStyle) : square;
    }

    onCornerStyleChanged: updateCorners()

    /** Hides the highlight (fading out at the global animation speed). */
    function hide() {
        flashTimer.stop();
        fadeOut(instant ? 0 : Kirigami.Units.shortDuration);
    }

    function fadeOut(duration) {
        fadeTime = duration;
        shown = false;
        if (window) {
            window.fade(0);
        }
    }

    readonly property Timer flashTimer: Timer {
        interval: frame.flashTime
        onTriggered: frame.fadeOut(frame.instant ? 0 : Kirigami.Units.longDuration)
    }

    function recreate() {
        const old = window;
        // Hiding it removes its KWin window at once, and KWin drops its constraints (KWIN-NOTES.md 41).
        if (old) {
            old.visible = false;
            old.destroy();
        }
        kwinWindow = null;
        constrained = [];
        window = windowComponent.createObject(null, { renderScale: stacking.renderScale() });
    }

    /** Puts KWin's window on `desktops` and above `above`, once KWin has it. */
    function apply() {
        const w = kwinWindow;
        if (!w) {
            return;
        }
        // Closed at once, with no fading out by KWin's effects (KWIN-NOTES.md 144).
        w.skipsCloseAnimation = true;
        const ids = list => list.map(d => d.id).join();
        if (ids(stacking.toArray(w.desktops)) !== ids(desktops)) {
            w.desktops = desktops;
        }
        for (const b of constrained) {
            if (above.indexOf(b) < 0) {
                KWin.Workspace.unconstrain(b, w);
            }
        }
        const added = above.filter(b => constrained.indexOf(b) < 0);
        for (const b of added) {
            KWin.Workspace.constrain(b, w);
        }
        constrained = above.slice();
        if (added.length > 0) {
            stacking.settle(w, above);
        }
    }

    // KWin adds the internal window once it has drawn its first frame after
    // being shown, and removes it when it is hidden (KWIN-NOTES.md 74). KWin
    // drops the constraints of a window that goes away (41).
    readonly property Connections workspaceSignals: Connections {
        target: KWin.Workspace

        function onWindowAdded(w) {
            if (frame.window && frame.window.visible && !frame.kwinWindow && w.caption === frame.title && !w.deleted) {
                frame.kwinWindow = w;
                frame.stacking.adopt(w);
                frame.apply();
            }
        }

        function onWindowRemoved(w) {
            if (w === frame.kwinWindow) {
                frame.kwinWindow = null;
                frame.constrained = [];
            }
            frame.above = frame.above.filter(x => x !== w);
            frame.constrained = frame.constrained.filter(x => x !== w);
        }
    }

    readonly property Component windowComponent: Component {
        Window {
            id: surface

            /** The scale it renders at, fixed when it is created. */
            required property real renderScale
            /** The border band, whole device pixels so its edges stay sharp. */
            readonly property real band: Math.max(1, Math.round(frame.borderWidth * renderScale)) / renderScale
            /** How far the window reaches outside the rectangle: whole logical pixels. */
            readonly property int margin: Math.ceil(band)
            // KWin's outline marker: the normal layer, not the overlay one (KWIN-NOTES.md 40).
            property bool __kwin_outline: true

            /** How much of the highlight shows, 0 to 1: it fades in and out in place, never moving meanwhile. */
            property real level: 0

            /** Fades to `to` over frame.fadeTime; faded out, the window is hidden. */
            function fade(to) {
                fader.stop();
                if (frame.fadeTime <= 0 || level === to) {
                    level = to;
                    fader.done();
                } else {
                    fader.to = to;
                    fader.start();
                }
            }

            title: frame.title
            flags: Qt.ToolTip | Qt.FramelessWindowHint | Qt.BypassWindowManagerHint | Qt.WindowTransparentForInput
            // KWin 6.6 and older take no notice of WindowTransparentForInput, only of this (KWIN-NOTES.md 9).
            property bool outputOnly: true
            color: "transparent"
            width: 1
            height: 1
            visible: false

            NumberAnimation {
                id: fader

                function done() {
                    if (!frame.shown) {
                        surface.visible = false;
                    }
                }

                target: surface
                property: "level"
                duration: frame.fadeTime
                onFinished: done()
            }

            Rectangle {
                readonly property color accent: frame.borderColor !== "" ? frame.borderColor : Kirigami.Theme.highlightColor

                /** A corner's outer radius: concentric with the window's, the band round it; a square corner stays square. Without the band, the window's. */
                function outer(r) {
                    return r > 0 && frame.bordered ? r + surface.band : r;
                }

                anchors.fill: parent
                anchors.margins: frame.bordered ? surface.margin - surface.band : surface.margin
                color: frame.selection ? Qt.rgba(accent.r, accent.g, accent.b, 0.2) : "transparent"
                border.color: accent
                border.width: !frame.bordered ? 0 : frame.selection ? 2 * surface.band : surface.band
                topLeftRadius: outer(frame.corners.topLeft)
                topRightRadius: outer(frame.corners.topRight)
                bottomRightRadius: outer(frame.corners.bottomRight)
                bottomLeftRadius: outer(frame.corners.bottomLeft)
                antialiasing: topLeftRadius + topRightRadius + bottomRightRadius + bottomLeftRadius > 0
                opacity: surface.level
            }
        }
    }

    Component.onCompleted: recreate()
    // Windows made with createObject(null) outlive the script (KWIN-NOTES.md 63).
    Component.onDestruction: if (window) window.destroy()
}

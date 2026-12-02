// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The active-window highlight and, with `selection`, the selection highlight
// (PLAN.md, Visual integration). It owns one KWin internal window and draws
// an accent border around a rectangle in global logical coordinates:
//   - focus: a `borderWidth` band just outside the rectangle, so inside the
//     gap and never over the window's content;
//   - selection: a band twice as thick (the outer half in the gap, the inner
//     half over the selection's edge) and a translucent accent fill.
// The controller drives it through src/ui (Highlight): show(rect, desktops,
// above) and hide(); the move indicator, a third instance in the selection
// look, through flash(rect, desktops, above) (src/ui Flash), which shows it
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
//     renders at the scale it was created with.

import QtQuick
import QtQuick.Window
import org.kde.kirigami as Kirigami
import org.kde.kwin as KWin

QtObject {
    id: frame

    /** The selection highlight instead of the focus frame. */
    property bool selection: false
    /**
     * Border width in logical pixels: the borderWidth setting (main.qml), so
     * a pixel-exact width rather than a Kirigami unit; it is drawn in whole
     * device pixels at any scale. The gap is at least this plus 2.
     */
    property int borderWidth: 3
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
     * them changes; it moves the window without fading.
     */
    function show(rect, onDesktops, aboveWindows) {
        flashTimer.stop();
        fadeTime = Kirigami.Units.shortDuration;
        if (!window || window.renderScale !== stacking.renderScale()) {
            recreate();
        }
        desktops = stacking.toArray(onDesktops);
        above = stacking.toArray(aboveWindows);
        // Whole logical pixels, rounded outwards, so the band never covers the rectangle.
        const m = window.margin;
        const x = Math.floor(rect.x) - m;
        const y = Math.floor(rect.y) - m;
        window.x = x;
        window.y = y;
        window.width = Math.ceil(rect.x + rect.width) + m - x;
        window.height = Math.ceil(rect.y + rect.height) + m - y;
        shown = true;
        window.visible = true;
        apply();
    }

    /**
     * Shows it as show() does, then after flashTime fades it out. Called
     * again meanwhile, it moves at once, fades back in if it was fading out,
     * and starts its time again.
     */
    function flash(rect, onDesktops, aboveWindows) {
        show(rect, onDesktops, aboveWindows);
        flashTimer.restart();
    }

    /** Hides the highlight (fading out at the global animation speed). */
    function hide() {
        flashTimer.stop();
        fadeOut(instant ? 0 : Kirigami.Units.shortDuration);
    }

    function fadeOut(duration) {
        fadeTime = duration;
        shown = false;
        if (window && duration <= 0) {
            window.visible = false;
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

            title: frame.title
            flags: Qt.ToolTip | Qt.FramelessWindowHint | Qt.BypassWindowManagerHint | Qt.WindowTransparentForInput
            color: "transparent"
            width: 1
            height: 1
            visible: false

            Rectangle {
                readonly property color accent: Kirigami.Theme.highlightColor

                anchors.fill: parent
                anchors.margins: surface.margin - surface.band
                color: frame.selection ? Qt.rgba(accent.r, accent.g, accent.b, 0.2) : "transparent"
                border.color: accent
                border.width: frame.selection ? 2 * surface.band : surface.band
                opacity: frame.shown ? 1 : 0

                Behavior on opacity {
                    NumberAnimation {
                        duration: frame.fadeTime
                        onRunningChanged: if (!running && !frame.shown) surface.visible = false
                    }
                }
            }
        }
    }

    Component.onCompleted: recreate()
    // Windows made with createObject(null) outlive the script (KWIN-NOTES.md 63).
    Component.onDestruction: if (window) window.destroy()
}

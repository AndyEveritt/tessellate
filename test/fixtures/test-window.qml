// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Configurable test window, run with Qt's qml runtime:
//   qml6 test-window.qml -- --tw-title=foo --tw-width=800 --tw-height=600
// Flags: --tw-title, --tw-width, --tw-height, --tw-min-width, --tw-min-height,
//        --tw-fixed (not resizable), --tw-dialog (also open a transient dialog),
//        --tw-color, --tw-stubborn (never smaller than the minimum size, even
//        when KWin asks: Qt accepts any size, some toolkits don't),
//        --tw-slow=MS (takes MS ms over each new size before drawing it, as a
//        busy app does: it logs "tw-slow <title> <w>x<h>" first),
//        --tw-app=DOMAIN (its Wayland app id, KWin's resourceClass, becomes the
//        reversed domain plus the runtime's name, e.g. "com.example.qml",
//        instead of the runtime's name alone: as different apps),
//        --tw-opacity=O (the window's opacity, 0 to 1, set before it is
//        shown: on X11 Qt sets _NET_WM_WINDOW_OPACITY, as Xwayland Video
//        Bridge does with 0).
//        Harness side: test/harness/clients.ts.

import QtQuick
import QtQuick.Window

Window {
    id: main

    readonly property var opts: parseArgs(Qt.application.arguments)
    readonly property int initialWidth: Number(opts["width"] || 640)
    readonly property int initialHeight: Number(opts["height"] || 480)
    readonly property bool fixed: opts["fixed"] !== undefined
    readonly property bool stubborn: opts["stubborn"] !== undefined
    readonly property bool firm: opts["firm"] !== undefined
    readonly property int slow: Number(opts["slow"] || 0)
    readonly property string app: opts["app"] || ""

    function parseArgs(args) {
        const o = {};
        for (const a of args) {
            const m = /^--tw-([a-z-]+)(?:=(.*))?$/.exec(a);
            if (m) {
                o[m[1]] = m[2] === undefined ? "1" : m[2];
            }
        }
        return o;
    }

    title: opts["title"] || "tessellate-test-window"
    width: initialWidth
    height: initialHeight
    minimumWidth: fixed ? initialWidth : Number(opts["min-width"] || 0)
    minimumHeight: fixed ? initialHeight : Number(opts["min-height"] || 0)
    maximumWidth: fixed ? initialWidth : 16777215
    maximumHeight: fixed ? initialHeight : 16777215
    color: opts["color"] || "#3daee9"
    opacity: Number(opts["opacity"] || 1)
    // Qt picks the app id when the window is first shown: from the organisation domain, set first.
    visible: app === ""
    Component.onCompleted: {
        if (app !== "") {
            Qt.application.domain = app;
            visible = true;
        }
    }
    onWidthChanged: {
        if (stubborn && width < minimumWidth) Qt.callLater(() => { width = minimumWidth; });
        if (firm && width < minimumWidth) width = minimumWidth;
        busy();
    }
    onHeightChanged: {
        if (stubborn && height < minimumHeight) Qt.callLater(() => { height = minimumHeight; });
        if (firm && height < minimumHeight) height = minimumHeight;
        busy();
    }

    // Blocks the GUI thread after the client has taken a configure, before it draws the new size.
    function busy() {
        if (slow <= 0) return;
        console.log(`tw-slow ${title} ${width}x${height}`);
        const end = Date.now() + slow;
        while (Date.now() < end) {}
    }

    Text {
        anchors.centerIn: parent
        text: main.title
        font.pixelSize: 24
        color: "white"
    }

    Window {
        title: main.title + " (dialog)"
        transientParent: main
        flags: Qt.Dialog
        width: 320
        height: 200
        color: "#eff0f1"
        visible: main.opts["dialog"] !== undefined
    }
}

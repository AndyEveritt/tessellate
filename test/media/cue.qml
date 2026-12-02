// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// What the docs' media show of what causes each change: the keys pressed
// (--keys=Meta+Shift+Left, as keycaps), or in words (--text=Click, "New
// window"), at the bottom of the screen, in front of everything and
// transparent for input, as screencast key displays are. stage.ts shows it
// before the input is sent, so a clip shows the cause before the effect.
// Run with Qt's qml runtime and QT_WAYLAND_SHELL_INTEGRATION=layer-shell:
//   qml6 cue.qml -- --keys=Meta+Shift+Left
// Logs "cue shown" once its first frame is on its way to KWin.

import QtQuick
import QtQuick.Window
import org.kde.layershell as LayerShell

Window {
    id: cue

    readonly property var keys: argument("keys").split("+").filter((k) => k !== "")
    readonly property string words: argument("text")
    readonly property var glyphs: ({ Left: "←", Right: "→", Up: "↑", Down: "↓" })
    property bool shown: false

    function argument(name) {
        for (const a of Qt.application.arguments) {
            if (a.startsWith(`--${name}=`)) return a.slice(name.length + 3);
        }
        return "";
    }

    width: row.width + 24
    height: row.height + 20
    visible: true
    color: "transparent"
    flags: Qt.WindowTransparentForInput
    LayerShell.Window.layer: LayerShell.Window.LayerOverlay
    LayerShell.Window.anchors: LayerShell.Window.AnchorBottom
    LayerShell.Window.margins.bottom: 28
    LayerShell.Window.keyboardInteractivity: LayerShell.Window.KeyboardInteractivityNone
    LayerShell.Window.scope: "tessellate-media-cue"
    onFrameSwapped: {
        if (!shown) {
            shown = true;
            console.log("cue shown");
        }
    }

    Rectangle {
        anchors.fill: parent
        radius: 10
        color: "#e6232629"
        border.color: "#4d4d4d"
    }
    Row {
        id: row
        anchors.centerIn: parent
        spacing: 8
        Text {
            visible: cue.words !== ""
            text: cue.words
            font.family: "Noto Sans"
            font.pixelSize: 18
            font.bold: true
            color: "#fcfcfc"
            topPadding: 6
            bottomPadding: 6
            leftPadding: 6
            rightPadding: 6
        }
        Repeater {
            model: cue.keys
            Row {
                spacing: 8
                Text {
                    visible: index > 0
                    anchors.verticalCenter: parent.verticalCenter
                    text: "+"
                    font.family: "Noto Sans"
                    font.pixelSize: 18
                    color: "#bdc3c7"
                }
                Rectangle {
                    width: Math.max(38, label.implicitWidth + 20)
                    height: 34
                    radius: 6
                    color: "#eff0f1"
                    border.color: "#bdc3c7"
                    Text {
                        id: label
                        anchors.centerIn: parent
                        anchors.verticalCenterOffset: -1
                        text: cue.glyphs[modelData] || modelData
                        font.family: "Noto Sans"
                        font.pixelSize: 17
                        font.bold: true
                        color: "#232629"
                    }
                }
            }
        }
    }
}

// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// What the docs' media show of what causes each change: the keys pressed
// (--keys=Meta+Shift+Left, as keycaps; --times=4 after them for keys pressed
// four times), or in words (--text=Click, "New window"), as screencast key
// displays do. Rendered once per cue into a
// PNG with transparency (--out=FILE), with Qt's qml runtime and
// QT_QPA_PLATFORM=offscreen; make.ts lays it over a clip's frames at the
// bottom of the screen, fading it in and out by playback time, so a clip
// shows the cause before the effect and every fade is smooth.
//   qml6 cue.qml -- --keys=Meta+Shift+Left --out=/tmp/cue.png

import QtQuick
import QtQuick.Window

Window {
    id: cue

    readonly property var keys: argument("keys").split("+").filter((k) => k !== "")
    readonly property string words: argument("text")
    readonly property string times: argument("times")
    readonly property var glyphs: ({ Left: "←", Right: "→", Up: "↑", Down: "↓" })
    property bool saving: false

    function argument(name) {
        for (const a of Qt.application.arguments) {
            if (a.startsWith(`--${name}=`)) return a.slice(name.length + 3);
        }
        return "";
    }

    width: pill.width
    height: pill.height
    visible: true
    color: "transparent"

    // Once laid out and drawn: save the pill and quit.
    onFrameSwapped: {
        if (saving) return;
        saving = true;
        pill.grabToImage((result) => {
            if (!result.saveToFile(argument("out"))) console.error("cue: could not save " + argument("out"));
            Qt.quit();
        });
    }

    Rectangle {
        id: pill
        width: row.width + 24
        height: row.height + 20
        radius: 10
        color: "#e6232629"
        border.color: "#4d4d4d"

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
                padding: 6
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
            Text {
                visible: cue.times !== ""
                anchors.verticalCenter: parent.verticalCenter
                text: "×" + cue.times
                font.family: "Noto Sans"
                font.pixelSize: 18
                font.bold: true
                color: "#fcfcfc"
                leftPadding: 2
                rightPadding: 4
            }
        }
    }
}

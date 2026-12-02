// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// A window that looks like an app, for the docs' media (test/media): a code
// editor, a terminal, notes or a file manager, with fixed text, fonts and
// colours (Breeze's), so every run draws the same pixels. Run with Qt's qml
// runtime:
//   qml6 demo-window.qml -- --dw-kind=editor --dw-title="main.ts — Editor"
// Flags: --dw-kind (editor, terminal, notes, files), --dw-title,
// --dw-width, --dw-height, --dw-app=DOMAIN (its app id becomes
// "<reversed DOMAIN>.qml", as test-window.qml's --tw-app; demo.ts gives each
// one a .desktop file with an icon). Harness side: test/media/demo.ts.

import QtQuick
import QtQuick.Window

Window {
    id: main

    readonly property var opts: parseArgs(Qt.application.arguments)
    readonly property string kind: opts["kind"] || "editor"
    readonly property string app: opts["app"] || ""
    readonly property string mono: "Hack"
    readonly property string sans: "Noto Sans"

    function parseArgs(args) {
        const o = {};
        for (const a of args) {
            const m = /^--dw-([a-z-]+)(?:=(.*))?$/.exec(a);
            if (m) {
                o[m[1]] = m[2] === undefined ? "1" : m[2];
            }
        }
        return o;
    }

    title: opts["title"] || "Demo"
    width: Number(opts["width"] || 640)
    height: Number(opts["height"] || 480)
    color: kind === "terminal" ? "#232627" : "#fcfcfc"
    // Qt picks the app id when the window is first shown: from the organisation domain, set first.
    visible: app === ""
    Component.onCompleted: {
        if (app !== "") {
            Qt.application.domain = app;
            visible = true;
        }
    }

    // A toolbar, as KDE apps have one: a few buttons' labels on the window colour.
    component Toolbar: Rectangle {
        property var items: []
        height: 34
        width: parent.width
        color: "#eff0f1"
        Row {
            x: 10
            spacing: 18
            anchors.verticalCenter: parent.verticalCenter
            Repeater {
                model: parent.parent.items
                Text { text: modelData; font.family: main.sans; font.pixelSize: 13; color: "#232629" }
            }
        }
        Rectangle { anchors.bottom: parent.bottom; width: parent.width; height: 1; color: "#d1d2d3" }
    }

    Loader {
        anchors.fill: parent
        sourceComponent: ({ editor: editor, terminal: terminal, notes: notes, files: files })[main.kind] || editor
    }

    Component {
        id: editor
        Item {
            readonly property var lines: [
                "<font color='#898887'>// Splits the active window along its longer side.</font>",
                "<b>export function</b> <font color='#644a9b'>place</font>(tree: <font color='#0057ae'>Tree</font>, win: <font color='#0057ae'>WindowId</font>): <font color='#0057ae'>Tree</font> {",
                "    <b>const</b> active = tree.<font color='#644a9b'>active</font>();",
                "    <b>if</b> (!active) <b>return</b> tree.<font color='#644a9b'>root</font>(win);",
                "    <b>const</b> { width, height } = tree.<font color='#644a9b'>rect</font>(active);",
                "    <b>const</b> axis = width >= height ? <font color='#bf0303'>\"row\"</font> : <font color='#bf0303'>\"column\"</font>;",
                "    <b>return</b> tree.<font color='#644a9b'>split</font>(active, win, axis, <font color='#b08000'>0.5</font>);",
                "}",
                "",
                "<b>export function</b> <font color='#644a9b'>focus</font>(tree: <font color='#0057ae'>Tree</font>, dir: <font color='#0057ae'>Direction</font>) {",
                "    <b>const</b> next = tree.<font color='#644a9b'>neighbour</font>(tree.<font color='#644a9b'>active</font>(), dir);",
                "    <b>if</b> (next) tree.<font color='#644a9b'>activate</font>(next);",
                "    <b>return</b> next !== <b>undefined</b>;",
                "}",
                "",
                "<font color='#898887'>// The opposite arrow goes back where it came from.</font>",
                "<b>export function</b> <font color='#644a9b'>retrace</font>(trail: <font color='#0057ae'>Trail</font>, dir: <font color='#0057ae'>Direction</font>) {",
                "    <b>return</b> trail.<font color='#644a9b'>last</font>()?.dir === <font color='#644a9b'>opposite</font>(dir) ? trail.<font color='#644a9b'>pop</font>() : <b>null</b>;",
                "}",
            ]
            Toolbar { id: bar; items: ["New", "Open", "Save", "Undo", "Redo", "Find"] }
            Rectangle {
                id: tab
                anchors.top: bar.bottom
                width: parent.width
                height: 30
                color: "#eff0f1"
                Rectangle {
                    width: 140; height: parent.height; color: "#fcfcfc"
                    Text { x: 12; anchors.verticalCenter: parent.verticalCenter; text: "layout.ts"; font.family: main.sans; font.pixelSize: 13; color: "#232629" }
                    Rectangle { width: parent.width; height: 2; color: "#3daee9" }
                }
            }
            Rectangle {
                id: gutter
                anchors.top: tab.bottom
                anchors.bottom: parent.bottom
                width: 40
                color: "#f5f5f5"
            }
            Column {
                anchors.top: tab.bottom
                anchors.topMargin: 6
                width: parent.width
                clip: true
                Repeater {
                    model: parent.parent.lines
                    Row {
                        spacing: 12
                        Text { width: 30; horizontalAlignment: Text.AlignRight; text: index + 1; font.family: main.mono; font.pixelSize: 13; color: "#a0a1a2"; height: 19 }
                        Text { textFormat: Text.StyledText; text: modelData.replace(/^ +/, (s) => "&nbsp;".repeat(s.length)); font.family: main.mono; font.pixelSize: 13; color: "#1f1c1b" }
                    }
                }
            }
        }
    }

    Component {
        id: terminal
        Column {
            readonly property var lines: [
                ["$ ", "git log --oneline -6"],
                ["", "<font color='#fdbc4b'>3695e21</font> controller: new windows join the active stack"],
                ["", "<font color='#fdbc4b'>2d8fbe0</font> engine: the opposite arrow retraces a move"],
                ["", "<font color='#fdbc4b'>40ec374</font> ui: the tab bar follows the colour scheme"],
                ["", "<font color='#fdbc4b'>9e27e3d</font> driver: floating windows stay above"],
                ["", "<font color='#fdbc4b'>0aba78b</font> effect: windows slide to their new place"],
                ["", "<font color='#fdbc4b'>076c356</font> docs: tiling keys and the panel applet"],
                ["$ ", "make test"],
                ["", "<font color='#1cdc9a'>✓</font> engine/tiling.test.ts (48 tests)"],
                ["", "<font color='#1cdc9a'>✓</font> engine/move.test.ts (112 tests)"],
                ["", "<font color='#1cdc9a'>✓</font> controller/stacks.test.ts (37 tests)"],
                ["", "<b>Test Files</b>  <font color='#1cdc9a'>64 passed</font>"],
                ["$ ", ""],
            ]
            x: 8
            y: 6
            width: parent.width - 16
            clip: true
            Repeater {
                model: parent.lines
                Text {
                    textFormat: Text.StyledText
                    text: (modelData[0] ? "<font color='#1d99f3'>~/tessellate</font> <font color='#1cdc9a'>" + modelData[0] + "</font>" : "") + modelData[1] + (index === parent.lines.length - 1 ? "█" : "")
                    font.family: main.mono
                    font.pixelSize: 13
                    color: "#fcfcfc"
                    height: 19
                }
            }
        }
    }

    Component {
        id: notes
        Item {
            Toolbar { id: bar; items: ["Bold", "Italic", "List", "Link", "Image"] }
            Column {
                anchors.top: bar.bottom
                anchors.topMargin: 16
                x: 24
                width: parent.width - 48
                spacing: 8
                clip: true
                Text { text: "Release notes"; font.family: main.sans; font.pixelSize: 22; font.bold: true; color: "#232629" }
                Repeater {
                    model: [
                        "New windows split the active one along its longer side.",
                        "Meta+S makes a stack of tabs, in your colour scheme.",
                        "Meta+M shows one window at a time, filling the screen.",
                        "Meta+U selects a group; moves act on all of it.",
                        "The opposite arrow undoes a move, step by step.",
                    ]
                    Text { width: parent.width; wrapMode: Text.WordWrap; text: "•  " + modelData; font.family: main.sans; font.pixelSize: 14; color: "#232629" }
                }
                Text { topPadding: 8; text: "Next"; font.family: main.sans; font.pixelSize: 17; font.bold: true; color: "#232629" }
                Text { width: parent.width; wrapMode: Text.WordWrap; text: "Translations, and stacks of floating windows."; font.family: main.sans; font.pixelSize: 14; color: "#232629" }
            }
        }
    }

    Component {
        id: files
        Item {
            Toolbar { id: bar; items: ["‹", "›", "Home", "/", "tessellate", "", "Search"] }
            Rectangle {
                id: places
                anchors.top: bar.bottom
                anchors.bottom: parent.bottom
                width: Math.min(150, parent.width / 4)
                color: "#eff0f1"
                clip: true
                Column {
                    x: 12
                    y: 10
                    spacing: 9
                    Text { text: "Places"; font.family: main.sans; font.pixelSize: 12; font.bold: true; color: "#7f8c8d" }
                    Repeater {
                        model: ["Home", "Desktop", "Documents", "Downloads", "Music", "Pictures", "Videos"]
                        Text { text: modelData; font.family: main.sans; font.pixelSize: 13; color: "#232629" }
                    }
                }
            }
            Flow {
                anchors.top: bar.bottom
                anchors.left: places.right
                anchors.right: parent.right
                anchors.bottom: parent.bottom
                anchors.margins: 12
                spacing: 10
                clip: true
                Repeater {
                    model: [
                        ["folder-development", "src"], ["folder-documents", "docs"], ["folder", "package"], ["folder", "test"],
                        ["folder-download", "build"], ["folder-pictures", "images"], ["folder-music", "sounds"], ["folder-videos", "media"],
                    ]
                    Column {
                        width: 84
                        spacing: 4
                        Image {
                            anchors.horizontalCenter: parent.horizontalCenter
                            source: "file:///usr/share/icons/breeze/places/64/" + modelData[0] + ".svg"
                            sourceSize: Qt.size(56, 56)
                        }
                        Text { width: parent.width; horizontalAlignment: Text.AlignHCenter; text: modelData[1]; font.family: main.sans; font.pixelSize: 13; color: "#232629" }
                    }
                }
            }
        }
    }
}

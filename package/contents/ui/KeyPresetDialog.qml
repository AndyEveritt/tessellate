// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The COSMIC key preset's consent dialog (KeyPreset.qml): an internal
// window, centred on the active screen, that says in plain words which
// keys applying the preset changes, what each does now and what it will
// do, and asks: Apply, Not Now, or (the first time) Don't Ask Again.
// Closing it is Not Now. It changes nothing itself: it reports the answer.
// Theme compliance as for the other surfaces (PLAN.md, Visual
// integration): Kirigami units and Kirigami.Theme colours, Qt Quick
// Controls in Plasma's style, mirrored right to left; its text and buttons
// are on the accessibility bus by their labels.
// KWin gives an internal window its size when it is first shown, and takes
// any later size it asks for as the size with the title bar, cutting the
// content short (KWIN-NOTES.md 152). So the dialog is shown only once its
// height is known, and its text is laid out without Qt Quick Layouts,
// which settle only once a window is shown: each text has an explicit
// width, so its height is known at once.
// An internal window never takes keyboard focus (152): the buttons are
// for the pointer only, and the shortcut actions cover the keyboard.

import QtQuick
import QtQuick.Window
import QtQuick.Controls as QQC2
import org.kde.kirigami as Kirigami
import org.kde.kwin as KWinComponents

Window {
    id: dialog

    /** What applying changes now (keypreset.ts ApplyPlan). */
    required property var plan
    /** The dialog Tessellate opens on its first start: it offers Don't Ask Again. */
    property bool firstRun: true
    /** "apply", "notNow" or "never"; once. */
    signal answered(string answer)
    property bool done: false

    function answer(a) {
        if (!done) {
            done = true;
            answered(a);
        }
    }

    /** The table: a header, then one row per key, [key, what it does now, what it will do]; keys Tessellate has already are left out. */
    readonly property var rows: [[i18nd("tessellate", "Key"), i18nd("tessellate", "Now"), i18nd("tessellate", "After applying")]].concat(
        plan.takings.filter(t => !(t.has && t.from.length === 0)).map(t => [
            t.key.keyText,
            t.from.length > 0 ? t.from.map(f => f.actionName || f.action).join(", ") : i18nd("tessellate", "Nothing"),
            t.blocked ? i18nd("tessellate", "Unchanged: Tessellate can't take this key safely") : t.key.text.replace(/^Tessellate: /, "")
        ]))

    readonly property int margin: Kirigami.Units.largeSpacing * 2
    readonly property int gap: Kirigami.Units.largeSpacing
    /** The key column: as wide as its widest key. */
    readonly property int keyWidth: Math.ceil(Math.max.apply(null, rows.map(r => bold.advanceWidth(r[0])))) + Kirigami.Units.smallSpacing
    readonly property int textWidth: width - 2 * margin
    readonly property int columnWidth: Math.floor((textWidth - keyWidth - 2 * gap) / 2)

    title: i18nd("tessellate", "Tessellate: COSMIC Keys")
    flags: Qt.Dialog
    color: Kirigami.Theme.backgroundColor
    width: Kirigami.Units.gridUnit * 38
    visible: false

    Kirigami.Theme.colorSet: Kirigami.Theme.Window
    Kirigami.Theme.inherit: false

    onClosing: answer("notNow")

    // Once every text has its width (the next turn), its height: then size, centre and show.
    Component.onCompleted: Qt.callLater(() => {
        let h = 0;
        for (let i = 0; i < content.children.length; i++) {
            h += content.children[i].height + (i > 0 ? content.spacing : 0);
        }
        height = h + 2 * margin;
        const screen = KWinComponents.Workspace.activeScreen;
        if (screen) {
            x = screen.geometry.x + Math.round((screen.geometry.width - width) / 2);
            y = screen.geometry.y + Math.max(0, Math.round((screen.geometry.height - height) / 2));
        }
        visible = true;
    })

    FontMetrics {
        id: bold
        font.family: Kirigami.Theme.defaultFont.family
        font.pointSize: Kirigami.Theme.defaultFont.pointSize
        font.bold: true
    }

    Column {
        id: content
        x: dialog.margin
        y: dialog.margin
        width: dialog.textWidth
        spacing: Kirigami.Units.largeSpacing
        LayoutMirroring.enabled: Qt.application.layoutDirection === Qt.RightToLeft
        LayoutMirroring.childrenInherit: true

        Kirigami.Heading {
            width: parent.width
            level: 2
            wrapMode: Text.WordWrap
            text: i18nd("tessellate", "Use COSMIC's keys for tiling?")
        }

        QQC2.Label {
            width: parent.width
            wrapMode: Text.WordWrap
            text: i18nd("tessellate", "Tessellate can focus, move and float windows with the same keys as COSMIC. Plasma uses these keys now, so they stay Plasma's unless you apply them. Applying changes these shortcuts:")
        }

        Item {
            width: parent.width
            height: {
                let h = 0;
                for (let i = 0; i < table.count; i++) {
                    h += (table.itemAt(i) ? table.itemAt(i).height : 0) + (i > 0 ? Kirigami.Units.smallSpacing : 0);
                }
                return h;
            }

            Column {
                width: parent.width
                spacing: Kirigami.Units.smallSpacing

                Repeater {
                    id: table
                    model: dialog.rows
                    delegate: Item {
                        id: row
                        required property var modelData
                        required property int index
                        width: parent.width
                        height: Math.max(key.implicitHeight, now.implicitHeight, after.implicitHeight)

                        QQC2.Label {
                            id: key
                            anchors.left: parent.left
                            width: dialog.keyWidth
                            font.bold: row.index === 0
                            text: row.modelData[0]
                        }
                        QQC2.Label {
                            id: now
                            anchors.left: key.right
                            anchors.leftMargin: dialog.gap
                            width: dialog.columnWidth
                            wrapMode: Text.WordWrap
                            font.bold: row.index === 0
                            text: row.modelData[1]
                        }
                        QQC2.Label {
                            id: after
                            anchors.left: now.right
                            anchors.leftMargin: dialog.gap
                            width: dialog.columnWidth
                            wrapMode: Text.WordWrap
                            font.bold: row.index === 0
                            text: row.modelData[2]
                        }
                    }
                }
            }
        }

        QQC2.Label {
            width: parent.width
            wrapMode: Text.WordWrap
            text: i18nd("tessellate", "Where Tessellate has nothing to do (tiling off, or a window it doesn't tile), the arrow keys still quick-tile windows and move them to other screens and desktops, as now. Meta+G no longer shows the Overview grid; Meta+W still opens Overview.")
        }

        QQC2.Label {
            width: parent.width
            wrapMode: Text.WordWrap
            text: i18nd("tessellate", "Tessellate keeps a record of these shortcuts as they are now: \"Restore Plasma Shortcuts\" in Tessellate's settings, or its shortcut in System Settings, puts them back.")
        }

        Item {
            width: parent.width
            height: apply.implicitHeight

            QQC2.Button {
                anchors.left: parent.left
                visible: dialog.firstRun
                text: i18nd("tessellate", "Don't Ask Again")
                onClicked: dialog.answer("never")
            }
            Row {
                anchors.right: parent.right
                spacing: Kirigami.Units.smallSpacing

                QQC2.Button {
                    text: i18nd("tessellate", "Not Now")
                    onClicked: dialog.answer("notNow")
                }
                QQC2.Button {
                    id: apply
                    text: i18nd("tessellate", "Apply")
                    highlighted: true
                    onClicked: dialog.answer("apply")
                }
            }
        }
    }
}

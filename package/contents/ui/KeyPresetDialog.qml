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
// Controls in Plasma's style (text in Kirigami.Theme's colour, which a
// style without KDE's platform theme wouldn't use), mirrored right to
// left; its text and buttons
// are on the accessibility bus by their labels.
// KWin gives an internal window its size when it is first shown, and takes
// any later size it asks for as the size with the title bar, cutting the
// content short (KWIN-NOTES.md 137). So the dialog is shown only once its
// height is known, and its text is laid out without Qt Quick Layouts,
// which settle only once a window is shown: each text has an explicit
// width, so its height is known at once.
// An internal window never takes keyboard focus (152): the buttons are
// for the pointer only. From the keyboard, KRunner runs the Apply and
// Restore actions by name (153).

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
    /** The other two columns share the rest, less room for the table's scroll bar. */
    readonly property int columnWidth: Math.floor((textWidth - keyWidth - 2 * gap - Kirigami.Units.gridUnit) / 2)

    title: i18nd("tessellate", "Tessellate: COSMIC Keys")
    flags: Qt.Dialog
    color: Kirigami.Theme.backgroundColor
    width: Kirigami.Units.gridUnit * 38
    visible: false

    Kirigami.Theme.colorSet: Kirigami.Theme.Window
    Kirigami.Theme.inherit: false

    onClosing: answer("notNow")

    // Once every text has its width (the next turn), its height: then size, centre and show. On a
    // screen too short for it all, the table scrolls; the rest always shows. 2: MaximizeArea, the work area.
    Component.onCompleted: Qt.callLater(() => {
        const ws = KWinComponents.Workspace;
        const area = ws.activeScreen ? ws.clientArea(2, ws.activeScreen, ws.currentDesktop) : null;
        let rest = 2 * margin;
        for (let i = 0; i < content.children.length; i++) {
            rest += (content.children[i] === tableView ? 0 : content.children[i].height) + (i > 0 ? content.spacing : 0);
        }
        // Room for KWin's title bar too.
        const room = area ? area.height - rest - 3 * Kirigami.Units.gridUnit : Infinity;
        tableView.height = Math.min(tableView.contentHeight, Math.max(room, 4 * Kirigami.Units.gridUnit));
        height = rest + tableView.height;
        if (area) {
            x = area.x + Math.max(0, Math.round((area.width - width) / 2));
            y = area.y + Math.max(0, Math.round((area.height - height) / 2));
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

            color: Kirigami.Theme.textColor
            width: parent.width
            wrapMode: Text.WordWrap
            text: i18nd("tessellate", "Tessellate can focus, move and float windows with the same keys as COSMIC. Plasma uses these keys now, so they stay Plasma's unless you apply them. Applying changes these shortcuts:")
        }

        Flickable {
            id: tableView
            width: parent.width
            clip: true
            contentWidth: width
            contentHeight: table.height
            boundsBehavior: Flickable.StopAtBounds
            QQC2.ScrollBar.vertical: QQC2.ScrollBar {}

            Column {
                id: table
                width: parent.width
                spacing: Kirigami.Units.smallSpacing
                // A Column sets its height when it lays out, once shown: the rows' heights, added up now.
                height: {
                    let h = 0;
                    for (let i = 0; i < rowRepeater.count; i++) {
                        h += (rowRepeater.itemAt(i) ? rowRepeater.itemAt(i).height : 0) + (i > 0 ? spacing : 0);
                    }
                    return h;
                }

                Repeater {
                    id: rowRepeater
                    model: dialog.rows
                    delegate: Item {
                        id: row
                        required property var modelData
                        required property int index
                        width: parent.width
                        height: Math.max(key.implicitHeight, now.implicitHeight, after.implicitHeight)

                        QQC2.Label {

                            color: Kirigami.Theme.textColor
                            id: key
                            anchors.left: parent.left
                            width: dialog.keyWidth
                            font.bold: row.index === 0
                            text: row.modelData[0]
                        }
                        QQC2.Label {
                            color: Kirigami.Theme.textColor
                            id: now
                            anchors.left: key.right
                            anchors.leftMargin: dialog.gap
                            width: dialog.columnWidth
                            wrapMode: Text.WordWrap
                            font.bold: row.index === 0
                            text: row.modelData[1]
                        }
                        QQC2.Label {
                            color: Kirigami.Theme.textColor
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

            color: Kirigami.Theme.textColor
            width: parent.width
            wrapMode: Text.WordWrap
            text: i18nd("tessellate", "Where Tessellate has nothing to do (tiling off, or a window it doesn't tile), the arrow keys still quick-tile windows and move them to other screens and desktops, as now. Meta+G no longer shows the Overview grid; Meta+W still opens Overview.")
        }

        QQC2.Label {

            color: Kirigami.Theme.textColor
            width: parent.width
            wrapMode: Text.WordWrap
            text: i18nd("tessellate", "Tessellate keeps a record of these shortcuts as they are now. To put them back, run \"Tessellate: Restore Plasma Shortcuts\" from KRunner (search for \"Restore Plasma\"), or give it a key in System Settings, Shortcuts.")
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

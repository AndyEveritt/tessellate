// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The tab carried under the pointer while it is dragged out of its bar
// (PLAN.md, "Window stacks": Tab bar). TabBar.qml makes one for the drag,
// moves it with the pointer and destroys it on release. A KWin internal
// window (KWIN-NOTES.md 9, 38, 39, 40): frameless and placed exactly,
// input-transparent (the bar keeps the pointer, 115), never activated, and
// in the overlay layer (no outline marker), so it is drawn over every
// window and over KWin's outline of where the tab will land. Drawn as a
// tab is, with the colour scheme's Header colours, an accent border and
// Kirigami's corner radius, mirrored in right-to-left languages (held by
// its leading end, TabBar.dragOut).

import QtQuick
import QtQuick.Layouts
import QtQuick.Window
import org.kde.kirigami as Kirigami
import org.kde.plasma.components as PlasmaComponents3

Window {
    id: ghost

    /** The member whose tab this is (its icon) and the title shown. */
    required property var member
    required property string label

    title: i18nd("tessellate", "Dragging %1", label)
    flags: Qt.FramelessWindowHint | Qt.BypassWindowManagerHint | Qt.WindowTransparentForInput
    color: "transparent"
    width: 1
    height: 1
    visible: false

    Rectangle {
        anchors.fill: parent
        Kirigami.Theme.colorSet: Kirigami.Theme.Header
        Kirigami.Theme.inherit: false
        color: Kirigami.Theme.backgroundColor
        border.color: Kirigami.Theme.highlightColor
        // A hairline, as Kirigami's separators are: one logical px at any scale.
        border.width: 1
        radius: Kirigami.Units.cornerRadius
        opacity: 0.9

        RowLayout {
            anchors.fill: parent
            anchors.leftMargin: Kirigami.Units.smallSpacing * 2
            anchors.rightMargin: Kirigami.Units.smallSpacing * 2
            spacing: Kirigami.Units.smallSpacing
            LayoutMirroring.enabled: Qt.application.layoutDirection === Qt.RightToLeft
            LayoutMirroring.childrenInherit: true

            Kirigami.Icon {
                source: ghost.member ? ghost.member.icon : ""
                fallback: "application-x-executable"
                Layout.preferredWidth: Kirigami.Units.iconSizes.small
                Layout.preferredHeight: Kirigami.Units.iconSizes.small
            }

            PlasmaComponents3.Label {
                text: ghost.label
                elide: Text.ElideRight
                textFormat: Text.PlainText
                maximumLineCount: 1
                Layout.fillWidth: true
            }
        }
    }
}

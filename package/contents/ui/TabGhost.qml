// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The tab carried under the pointer while it is dragged out of its bar
// (PLAN.md, "Window stacks": Tab bar). TabBar.qml makes one for the drag,
// has it carry the tab with the pointer and destroys it on release. A KWin
// internal window (KWIN-NOTES.md 9, 38, 39, 40): frameless and placed
// exactly, input-transparent (the bar keeps the pointer, 115), never
// activated, and in the overlay layer (no outline marker), so it is drawn
// over every window and over KWin's outline of where the tab will land.
// The window covers the output under the pointer and the tab moves inside
// it: a window moved on every motion is glided by Geometry Change (it
// animates every frame change while no window is moved by KWin, 187;
// PLAN.md, Animations), which left the tab trailing behind the pointer and
// copies of it along the path on a real desktop (190). On another output
// it is hidden and shown afresh there, a new KWin window, which nothing
// glides (144). Drawn as a tab is, with the colour scheme's Header
// colours, an accent border and Kirigami's corner radius, mirrored in
// right-to-left languages (held by its leading end, TabBar.dragOut).

import QtQuick
import QtQuick.Layouts
import QtQuick.Window
import org.kde.kirigami as Kirigami
import org.kde.plasma.components as PlasmaComponents3
import org.kde.kwin as KWin

Window {
    id: ghost

    /** The member whose tab this is (its icon) and the title shown. */
    required property var member
    required property string label
    /** Where the tab is, global logical px. */
    property rect box: Qt.rect(0, 0, 0, 0)
    /** The output the window covers, global logical px. */
    property rect area: Qt.rect(0, 0, 0, 0)

    /**
     * Shows the tab at (x, y, width, height), global logical px, the
     * pointer at (px, py): the window covers the output under the pointer,
     * shown afresh when that is another one.
     */
    function carry(px, py, x, y, width, height) {
        box = Qt.rect(x, y, width, height);
        // The output under the pointer; else the first (the pointer is always on one).
        const screens = KWin.Workspace.screens;
        let g = screens.length > 0 ? screens[0].geometry : box;
        for (let i = 0; i < screens.length; i++) {
            const r = screens[i].geometry;
            if (px >= r.x && px < r.x + r.width && py >= r.y && py < r.y + r.height) {
                g = r;
                break;
            }
        }
        if (visible && g.x === area.x && g.y === area.y && g.width === area.width && g.height === area.height) {
            return;
        }
        visible = false;
        area = Qt.rect(g.x, g.y, g.width, g.height);
        setGeometry(g.x, g.y, Math.max(1, g.width), Math.max(1, g.height));
        visible = true;
    }

    title: i18nd("tessellate", "Dragging %1", label)
    flags: Qt.FramelessWindowHint | Qt.BypassWindowManagerHint | Qt.WindowTransparentForInput
    // KWin 6.6 and older take no notice of WindowTransparentForInput, only of this (KWIN-NOTES.md 9).
    property bool outputOnly: true
    color: "transparent"
    width: 1
    height: 1
    visible: false

    Rectangle {
        x: ghost.box.x - ghost.area.x
        y: ghost.box.y - ghost.area.y
        width: ghost.box.width
        height: ghost.box.height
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

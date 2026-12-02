// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// What a stack's tab bar draws (TabBar.qml's window): a tab per member,
// with Kirigami's units and the colour scheme's Header colours only, so it
// follows the colour scheme, accent, fonts and animation speed (PLAN.md,
// Visual integration), and lays out right to left in RTL languages.

import QtQuick
import QtQuick.Layouts
import org.kde.kirigami as Kirigami
import org.kde.plasma.components as PlasmaComponents3

Rectangle {
    id: strip

    /** The TabBar.qml this draws: tabs, active, request(). */
    required property var owner

    /** Each tab's width: an even share, down to a minimum (then the tabs scroll). */
    readonly property real tabWidth: owner.tabs.length > 0 ? Math.max(Kirigami.Units.gridUnit * 6, width / owner.tabs.length) : width
    /** How far the tabs are scrolled, logically (from the leading edge), to keep the selected one in view. */
    readonly property real scroll: Math.max(0, Math.min(tabs.width - width, (owner.active + 1) * tabWidth - width))
    readonly property bool rtl: Qt.application.layoutDirection === Qt.RightToLeft

    Kirigami.Theme.colorSet: Kirigami.Theme.Header
    Kirigami.Theme.inherit: false
    color: Kirigami.Theme.backgroundColor
    clip: true
    LayoutMirroring.enabled: rtl
    LayoutMirroring.childrenInherit: true

    Accessible.role: Accessible.PageTabList
    Accessible.name: i18nd("tessellate", "Tabs")

    /** The index a tab dragged to `center` (in the row's coordinates) lands at. */
    function dropIndex(center) {
        const n = owner.tabs.length;
        const along = rtl ? tabs.width - center : center;
        return Math.max(0, Math.min(n - 1, Math.floor(along / tabWidth)));
    }

    // The wheel cycles the tabs: down for the next one, a notch (120) at a time.
    WheelHandler {
        property real turned: 0

        // Only the signal: nothing to scroll or zoom.
        target: null

        onWheel: event => {
            turned += event.angleDelta.y;
            const member = strip.owner.tabs[Math.max(0, strip.owner.active)];
            for (; member && turned <= -120; turned += 120) {
                strip.owner.request("cycle", member.window, "next");
            }
            for (; member && turned >= 120; turned -= 120) {
                strip.owner.request("cycle", member.window, "previous");
            }
        }
    }

    Row {
        id: tabs

        x: strip.rtl ? strip.width - width + strip.scroll : -strip.scroll
        height: parent.height

        Repeater {
            model: strip.owner.tabs

            delegate: MouseArea {
                id: tab

                required property var modelData
                required property int index
                readonly property bool selected: index === strip.owner.active
                // Dragging along the bar: where the press was, in the row's coordinates, and how far it went.
                property real pressedAt: 0
                property real offset: 0
                property bool dragging: false

                width: strip.tabWidth
                height: tabs.height
                z: dragging ? 1 : 0
                hoverEnabled: true
                acceptedButtons: Qt.LeftButton | Qt.MiddleButton
                // As over a title bar (PLAN.md, Tab-bar window).
                cursorShape: Qt.ArrowCursor
                transform: Translate { x: tab.offset }

                Accessible.role: Accessible.PageTab
                Accessible.name: modelData.title
                Accessible.selectable: true
                Accessible.selected: selected
                Accessible.onPressAction: strip.owner.request("select", modelData.window)

                onPressed: mouse => {
                    // The pointer in the row's coordinates (mapToItem goes through the drag's Translate).
                    pressedAt = mapToItem(tabs, mouse.x, mouse.y).x;
                    dragging = false;
                }
                onPositionChanged: mouse => {
                    if (!(pressedButtons & Qt.LeftButton)) {
                        return;
                    }
                    const moved = mapToItem(tabs, mouse.x, mouse.y).x - pressedAt;
                    if (!dragging && Math.abs(moved) >= Qt.styleHints.startDragDistance) {
                        dragging = true;
                    }
                    if (dragging) {
                        offset = Math.max(-x, Math.min(tabs.width - x - width, moved));
                    }
                }
                onReleased: mouse => {
                    if (dragging) {
                        const to = strip.dropIndex(x + offset + width / 2);
                        if (to !== index) {
                            strip.owner.request("reorder", modelData.window, to);
                        }
                    } else if (mouse.button === Qt.MiddleButton) {
                        strip.owner.request("close", modelData.window);
                    } else if (mouse.button === Qt.LeftButton) {
                        strip.owner.request("select", modelData.window);
                    }
                    dragging = false;
                    offset = 0;
                }
                onCanceled: {
                    dragging = false;
                    offset = 0;
                }

                Rectangle {
                    anchors.fill: parent
                    color: Kirigami.Theme.hoverColor
                    opacity: tab.dragging ? 0.35 : tab.containsMouse ? 0.2 : 0
                    Behavior on opacity {
                        NumberAnimation { duration: Kirigami.Units.shortDuration }
                    }
                }

                RowLayout {
                    anchors.fill: parent
                    anchors.leftMargin: Kirigami.Units.smallSpacing * 2
                    anchors.rightMargin: Kirigami.Units.smallSpacing
                    spacing: Kirigami.Units.smallSpacing

                    Kirigami.Icon {
                        source: tab.modelData.window.icon
                        fallback: "application-x-executable"
                        Layout.preferredWidth: Kirigami.Units.iconSizes.small
                        Layout.preferredHeight: Kirigami.Units.iconSizes.small
                    }

                    PlasmaComponents3.Label {
                        text: tab.modelData.title
                        elide: Text.ElideRight
                        textFormat: Text.PlainText
                        maximumLineCount: 1
                        Layout.fillWidth: true
                    }

                    PlasmaComponents3.ToolButton {
                        icon.name: "window-close-symbolic"
                        display: PlasmaComponents3.AbstractButton.IconOnly
                        text: i18nd("tessellate", "Close %1", tab.modelData.title)
                        Layout.preferredWidth: Kirigami.Units.iconSizes.small + Kirigami.Units.smallSpacing * 2
                        Layout.preferredHeight: Layout.preferredWidth
                        // Shown while the pointer is over the tab; it keeps its place, so the title never jumps.
                        enabled: tab.containsMouse && !tab.dragging
                        opacity: enabled ? 1 : 0
                        Behavior on opacity {
                            NumberAnimation { duration: Kirigami.Units.shortDuration }
                        }
                        onClicked: strip.owner.request("close", tab.modelData.window)
                    }
                }

                // The selected tab: an underline in the accent colour (as COSMIC marks it).
                Rectangle {
                    anchors.left: parent.left
                    anchors.right: parent.right
                    anchors.bottom: parent.bottom
                    height: Math.round(Kirigami.Units.smallSpacing / 2)
                    color: Kirigami.Theme.highlightColor
                    visible: tab.selected
                }

                Kirigami.Separator {
                    anchors.right: parent.right
                    anchors.verticalCenter: parent.verticalCenter
                    height: parent.height - Kirigami.Units.smallSpacing * 2
                    visible: tab.index < strip.owner.tabs.length - 1
                }
            }
        }
    }
}

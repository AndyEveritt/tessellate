// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// What a stack's tab bar draws (TabBar.qml's window): a tab per member,
// with Kirigami's units and the colour scheme's Header colours only, so it
// follows the colour scheme, accent, fonts and animation speed (PLAN.md,
// Visual integration), and lays out right to left in RTL languages. A tab
// dragged along the bar follows the pointer; dragged further than
// `dragOutDistance` out of it, it stays in place, dimmed, and the owner
// carries it (TabBar.dragOut) until it is released, over the bar again or
// elsewhere.

import QtQuick
import QtQuick.Layouts
import org.kde.kirigami as Kirigami
import org.kde.kwin as KWin
import org.kde.plasma.components as PlasmaComponents3

Rectangle {
    id: strip

    /** The TabBar.qml this draws: windows, titles, active, request() and the drag-out. */
    required property var owner

    /** Each tab's width: an even share, down to a minimum (then the tabs scroll). */
    readonly property real tabWidth: owner.windows.length > 0 ? Math.max(Kirigami.Units.gridUnit * 6, width / owner.windows.length) : width
    /** How far out of the bar a dragged tab goes before it is dragged out. */
    readonly property real dragOutDistance: Kirigami.Units.gridUnit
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
        const n = owner.windows.length;
        const along = rtl ? tabs.width - center : center;
        return Math.max(0, Math.min(n - 1, Math.floor(along / tabWidth)));
    }

    /** How far p (in the strip's coordinates) is outside the strip; 0 inside. */
    function beyond(p) {
        return Math.max(0, -p.x, p.x - width, -p.y, p.y - height);
    }

    // The wheel cycles the tabs: down for the next one, a notch at a time.
    WheelHandler {
        property real turned: 0
        // A notch is 120, as Qt has it, since KWin 6.7.0; before, KWin passed
        // libinput's 15 degrees on (KWIN-NOTES.md 42). Per-output desktops came
        // in the same release (201), the one sign of it a script can read.
        readonly property real notch: typeof KWin.Workspace.currentDesktopForScreen === "function" ? 120 : 15

        // Only the signal: nothing to scroll or zoom.
        target: null

        onWheel: event => {
            turned += event.angleDelta.y;
            const member = strip.owner.windows[Math.max(0, strip.owner.active)];
            for (; member && turned <= -notch; turned += notch) {
                strip.owner.request("cycle", member, "next");
            }
            for (; member && turned >= notch; turned -= notch) {
                strip.owner.request("cycle", member, "previous");
            }
        }
    }

    Row {
        id: tabs

        x: strip.rtl ? strip.width - width + strip.scroll : -strip.scroll
        height: parent.height

        Repeater {
            model: strip.owner.windows

            delegate: MouseArea {
                id: tab

                /** The member (a KWin window). */
                required property var modelData
                required property int index
                readonly property string title: strip.owner.titles[index] ?? ""
                readonly property bool selected: index === strip.owner.active
                // Dragging: where the press was (in the row's coordinates, and in the tab), how far along the
                // bar it went, whether it was dragged out of the bar, and whether it is away from the bar now.
                property real pressedAt: 0
                property point grab: Qt.point(0, 0)
                property real offset: 0
                property bool dragging: false
                property bool out: false
                property bool away: false

                width: strip.tabWidth
                height: tabs.height
                z: dragging ? 1 : 0
                hoverEnabled: true
                acceptedButtons: Qt.LeftButton | Qt.MiddleButton
                // As over a title bar (PLAN.md, Tab-bar window).
                cursorShape: Qt.ArrowCursor
                transform: Translate { x: tab.offset }
                opacity: away ? 0.5 : 1

                Accessible.role: Accessible.PageTab
                Accessible.name: title
                Accessible.selectable: true
                Accessible.selected: selected
                Accessible.onPressAction: strip.owner.request("select", modelData)

                function reset() {
                    dragging = false;
                    out = false;
                    away = false;
                    offset = 0;
                }

                onPressed: mouse => {
                    // The pointer in the row's coordinates (mapToItem goes through the drag's Translate).
                    pressedAt = mapToItem(tabs, mouse.x, mouse.y).x;
                    grab = Qt.point(mouse.x, mouse.y);
                    strip.owner.cancelled = false;
                    reset();
                }
                onPositionChanged: mouse => {
                    if (!(pressedButtons & Qt.LeftButton) || strip.owner.cancelled) {
                        return;
                    }
                    const moved = mapToItem(tabs, mouse.x, mouse.y).x - pressedAt;
                    const outside = strip.beyond(mapToItem(strip, mouse.x, mouse.y));
                    if (!dragging && Math.max(Math.abs(moved), outside) >= Qt.styleHints.startDragDistance) {
                        dragging = true;
                    }
                    if (!dragging) {
                        return;
                    }
                    // Out past the threshold, it is away; it is back only once over the bar again.
                    if (outside > strip.dragOutDistance) {
                        away = true;
                    } else if (outside === 0) {
                        away = false;
                    }
                    offset = away ? 0 : Math.max(-x, Math.min(tabs.width - x - width, moved));
                    if (away || out) {
                        out = true;
                        const g = mapToGlobal(mouse.x, mouse.y);
                        strip.owner.dragOut(modelData, title, g.x, g.y, away, Qt.rect(grab.x, grab.y, width, height));
                    }
                }
                onReleased: mouse => {
                    if (strip.owner.cancelled) {
                        // Escape cancelled the drag out: the release does nothing.
                    } else if (dragging && out) {
                        const g = mapToGlobal(mouse.x, mouse.y);
                        strip.owner.dragEnd(g.x, g.y, away);
                    }
                    if (strip.owner.cancelled || (dragging && away)) {
                        // Dropped elsewhere, or cancelled.
                    } else if (dragging) {
                        const to = strip.dropIndex(x + offset + width / 2);
                        if (to !== index) {
                            strip.owner.request("reorder", modelData, to);
                        }
                    } else if (mouse.button === Qt.MiddleButton) {
                        strip.owner.request("close", modelData);
                    } else if (mouse.button === Qt.LeftButton) {
                        strip.owner.request("select", modelData);
                    }
                    reset();
                }
                onCanceled: {
                    if (out) {
                        strip.owner.cancelDrag();
                    }
                    reset();
                }
                // The tab went (its window closed, the bar was made again) while dragged out: the drag cancels.
                Component.onDestruction: if (out && strip.owner.dragged === modelData) strip.owner.cancelDrag()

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
                        source: tab.modelData.icon
                        fallback: "application-x-executable"
                        Layout.preferredWidth: Kirigami.Units.iconSizes.small
                        Layout.preferredHeight: Kirigami.Units.iconSizes.small
                    }

                    PlasmaComponents3.Label {
                        text: tab.title
                        elide: Text.ElideRight
                        textFormat: Text.PlainText
                        maximumLineCount: 1
                        Layout.fillWidth: true
                    }

                    PlasmaComponents3.ToolButton {
                        icon.name: "window-close-symbolic"
                        display: PlasmaComponents3.AbstractButton.IconOnly
                        text: i18nd("tessellate", "Close %1", tab.title)
                        Layout.preferredWidth: Kirigami.Units.iconSizes.small + Kirigami.Units.smallSpacing * 2
                        Layout.preferredHeight: Layout.preferredWidth
                        // Shown while the pointer is over the tab; it keeps its place, so the title never jumps.
                        enabled: tab.containsMouse && !tab.dragging
                        opacity: enabled ? 1 : 0
                        Behavior on opacity {
                            NumberAnimation { duration: Kirigami.Units.shortDuration }
                        }
                        onClicked: strip.owner.request("close", tab.modelData)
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
                    visible: tab.index < strip.owner.windows.length - 1
                }
            }
        }
    }
}

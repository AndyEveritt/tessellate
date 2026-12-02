// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The panel icon: tiles while tiling is on for this desktop, overlapping
// windows while it is off, outlined tiles when that is unknown. A click (or
// Space or Enter with keyboard focus) toggles tiling, as Meta+Y does; the
// popup opens from the context menu. Screen readers get a button whose
// name says the state.

import QtQuick
import org.kde.plasma.plasmoid
import org.kde.kirigami as Kirigami

MouseArea {
    id: compact

    hoverEnabled: true
    acceptedButtons: Qt.LeftButton
    activeFocusOnTab: true
    onClicked: root.toggleTiling()
    Keys.onPressed: event => {
        if (event.key === Qt.Key_Space || event.key === Qt.Key_Return || event.key === Qt.Key_Enter || event.key === Qt.Key_Select) {
            root.toggleTiling();
            event.accepted = true;
        }
    }

    Accessible.role: Accessible.Button
    Accessible.name: i18n("Tessellate Tiling: %1", root.stateText)
    Accessible.description: root.hintText
    Accessible.onPressAction: root.toggleTiling()

    // The applet's own symbolic icons (../icons), as masks in the theme's text colour, so they follow
    // light, dark and high-contrast schemes; the unknown state is an outline, not a fainter icon.
    Kirigami.Icon {
        anchors.fill: parent
        source: Qt.resolvedUrl(`../icons/tiling-${root.tiling}.svg`)
        isMask: true
        color: compact.containsMouse || compact.activeFocus ? Kirigami.Theme.highlightColor : Kirigami.Theme.textColor
    }
}

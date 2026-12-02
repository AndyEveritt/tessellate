// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The desktop's wallpaper for the docs' media (test/media): a plain colour
// (Plasma's "Plain Color" wallpaper), on the background layer of every
// output, as plasmashell draws one, without plasmashell's start-up time.
// Plain, so the windows stand out and GIFs stay small: a picture's
// gradients and detail cost megabytes once windows fade over it. Run with
// Qt's qml runtime and QT_WAYLAND_SHELL_INTEGRATION=layer-shell (demo.ts).

import QtQuick
import QtQuick.Window
import org.kde.layershell as LayerShell

Instantiator {
    model: Qt.application.screens
    delegate: Window {
        required property var modelData
        screen: modelData
        x: modelData.virtualX
        y: modelData.virtualY
        width: modelData.width
        height: modelData.height
        visible: true
        color: "#2b3a4a"
        LayerShell.Window.layer: LayerShell.Window.LayerBackground
        LayerShell.Window.anchors: LayerShell.Window.AnchorTop | LayerShell.Window.AnchorBottom | LayerShell.Window.AnchorLeft | LayerShell.Window.AnchorRight
        LayerShell.Window.exclusionZone: -1
        LayerShell.Window.keyboardInteractivity: LayerShell.Window.KeyboardInteractivityNone
        LayerShell.Window.scope: "desktop"
    }
}

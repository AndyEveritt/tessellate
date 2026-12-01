// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Tessellate's entry point in KWin: imports the bundled script (src/, built
// by `make build` and copied to contents/code/ by `make package`) and starts
// the controller with KWin's workspace and the UI the controller drives
// (src/ui: the QML objects below, which own their internal windows). QML can
// import an ECMAScript module directly (KWIN-NOTES.md 71). org.kde.kwin is
// not imported as KWin, which would hide KWin's `KWin` object (readConfig;
// KWIN-NOTES.md 90).
// The controller applies its commands once per event-loop tick, through
// Qt.callLater (KWIN-NOTES.md 76).

import QtQuick
import org.kde.kwin as KWinComponents
import "../code/main.mjs" as Tessellate

Item {
    property var controller: null

    FocusFrame {
        id: focusFrame
    }

    FocusFrame {
        id: selectionFrame
        selection: true
    }

    Component.onCompleted: controller = new Tessellate.Controller(KWinComponents.Workspace, { focus: focusFrame, selection: selectionFrame }, {
        callLater: f => Qt.callLater(f),
        // kwinrc [Script-tessellate] (KWIN-NOTES.md 72); the settings page writes it in Phase 6.
        gap: KWin.readConfig("gap", 8)
    })
    Component.onDestruction: {
        if (controller) {
            controller.dispose();
        }
    }
}

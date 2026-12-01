// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Tessellate's entry point in KWin: imports the bundled script (src/, built
// by `make build` and copied to contents/code/ by `make package`) and starts
// the controller with KWin's workspace. QML can import an ECMAScript module
// directly (KWIN-NOTES.md 71).

import QtQuick
import org.kde.kwin as KWin
import "../code/main.mjs" as Tessellate

Item {
    property var controller: null

    Component.onCompleted: controller = new Tessellate.Controller(KWin.Workspace)
    Component.onDestruction: {
        if (controller) {
            controller.dispose();
        }
    }
}

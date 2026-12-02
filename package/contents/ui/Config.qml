// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Tessellate's settings, the one place that reads them: kwinrc
// [Script-tessellate], which the settings page (contents/config/main.xml,
// contents/ui/config.ui) writes. `values` is what readSettings
// (src/controller/settings.ts) makes of them: every setting, checked and
// clamped. The page tells KWin nothing when it saves, and KWin's readConfig
// keeps its own copy of kwinrc until something has it reread the file
// (KWIN-NOTES.md 56, 131), so this reads the file itself with QtCore's
// Settings, as Effects.qml does, and looks again every second: sync()
// rereads it only if its size or modification time changed (56).
// `values` changes, and main.qml passes it on, only when a setting does.

import QtQuick
import QtCore
import "../code/main.mjs" as Tessellate

QtObject {
    id: config

    /** The settings now (Tessellate.readSettings). */
    property var values: Tessellate.readSettings(key => undefined)
    /** values as JSON once read, to tell a change. */
    property string text: ""

    /** Reads kwinrc again; values changes if a setting did. */
    function reread() {
        file.sync();
        const next = Tessellate.readSettings(key => file.value(key));
        const json = JSON.stringify(next);
        if (json !== text) {
            text = json;
            values = next;
        }
    }

    readonly property Settings file: Settings {
        location: StandardPaths.writableLocation(StandardPaths.GenericConfigLocation) + "/kwinrc"
        category: "Script-tessellate"
    }

    readonly property Timer poll: Timer {
        interval: 1000
        repeat: true
        running: true
        onTriggered: config.reread()
    }
}

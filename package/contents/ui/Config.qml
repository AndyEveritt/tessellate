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
// `decoration` is how the window decoration rounds windows, which the
// frames match by default (src/controller/corners.ts): read the same way
// from kwinrc [org.kde.kdecoration2], breezerc [Common] and the title
// font (kdeglobals [WM] activeFont, else the general font), as KWin and
// Breeze read them (KWIN-NOTES.md 181, 182).

import QtQuick
import QtCore
import "../code/main.mjs" as Tessellate

QtObject {
    id: config

    /** The settings now (Tessellate.readSettings). */
    property var values: Tessellate.readSettings(key => undefined)
    /** values as JSON once read, to tell a change. */
    property string text: ""
    /** How the window decoration rounds the windows (Tessellate.readDecoration), and as JSON. */
    property var decoration: Tessellate.readDecoration(key => undefined, key => undefined, 10)
    property string decorationText: ""

    /** Reads kwinrc again; values changes if a setting did, decoration if the decoration's did. */
    function reread() {
        file.sync();
        const next = Tessellate.readSettings(key => file.value(key));
        const json = JSON.stringify(next);
        if (json !== text) {
            text = json;
            values = next;
        }
        for (const f of [decorationFile, breezeFile, fontsFile]) {
            f.sync();
        }
        const font = Tessellate.titleFont(fontsFile.value("activeFont"));
        titleMetrics.font = font ? Qt.font(font) : Qt.application.font;
        const deco = Tessellate.readDecoration(key => decorationFile.value(key), key => breezeFile.value(key), titleMetrics.tightBoundingRect("M").height);
        const decoJson = JSON.stringify(deco);
        if (decoJson !== decorationText) {
            decorationText = decoJson;
            decoration = deco;
        }
    }

    readonly property Settings file: Settings {
        location: StandardPaths.writableLocation(StandardPaths.GenericConfigLocation) + "/kwinrc"
        category: "Script-tessellate"
    }

    readonly property string configDir: StandardPaths.writableLocation(StandardPaths.GenericConfigLocation)

    readonly property Settings decorationFile: Settings {
        location: config.configDir + "/kwinrc"
        category: "org.kde.kdecoration2"
    }

    readonly property Settings breezeFile: Settings {
        location: config.configDir + "/breezerc"
        category: "Common"
    }

    readonly property Settings fontsFile: Settings {
        location: config.configDir + "/kdeglobals"
        category: "WM"
    }

    readonly property FontMetrics titleMetrics: FontMetrics {}

    readonly property Timer poll: Timer {
        interval: 1000
        repeat: true
        running: true
        onTriggered: config.reread()
    }
}

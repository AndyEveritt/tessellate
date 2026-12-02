// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Tessellate's own state file, $XDG_CONFIG_HOME/tessellaterc, one group of
// it per StateFile: string values the script writes itself (src/controller
// keypreset-dbus.ts, StateStore). A script can't write its kwinrc group
// (KWIN-NOTES.md 82), and QSettings mustn't write kwinrc, which is
// KConfig's; this file is written only through QtCore's Settings, which
// QSettings syncs to disk atomically (a new file renamed over the old,
// KWIN-NOTES.md 151). Each read syncs first, so a change made by another
// process (a test, the settings page) is seen. Settings has no remove: a
// removed value is written empty, which reads as none.

import QtQuick
import QtCore

QtObject {
    id: stateFile

    /** The group, e.g. "KeyPreset". */
    required property string group
    readonly property url location: StandardPaths.writableLocation(StandardPaths.GenericConfigLocation) + "/tessellaterc"

    function read(key) {
        const s = settingsComponent.createObject(stateFile);
        s.sync();
        const value = s.value(key, "");
        s.destroy();
        return value === undefined || value === null ? "" : String(value);
    }

    /** Writes the value and syncs the file; true if it then reads back the same. */
    function write(key, value) {
        const s = settingsComponent.createObject(stateFile);
        s.setValue(key, String(value));
        s.sync();
        s.destroy();
        return read(key) === String(value);
    }

    function remove(key) {
        return write(key, "");
    }

    readonly property Component settingsComponent: Component {
        Settings {
            location: stateFile.location
            category: stateFile.group
        }
    }
}

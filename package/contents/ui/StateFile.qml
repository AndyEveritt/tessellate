// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// A file of Tessellate's own, one group of it per StateFile: string values
// the script writes itself (src/controller/statefile.ts). Tessellate keeps
// two: $XDG_STATE_HOME/tessellate/state.ini, what it remembers across
// logouts (memory.ts; main.qml), and $XDG_CONFIG_HOME/tessellaterc, the key
// preset's record and dialog answer (keypreset-dbus.ts; KeyPreset.qml).
// A script can't write its kwinrc group (KWIN-NOTES.md 82), and QSettings
// mustn't write kwinrc, which is KConfig's; these files are written only
// through QtCore's Settings, which writes a file whole, through a new file
// renamed over the old (136), and makes its folder. Each read syncs first,
// so a change made by another process (a test, hw-check) is seen; reads
// never lock. Settings has no remove: a removed value is written empty,
// which reads as none.
//
// A write takes Settings' lock file, <file>.lock, and waits, KWin's thread
// with it, while the lock is held: by another process (so no other process
// may write these files; the applet only reads), or by none, when a crash
// left it empty, until it is 30 s old (147). No other process writes them,
// so a lock there when Tessellate starts is one a crash left: until it is
// old enough for Settings to take over at once, write() refuses (false)
// and save() waits. A write takes a few ms, tens with the disk busy (136),
// so save() writes at most once a second, the last value; write() is for
// values that must be on disk before the caller goes on (the key preset's
// record, before it changes any shortcut).

import QtQuick
import QtCore

QtObject {
    id: stateFile

    /** Where the file is (a QStandardPaths location) and its name there; tessellaterc in the config folder by default. */
    property int standardLocation: StandardPaths.GenericConfigLocation
    property string fileName: "tessellaterc"
    /** The group, e.g. "KeyPreset"; "" for [General]. */
    property string group: ""
    readonly property url location: StandardPaths.writableLocation(standardLocation) + "/" + fileName
    /** No lock was left by a crash, or it is old enough now (opener). */
    property bool open: String(StandardPaths.locate(standardLocation, fileName + ".lock")) === ""
    /** Values save() hasn't written yet, by key. */
    property var pending: ({})

    function read(key) {
        const s = settingsComponent.createObject(stateFile);
        s.sync();
        const value = s.value(key, "");
        s.destroy();
        return value === undefined || value === null ? "" : String(value);
    }

    /** Writes the value and syncs the file; true if it then reads back the same. */
    function write(key, value) {
        if (!open) {
            return false;
        }
        const s = settingsComponent.createObject(stateFile);
        s.setValue(key, String(value));
        s.sync();
        s.destroy();
        return read(key) === String(value);
    }

    function remove(key) {
        return write(key, "");
    }

    /** Writes the value within a second: a run of changes is written once, the last. */
    function save(key, value) {
        pending[key] = String(value);
        if (!writer.running) {
            writer.start();
        }
    }

    /** Writes what save() holds, if the file is open; main.qml calls it as the script stops. */
    function flush() {
        const keys = Object.keys(pending);
        if (!open || keys.length === 0) {
            return;
        }
        const s = settingsComponent.createObject(stateFile);
        for (const key of keys) {
            s.setValue(key, pending[key]);
        }
        s.sync();
        s.destroy();
        pending = {};
    }

    readonly property Component settingsComponent: Component {
        Settings {
            location: stateFile.location
            category: stateFile.group
        }
    }

    readonly property Timer writer: Timer {
        interval: 1000
        onTriggered: stateFile.flush()
    }

    readonly property Timer opener: Timer {
        // QLockFile's stale-lock age is 30 s, from the lock's last change, which was before this start.
        interval: 31000
        running: !stateFile.open
        onTriggered: {
            stateFile.open = true;
            stateFile.flush();
        }
    }
}

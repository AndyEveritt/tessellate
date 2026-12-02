// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Where Tessellate keeps what it remembers across logouts (src/controller:
// memory.ts, saved.ts): $XDG_STATE_HOME/tessellate/state.ini (usually
// ~/.local/state), key "state" in [General], one JSON document. QtCore's
// Settings writes it whole, through a temporary file renamed over it, so a
// crash leaves the old file or the new one (KWIN-NOTES.md 140, 141); it
// makes the folder. The controller hands it the document on the tick it
// changes; it writes at most once a second, the latest. Deleting the folder
// resets what Tessellate remembers.
// A write takes Settings' lock file, state.ini.lock. One left empty by a
// crash or power cut while it was being made would make a write wait, KWin
// frozen, until it is 30 s old (143): so if a lock is there when Tessellate
// starts (no other process writes this file), the first write waits until
// then, when Settings takes it over at once. Reads never lock; another
// process writing the file would block KWin on its lock, so none may (the
// applet only reads it). Config.qml reads kwinrc the same way.

import QtQuick
import QtCore

QtObject {
    id: store

    readonly property string folder: StandardPaths.writableLocation(StandardPaths.GenericStateLocation) + "/tessellate"
    /** A lock left from before: writes wait until it is old enough to be taken over. */
    property bool open: String(StandardPaths.locate(StandardPaths.GenericStateLocation, "tessellate/state.ini.lock")) === ""
    /** The text to write once open. */
    property string pending: ""

    /** What was saved last: a string, or null if nothing was (or Settings read something else). */
    function load() {
        return file.value("state", null);
    }

    /** Writes text within a second: changes in the meantime are written once, the last. */
    function save(text) {
        pending = text;
        if (!writer.running) {
            writer.start();
        }
    }

    function flush() {
        if (!open || pending === "") {
            return;
        }
        file.setValue("state", pending);
        file.sync();
        pending = "";
    }

    readonly property Settings file: Settings {
        location: store.folder + "/state.ini"
    }

    // A write takes a few ms on KWin's thread, but tens with the disk busy (KWIN-NOTES.md 140).
    readonly property Timer writer: Timer {
        interval: 1000
        onTriggered: store.flush()
    }

    readonly property Timer opener: Timer {
        // QLockFile's stale-lock age is 30 s, from the lock's last change, which was before this start.
        interval: 31000
        running: !store.open
        onTriggered: {
            store.open = true;
            store.flush();
        }
    }
}

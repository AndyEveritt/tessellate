// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// A file of Tessellate's own, as the controller sees it: one group of an
// INI file that StateFile.qml reads and writes with QtCore's Settings.
// Tessellate keeps two: the saved layouts and flags (memory.ts), and the key
// preset's record and dialog answer (keypreset-dbus.ts).

export interface StateFile {
    /** The value of key, read afresh ("" if none). */
    read(key: string): string;
    /**
     * Writes the value now and syncs it to disk; true once it reads back the
     * same. False, writing nothing, while a lock a crash left can't be taken
     * over yet (KWIN-NOTES.md 147).
     */
    write(key: string, value: string): boolean;
    /** write(key, ""): Settings has no remove, and an empty value reads as none. */
    remove(key: string): boolean;
    /** Writes the value within a second, once for a run of changes (the last), and when the script stops. */
    save(key: string, value: string): void;
}

// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// KWin's effects, as the controller reaches them (src/controller/highlight.ts,
// Effects): org.kde.kwin.Effects over D-Bus (KWIN-NOTES.md 13, 140), one
// DBusCall per call, and whether the user enabled an effect in System
// Settings, which kwinrc [Plugins] <id>Enabled says (141): readConfig reads
// only the script's own group (82), so the file is read with QtCore's
// Settings, as the probe reads its command file (56).

import QtQuick
import QtCore
import org.kde.kwin as KWin

QtObject {
    id: effects

    /** Calls org.kde.kwin.Effects.<method>(id); reply(the boolean it returns, or null if the call failed), if given. */
    function call(method, id, reply) {
        const c = callComponent.createObject(effects, { method: method, arguments: [id] });
        c.finished.connect(values => {
            c.destroy();
            if (reply) {
                reply(values.length > 0 ? values[0] === true : null);
            }
        });
        c.failed.connect(() => {
            c.destroy();
            if (reply) {
                reply(null);
            }
        });
        c.call();
    }

    function isLoaded(id, reply) {
        call("isEffectLoaded", id, reply);
    }

    function load(id, reply) {
        call("loadEffect", id, reply);
    }

    function unload(id) {
        call("unloadEffect", id, null);
    }

    /** Whether kwinrc [Plugins] <id>Enabled is true now: read afresh each time. */
    function enabledInSettings(id) {
        const s = settingsComponent.createObject(effects);
        const value = String(s.value(id + "Enabled", "false")).toLowerCase();
        s.destroy();
        return value === "true" || value === "1";
    }

    readonly property Component callComponent: Component {
        KWin.DBusCall {
            service: "org.kde.KWin"
            path: "/Effects"
            dbusInterface: "org.kde.kwin.Effects"
        }
    }

    readonly property Component settingsComponent: Component {
        Settings {
            location: StandardPaths.writableLocation(StandardPaths.GenericConfigLocation) + "/kwinrc"
            category: "Plugins"
        }
    }
}

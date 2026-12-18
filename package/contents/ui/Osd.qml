// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Tessellate's on-screen messages (src/ui Osd; PLAN.md, Visual integration)
// on Plasma's own OSD, the one volume and brightness use: plasmashell's
// org.kde.osdService showText(icon, text), called over D-Bus with KWin's
// DBusCall (KWIN-NOTES.md 121). The call is asynchronous: without
// plasmashell (a headless session) it just fails, and nothing is shown or
// logged. The texts are here, in QML, because the bundle's ES module has
// no i18n functions (KWIN-NOTES.md 116, 122).

import QtQuick
import org.kde.kwin as KWinComponents

QtObject {
    id: osd

    // Shows message, an OsdMessage.
    function show(message) {
        const shown = describe(message);
        if (shown === null) {
            return;
        }
        call.arguments = shown;
        call.call();
    }

    // [icon, text] for an OsdMessage; null for one it doesn't know.
    function describe(message) {
        switch (message.kind) {
        case "tiling":
            return message.on ? ["view-grid", i18nd("tessellate", "Tiling on")] : ["window-duplicate", i18nd("tessellate", "Tiling off")];
        case "monocle":
            if (!message.on) {
                return ["view-restore", i18nd("tessellate", "Monocle off")];
            }
            return ["view-fullscreen", message.count > 0 ? i18nd("tessellate", "Monocle %1 of %2", message.index, message.count) : i18nd("tessellate", "Monocle on")];
        case "selected":
            return ["edit-select", i18ndp("tessellate", "%1 window selected", "%1 windows selected", message.count)];
        case "desktopSwapped":
            return ["virtual-desktops", i18nd("tessellate", "Swapped with %1", message.name)];
        case "keyPreset":
            switch (message.result) {
            case "applied":
                return ["input-keyboard", i18nd("tessellate", "Tiling keys applied")];
            case "already":
                return ["input-keyboard", i18nd("tessellate", "Tiling keys already applied")];
            case "restored":
                return ["input-keyboard", i18nd("tessellate", "Plasma shortcuts restored")];
            case "nothing":
                return ["input-keyboard", i18nd("tessellate", "No tiling keys to restore")];
            case "failed":
                return ["dialog-warning", i18nd("tessellate", "Shortcuts not changed: see the log")];
            }
            return null;
        case "unsupported":
            return ["dialog-warning", message.reason];
        }
        return null;
    }

    property KWinComponents.DBusCall call: KWinComponents.DBusCall {
        service: "org.kde.plasmashell"
        path: "/org/kde/osdService"
        dbusInterface: "org.kde.osdService"
        method: "showText"
    }
}

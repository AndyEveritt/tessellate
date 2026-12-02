// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Tessellate's panel applet (PLAN.md: Panel applet). Its icon shows whether
// tiling is on for the current desktop on its panel's screen; a click
// toggles it as Meta+Y does, where the active window is (with one screen,
// there; docs/questions.md Q12); its popup (right-click → Tiling Options…,
// or the applet's own shortcut) has the same toggle, quick settings, the
// tiling keys' actions and the list of Tessellate's shortcuts. The logic
// is TypeScript, src/applet, bundled as ../code/applet.mjs. Until the state
// file says a toggle happened, the icon shows what it should give (3 s at
// most), so it answers a click at once.
//
// It talks to Tessellate as its tests do, with no IPC of its own
// (KWIN-NOTES.md 152, 153):
//   - what it shows: Tessellate's saved state, read only (AGENTS.md, Saved
//     state: QtCore's Settings, never written, sync() once a second), and
//     whether KWin runs the script (Scripting.isScriptLoaded over D-Bus);
//   - what it does: Tessellate's own shortcut actions, triggered with
//     KGlobalAccel's invokeShortcut over D-Bus (Plasma's
//     org.kde.plasma.workspace.dbus module);
//   - settings: kwinrc [Script-tessellate], read as Tessellate reads it and
//     written with kwriteconfig6 (Plasma5Support's executable engine);
//     Tessellate applies a change within a second.

import QtQuick
import QtCore
import org.kde.plasma.plasmoid
import org.kde.plasma.core as PlasmaCore
import org.kde.plasma.plasma5support as Plasma5Support
import org.kde.plasma.workspace.dbus as DBus
import org.kde.taskmanager as TaskManager
import org.kde.kcmutils as KCMUtils
import org.kde.kirigami as Kirigami
import "../code/applet.mjs" as Logic

PlasmoidItem {
    id: root

    /** "on", "off" or "unknown" (Tessellate isn't running, or its file can't tell), as shown. */
    readonly property string tiling: pending !== "" ? pending : actual
    /** What the state file says (Logic.tilingAt). */
    property string actual: "unknown"
    /** After a toggle, what it should give, until the file says so or 3 s pass; "" otherwise. */
    property string pending: ""
    /** Whether KWin runs Tessellate. */
    property bool running: false
    /** kwinrc's settings, as Tessellate reads them (Logic.readSettings). */
    property var settings: Logic.readSettings(key => undefined)
    /** The shortcut list's rows (Logic.shortcutRows), read while the popup is open. */
    property var shortcuts: Logic.shortcutRows({})
    /** The current activity and desktop, and the panel's screen (KWin's output name). */
    readonly property var place: ({
        activity: String(activityInfo.currentActivity ?? ""),
        output: String(Screen.name ?? ""),
        desktop: String(desktopInfo.currentDesktop ?? ""),
    })

    Plasmoid.icon: tiling === "off" ? "window-duplicate-symbolic" : "view-grid-symbolic"
    Plasmoid.title: i18n("Tessellate Tiling")
    Plasmoid.status: running ? PlasmaCore.Types.ActiveStatus : PlasmaCore.Types.PassiveStatus
    toolTipMainText: i18n("Tessellate Tiling")
    toolTipSubText: stateText + "\n" + hintText
    // Inline on the desktop when it has the room, as Plasma's own applets are; an icon in a panel.
    switchWidth: Kirigami.Units.gridUnit * 18
    switchHeight: Kirigami.Units.gridUnit * 20
    compactRepresentation: CompactRepresentation {}
    fullRepresentation: FullRepresentation {}

    /** The state in words, for the tooltip and screen readers. */
    readonly property string stateText: tiling === "on" ? i18n("Tiling is on for this desktop")
        : tiling === "off" ? i18n("Tiling is off for this desktop")
        : running ? i18n("Tiling state unknown") : i18n("Tessellate isn't running")
    readonly property string hintText: running ? i18n("Click to toggle tiling. Right-click for options.") : i18n("Right-click for options.")

    Plasmoid.contextualActions: [
        PlasmaCore.Action {
            text: i18n("Tiling Options…")
            icon.name: "view-grid-symbolic"
            onTriggered: root.expanded = true
        }
    ]

    /** Toggles tiling where the active window is, as Meta+Y does. */
    function toggleTiling() {
        if (!running) {
            return;
        }
        if (actual !== "unknown") {
            pending = actual === "on" ? "off" : "on";
            pendingTimer.restart();
        }
        invoke(Logic.ACTIONS.toggleTiling);
        fastPoll.left = 15;
        fastPoll.restart();
    }

    /** Triggers one of Tessellate's shortcut actions (KGlobalAccel, component kwin). */
    function invoke(action) {
        DBus.SessionBus.asyncCall({
            service: "org.kde.kglobalaccel",
            path: "/component/kwin",
            iface: "org.kde.kglobalaccel.Component",
            member: "invokeShortcut",
            arguments: [new DBus.string(action)],
        });
    }

    /** Sets a quick setting (Logic.QuickSetting) in kwinrc, then reads kwinrc again. */
    function setSetting(key, value) {
        const command = Logic.writeSettingCommand(key, value);
        if (command !== null) {
            executable.connectSource(command);
        }
    }

    function openSettingsPage() {
        KCMUtils.KCMLauncher.open(Logic.SETTINGS_PAGE);
    }

    function openScriptsPage() {
        KCMUtils.KCMLauncher.openSystemSettings("kcm_kwin_scripts");
    }

    /** Reads the state file and kwinrc again (sync() rereads a file only when it changed), and asks KWin whether Tessellate runs. */
    function refresh() {
        stateFile.sync();
        actual = Logic.tilingAt(stateFile.value("state"), running, place);
        if (pending === actual) {
            pending = "";
        }
        config.sync();
        const next = Logic.readSettings(key => config.value(key));
        if (JSON.stringify(next) !== JSON.stringify(settings)) {
            settings = next;
        }
        const reply = DBus.SessionBus.asyncCall({
            service: "org.kde.KWin",
            path: "/Scripting",
            iface: "org.kde.kwin.Scripting",
            member: "isScriptLoaded",
            arguments: [new DBus.string(Logic.SCRIPT_ID)],
        });
        reply.finished.connect(() => {
            const loaded = !reply.isError && reply.value === true;
            if (loaded !== running) {
                running = loaded;
                actual = Logic.tilingAt(stateFile.value("state"), running, place);
            }
        });
    }

    /** Reads Tessellate's shortcuts and their keys from KGlobalAccel. */
    function readShortcuts() {
        const reply = DBus.SessionBus.asyncCall({
            service: "org.kde.kglobalaccel",
            path: "/component/kwin",
            iface: "org.kde.kglobalaccel.Component",
            member: "allShortcutInfos",
            arguments: [],
        });
        reply.finished.connect(() => {
            // Only a change: a new model makes the list's rows again, which loses its keyboard position.
            const rows = reply.isError ? null : Logic.shortcutRows(Logic.keysByAction(reply.value));
            if (rows !== null && JSON.stringify(rows) !== JSON.stringify(shortcuts)) {
                shortcuts = rows;
            }
        });
    }

    onPlaceChanged: refresh()
    onExpandedChanged: isExpanded => {
        if (isExpanded) {
            readShortcuts();
        }
    }
    Component.onCompleted: refresh()

    // Tessellate's saved state: read only. A write would take the file's lock, which blocks KWin while held (KWIN-NOTES.md 148).
    Settings {
        id: stateFile
        location: StandardPaths.writableLocation(StandardPaths.GenericStateLocation) + "/tessellate/state.ini"
    }

    // Tessellate's settings, read as its Config.qml reads them; written only with kwriteconfig6.
    Settings {
        id: config
        location: StandardPaths.writableLocation(StandardPaths.GenericConfigLocation) + "/kwinrc"
        category: "Script-tessellate"
    }

    TaskManager.VirtualDesktopInfo {
        id: desktopInfo
    }

    TaskManager.ActivityInfo {
        id: activityInfo
    }

    Plasma5Support.DataSource {
        id: executable
        engine: "executable"
        connectedSources: []
        onNewData: (source, data) => {
            disconnectSource(source);
            if (data["exit code"] !== 0) {
                console.warn("Tessellate Tiling:", source, "failed:", data["stderr"]);
            }
            root.refresh();
        }
    }

    Timer {
        interval: 1000
        repeat: true
        running: true
        onTriggered: root.refresh()
    }

    // After a toggle, read every 200 ms for 3 s: Tessellate writes the file within a second.
    Timer {
        id: fastPoll
        interval: 200
        repeat: true
        property int left: 0
        onTriggered: {
            root.refresh();
            left -= 1;
            if (left <= 0) {
                stop();
            }
        }
    }

    Timer {
        id: pendingTimer
        interval: 3000
        onTriggered: root.pending = ""
    }

    // While the popup is open, the shortcut list follows the user's rebinding.
    Timer {
        interval: 2000
        repeat: true
        running: root.expanded
        onTriggered: root.readShortcuts()
    }
}

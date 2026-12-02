// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The opt-in key preset (COSMIC's arrow keys) (PLAN.md, Keyboard shortcuts: Applying the
// preset; src/controller keypreset.ts and keypreset-dbus.ts). Nothing
// changes until the user presses Apply in the consent dialog
// (KeyPresetDialog.qml), which shows which keys change and what they did
// before. It opens:
//   - once, when Tessellate starts and the dialog was never answered (Apply
//     or Don't Ask Again; Not Now asks again at the next start) and the
//     preset isn't applied;
//   - on the "Tessellate: Apply Tiling Keys…" shortcut action (no key: the
//     settings page and the applet trigger it with invokeShortcut).
// "Tessellate: Restore Plasma Shortcuts" (KEY_PRESET_ACTIONS) puts back what the preset changed,
// at once. Both say how it went on Plasma's OSD.
// KGlobalAccel is called with DBusCall. Its methods take a QStringList and
// a QList<int>, which a plain JavaScript array isn't (it goes as a list of
// variants, and no method matches): the values go through list<string> and
// list<int> properties, which DBusCall sends as `as` and `ai`
// (KWIN-NOTES.md 135). The record and the dialog's answer are kept in
// Tessellate's state file (StateFile.qml, group KeyPreset).

import QtQuick
import org.kde.kwin as KWinComponents
import "../code/main.mjs" as Tessellate

QtObject {
    id: keyPreset

    /** Osd.qml. */
    required property var osd
    /** The open dialog, or null. */
    property var dialog: null
    /** A dialog is about to open: its plan is being read. */
    property bool asking: false

    property var store: StateFile {
        group: "KeyPreset"
    }

    // Typed values for DBusCall's arguments (see above).
    property list<string> actionId
    property list<int> keyList
    property int key

    function dbus(method, args, reply) {
        const c = callComponent.createObject(keyPreset, { method: method });
        c.arguments = args;
        c.finished.connect(values => {
            c.destroy();
            // Plain JavaScript values for the bundle, whatever QML makes of DBusCall's nested lists.
            reply(JSON.parse(JSON.stringify(values)));
        });
        c.failed.connect(() => {
            c.destroy();
            reply(null);
        });
        c.call();
    }

    readonly property var accel: ({
        actionsWithKey: (code, reply) => {
            keyPreset.key = code;
            keyPreset.dbus("getGlobalShortcutsByKey", [keyPreset.key], values => reply(values ? values[0] : null));
        },
        keys: (component, action, reply) => {
            keyPreset.actionId = [component, action, "", ""];
            keyPreset.dbus("shortcutKeys", [keyPreset.actionId], values => reply(values ? values[0] : null));
        },
        setKeys: (id, keys, reply) => {
            keyPreset.actionId = [id.component, id.action, id.componentName, id.actionName];
            keyPreset.keyList = keys;
            keyPreset.dbus("setForeignShortcut", [keyPreset.actionId, keyPreset.keyList], values => reply(values !== null));
        }
    })

    /** The Tessellate.KeyPreset, made once everything above is. */
    property var preset: null

    /** Opens the consent dialog with what applying changes now; firstRun adds Don't Ask Again. */
    function ask(firstRun) {
        if (!preset || dialog || asking || preset.busy) {
            return;
        }
        asking = true;
        preset.preview(plan => {
            asking = false;
            if (!plan) {
                osd.show({ kind: "keyPreset", result: "failed" });
            } else if (plan.changes.length === 0) {
                if (!firstRun) {
                    osd.show({ kind: "keyPreset", result: "already" });
                }
            } else {
                dialog = dialogComponent.createObject(keyPreset, { plan: plan, firstRun: firstRun });
                dialog.answered.connect(answer => answered(answer));
            }
        });
    }

    function answered(answer) {
        console.info("Tessellate: key preset dialog answered " + answer);
        if (dialog) {
            dialog.destroy();
            dialog = null;
        }
        if (answer === "never" || answer === "apply") {
            preset.answer();
        }
        if (answer === "apply") {
            preset.apply(result => osd.show({ kind: "keyPreset", result: result.kind }));
        }
    }

    property var applyHandler: KWinComponents.ShortcutHandler {
        name: Tessellate.KEY_PRESET_ACTIONS.apply.name
        text: Tessellate.KEY_PRESET_ACTIONS.apply.text
        sequence: ""
        onActivated: keyPreset.ask(false)
    }

    property var restoreHandler: KWinComponents.ShortcutHandler {
        name: Tessellate.KEY_PRESET_ACTIONS.restore.name
        text: Tessellate.KEY_PRESET_ACTIONS.restore.text
        sequence: ""
        onActivated: if (keyPreset.preset) keyPreset.preset.restore(result => keyPreset.osd.show({ kind: "keyPreset", result: result.kind }))
    }

    readonly property Component callComponent: Component {
        KWinComponents.DBusCall {
            service: "org.kde.kglobalaccel"
            path: "/kglobalaccel"
            dbusInterface: "org.kde.KGlobalAccel"
        }
    }

    readonly property Component dialogComponent: Component {
        KeyPresetDialog {}
    }

    Component.onCompleted: {
        preset = new Tessellate.KeyPreset(accel, store, message => console.info(message));
        if (!preset.answered && !preset.applied) {
            Qt.callLater(() => ask(true));
        }
    }

    Component.onDestruction: {
        if (dialog) {
            dialog.destroy();
        }
    }
}

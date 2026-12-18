// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Tessellate's entry point in KWin: imports the bundled script (src/, built
// by `make build` and copied to contents/code/ by `make package`) and starts
// the controller with KWin's workspace and the UI the controller drives
// (src/ui: the QML objects below, which own their internal windows: the
// focus frame, the selection highlight, the move indicator and the stacks'
// tab bars; the OSD, which asks plasmashell to show its messages; and
// Escape while a drag lasts), and a clock for a drag's delays. QML
// can import an ECMAScript module directly (KWIN-NOTES.md 71). org.kde.kwin is
// imported as KWinComponents, not KWin, which would hide KWin's `KWin`
// context object (KWIN-NOTES.md 82).
// The controller applies its commands once per event-loop tick, through
// Qt.callLater (KWIN-NOTES.md 76). Each keyboard action (Tessellate.SHORTCUTS)
// is a global shortcut, registered by a ShortcutHandler (KWIN-NOTES.md 83);
// triggering it calls the controller.
// Settings come from kwinrc [Script-tessellate] (KWIN-NOTES.md 72), which
// the settings page writes (contents/config/main.xml, config.ui): Config.qml
// reads them, at start and whenever they change, and the controller and the
// QML below take each change at once (src/controller/settings.ts; PLAN.md,
// Settings).
// KeyPreset.qml offers the opt-in key preset, once, and on request.
// Where Tessellate can't run (src/controller/support.ts: KWin before 6.7,
// KWin's X11 session) it does none of this, and says why on the OSD.
// Pointer.qml moves the pointer after keyboard focus, when the
// pointerFollowsFocus setting asks for it (src/controller/pointer.ts).
// What Tessellate remembers across logouts (tiling off, monocle, trees by
// app id) is in a state file of its own (StateFile.qml, stateFile below).

import QtQuick
import QtCore
import QtQml.Models
import org.kde.kwin as KWinComponents
import "../code/main.mjs" as Tessellate

Item {
    id: root

    property var controller: null
    readonly property var osdService: osd
    /** Why Tessellate can't run in this KWin ("" where it can): then it registers no shortcuts, offers no key preset and starts no controller. */
    readonly property string unsupported: Tessellate.unsupported(KWinComponents.Workspace, Qt.platform.pluginName) ?? ""
    /** The focus border's width (the selection's band is twice it). */
    readonly property int borderWidth: config.values.borderWidth
    /** The frames' colour: "" for the accent colour, or #rrggbb (the useAccentColor and borderColor settings). */
    readonly property string borderColor: config.values.useAccentColor ? "" : config.values.borderColor
    /** How the frames' corners are rounded (src/controller/corners.ts): the matchWindowCorners and borderRadius settings and the decoration they may match. */
    readonly property var cornerStyle: ({ match: config.values.matchWindowCorners, radius: config.values.borderRadius, decoration: config.decoration })

    Config {
        id: config
        onValuesChanged: {
            if (root.controller) {
                root.controller.configure(values);
            }
        }
    }

    Instantiator {
        model: root.unsupported ? [] : Tessellate.SHORTCUTS
        delegate: KWinComponents.ShortcutHandler {
            required property var modelData
            name: modelData.name
            text: modelData.text
            sequence: modelData.key
            onActivated: {
                if (root.controller) {
                    root.controller.trigger(modelData.name);
                }
            }
        }
    }

    FocusFrame {
        id: focusFrame
        borderWidth: root.borderWidth
        borderColor: root.borderColor
        cornerStyle: root.cornerStyle
        cornersFor: Tessellate.frameCorners
    }

    FocusFrame {
        id: selectionFrame
        selection: true
        borderWidth: root.borderWidth
        borderColor: root.borderColor
        cornerStyle: root.cornerStyle
        cornersFor: Tessellate.frameCorners
    }

    // The move indicator (src/controller/indicator.ts): the selection's tint without its band, flashed.
    FocusFrame {
        id: destinationFrame
        selection: true
        bordered: false
        title: "Tessellate destination"
        borderWidth: root.borderWidth
        borderColor: root.borderColor
        cornerStyle: root.cornerStyle
        cornersFor: Tessellate.frameCorners
    }

    Effects {
        id: effects
    }

    ScreenLock {
        id: screenLock
    }

    TabBars {
        id: tabBars
    }

    Osd {
        id: osd
    }

    CancelKey {
        id: cancelKey
    }

    Clock {
        id: clock
    }

    Pointer {
        id: pointer
    }

    StateFile {
        id: stateFile
        standardLocation: StandardPaths.GenericStateLocation
        fileName: "tessellate/state.ini"
    }

    Loader {
        active: !root.unsupported
        // Through root: in this component, a bare osd would be KeyPreset's own property.
        sourceComponent: KeyPreset {
            osd: root.osdService
        }
    }

    Component.onCompleted: {
        if (root.unsupported) {
            console.warn("Tessellate not started: " + root.unsupported);
            osd.show({ kind: "unsupported", reason: root.unsupported });
            return;
        }
        config.reread();
        controller = new Tessellate.Controller(KWinComponents.Workspace, { focus: focusFrame, selection: selectionFrame, destination: destinationFrame, tabBars: tabBars, osd: osd, cancelKey: cancelKey }, {
            callLater: f => Qt.callLater(f),
            settings: config.values,
            effects: effects,
            screenLock: screenLock,
            clock: clock,
            pointer: pointer,
            store: stateFile,
            wrapDesktops: () => KWinComponents.Options.rollOverDesktops,
            borderlessMaximized: () => KWinComponents.Options.borderlessMaximizedWindows,
            // KWin's own name for a new desktop, translated (KWIN-NOTES.md 218).
            desktopName: n => i18nd("kwin", "Desktop %1", n)
        });
    }
    Component.onDestruction: {
        if (controller) {
            controller.dispose();
        }
        stateFile.flush();
    }
}

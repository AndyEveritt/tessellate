// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Tessellate's entry point in KWin: imports the bundled script (src/, built
// by `make build` and copied to contents/code/ by `make package`) and starts
// the controller with KWin's workspace and the UI the controller drives
// (src/ui: the QML objects below, which own their internal windows: the
// focus frame, the selection highlight and the stacks' tab bars; and the
// OSD, which asks plasmashell to show its messages). QML can
// import an ECMAScript module directly (KWIN-NOTES.md 71). org.kde.kwin is
// not imported as KWin, which would hide KWin's `KWin` object (readConfig;
// KWIN-NOTES.md 82).
// The controller applies its commands once per event-loop tick, through
// Qt.callLater (KWIN-NOTES.md 76). Each keyboard action (Tessellate.SHORTCUTS)
// is a global shortcut, registered by a ShortcutHandler (KWIN-NOTES.md 83);
// triggering it calls the controller.
// Settings come from kwinrc [Script-tessellate] (KWIN-NOTES.md 72), read
// once at start: gap, highlight (Border, DimInactive, Both or Off) and
// borderWidth (src/controller: gap.ts, highlight.ts; PLAN.md, Settings).
// The settings page writes them in Phase 6.

import QtQuick
import QtQml.Models
import org.kde.kwin as KWinComponents
import "../code/main.mjs" as Tessellate

Item {
    id: root

    property var controller: null
    /** The focus border's width (the selection's band is twice it), clamped. */
    readonly property int borderWidth: Tessellate.borderWidthFor(KWin.readConfig("borderWidth", 3))

    Instantiator {
        model: Tessellate.SHORTCUTS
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
    }

    FocusFrame {
        id: selectionFrame
        selection: true
        borderWidth: root.borderWidth
    }

    Effects {
        id: effects
    }

    TabBars {
        id: tabBars
    }

    Osd {
        id: osd
    }

    AnimEffect {
        wanted: KWin.readConfig("animations", true)
    }

    Component.onCompleted: controller = new Tessellate.Controller(KWinComponents.Workspace, { focus: focusFrame, selection: selectionFrame, tabBars: tabBars, osd: osd }, {
        callLater: f => Qt.callLater(f),
        gap: KWin.readConfig("gap", 8),
        highlight: KWin.readConfig("highlight", "Border"),
        effects: effects,
        wrapDesktops: () => KWinComponents.Options.rollOverDesktops
    })
    Component.onDestruction: {
        if (controller) {
            controller.dispose();
        }
    }
}

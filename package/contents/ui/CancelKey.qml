// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Escape while a drag lasts (src/ui CancelKey; PLAN.md, Mouse interaction):
// a window moved by its title bar or a tab dragged out of its bar. A global
// shortcut, so it would take every Escape press from every application,
// made only while the controller holds it, from a drag's start to its end
// (KWIN-NOTES.md 86, 117). During KWin's move it takes the key from the
// move, which KWin then never cancels (178): the controller cancels the
// drag itself, and the window lands back in its slot on release. The
// controller is called at once, not on the next tick, so that the drag is
// cancelled before KWin handles as much later input as can be (the press
// reaches the script over D-Bus, after KWin has handled the key: a release
// in the same moment can still come first, docs/known-issues.md). Nothing
// it does then destroys this handler, which goes on the tick after the
// drag ends.

import QtQuick
import QtQml.Models
import org.kde.kwin as KWin

Instantiator {
    id: cancelKey

    /** What a press calls (src/ui CancelKey.bind); null: nothing yet. */
    property var cancel: null

    function bind(f) {
        cancel = f;
    }

    function hold(on) {
        active = on;
    }

    function pressed() {
        if (cancel) {
            cancel();
        }
    }

    active: false

    delegate: KWin.ShortcutHandler {
        // A session shortcut (the prefix): KGlobalAccel unregisters it when the drag ends, rather than keep it inactive (KWIN-NOTES.md 117).
        name: "_k_session:Tessellate Cancel Drag"
        text: i18nd("tessellate", "Cancel Dragging")
        sequence: "Escape"
        onActivated: cancelKey.pressed()
    }
}

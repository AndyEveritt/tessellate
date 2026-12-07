// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// What the internal windows Tessellate keeps above others share
// (FocusFrame.qml, TabBar.qml): each holds one as a property and calls it.

import QtQuick
import org.kde.kwin as KWin

QtObject {
    /** A QML list (or a JS array, or null) as a JS array. */
    function toArray(list) {
        const out = [];
        for (let i = 0; list && i < list.length; i++) {
            out.push(list[i]);
        }
        return out;
    }

    /**
     * Puts the internal window `window` (a QML Window) at x, y and that size,
     * whole logical px, in one call: KWin takes a new position at once but a
     * new size only with the frame drawn at that size, so separate writes
     * would show it in between (KWIN-NOTES.md 144). A new size draws a frame
     * at once, and Qt then draws another, which it doesn't show unless asked
     * to; the frame drawn after that would go out in a buffer of the size
     * before, if the size changes again before KWin composites (180). So a
     * new size asks for that next frame to be shown.
     */
    function place(window, x, y, width, height) {
        const resized = width !== window.width || height !== window.height;
        window.setGeometry(x, y, width, height);
        if (resized) {
            window.update();
        }
    }

    /**
     * Takes KWin's window `w`, just added, for one of Tessellate's internal
     * windows: keeps it out of Overview's window grid (skipSwitcher), as KWin
     * 6.8 does for every internal window and 6.7 and older don't (KWIN-NOTES.md 39).
     */
    function adopt(w) {
        if (!w.skipSwitcher) {
            w.skipSwitcher = true;
        }
    }

    /** The scale internal windows render at: the largest output scale (KWIN-NOTES.md 46). */
    function renderScale() {
        return Math.max(1, ...toArray(KWin.Workspace.screens).map(s => s.devicePixelRatio));
    }

    /**
     * Moves KWin's window `w`, just constrained above each of `above`, down
     * to just over the highest of them. A window KWin adds goes on top of
     * its layer and a constraint never lowers it, and scripts can't lower a
     * window, so the windows stacked between the two (which belong above
     * `w`) are raised over it, in their order (KWIN-NOTES.md 112).
     * Minimised ones don't show and are left alone (108).
     */
    function settle(w, above) {
        const order = toArray(KWin.Workspace.stackingOrder);
        const from = Math.max(-1, ...above.map(a => order.indexOf(a)));
        const to = order.indexOf(w);
        if (from < 0 || to <= from) {
            return;
        }
        for (const x of order.slice(from + 1, to)) {
            if (!x.minimized && !x.deleted) {
                KWin.Workspace.raiseWindow(x);
            }
        }
    }
}

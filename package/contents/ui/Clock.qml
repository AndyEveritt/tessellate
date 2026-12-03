// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The controller's clock (src/controller Clock): the time, and one wait at
// a time, which wakes a drag whose zone is waiting out its delay with the
// pointer still (src/controller/drag.ts; PLAN.md, Mouse interaction).

import QtQuick

QtObject {
    id: clock

    /** What the wait calls; null: nothing waits. */
    property var pending: null

    function now() {
        return Date.now();
    }

    /** Calls f once in ms, replacing any call still waiting. */
    function after(ms, f) {
        pending = f;
        timer.interval = Math.max(0, Math.ceil(ms));
        timer.restart();
    }

    readonly property Timer timer: Timer {
        repeat: false
        onTriggered: {
            const f = clock.pending;
            clock.pending = null;
            if (f) {
                f();
            }
        }
    }
}

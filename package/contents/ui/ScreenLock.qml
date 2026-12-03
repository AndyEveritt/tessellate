// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Whether the screen is still locked, as the controller asks once the lock
// screen's greeters have gone (src/controller/index.ts, ScreenLock): KWin's
// screen locker's org.freedesktop.ScreenSaver.GetActive, which KWin serves
// itself, over D-Bus (KWIN-NOTES.md 164). The greeters can go before the
// locker has unlocked, when windows are drawn again; GetActive says false
// only once it has, and KWin answers between turns of its event loop, never
// in the middle of an unlock. While it says true it is asked again.

import QtQuick
import org.kde.kwin as KWin

QtObject {
    id: lock

    /** Called once GetActive says false, or can't be asked: there is no locker to wait for. */
    property var done: null

    /** Calls done() once the screen is unlocked; replaces a wait already going. */
    function whenUnlocked(f) {
        done = f;
        retry.stop();
        ask();
    }

    function ask() {
        const c = callComponent.createObject(lock);
        c.finished.connect(values => {
            c.destroy();
            if (values.length > 0 && values[0] === true) {
                retry.restart();
            } else {
                finish();
            }
        });
        c.failed.connect(() => {
            c.destroy();
            finish();
        });
        c.call();
    }

    function finish() {
        const f = done;
        done = null;
        if (f) {
            f();
        }
    }

    readonly property Timer retry: Timer {
        interval: 250
        onTriggered: lock.ask()
    }

    readonly property Component callComponent: Component {
        KWin.DBusCall {
            service: "org.freedesktop.ScreenSaver"
            path: "/ScreenSaver"
            dbusInterface: "org.freedesktop.ScreenSaver"
            method: "GetActive"
        }
    }
}

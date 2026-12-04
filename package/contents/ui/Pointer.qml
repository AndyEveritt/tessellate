// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Moving the pointer, for the pointerFollowsFocus setting
// (src/controller/pointer.ts): a script can't, so this triggers KWin's own
// "Center Pointer in Focused Window" (MoveMouseToFocus) or "Center Pointer
// in Screen" (MoveMouseToCenter) action with KGlobalAccel's invokeShortcut,
// keys or none (KWIN-NOTES.md 192, 199, 155), one DBusCall per call, as
// Effects.qml calls KWin's effects.

import QtQuick
import org.kde.kwin as KWinComponents

QtObject {
    id: pointer

    /** Centres the pointer in the active window; done(false) if the call failed. */
    function centre(done) {
        invoke("MoveMouseToFocus", done);
    }

    /** Centres the pointer in the active screen; done(false) if the call failed. */
    function screen(done) {
        invoke("MoveMouseToCenter", done);
    }

    function invoke(action, done) {
        const c = callComponent.createObject(pointer, { arguments: [action] });
        c.finished.connect(() => {
            c.destroy();
            done(true);
        });
        c.failed.connect(() => {
            c.destroy();
            done(false);
        });
        c.call();
    }

    readonly property Component callComponent: Component {
        KWinComponents.DBusCall {
            service: "org.kde.kglobalaccel"
            path: "/component/kwin"
            dbusInterface: "org.kde.kglobalaccel.Component"
            method: "invokeShortcut"
        }
    }
}

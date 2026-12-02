// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Asks KWin to load tessellate-anim, Tessellate's companion effect
// (package-anim/, src/effect/), when Tessellate starts, unless `wanted` is
// off, and unloads it when Tessellate stops if it was the one that loaded
// it; likewise when `wanted` (the animations setting) turns on or off. Tessellate never depends on it: if it isn't installed, or KWin runs
// no effects, loadEffect fails and layout changes just aren't animated. A
// script can load an effect only over D-Bus (KWIN-NOTES.md 61). While
// `tools/kwinscript.py load` runs the effect's development copy
// (tessellate-anim-dev), the installed one stays unloaded.

import QtQuick
import org.kde.kwin as KWinComponents

Item {
    id: anim

    /** Load the effect (kwinrc [Script-tessellate] animations). */
    property bool wanted: true
    /** This script loaded it (KWin hadn't, as it does at login when it's enabled in Desktop Effects). */
    property bool loadedIt: false
    readonly property string effectId: "tessellate-anim"

    KWinComponents.DBusCall {
        id: devCopyLoaded
        service: "org.kde.KWin"
        path: "/Effects"
        dbusInterface: "org.kde.kwin.Effects"
        method: "isEffectLoaded"
        arguments: [anim.effectId + "-dev"]
        onFinished: function (returnValue) {
            if (returnValue[0] !== true) {
                load.call();
            }
        }
    }

    KWinComponents.DBusCall {
        id: load
        service: "org.kde.KWin"
        path: "/Effects"
        dbusInterface: "org.kde.kwin.Effects"
        method: "loadEffect"
        arguments: [anim.effectId]
        onFinished: function (returnValue) {
            anim.loadedIt = returnValue[0] === true;
            if (anim.loadedIt && !anim.wanted) {
                // Turned off while KWin was loading it.
                anim.loadedIt = false;
                unload.call();
            } else if (anim.loadedIt) {
                console.info("Tessellate loaded its animation effect");
            }
        }
    }

    KWinComponents.DBusCall {
        id: unload
        service: "org.kde.KWin"
        path: "/Effects"
        dbusInterface: "org.kde.kwin.Effects"
        method: "unloadEffect"
        arguments: [anim.effectId]
    }

    Component.onCompleted: {
        if (wanted) {
            devCopyLoaded.call();
        }
    }
    onWantedChanged: {
        if (wanted && !loadedIt) {
            devCopyLoaded.call();
        } else if (!wanted && loadedIt) {
            loadedIt = false;
            unload.call();
        }
    }
    // The call goes out at once; its reply never comes to this script.
    Component.onDestruction: {
        if (loadedIt) {
            unload.call();
        }
    }
}

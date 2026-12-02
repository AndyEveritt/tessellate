// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// One stack's tab bar (PLAN.md, "Window stacks": Tab bar, Tab-bar window,
// Tab-bar accessibility). TabBars.qml makes one per stack and passes on
// what the controller shows through src/ui (TabBarView): show(view) and
// hide(). Each member gets a tab with its icon and title (elided; tabs
// share the width evenly, down to a minimum, then the strip scrolls to keep
// the selected tab in view), the selected one underlined in the accent
// colour, and a close button while hovered. A click selects a tab, a middle
// click closes it, the wheel cycles the tabs and dragging a tab along the
// bar reorders it: each asks the controller (`handlers`, TabBarHandlers).
// The window is made as spikes S4 and S7 found works (KWIN-NOTES.md 38-42,
// 46, 64, 65, 74), as FocusFrame.qml's is:
//   - frameless and placed exactly (BypassWindowManagerHint), never
//     activated, not in Alt+Tab, Overview or the task manager;
//   - in the normal layer (the outline marker) and kept by
//     workspace.constrain directly above the member shown, so a window
//     raised over the stack covers the bar too; the constraint moves when
//     the tab shown changes, and the bar is moved down onto the member
//     when KWin adds it on top;
//   - on its stack's desktop only; KWin makes a new internal window, on all
//     desktops and with no constraints, each time it is shown, so both are
//     applied again whenever KWin adds it;
//   - recreated when the largest output scale changes;
//   - a page tab list on the accessibility bus, each tab a page tab named
//     after its window, the one shown selected.

import QtQuick
import QtQuick.Window
import org.kde.kirigami as Kirigami
import org.kde.plasma.components as PlasmaComponents3
import org.kde.kwin as KWin

QtObject {
    id: tabBar

    /** The stack's node id: the window's caption tells the bars apart. */
    required property string stackId
    /** Where the user's input goes (src/ui TabBarHandlers); null: nowhere yet. */
    property var handlers: null
    readonly property string title: "Tessellate tab bar " + stackId

    /** The tabs ({window, title}, in order) and the index of the selected one, as last shown. */
    property var tabs: []
    property int active: -1
    /** Whether show() was called last. */
    property bool shown: false
    /** The internal window: a Window, replaced after an output scale change. */
    property var window: null

    // KWin's Window for `window` while KWin has it, the desktops it goes on,
    // the member it is kept above as last shown, and the one it is
    // constrained above now.
    property var kwinWindow: null
    property var desktops: []
    property var above: null
    property var constrained: null

    function toArray(list) {
        const out = [];
        for (let i = 0; list && i < list.length; i++) {
            out.push(list[i]);
        }
        return out;
    }

    /** The scale internal windows render at: the largest output scale (KWIN-NOTES.md 46). */
    function renderScale() {
        return Math.max(1, ...toArray(KWin.Workspace.screens).map(s => s.devicePixelRatio));
    }

    /** Shows the bar as `view` (src/ui TabBarView) says; call it again on any change. */
    function show(view) {
        if (!window || window.renderScale !== renderScale()) {
            recreate();
        }
        desktops = toArray(view.desktops);
        above = view.above;
        tabs = toArray(view.tabs);
        active = view.active;
        // QWindow geometry is whole logical pixels.
        const r = view.rect;
        const x = Math.round(r.x);
        const y = Math.round(r.y);
        window.x = x;
        window.y = y;
        window.width = Math.max(1, Math.round(r.x + r.width) - x);
        window.height = Math.max(1, Math.round(r.y + r.height) - y);
        shown = true;
        window.visible = true;
        apply();
    }

    /** Hides the bar; KWin removes its window at once (KWIN-NOTES.md 74). */
    function hide() {
        shown = false;
        if (window) {
            window.visible = false;
        }
    }

    /** Asks the controller: handlers[name](...args), if it is listening. */
    function request(name, ...args) {
        if (handlers) {
            handlers[name](...args);
        }
    }

    function recreate() {
        const old = window;
        if (old) {
            old.visible = false;
            old.destroy();
        }
        kwinWindow = null;
        constrained = null;
        window = windowComponent.createObject(null, { renderScale: renderScale() });
    }

    /** Puts KWin's window on `desktops` and above `above`, once KWin has it. */
    function apply() {
        const w = kwinWindow;
        if (!w) {
            return;
        }
        const ids = list => list.map(d => d.id).join();
        if (ids(toArray(w.desktops)) !== ids(desktops)) {
            w.desktops = desktops;
        }
        if (constrained !== above) {
            if (constrained) {
                KWin.Workspace.unconstrain(constrained, w);
            }
            if (above) {
                KWin.Workspace.constrain(above, w);
                settle(w);
            }
            constrained = above;
        }
    }

    /**
     * Moves KWin's window `w` down to just over `above`. A window KWin adds
     * goes on top of its layer and the constraint never lowers it, and
     * scripts can't lower a window, so the windows stacked between the two
     * (those above the member, which belong above the bar) are raised, in
     * their order, over it (KWIN-NOTES.md 112). Minimised ones don't show
     * and are left alone (108).
     */
    function settle(w) {
        const order = toArray(KWin.Workspace.stackingOrder);
        const from = order.indexOf(above);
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

    readonly property Connections workspaceSignals: Connections {
        target: KWin.Workspace

        function onWindowAdded(w) {
            if (tabBar.window && tabBar.window.visible && !tabBar.kwinWindow && w.caption === tabBar.title && !w.deleted) {
                tabBar.kwinWindow = w;
                tabBar.apply();
            }
        }

        function onWindowRemoved(w) {
            if (w === tabBar.kwinWindow) {
                tabBar.kwinWindow = null;
                tabBar.constrained = null;
            }
            if (w === tabBar.constrained) {
                tabBar.constrained = null;
            }
            if (w === tabBar.above) {
                tabBar.above = null;
            }
        }
    }

    readonly property Component windowComponent: Component {
        Window {
            id: surface

            /** The scale it renders at, fixed when it is created. */
            required property real renderScale
            // KWin's outline marker: the normal layer, not the overlay one (KWIN-NOTES.md 40).
            property bool __kwin_outline: true

            title: tabBar.title
            flags: Qt.FramelessWindowHint | Qt.BypassWindowManagerHint
            color: "transparent"
            width: 1
            height: 1
            visible: false

            TabStrip {
                anchors.fill: parent
                owner: tabBar
            }
        }
    }

    // Windows made with createObject(null) outlive the script (KWIN-NOTES.md 63).
    Component.onDestruction: if (window) window.destroy()
}

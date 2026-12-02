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
// A tab dragged out of the bar is carried by a ghost (TabGhost.qml) while
// the bar keeps the pointer (KWIN-NOTES.md 115) and tells the controller
// where it is, which drops it where window drags drop (drag.ts); released
// back over the bar it cancels and reorders, and Escape cancels it (a
// global shortcut only while the drag lasts, KWIN-NOTES.md 117).
// The window is made as spikes S4 and S7 found works (KWIN-NOTES.md 38-42,
// 46, 64, 65, 74), as FocusFrame.qml's is:
//   - frameless and placed exactly (BypassWindowManagerHint), never
//     activated, not in Alt+Tab, Overview or the task manager;
//   - in the normal layer (the outline marker) and kept by
//     workspace.constrain directly above the member shown, so a window
//     raised over the stack covers the bar too; the constraint moves when
//     the tab shown changes, and the bar is moved down onto the member
//     when KWin adds it on top (Stacking.qml);
//   - "keep above" while its member is the active window, which KWin's Dim
//     Inactive effect never dims, so the active stack's bar isn't dimmed and
//     an inactive one's is, with its window; the outline marker keeps it in
//     the normal layer all the same (130);
//   - on its stack's desktop only; KWin makes a new internal window, on all
//     desktops and with no constraints, each time it is shown, so both are
//     applied again whenever KWin adds it;
//   - recreated when the largest output scale changes;
//   - a page tab list on the accessibility bus, each tab a page tab named
//     after its window, the one shown selected; the window's caption is
//     "Tabs" once KWin has it, and a caption unique to the bar until then,
//     which is how the bar finds its KWin window (118).

import QtQuick
import QtQml.Models
import QtQuick.Window
import org.kde.kirigami as Kirigami
import org.kde.plasma.components as PlasmaComponents3
import org.kde.kwin as KWin

QtObject {
    id: tabBar

    /** The stack's node id: the window's caption tells the bars apart until KWin has it. */
    required property string stackId
    /** Where the user's input goes (src/ui TabBarHandlers); null: nowhere yet. */
    property var handlers: null
    /** The caption KWin's window is told apart by, and the one it has once found: what a screen reader reads. */
    readonly property string token: "Tessellate tab bar " + stackId
    readonly property string readable: i18nd("tessellate", "Tabs")
    property string caption: token

    /**
     * The members (KWin windows, in tab order), their titles, and the index
     * of the selected one, as last shown. The window list is replaced only
     * when it changes, so the tabs (and a drag on one) outlive a new title.
     */
    property var windows: []
    property var titles: []
    property int active: -1

    /** The member whose tab is dragged out of the bar, till it is released or Escape is pressed; else null. */
    property var dragged: null
    /** Escape ended the drag: the rest of that press does nothing. */
    property bool cancelled: false
    /** The ghost carried under the pointer (TabGhost.qml) while the tab is away from the bar. */
    property var ghost: null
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

    readonly property Stacking stacking: Stacking {}

    /** Shows the bar as `view` (src/ui TabBarView) says; call it again on any change. */
    function show(view) {
        if (!window || window.renderScale !== stacking.renderScale()) {
            recreate();
        }
        desktops = stacking.toArray(view.desktops);
        above = view.above;
        const tabs = stacking.toArray(view.tabs);
        const members = tabs.map(t => t.window);
        if (members.length !== windows.length || members.some((w, i) => w !== windows[i])) {
            windows = members;
        }
        titles = tabs.map(t => t.title);
        active = view.active;
        // QWindow geometry is whole logical pixels, set in one call so KWin never shows it in between (KWIN-NOTES.md 144).
        const r = view.rect;
        const x = Math.round(r.x);
        const y = Math.round(r.y);
        window.setGeometry(x, y, Math.max(1, Math.round(r.x + r.width) - x), Math.max(1, Math.round(r.y + r.height) - y));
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

    /**
     * The tab of `member` is out of the bar (beyond TabStrip's threshold
     * once), the pointer at (x, y), global logical px: away from the bar,
     * the ghost follows it (grab: the tab's width and height, and where in
     * it the press was); back over the bar, it is hidden. Called on each
     * motion.
     */
    function dragOut(member, title, x, y, away, grab) {
        if (cancelled) {
            return;
        }
        dragged = member;
        if (away) {
            if (!ghost) {
                ghost = ghostComponent.createObject(null, { member: member, label: title });
            }
            // At most ten grid units wide, held near its leading end, so its icon and title stay by the pointer.
            const width = Math.min(grab.width, Kirigami.Units.gridUnit * 10);
            const rtl = Qt.application.layoutDirection === Qt.RightToLeft;
            const held = Math.min(rtl ? grab.width - grab.x : grab.x, Kirigami.Units.gridUnit * 2);
            ghost.width = Math.round(width);
            ghost.height = Math.round(grab.height);
            ghost.x = Math.round(rtl ? x - width + held : x - held);
            ghost.y = Math.round(y - grab.y);
            ghost.visible = true;
        } else if (ghost) {
            ghost.visible = false;
        }
        request("dragOut", member, x, y, !away);
    }

    /** The button is released at (x, y): away from the bar the tab drops there, over it the drag cancels. */
    function dragEnd(x, y, away) {
        const member = dragged;
        endDrag();
        if (member) {
            request("dragEnd", member, x, y, away);
        }
    }

    /** Escape, or the tab went away mid-drag: the drag cancels. */
    function cancelDrag() {
        const member = dragged;
        if (!member) {
            return;
        }
        endDrag();
        cancelled = true;
        request("dragEnd", member, 0, 0, false);
    }

    function endDrag() {
        dragged = null;
        if (ghost) {
            ghost.visible = false;
            ghost.destroy();
            ghost = null;
        }
    }

    function recreate() {
        const old = window;
        if (old) {
            old.visible = false;
            old.destroy();
        }
        kwinWindow = null;
        caption = token;
        constrained = null;
        window = windowComponent.createObject(null, { renderScale: stacking.renderScale() });
    }

    /** Puts KWin's window on `desktops` and above `above`, once KWin has it. */
    function apply() {
        const w = kwinWindow;
        if (!w) {
            return;
        }
        const ids = list => list.map(d => d.id).join();
        if (ids(stacking.toArray(w.desktops)) !== ids(desktops)) {
            w.desktops = desktops;
        }
        if (constrained !== above) {
            if (constrained) {
                KWin.Workspace.unconstrain(constrained, w);
            }
            if (above) {
                KWin.Workspace.constrain(above, w);
                stacking.settle(w, [above]);
            }
            constrained = above;
        }
        const active = !!above && above === KWin.Workspace.activeWindow;
        if (w.keepAbove !== active) {
            w.keepAbove = active;
            // Dim Inactive decides as it paints: a new frame repaints the bar in its new state.
            window.update();
        }
    }

    readonly property Connections workspaceSignals: Connections {
        target: KWin.Workspace

        function onWindowAdded(w) {
            if (tabBar.window && tabBar.window.visible && !tabBar.kwinWindow && w.caption === tabBar.token && !w.deleted) {
                tabBar.kwinWindow = w;
                tabBar.caption = tabBar.readable;
                tabBar.apply();
            }
        }

        function onWindowActivated() {
            tabBar.apply();
        }

        function onWindowRemoved(w) {
            if (w === tabBar.kwinWindow) {
                tabBar.kwinWindow = null;
                tabBar.caption = tabBar.token;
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

            title: tabBar.caption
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

    readonly property Component ghostComponent: Component {
        TabGhost {}
    }

    // Escape cancels a tab dragged out: a global shortcut, so it would take
    // every Escape press from every application, made only while the drag
    // lasts (KWIN-NOTES.md 86, 117). Cancelled on the next tick, not inside
    // the handler that the cancel destroys.
    readonly property Instantiator escapeKey: Instantiator {
        active: tabBar.dragged !== null

        delegate: KWin.ShortcutHandler {
            // A session shortcut (the prefix): KGlobalAccel unregisters it when the drag ends, rather than keep it inactive (KWIN-NOTES.md 117).
            name: "_k_session:Tessellate Cancel Tab Drag"
            text: i18nd("tessellate", "Cancel Dragging a Tab")
            sequence: "Escape"
            onActivated: Qt.callLater(tabBar.cancelDrag)
        }
    }

    // Windows made with createObject(null) outlive the script (KWIN-NOTES.md 63).
    Component.onDestruction: {
        endDrag();
        if (window) {
            window.destroy();
        }
    }
}

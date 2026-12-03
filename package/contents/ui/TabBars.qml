// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Every stack's tab bar (TabBar.qml), by the stack's node id: the TabBars
// the controller drives through src/ui. show() makes a stack's bar the
// first time; remove() destroys it once its stack is gone.

import QtQuick

QtObject {
    id: tabBars

    /** Where the bars send the user's input (src/ui TabBarHandlers). */
    property var handlers: null
    /** The bars there are, by stack id. */
    property var bars: ({})

    function bind(h) {
        handlers = h;
    }

    function show(id, view) {
        let bar = bars[id];
        if (!bar) {
            bar = barComponent.createObject(tabBars, { stackId: id });
            bars[id] = bar;
        }
        bar.show(view);
    }

    function hide(id) {
        if (bars[id]) {
            bars[id].hide();
        }
    }

    function remove(id) {
        const bar = bars[id];
        if (bar) {
            delete bars[id];
            bar.hide();
            bar.destroy();
        }
    }

    /** Escape (CancelKey.qml, through the controller): the bar with a tab dragged out ends that drag, cancelled. */
    function cancelDrag() {
        for (const id in bars) {
            bars[id].cancelDrag();
        }
    }

    readonly property Component barComponent: Component {
        TabBar {
            handlers: tabBars.handlers
        }
    }

    Component.onDestruction: {
        for (const id in bars) {
            bars[id].destroy();
        }
    }
}

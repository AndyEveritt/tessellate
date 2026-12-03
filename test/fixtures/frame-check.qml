// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// A KWin script with one of Tessellate's frames (package/contents/ui
// FocusFrame.qml, the selection look) and nothing else that draws, for
// frame-buffer.itest.ts. "Frame Check Show" shows it round the next of
// `rects`. "Frame Check Pair" does too, and shows it round the one after
// that as soon as Qt has drawn the frame that follows the change of size
// (the one it draws on its own, KWIN-NOTES.md 180), before KWin composites
// again: as when the selection changes size twice in quick succession.

import QtQuick
import org.kde.kwin as KWin
import "../../package/contents/ui"

Item {
    id: root

    /** Where it goes, in turn (global logical px). */
    readonly property var rects: [
        { x: 200, y: 150, width: 400, height: 300 },
        { x: 200, y: 150, width: 800, height: 600 },
        { x: 200, y: 150, width: 800, height: 300 },
        { x: 200, y: 150, width: 400, height: 300 },
        { x: 200, y: 150, width: 400, height: 500 },
    ]
    property int next: 0
    /** Frames Qt is still to draw before the second of a pair is shown; 0: none pending. */
    property int frames: 0

    function showNext() {
        const r = rects[next % rects.length];
        next += 1;
        frame.show(r, [], []);
        console.info(`Frame check: shown ${r.x},${r.y} ${r.width}x${r.height}`);
    }

    FocusFrame {
        id: frame
        selection: true
    }

    Connections {
        target: frame.window

        function onAfterFrameEnd() {
            if (root.frames > 0) {
                root.frames -= 1;
                if (root.frames === 0) {
                    Qt.callLater(root.showNext);
                }
            }
        }
    }

    KWin.ShortcutHandler {
        name: "Frame Check Show"
        text: "Frame check: show the next rectangle"
        sequence: ""
        onActivated: root.showNext()
    }

    KWin.ShortcutHandler {
        name: "Frame Check Pair"
        text: "Frame check: show the next two rectangles in quick succession"
        sequence: ""
        onActivated: {
            // The change of size draws a frame at once (KWin's expose) and Qt another one after it.
            root.frames = 2;
            root.showNext();
        }
    }
}

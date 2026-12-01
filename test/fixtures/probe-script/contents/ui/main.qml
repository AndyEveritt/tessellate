// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Test probe. Reports KWin's state as one line on stderr:
//   TESSELLATE_PROBE {"seq":..,"reason":..,"screens":..,"windows":..,"tiles":..}
// after any change (debounced) and when the "TessellateProbe Dump" shortcut
// is invoked. Also exposes a few raw tile-API actions for Phase 0 spike S1.
// Schema: test/harness/probe.ts (ProbeState). Keep the two in sync.

import QtQuick
import org.kde.kwin as KWin

Item {
    id: root

    property int seq: 0

    // Tile::LayoutDirection values (src/tiles/tile.h): Floating 0, Horizontal 1, Vertical 2.
    readonly property int dirFloating: 0
    readonly property int dirHorizontal: 1
    readonly property int dirVertical: 2

    function rect(r) {
        return r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null;
    }

    function dirName(d) {
        return d === dirHorizontal ? "h" : d === dirVertical ? "v" : "f";
    }

    function toArray(list) {
        const out = [];
        if (!list) {
            return out;
        }
        for (let i = 0; i < list.length; i++) {
            out.push(list[i]);
        }
        return out;
    }

    function rootTileFor(screen) {
        const ws = KWin.Workspace;
        if (typeof ws.rootTile === "function") {
            return ws.rootTile(screen, ws.currentDesktop);
        }
        const manager = ws.tilingForScreen(screen);
        return manager ? manager.rootTile : null;
    }

    function tileToJson(tile) {
        if (!tile) {
            return null;
        }
        return {
            dir: dirName(tile.layoutDirection),
            rel: rect(tile.relativeGeometry),
            abs: rect(tile.absoluteGeometry),
            padding: tile.padding,
            windows: toArray(tile.windows).map(w => String(w.internalId)),
            children: toArray(tile.tiles).map(t => tileToJson(t)),
        };
    }

    function windowToJson(w) {
        return {
            id: String(w.internalId),
            caption: w.caption,
            resourceClass: w.resourceClass,
            normal: w.normalWindow,
            dialog: w.dialog,
            transient: w.transient,
            managed: w.managed,
            minimized: w.minimized,
            fullScreen: w.fullScreen,
            output: w.output ? w.output.name : null,
            desktops: toArray(w.desktops).map(d => d.id),
            frame: rect(w.frameGeometry),
            tiled: !!w.tile,
        };
    }

    function snapshot(reason) {
        const ws = KWin.Workspace;
        const screens = toArray(ws.screens);
        const tiles = {};
        for (const s of screens) {
            tiles[s.name] = tileToJson(rootTileFor(s));
        }
        return {
            seq: root.seq,
            reason: reason,
            screens: screens.map(s => ({ name: s.name, geometry: rect(s.geometry), scale: s.devicePixelRatio })),
            activeScreen: ws.activeScreen ? ws.activeScreen.name : null,
            currentDesktop: ws.currentDesktop ? ws.currentDesktop.id : null,
            desktops: toArray(ws.desktops).map(d => ({ id: d.id, name: d.name })),
            activeWindow: ws.activeWindow ? String(ws.activeWindow.internalId) : null,
            cursor: { x: ws.cursorPos.x, y: ws.cursorPos.y },
            windows: toArray(ws.windows).filter(w => !w.deleted).map(w => windowToJson(w)),
            tiles: tiles,
        };
    }

    function report(reason) {
        root.seq += 1;
        console.log("TESSELLATE_PROBE " + JSON.stringify(snapshot(reason)));
    }

    function schedule(reason) {
        debounce.reason = reason;
        debounce.restart();
    }

    function watch(w) {
        w.frameGeometryChanged.connect(() => schedule("geometry"));
        w.tileChanged.connect(() => schedule("tile"));
        w.outputChanged.connect(() => schedule("output"));
        w.desktopsChanged.connect(() => schedule("desktops"));
        w.minimizedChanged.connect(() => schedule("minimized"));
        w.captionChanged.connect(() => schedule("caption"));
    }

    // ---- Raw tile-API actions for spikes ---------------------------------

    function activeRoot() {
        return rootTileFor(KWin.Workspace.activeScreen);
    }

    function splitRoot(direction) {
        const r = activeRoot();
        if (r && r.tiles.length === 0) {
            r.split(direction);
        }
        // Tile changes fire no window or workspace signal; report them here.
        schedule("tiles");
    }

    function firstLeaf(tile) {
        if (!tile || tile.tiles.length === 0) {
            return tile;
        }
        return firstLeaf(tile.tiles[0]);
    }

    function manageActiveInFirstLeaf() {
        const w = KWin.Workspace.activeWindow;
        const leaf = firstLeaf(activeRoot());
        if (w && leaf) {
            leaf.manage(w);
        }
        schedule("tiles");
    }

    function resetRoot() {
        const r = activeRoot();
        // Remove a snapshot of the children, never loop on r.tiles: if
        // remove() did not shrink the list, a while loop would hang KWin.
        for (const t of toArray(r ? r.tiles : null).reverse()) {
            t.remove();
        }
        schedule("tiles");
    }

    // ---- Wiring ------------------------------------------------------------

    Timer {
        id: debounce
        property string reason: ""
        interval: 30
        repeat: false
        onTriggered: root.report(reason)
    }

    Connections {
        target: KWin.Workspace
        function onWindowAdded(window) { root.watch(window); root.schedule("windowAdded"); }
        function onWindowRemoved(window) { root.schedule("windowRemoved"); }
        function onWindowActivated(window) { root.schedule("windowActivated"); }
        function onCurrentDesktopChanged() { root.schedule("currentDesktopChanged"); }
        function onDesktopsChanged() { root.schedule("desktopsChanged"); }
        function onScreensChanged() { root.schedule("screensChanged"); }
    }

    KWin.ShortcutHandler {
        name: "TessellateProbe Dump"
        text: "Tessellate probe: report state"
        sequence: ""
        onActivated: root.report("request")
    }

    KWin.ShortcutHandler {
        name: "TessellateProbe Split Root Horizontal"
        text: "Tessellate probe: split root tile side by side"
        sequence: ""
        onActivated: root.splitRoot(root.dirHorizontal)
    }

    KWin.ShortcutHandler {
        name: "TessellateProbe Split Root Vertical"
        text: "Tessellate probe: split root tile top and bottom"
        sequence: ""
        onActivated: root.splitRoot(root.dirVertical)
    }

    KWin.ShortcutHandler {
        name: "TessellateProbe Manage Active In First Leaf"
        text: "Tessellate probe: put the active window in the first leaf tile"
        sequence: ""
        onActivated: root.manageActiveInFirstLeaf()
    }

    KWin.ShortcutHandler {
        name: "TessellateProbe Reset Root"
        text: "Tessellate probe: remove all child tiles"
        sequence: ""
        onActivated: root.resetRoot()
    }

    // Bound to a real key combination, so tests can check that emulated key
    // presses (with modifiers) reach KWin's global shortcuts.
    KWin.ShortcutHandler {
        name: "TessellateProbe Key Check"
        text: "Tessellate probe: report that the key check combination was pressed"
        sequence: "Meta+Ctrl+Alt+K"
        onActivated: root.report("keyCheck")
    }

    Component.onCompleted: {
        for (const w of toArray(KWin.Workspace.windows)) {
            watch(w);
        }
        report("start");
    }
}

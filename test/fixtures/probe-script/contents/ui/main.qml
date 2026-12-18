// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Test probe. Reports KWin's state as one line on stderr:
//   TESSELLATE_PROBE {"seq":..,"reason":..,"screens":..,"windows":..,"tiles":..}
// after any change (debounced) and when the "TessellateProbe Dump" shortcut
// is invoked. Also runs parameterised tile-API commands (see "Commands").
// Schema: test/harness/probe.ts (ProbeState). Keep the two in sync.

import QtCore
import QtQuick
import QtQuick.Window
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

    function dirValue(d) {
        return d === "h" ? dirHorizontal : d === "v" ? dirVertical : dirFloating;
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

    function tileToJson(tile) {
        if (!tile) {
            return null;
        }
        hookTile(tile);
        return {
            dir: dirName(tile.layoutDirection),
            rel: rect(tile.relativeGeometry),
            abs: rect(tile.absoluteGeometry),
            padding: tile.padding,
            min: { width: tile.minimumSize.width, height: tile.minimumSize.height },
            windows: toArray(tile.windows).map(w => String(w.internalId)),
            children: toArray(tile.tiles).map(t => tileToJson(t)),
        };
    }

    // Child-index path from the root tile; null if not in a tile.
    function pathOf(t) {
        if (!t) {
            return null;
        }
        const path = [];
        for (; t.parent; t = t.parent) {
            path.unshift(t.positionInLayout);
        }
        return path;
    }

    // The relative geometry of the quick tile (an edge or corner snap) t is, or null: a tile under no custom-tile root.
    function quickTileOf(t) {
        if (!t) {
            return null;
        }
        let r = t;
        while (r.parent) {
            r = r.parent;
        }
        const ws = KWin.Workspace;
        const custom = toArray(ws.screens).some(s => toArray(ws.desktops).some(d => ws.rootTile(s, d) === r));
        return custom ? null : rect(t.relativeGeometry);
    }

    function windowToJson(w) {
        return Object.assign({
            id: String(w.internalId),
            caption: w.caption,
            resourceClass: w.resourceClass,
            normal: w.normalWindow,
            dialog: w.dialog,
            transient: w.transient,
            managed: w.managed,
            minimized: w.minimized,
            fullScreen: w.fullScreen,
            maximizeMode: w.maximizeMode,
            output: w.output ? w.output.name : null,
            desktops: toArray(w.desktops).map(d => d.id),
            activities: toArray(w.activities),
            frame: rect(w.frameGeometry),
            buffer: rect(w.bufferGeometry),
            client: rect(w.clientGeometry),
            noBorder: w.noBorder,
            tiled: !!w.tile,
            tile: pathOf(w.tile),
            quickTile: quickTileOf(w.tile),
            keepAbove: w.keepAbove,
            layer: w.layer,
        }, hidingFields(w));
    }

    function screenToJson(s) {
        return { name: s.name, geometry: rect(s.geometry), scale: s.devicePixelRatio };
    }

    function snapshot(reason) {
        const ws = KWin.Workspace;
        const screens = toArray(ws.screens);
        const tiles = {};
        for (const s of screens) {
            tiles[s.name] = tileToJson(ws.rootTile(s, ws.currentDesktop));
        }
        const state = {
            seq: root.seq,
            reason: reason,
            screens: screens.map(screenToJson),
            activeScreen: ws.activeScreen ? ws.activeScreen.name : null,
            currentDesktop: ws.currentDesktop ? ws.currentDesktop.id : null,
            desktops: toArray(ws.desktops).map(d => ({ id: d.id, name: d.name })),
            desktopGrid: { columns: ws.desktopGridSize.width, rows: ws.desktopGridSize.height },
            currentActivity: ws.currentActivity,
            activities: toArray(ws.activities),
            activeWindow: ws.activeWindow ? String(ws.activeWindow.internalId) : null,
            cursor: { x: ws.cursorPos.x, y: ws.cursorPos.y },
            windows: toArray(ws.windows).filter(w => !w.deleted).map(w => windowToJson(w)),
            stackingOrder: toArray(ws.stackingOrder).filter(w => !w.deleted).map(w => String(w.internalId)),
            tiles: tiles,
            events: root.events,
            moves: root.moves,
            hiding: root.hidingLog,
            frames: root.frameLog,
            outline: outlineRect(),
            overlays: overlaysToJson(),
            overlayInput: root.overlayInput,
        };
        if (root.result) {
            state.result = root.result;
        }
        return state;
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
        w.frameGeometryChanged.connect(() => { count("window.frameGeometryChanged"); logFrame("geometry", w); schedule("geometry"); });
        w.tileChanged.connect(() => { count("window.tileChanged"); schedule("tile"); });
        w.outputChanged.connect(() => schedule("output"));
        w.desktopsChanged.connect(() => schedule("desktops"));
        w.activitiesChanged.connect(() => schedule("activities"));
        w.minimizedChanged.connect(() => schedule("minimized"));
        w.maximizedChanged.connect(() => schedule("maximized"));
        w.fullScreenChanged.connect(() => schedule("fullScreen"));
        w.keepAboveChanged.connect(() => schedule("keepAbove"));
        w.captionChanged.connect(() => schedule("caption"));
        w.clientGeometryChanged.connect(() => schedule("client"));
        w.decorationPolicyChanged.connect(() => schedule("decoration"));
        w.stackingOrderChanged.connect(() => schedule("stacking"));
        w.interactiveMoveResizeStarted.connect(() => onMove("start", w));
        w.interactiveMoveResizeStepped.connect(() => onMove("step", w));
        w.interactiveMoveResizeFinished.connect(() => onMove("finish", w));
        w.frameGeometryAboutToChange.connect(() => { root.aboutToChange[w.internalId] = (root.aboutToChange[w.internalId] || 0) + 1; });
        w.requestedTileChanged.connect(() => onRequestedTile(w));
        watchHiding(w);
    }

    // ---- Signal counters ---------------------------------------------------
    // Counts of tile and window signals since the last "clearEvents", keyed
    // "sync:<signal>" when emitted while a probe command runs, else
    // "async:<signal>". Spike S1 uses them to see which echoes a write causes.
    // Tiles are hooked when first reported or addressed, and new children as
    // soon as they are added.

    property var events: ({})
    property bool running: false
    property var hooked: new Set()

    function count(name) {
        const key = (running ? "sync:" : "async:") + name;
        events[key] = (events[key] || 0) + 1;
    }

    function hookTile(t) {
        if (!t || hooked.has(t)) {
            return;
        }
        hooked.add(t);
        const on = (signal, after) => {
            if (t[signal]) {
                t[signal].connect(() => { count("tile." + signal); if (after) after(); schedule("tiles"); });
            }
        };
        on("relativeGeometryChanged");
        on("windowsChanged");
        on("layoutDirectionChanged");
        on("layoutModified");
        on("childTilesChanged", () => toArray(t.tiles).forEach(hookTile));
        toArray(t.tiles).forEach(hookTile);
    }

    // ---- Commands ----------------------------------------------------------
    // A shortcut can't carry parameters, and a script can't receive D-Bus
    // calls, so a driver writes {"id", "action", "args"} as JSON to the INI
    // file <XDG_RUNTIME_DIR>/tessellate-probe-command.ini (key "command",
    // one quoted value) and invokes "TessellateProbe Run". The probe runs it
    // and at once reports a state with reason "result" and result
    // {id, ok, value | error}; it also writes that result, as JSON, to
    // tessellate-probe-result.ini (key "result") for drivers that can't read
    // KWin's output (test/hw-check). Settings (QSettings) reads and writes
    // files in any KWin, unlike XMLHttpRequest, which needs
    // QML_XHR_ALLOW_FILE_READ. QSettings re-reads a file only if its size or
    // millisecond mtime changed, so a driver never writes the same size
    // twice in a row. Drivers: test/harness/probe.ts, test/hw-check/probe.py.
    // Tiles are addressed by {output?, desktop?, at: child-index path from
    // the root}; output and desktop default to the active screen and current
    // desktop.

    readonly property string runtimeDir: StandardPaths.writableLocation(StandardPaths.RuntimeLocation)
    property var result: null

    Settings { id: commandFile; location: root.runtimeDir + "/tessellate-probe-command.ini" }
    Settings { id: resultFile; location: root.runtimeDir + "/tessellate-probe-result.ini" }

    function rootOf(a) {
        const ws = KWin.Workspace;
        const output = a.output ? toArray(ws.screens).find(s => s.name === a.output) : ws.activeScreen;
        const desktop = a.desktop ? toArray(ws.desktops).find(d => d.id === a.desktop) : ws.currentDesktop;
        const r = output && desktop ? ws.rootTile(output, desktop) : null;
        if (!r) {
            throw new Error("no root tile for " + JSON.stringify(a));
        }
        hookTile(r);
        return r;
    }

    function tileAt(a) {
        let t = rootOf(a);
        for (const i of a.at || []) {
            t = t.tiles[i];
            if (!t) {
                throw new Error("no tile at " + JSON.stringify(a.at));
            }
        }
        return t;
    }

    // By caption, or by internal id ("{uuid}") for windows whose caption changes.
    function windowByCaption(caption) {
        const w = toArray(KWin.Workspace.windows).find(x => (x.caption === caption || String(x.internalId) === caption) && !x.deleted);
        if (!w) {
            throw new Error("no window " + caption);
        }
        return w;
    }

    function desktopById(id) {
        const d = toArray(KWin.Workspace.desktops).find(x => x.id === id);
        if (!d) {
            throw new Error("no desktop " + id);
        }
        return d;
    }

    readonly property var edges: ({ left: Qt.LeftEdge, top: Qt.TopEdge, right: Qt.RightEdge, bottom: Qt.BottomEdge })

    readonly property var actions: ({
        tree: a => tileToJson(rootOf(a)),
        split: a => toArray(tileAt(a).split(dirValue(a.dir))).map(pathOf),
        remove: a => tileAt(a).remove(),
        // Removes a snapshot of the children: looping on tiles.length would
        // hang KWin if remove() ever failed to shrink the list.
        reset: a => toArray(rootOf(a).tiles).reverse().forEach(t => t.remove()),
        setGeometry: a => { tileAt(a).relativeGeometry = Qt.rect(a.rel.x, a.rel.y, a.rel.width, a.rel.height); },
        resizeByPixels: a => tileAt(a).resizeByPixels(a.delta, edges[a.edge]),
        setDirection: a => { tileAt(a).layoutDirection = dirValue(a.dir); },
        setPadding: a => { tileAt(a).padding = a.padding; },
        setMinimumSize: a => { tileAt(a).minimumSize = Qt.size(a.width, a.height); },
        manage: a => tileAt(a).manage(windowByCaption(a.caption)),
        unmanage: a => tileAt(a).unmanage(windowByCaption(a.caption)),
        // Unmanages every window of the tile as the driver's loops do: forEach over `windows`, or over a copy of it
        // (`copy`). Returns the captions the loop visited (KWIN-NOTES.md 153).
        unmanageEach: a => {
            const t = tileAt(a);
            const seen = [];
            (a.copy ? t.windows.slice() : t.windows).forEach(w => { seen.push(w.caption); t.unmanage(w); });
            return seen;
        },
        activate: a => { KWin.Workspace.activeWindow = windowByCaption(a.caption); },
        raise: a => KWin.Workspace.raiseWindow(windowByCaption(a.caption)),
        // Window to Screen, as Plasma's own action or a drag would put it there.
        sendToScreen: a => {
            const screen = toArray(KWin.Workspace.screens).find(s => s.name === a.screen);
            if (!screen) {
                throw new Error("no screen " + a.screen);
            }
            KWin.Workspace.sendClientToScreen(windowByCaption(a.caption), screen);
        },
        // Returns the new desktop's id; position defaults to the end.
        createDesktop: a => {
            const ids = () => toArray(KWin.Workspace.desktops).map(d => d.id);
            const before = ids();
            KWin.Workspace.createDesktop(a.position === undefined ? before.length : a.position, a.name);
            return ids().find(id => before.indexOf(id) < 0) || null;
        },
        removeDesktop: a => KWin.Workspace.removeDesktop(desktopById(a.desktop)),
        // Plasma's desktop grid rows, as the Virtual Desktops page sets them (KWIN-NOTES.md 210).
        setDesktopRows: a => { KWin.Workspace.desktopGridHeight = a.rows; },
        setDesktop: a => { KWin.Workspace.currentDesktop = desktopById(a.desktop); },
        // With per-output desktops, one screen's current desktop only.
        setDesktopForScreen: a => { KWin.Workspace.setCurrentDesktopForScreen(desktopById(a.desktop), toArray(KWin.Workspace.screens).find(s => s.name === a.screen)); },
        // Puts a window (an overlay too) on these desktops only; [] = all desktops.
        setWindowDesktops: a => { windowByCaption(a.caption).desktops = a.desktops.map(desktopById); },
        setActivity: a => { KWin.Workspace.currentActivity = a.activity; },
        clearEvents: () => { root.events = {}; root.moves = []; root.hidingLog = []; },
        // Logs every frame a window whose caption starts with `prefix` gets ("" stops), from now on.
        watchFrames: a => { root.frameWatch = a.prefix; root.frameLog = []; },
        hideOutline: () => KWin.Workspace.hideOutline(),
        setMoveHooks: a => { root.moveHooks = a; root.reflowDone = 0; root.hookDone = {}; },
        // Gives the window this size, placed so the pointer is at the same fraction of the frame as now ("fraction",
        // as KWin places a moved window), at the same offset from the frame's top-left, kept 20 px inside ("pixels"),
        // or at {fx, fy} of the new frame. Returns the frame written.
        resizeMoved: a => {
            const w = windowByCaption(a.caption);
            const f = w.frameGeometry;
            const c = KWin.Workspace.cursorPos;
            const keep = a.keep || "fraction";
            const at = keep === "fraction" ? { x: (c.x - f.x) / f.width * a.width, y: (c.y - f.y) / f.height * a.height }
                : keep === "pixels" ? { x: Math.min(c.x - f.x, a.width - 20), y: Math.min(c.y - f.y, a.height - 20) }
                : { x: keep.fx * a.width, y: keep.fy * a.height };
            const r = Qt.rect(Math.round(c.x - at.x), Math.round(c.y - at.y), a.width, a.height);
            w.frameGeometry = r;
            return rect(r);
        },
        // A session shortcut on Escape while active (as Tessellate's tab drag-out has one); each press logs an "escape" move entry.
        setEscapeShortcut: a => {
            if (root.escapeHandler) {
                root.escapeHandler.destroy();
                root.escapeHandler = null;
            }
            if (a.active) {
                root.escapeHandler = escapeComponent.createObject(root);
            }
        },
        // Hiding stack members (spike S3)
        setMinimized: a => { windowByCaption(a.caption).minimized = a.minimized; },
        setMaximize: a => { windowByCaption(a.caption).setMaximize(a.vertical, a.horizontal); },
        setSkip: a => { Object.assign(windowByCaption(a.caption), a.skip); },
        setStackHooks: a => { root.stackHooks = a; root.shownMember = null; setPaintHidden([]); },
        // Show a member as if it had been activated (for a member that already is active).
        showMember: a => showMember(windowByCaption(a.caption)),
        // Queries for drivers that can't read the reports (test/hw-check)
        window: a => windowToJson(windowByCaption(a.caption)),
        untile: a => { const w = windowByCaption(a.caption); if (w.tile) w.tile.unmanage(w); },
        currentDesktop: () => KWin.Workspace.currentDesktop.id,
        desktops: () => toArray(KWin.Workspace.desktops).map(d => d.id),
        // Ids of the normal windows on `desktop` only (overlays are on all desktops).
        desktopWindows: a => toArray(KWin.Workspace.windows)
            .filter(w => !w.deleted && w.normalWindow && !w.onAllDesktops && toArray(w.desktops).some(d => d.id === a.desktop))
            .map(w => String(w.internalId)),
        screens: () => toArray(KWin.Workspace.screens).map(screenToJson),
        activeScreen: () => KWin.Workspace.activeScreen ? KWin.Workspace.activeScreen.name : null,
        overlayInput: () => root.overlayInput,
        activeWindow: () => {
            const w = KWin.Workspace.activeWindow;
            return w ? { id: String(w.internalId), caption: w.caption, keepAbove: w.keepAbove, onAllDesktops: w.onAllDesktops } : null;
        },
        setProps: a => { Object.assign(windowByCaption(a.caption), a.props); },
    })

    function run() {
        let cmd = null;
        try {
            commandFile.sync();
            const text = commandFile.value("command", "");
            if (!text) {
                throw new Error("no command in " + commandFile.location);
            }
            cmd = JSON.parse(text);
            const action = actions[cmd.action] || overlayActions[cmd.action];
            if (!action) {
                throw new Error("unknown action " + cmd.action);
            }
            root.running = true;
            const value = action(cmd.args || {});
            root.result = { id: cmd.id, ok: true, value: value === undefined ? null : value };
        } catch (e) {
            root.result = { id: cmd ? cmd.id : null, ok: false, error: String(e) };
        }
        root.running = false;
        resultFile.setValue("result", JSON.stringify(root.result));
        resultFile.sync();
        report("result");
        root.result = null;
    }

    // ---- Interactive moves (spike S2) --------------------------------------
    // Each interactiveMoveResize* signal is counted in `events` and logged,
    // with what the handler saw, in `moves` (last 40, cleared by
    // clearEvents). setMoveHooks makes the handlers act like a tiling script:
    // {outline: when} shows the outline of the tile under the cursor on each
    // step; {manage: {target, when}} manages the window on finish into the
    // tile under the cursor ("pick") or the one it started in ("origin").
    // when = "now" (in the handler) or "later" (Qt.callLater). A "drop"
    // entry is logged after the manage. {reflow: [[command, ...], ...]}
    // runs the next batch of probe commands ({action, args}) on the tick
    // after each step, before the outline, as a live reflow would rewrite
    // the tiles mid-move (spike S10), and logs a "reflow" entry with the
    // results. {run: {start | untile | step | finish: {when, batches}}}
    // runs the next batch of probe commands on each such event of the moved
    // window ("untile": its requestedTileChanged to no tile while it is
    // moved, as KWin's untile on the first motion emits it) and logs a
    // "hook" entry with the event and the results (spike S11). Each entry's
    // `about` counts the window's frameGeometryAboutToChange since its
    // previous entry.

    // ---- Frames, change by change -------------------------------------------
    // watchFrames logs, in `frames` (last 200), each window whose caption
    // starts with its prefix as KWin adds it, each frame KWin gives it (every
    // frameGeometryChanged, which the reports above coalesce) and its removal.

    property string frameWatch: ""
    property var frameLog: []

    function logFrame(sig, w) {
        if (root.frameWatch !== "" && w && w.caption.startsWith(root.frameWatch)) {
            root.frameLog = root.frameLog.concat([{ sig: sig, caption: w.caption, frame: rect(w.frameGeometry) }]).slice(-200);
            schedule("frames");
        }
    }

    property var moves: []
    property int moveCount: 0
    property var moveHooks: ({})
    property var moveOrigin: ({})
    property var aboutToChange: ({})
    // How many of moveHooks.reflow's batches have run.
    property int reflowDone: 0
    // How many of each moveHooks.run event's batches have run.
    property var hookDone: ({})
    property var movingWindow: null
    property var escapeHandler: null

    Component {
        id: escapeComponent

        KWin.ShortcutHandler {
            name: "_k_session:TessellateProbe Escape"
            text: "Tessellate probe: Escape during a move"
            sequence: "Escape"
            onActivated: {
                if (root.movingWindow) {
                    root.logMove("escape", root.movingWindow);
                }
                root.schedule("escape");
            }
        }
    }

    // Runs one batch of commands; returns each one's {ok, value | error}.
    function runBatch(batch) {
        return batch.map(c => {
            try {
                const v = actions[c.action](c.args || {});
                return { ok: true, value: v === undefined ? null : v };
            } catch (e) {
                return { ok: false, error: String(e) };
            }
        });
    }

    // pathOf, or "quick" for a quick tile (outside the custom-tile tree).
    function tileRef(t) {
        let r = t;
        while (r && r.parent) {
            r = r.parent;
        }
        const ws = KWin.Workspace;
        return !t ? null : toArray(ws.screens).some(s => ws.rootTile(s, ws.currentDesktop) === r) ? pathOf(t) : "quick";
    }

    function pickAtCursor() {
        const ws = KWin.Workspace;
        const screen = ws.screenAt(ws.cursorPos);
        return screen ? ws.rootTile(screen, ws.currentDesktop).pick(ws.cursorPos.x, ws.cursorPos.y) : null;
    }

    function logMove(ev, w, extra) {
        const c = KWin.Workspace.cursorPos;
        root.moveCount += 1;
        const about = root.aboutToChange[w.internalId] || 0;
        root.aboutToChange[w.internalId] = 0;
        root.moves = root.moves.concat([Object.assign({
            n: root.moveCount, ev: ev, id: String(w.internalId), move: w.move, resize: w.resize,
            cursor: { x: c.x, y: c.y }, frame: rect(w.frameGeometry), tile: tileRef(w.tile), pick: tileRef(pickAtCursor()), about: about,
        }, extra || {})]).slice(-40);
    }

    function hook(when, fn) {
        if (when === "later") {
            Qt.callLater(fn);
        } else {
            fn();
        }
    }

    function runHook(name, w) {
        const h = root.moveHooks.run ? root.moveHooks.run[name] : null;
        if (!h) {
            return;
        }
        hook(h.when || "now", () => {
            const done = root.hookDone[name] || 0;
            root.hookDone[name] = done + 1;
            if (done < h.batches.length) {
                logMove("hook", w, { hook: name, results: runBatch(h.batches[done]) });
            }
            schedule("hook");
        });
    }

    function onRequestedTile(w) {
        if (root.movingWindow === w && w.move && !w.tile) {
            runHook("untile", w);
        }
    }

    function onMove(ev, w) {
        count("window.interactiveMoveResize" + { start: "Started", step: "Stepped", finish: "Finished" }[ev]);
        logMove(ev, w);
        const hooks = root.moveHooks;
        if (ev === "start") {
            root.moveOrigin[w.internalId] = w.tile;
            root.movingWindow = w;
        } else if (ev === "finish") {
            root.movingWindow = null;
        }
        runHook(ev, w);
        if (ev === "step" && hooks.reflow) {
            // One callback for the batch and the outline, so the outline comes after the writes.
            Qt.callLater(() => {
                const batch = root.reflowDone < hooks.reflow.length ? hooks.reflow[root.reflowDone] : null;
                root.reflowDone += 1;
                if (batch) {
                    logMove("reflow", w, { results: runBatch(batch) });
                }
                const t = hooks.outline ? pickAtCursor() : null;
                if (t) {
                    KWin.Workspace.showOutline(t.absoluteGeometry);
                }
                schedule("reflow");
            });
        } else if (ev === "step" && hooks.outline) {
            hook(hooks.outline, () => {
                const t = pickAtCursor();
                if (t) {
                    KWin.Workspace.showOutline(t.absoluteGeometry);
                }
            });
        } else if (ev === "finish" && hooks.manage) {
            const t = hooks.manage.target === "origin" ? root.moveOrigin[w.internalId] : pickAtCursor();
            hook(hooks.manage.when, () => {
                if (t) {
                    t.manage(w);
                }
                logMove("drop", w);
                schedule("drop");
            });
        }
        schedule("move");
    }

    // KWin's outline is an internal window with no caption; its frame while
    // shown. Other internal windows marked as outlines (the normal-layer
    // marker, KWIN-NOTES.md 40), such as overlays and Tessellate's focus
    // frame, have a title.
    function outlineRect() {
        const w = toArray(KWin.Workspace.windows).find(x => x.outline && !x.deleted && !x.hidden && x.caption === "");
        return w ? rect(w.frameGeometry) : null;
    }

    // ---- Overlays (spike S4) -----------------------------------------------
    // Internal QML windows like Tessellate's tab bar, focus frame and drop
    // preview. createOverlay opens one titled "tessellate-overlay-<id>" at
    // `rect` (global logical coordinates) with `flags` (names of Qt.WindowType
    // values); `normalLayer` sets KWin's private outline marker, which moves
    // it from the overlay layer to the normal one. With `follow` instead of
    // `rect` ({caption, height, offset?}) it covers the top `height` px of
    // that window, `offset` px lower, and moves with it on every geometry or
    // output change, as the driver moves a tab bar (PLAN.md, Tab-bar window).
    // Pointer events that reach an overlay are logged in `overlayInput` (last
    // 40). `overlays` is each overlay's Qt-side view plus the KWin properties
    // `windows` lacks. With `qml` (a file path) the overlay is instead an
    // instance of that component, such as Tessellate's FocusFrame.qml, which
    // owns its window (`window`) and is driven by showFrame, flashFrame and
    // hideFrame.

    readonly property string overlayPrefix: "tessellate-overlay-"
    property var overlays: ({})
    // Ids of the overlays made from a `qml` component.
    property var componentOverlays: ({})
    // Per following overlay id: {window: its id, stop: disconnects it}.
    property var followers: ({})
    property var overlayInput: []
    property int overlayInputCount: 0

    function logOverlay(id, ev, button, x, y, angle) {
        root.overlayInputCount += 1;
        root.overlayInput = root.overlayInput.concat([{ n: root.overlayInputCount, id, ev, button, x, y, angle }]).slice(-40);
        schedule("overlayInput");
    }

    function overlaysToJson() {
        const out = {};
        for (const id in overlays) {
            const o = overlays[id];
            // A component's window, or the overlay itself.
            const q = componentOverlays[id] ? o.window : o;
            const w = toArray(KWin.Workspace.windows).find(x => x.caption === q.title && !x.deleted);
            out[id] = {
                rect: { x: q.x, y: q.y, width: q.width, height: q.height }, active: q.active,
                dpr: componentOverlays[id] ? q.screen.devicePixelRatio : q.dpr,
                kwin: w ? {
                    id: String(w.internalId), layer: w.layer, normal: w.normalWindow, special: w.specialWindow,
                    popup: w.popupWindow, outline: w.outline, wantsInput: w.wantsInput,
                    skipSwitcher: w.skipSwitcher, skipTaskbar: w.skipTaskbar, onAllDesktops: w.onAllDesktops,
                } : null,
                bridge: o.tessellateBridge
                    ? { attached: o.effectAttached, switcherActive: o.switcherActive, paintHidden: JSON.parse(o.paintHidden) } : null,
                follows: followers[id] ? followers[id].window : null,
            };
        }
        return out;
    }

    function overlayWindow(id) {
        if (!overlays[id]) {
            throw new Error("no overlay " + id);
        }
        return overlays[id];
    }

    function placeOverlay(o, r) {
        o.x = r.x; o.y = r.y; o.width = r.width; o.height = r.height;
    }

    // Where a following overlay goes: the window's top edge. QWindow
    // geometry is whole logical pixels; frames can be fractional.
    function followRect(w, f) {
        const g = w.frameGeometry;
        return { x: Math.round(g.x), y: Math.round(g.y + (f.offset || 0)), width: Math.round(g.width), height: f.height };
    }

    // Keeps overlay `id` on window w's top edge: re-placed on the window's
    // geometry and output changes and on any output change, the triggers
    // PLAN.md gives the driver, until the window closes (the overlay then
    // stays) or the overlay is moved or destroyed.
    function follow(id, w, f) {
        const ws = KWin.Workspace;
        const place = () => { if (overlays[id]) placeOverlay(overlays[id], followRect(w, f)); };
        const signals = [w.frameGeometryChanged, w.outputChanged, ws.screensChanged, ws.virtualScreenGeometryChanged];
        signals.forEach(s => s.connect(place));
        const stop = () => { signals.forEach(s => s.disconnect(place)); w.closed.disconnect(stop); delete followers[id]; };
        w.closed.connect(stop);
        followers[id] = { window: String(w.internalId), stop: stop };
    }

    function destroyOverlay(id) {
        if (followers[id]) {
            followers[id].stop();
        }
        overlays[id].destroy();
        delete overlays[id];
        delete componentOverlays[id];
    }

    // Commands, looked up after `actions`.
    readonly property var overlayActions: ({
        createOverlay: a => {
            if (overlays[a.id]) {
                destroyOverlay(a.id);
            }
            if (a.qml) {
                const component = Qt.createComponent("file://" + a.qml);
                if (component.status !== Component.Ready) {
                    throw new Error(component.errorString());
                }
                overlays[a.id] = component.createObject(null, Object.assign({ title: root.overlayPrefix + a.id }, a.props || {}));
                componentOverlays[a.id] = true;
                return;
            }
            const target = a.follow ? windowByCaption(a.follow.caption) : null;
            const r = target ? followRect(target, a.follow) : a.rect;
            // No parent: a Window under an Item that has no window never
            // shows. `overlays` keeps it referenced.
            overlays[a.id] = overlayComponent.createObject(null, {
                overlayId: a.id, x: r.x, y: r.y, width: r.width, height: r.height,
                flags: (a.flags || []).reduce((f, name) => f | Qt[name], Qt.Window), __kwin_outline: !!a.normalLayer,
                tessellateBridge: !!a.bridge, tabs: a.tabs || [],
            });
            if (target) {
                follow(a.id, target, a.follow);
            }
        },
        moveOverlay: a => {
            const o = overlayWindow(a.id);
            if (followers[a.id]) {
                followers[a.id].stop();
            }
            placeOverlay(o, a.rect);
        },
        destroyOverlay: a => { overlayWindow(a.id); destroyOverlay(a.id); },
        // A `qml` overlay's show(rect, desktops, above) and hide() (Tessellate's Highlight, src/ui).
        showFrame: a => overlayWindow(a.id).show(a.rect, (a.desktops || []).map(desktopById), (a.above || []).map(windowByCaption)),
        hideFrame: a => overlayWindow(a.id).hide(),
        // Its flash(rect, desktops, above): the move indicator (src/ui Flash).
        flashFrame: a => overlayWindow(a.id).flash(a.rect, (a.desktops || []).map(desktopById), (a.above || []).map(windowByCaption)),
        // Writes a bridge overlay's paintHidden directly (the stack hooks do it in mode "paint").
        setPaintHidden: a => setPaintHidden(a.captions.map(windowByCaption)),
        constrain: a => KWin.Workspace.constrain(windowByCaption(a.below), windowByCaption(a.above)),
        unconstrain: a => KWin.Workspace.unconstrain(windowByCaption(a.below), windowByCaption(a.above)),
        setFrame: a => { windowByCaption(a.caption).frameGeometry = Qt.rect(a.rect.x, a.rect.y, a.rect.width, a.rect.height); },
        // Instantiates `qml` (a QtObject with a `value` property) to check
        // what a script can import, and returns String(value).
        evalQml: a => { const o = Qt.createQmlObject(a.qml, root); const v = String(o.value); o.destroy(); return v; },
    })

    Component {
        id: overlayComponent

        Window {
            id: overlay
            property string overlayId
            property bool __kwin_outline: false
            // Spike S7: the bridge to test/fixtures/s7-effect (see there).
            property bool tessellateBridge: false
            property string paintHidden: "[]"
            property bool switcherActive: false
            property bool effectAttached: false
            onSwitcherActiveChanged: if (tessellateBridge) root.onSwitcher(switcherActive)
            onEffectAttachedChanged: root.schedule("bridge")
            readonly property real dpr: Screen.devicePixelRatio
            title: root.overlayPrefix + overlayId
            // Darker while pressed, so a person can see that input arrives (hw-check s4-pointer).
            // A bridge is invisible.
            color: tessellateBridge ? "transparent" : input.pressed ? "#a02c38" : "#da4453"
            visible: true
            property string lastEvent: ""

            function logInput(ev, button, x, y, angle) {
                lastEvent = ev + (button ? " " + button : "") + (angle ? " " + angle : "");
                root.logOverlay(overlayId, ev, button, x, y, angle);
            }

            // 1 px lines and small text show whether it renders crisply.
            Rectangle {
                anchors.fill: parent; anchors.margins: 2; color: "transparent"; border.color: "white"; border.width: 1
                visible: !overlay.tessellateBridge
            }
            // Tabs as a screen reader sees them (spike S7), the first one selected.
            property var tabs: []
            Row {
                anchors.fill: parent
                Accessible.role: Accessible.PageTabList
                Accessible.name: overlay.title
                Repeater {
                    model: overlay.tabs
                    delegate: Item {
                        required property string modelData
                        required property int index
                        width: overlay.width / overlay.tabs.length
                        height: overlay.height
                        Accessible.role: Accessible.PageTab
                        Accessible.name: modelData
                        Accessible.selectable: true
                        Accessible.selected: index === 0
                    }
                }
            }
            Text {
                anchors.centerIn: parent
                text: overlay.overlayId + (overlay.lastEvent ? " · " + overlay.lastEvent : "")
                color: "white"
                font.pixelSize: 14
                visible: !overlay.tessellateBridge
            }

            MouseArea {
                id: input
                anchors.fill: parent
                acceptedButtons: Qt.AllButtons
                cursorShape: Qt.PointingHandCursor
                onPressed: m => overlay.logInput("press", m.button, m.x, m.y, 0)
                onReleased: m => overlay.logInput("release", m.button, m.x, m.y, 0)
                onWheel: w => overlay.logInput("wheel", 0, w.x, w.y, w.angleDelta.y)
            }
        }
    }

    // ---- Hiding stack members (spikes S3 and S7) ---------------------------
    // Windows report opacity and their skip* flags. `hidingLog` (last 40,
    // cleared by clearEvents) lists, in order, the signals that tell a
    // controller a hidden member was activated or changed, windows being
    // added and removed (the task switcher is an internal window), and
    // "switcherOn"/"switcherOff" from the S7 effect's bridge. setStackHooks
    // makes the probe act like the controller: {members: [captions], mode}
    // shows a member when it is activated and hides the others, with mode
    // "opacity" (approach A: opacity 0, kept below the visible member),
    // "minimize" (B), "skip" (C: A plus skipSwitcher/skipTaskbar/skipPager),
    // "raise" (D: only raised; the others stay as they are, below it),
    // "paint" (E: D, plus the others listed in the bridge overlay's
    // paintHidden for test/fixtures/s7-effect to hide at paint level) or
    // "lift" (A': A, but opacity 1 while the effect reports a switcher or
    // full-screen effect open). Unloading the probe puts opacity and skip
    // flags back, as Tessellate must on unload.

    property var hidingLog: []
    property int hidingCount: 0
    property var stackHooks: ({})
    property var shownMember: null
    property bool switcherActive: false

    function hidingFields(w) {
        return { opacity: w.opacity, skipTaskbar: w.skipTaskbar, skipSwitcher: w.skipSwitcher, skipPager: w.skipPager };
    }

    function logHiding(sig, w) {
        const active = KWin.Workspace.activeWindow;
        root.hidingCount += 1;
        root.hidingLog = root.hidingLog.concat([{
            n: root.hidingCount, sig: sig, caption: w ? w.caption : null, active: active ? active.caption : null,
            minimized: w ? w.minimized : null, opacity: w ? w.opacity : null,
        }]).slice(-40);
        schedule("hiding");
    }

    function watchHiding(w) {
        for (const sig of ["opacityChanged", "minimizedChanged", "activeChanged", "stackingOrderChanged", "skipSwitcherChanged", "skipTaskbarChanged"]) {
            w[sig].connect(() => logHiding(sig, w));
        }
    }

    // Members are given by caption or internal id, like windowByCaption.
    function stackMembers() {
        const members = root.stackHooks.members || [];
        return toArray(KWin.Workspace.windows).filter(x => !x.deleted && (members.indexOf(x.caption) >= 0 || members.indexOf(String(x.internalId)) >= 0));
    }

    function bridgeOverlay() {
        for (const id in overlays) {
            if (overlays[id].tessellateBridge) {
                return overlays[id];
            }
        }
        return null;
    }

    function setPaintHidden(windows) {
        const bridge = bridgeOverlay();
        if (bridge) {
            bridge.paintHidden = JSON.stringify(windows.map(w => String(w.internalId)));
        }
    }

    // Show `w` first, then hide the other members, so the previous one is
    // still covered while it hides and KWin never has to pick another window.
    function showMember(w) {
        const mode = root.stackHooks.mode;
        Object.assign(w, { minimized: false, opacity: 1 }, mode === "skip" ? { skipSwitcher: false, skipTaskbar: false, skipPager: false } : {});
        KWin.Workspace.raiseWindow(w);
        root.shownMember = w;
        const others = stackMembers().filter(x => x !== w);
        for (const m of others) {
            if (mode === "minimize") {
                m.minimized = true;
            } else if (mode === "opacity" || mode === "skip") {
                Object.assign(m, { opacity: 0 }, mode === "skip" ? { skipSwitcher: true, skipTaskbar: true, skipPager: true } : {});
            } else if (mode === "lift") {
                m.opacity = root.switcherActive ? 1 : 0;
            }
        }
        if (mode === "paint") {
            setPaintHidden(others);
        }
        logHiding("shown", w);
    }

    // From the bridge: a switcher or full-screen effect opened or closed.
    function onSwitcher(active) {
        root.switcherActive = active;
        logHiding(active ? "switcherOn" : "switcherOff", null);
        if (root.stackHooks.mode === "lift") {
            for (const m of stackMembers().filter(x => x !== root.shownMember)) {
                m.opacity = active ? 1 : 0;
            }
        }
    }

    // Windows made with createObject(null) outlive the script (KWin keeps
    // one QML engine for all scripts), so destroy the overlays too.
    Component.onDestruction: {
        for (const m of stackMembers()) {
            Object.assign(m, { opacity: 1, skipSwitcher: false, skipTaskbar: false, skipPager: false });
        }
        for (const id in overlays) {
            destroyOverlay(id);
        }
        console.log("TESSELLATE_PROBE_UNLOADED " + stackMembers().length);
    }

    Connections {
        target: KWin.Workspace
        function onWindowActivated(window) {
            root.logHiding("windowActivated", window);
            if (window && root.stackHooks.mode && stackMembers().indexOf(window) >= 0) {
                root.showMember(window);
            }
        }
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
        function onWindowAdded(window) { root.watch(window); root.logHiding("windowAdded", window); root.logFrame("added", window); }
        function onWindowRemoved(window) { root.logHiding("windowRemoved", window); root.logFrame("removed", window); }
        function onWindowActivated(window) { root.schedule("windowActivated"); }
        function onCurrentDesktopChanged() { root.schedule("currentDesktopChanged"); }
        function onDesktopsChanged() { root.schedule("desktopsChanged"); }
        function onDesktopLayoutChanged() { root.schedule("desktopLayoutChanged"); }
        function onCurrentActivityChanged() { root.schedule("currentActivityChanged"); }
        function onActivitiesChanged() { root.schedule("activitiesChanged"); }
        function onScreensChanged() { root.schedule("screensChanged"); }
        function onCursorPosChanged() { root.schedule("cursor"); }
    }

    KWin.ShortcutHandler {
        name: "TessellateProbe Dump"
        text: "Tessellate probe: report state"
        sequence: ""
        onActivated: root.report("request")
    }

    KWin.ShortcutHandler {
        name: "TessellateProbe Run"
        text: "Tessellate probe: run the pending command"
        sequence: ""
        onActivated: root.run()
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

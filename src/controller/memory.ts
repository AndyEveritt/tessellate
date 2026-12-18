// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// What Tessellate remembers across logouts and restarts (PLAN.md, Saved
// state): per workspace, tiling off (Meta+Y), monocle on (Meta+M), and the
// tree's shape by app id (saved.ts), kept in a state file (StateFile.qml,
// $XDG_STATE_HOME/tessellate/state.ini, key STATE_KEY). The
// controller tells it every command it ran; it puts the flags back on each
// workspace once it exists, rebuilds a saved tree once the same apps'
// windows are back on its workspace, and writes on the tick when what it
// keeps changed.

import { wsKey, type Command, type Engine, type WorkspaceKey } from "../engine/index.js";
import { match, parseState, serialise, snapshot, STATE_VERSION, type AppOf, type SavedWorkspace } from "./saved.js";
import type { StateFile } from "./statefile.js";

/** What Memory needs of its state file: it reads once, and writes through save, coalesced. */
export type MemoryFile = Pick<StateFile, "read" | "save">;

/** The key the document is saved under, in the file's [General] group. */
export const STATE_KEY = "state";

/** The key the roots the driver has taken over are saved under, by the controller (driver/held.ts), in the same file. */
export const HELD_KEY = "layouts";

/** The key who hid each app's title bars last is saved under, by the controller (driver/hiders.ts), in the same file. */
export const HIDERS_KEY = "titleBars";

/**
 * Commands by which the user arranges a tree: after one, a saved tree that
 * hasn't come back on that workspace yet never will (the user has made a
 * new one).
 */
const ARRANGING: readonly Command["kind"][] = ["rotate", "toggleStack", "reorderTab", "resize", "resized", "move", "moveTo", "swap", "drop"];

/**
 * Commands that only take windows out of a tree (closed, maximised,
 * fullscreen, minimised): the tree saved before is kept, as at a logout,
 * when every window closes one by one. The next other change saves the
 * tree as it is then.
 */
const LOSING: readonly Command["kind"][] = ["remove", "park"];

export class Memory {
    /** What is saved, by wsKey. */
    private readonly saved = new Map<string, SavedWorkspace>();
    /** Workspaces with a saved tree that hasn't come back yet: not saved over until it has, or can't. */
    private readonly pending = new Set<string>();
    /** Workspaces whose saved flags are back (or the user has toggled them since). */
    private readonly flagsBack = new Set<string>();
    /** Workspaces whose tree or flags to save on the next tick. */
    private readonly trees = new Set<string>();
    private readonly flags = new Set<string>();
    /** The text last read or written, so that an unchanged state is never written again. */
    private written: string;
    /** Saved workspaces forgotten since the last write (forgetDesktops). */
    private forgot = false;

    constructor(private readonly store: MemoryFile | null, log: (message: string) => void) {
        let raw: unknown = null;
        try {
            raw = store ? store.read(STATE_KEY) : null;
        } catch (err) {
            raw = { failed: String(err) };
        }
        const { state, problem } = parseState(raw);
        if (problem) log(`Tessellate: saved state: ${problem}; what can't be read is forgotten`);
        for (const ws of state.workspaces) {
            const k = wsKey(ws);
            this.saved.set(k, ws);
            if (ws.layout) this.pending.add(k);
        }
        this.written = serialise(state);
    }

    /**
     * These outputs are gone (unplugged): KWin has moved their windows to
     * another output, which empties their trees. Each tree saved for them
     * is kept and waits for its windows again, as at a login, so it comes
     * back when the output does and KWin moves them back (docs/questions.md
     * Q20).
     */
    outputsGone(outputs: string[]): void {
        this.saved.forEach((ws, k) => {
            if (ws.layout && outputs.indexOf(ws.output) >= 0) this.pending.add(k);
        });
    }

    /** These desktops are gone (removed): what is saved for them is forgotten, as their ids never come back. */
    forgetDesktops(ids: readonly string[]): void {
        const gone = (k: string) => ids.indexOf((JSON.parse(k) as string[])[2]!) >= 0;
        for (const set of [this.pending, this.flagsBack, this.trees, this.flags]) {
            set.forEach((k) => {
                if (gone(k)) set.delete(k);
            });
        }
        this.saved.forEach((_, k) => {
            if (gone(k)) {
                this.saved.delete(k);
                this.forgot = true;
            }
        });
    }

    /** Toggles that put saved tiling and monocle flags back on these workspaces (which exist now), once each. */
    restoreFlags(engine: Engine, keys: WorkspaceKey[]): Command[] {
        const out: Command[] = [];
        for (const key of keys) {
            const k = wsKey(key);
            const saved = this.saved.get(k);
            const ws = engine.state.workspaces.get(k);
            if (this.flagsBack.has(k) || !saved || !ws) continue;
            this.flagsBack.add(k);
            if (saved.tiling === false && ws.tiling) out.push({ kind: "toggleTiling", ws: key });
            if (saved.monocle && !ws.monocle) out.push({ kind: "toggleMonocle", ws: key });
        }
        return out;
    }

    /** cmd ran and changed the layouts of changed (wsKeys). */
    noted(cmd: Command, changed: Set<string>): void {
        if (cmd.kind === "toggleTiling" || cmd.kind === "toggleMonocle") {
            this.flags.add(wsKey(cmd.ws));
            this.flagsBack.add(wsKey(cmd.ws));
            return;
        }
        if (cmd.kind === "restoreLayout" || LOSING.indexOf(cmd.kind) >= 0) return;
        const arranging = ARRANGING.indexOf(cmd.kind) >= 0;
        changed.forEach((k) => {
            if (arranging) this.pending.delete(k);
            this.trees.add(k);
        });
    }

    /**
     * restoreLayout for each saved tree whose apps are back on its
     * workspace (saved.ts, match). A workspace that holds a window the
     * saved tree has no place for gives up on it, and is saved as it is.
     */
    restoreTrees(engine: Engine, appOf: AppOf): Command[] {
        const out: Command[] = [];
        this.pending.forEach((k) => {
            const ws = engine.state.workspaces.get(k);
            const layout = this.saved.get(k)?.layout;
            if (!ws || !layout) return;
            const m = match(layout, ws.root, appOf);
            if (m.kind === "partial") return;
            this.pending.delete(k);
            if (m.kind === "match") out.push({ kind: "restoreLayout", ws: ws.key, layout: m.layout });
            else this.trees.add(k);
        });
        return out;
    }

    /** Writes what changed since the last write, if anything did. */
    save(engine: Engine, appOf: AppOf): void {
        if (this.trees.size === 0 && this.flags.size === 0 && !this.forgot) return;
        this.forgot = false;
        const entry = (k: string, key: WorkspaceKey): SavedWorkspace => this.saved.get(k) ?? { activity: key.activity, output: key.output, desktop: key.desktop };
        this.trees.forEach((k) => {
            const ws = engine.state.workspaces.get(k);
            if (!ws || this.pending.has(k)) return;
            const e = entry(k, ws.key);
            const layout = snapshot(ws.root, appOf);
            if (layout) e.layout = layout;
            else delete e.layout;
            this.keep(k, e);
        });
        this.flags.forEach((k) => {
            const ws = engine.state.workspaces.get(k);
            if (!ws) return;
            const e = entry(k, ws.key);
            if (ws.tiling) delete e.tiling;
            else e.tiling = false;
            if (ws.monocle) e.monocle = true;
            else delete e.monocle;
            this.keep(k, e);
        });
        this.trees.clear();
        this.flags.clear();
        const workspaces: SavedWorkspace[] = [];
        this.saved.forEach((ws) => workspaces.push(ws));
        const text = serialise({ version: STATE_VERSION, workspaces });
        if (text === this.written || !this.store) return;
        this.written = text;
        this.store.save(STATE_KEY, text);
    }

    private keep(k: string, e: SavedWorkspace): void {
        if (e.tiling === false || e.monocle || e.layout) this.saved.set(k, e);
        else this.saved.delete(k);
    }
}

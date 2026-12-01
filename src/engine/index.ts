// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Engine: the pure TypeScript tiling model (PLAN.md, "Tiling engine design").
// It imports nothing outside src/engine (enforced by eslint.config.js), so it
// runs and is tested in Node without KWin. Its invariants are in INVARIANTS.md.

import { applyCommand, type Command } from "./commands.js";
import { rects } from "./geometry.js";
import { layoutOf, type LayoutNode } from "./layout.js";
import { forEachNode, nodeWindows } from "./tree.js";
import { createState, wsKey, type EngineOptions, type EngineState, type Rect, type WinRef, type Workspace, type WorkspaceKey } from "./types.js";

export * from "./types.js";
export * from "./tree.js";
export type * from "./commands.js";
export type { LayoutNode } from "./layout.js";
export { rects } from "./geometry.js";
export { checkInvariants, type Violation } from "./invariants.js";

/** Commands in, layouts out (PLAN.md, "Engine interface"). Workspaces are named by WorkspaceKey or its wsKey. */
export class Engine {
    readonly state: EngineState;

    constructor(options: Partial<EngineOptions> = {}) {
        this.state = createState(options);
    }

    /** Applies the commands in order; returns the wsKeys of workspaces whose layout changed. */
    apply(batch: Command[]): Set<string> {
        const changed = new Set<string>();
        for (const cmd of batch) applyCommand(this.state, cmd).forEach((key) => changed.add(key));
        return changed;
    }

    /** A copy of the workspace's layout; null when it tiles nothing. */
    layout(key: WorkspaceKey | string): LayoutNode | null {
        const ws = this.find(key);
        return ws ? layoutOf(ws) : null;
    }

    /** Each tiled window's rectangle in the work area (stack members share one); empty before setArea. */
    rects(key: WorkspaceKey | string): Map<WinRef, Rect> {
        const out = new Map<WinRef, Rect>();
        const ws = this.find(key);
        if (!ws?.area) return out;
        const byNode = rects(ws.root, ws.area);
        forEachNode(ws.root, ({ node }) => {
            const r = byNode.get(node.id);
            if (r) nodeWindows(node).forEach((win) => out.set(win, r));
        });
        return out;
    }

    private find(key: WorkspaceKey | string): Workspace | undefined {
        return this.state.workspaces.get(typeof key === "string" ? key : wsKey(key));
    }
}

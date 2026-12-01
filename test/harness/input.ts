// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Emulated pointer input for drag-and-drop tests. KWin accepts emulated input
// through libei; the client for it is Phase 0 spike S6. Until that lands,
// these functions fail loudly so no test silently skips a drag.

import type { KWinSession } from "./session.js";

export interface Point { x: number; y: number; }

export interface DragOptions {
    /** Hold these modifiers during the drag, e.g. ["Ctrl"] for drop-as-floating. */
    modifiers?: ("Ctrl" | "Shift" | "Alt" | "Meta")[];
    /** Intermediate pointer steps between from and to. Default 20. */
    steps?: number;
}

export async function pointerDrag(_session: KWinSession, _from: Point, _to: Point, _opts: DragOptions = {}): Promise<void> {
    throw new Error("pointerDrag is not implemented yet: needs the libei test client from Phase 0 spike S6");
}

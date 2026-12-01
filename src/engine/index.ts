// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Engine: the pure TypeScript tiling model (PLAN.md, "Tiling engine design").
// It imports nothing outside src/engine (enforced by eslint.config.js), so it
// runs and is tested in Node without KWin. Its invariants are in INVARIANTS.md.

import { createState, type EngineState } from "./types.js";

export * from "./types.js";
export * from "./tree.js";
export { rects } from "./geometry.js";
export { checkInvariants, type Violation } from "./invariants.js";

/** Placeholder until the command API (apply, layout) lands. */
export class Engine {
    readonly state: EngineState = createState();
}

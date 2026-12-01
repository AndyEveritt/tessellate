// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Driver: reconciles the engine tree into KWin's tile tree. The only code that
// writes KWin tiles (enforced by eslint.config.js).

import type { Workspace } from "kwin-api";
import type { Engine } from "../engine/index.js";

/** Placeholder until Phase 2. */
export class Driver {
    constructor(
        readonly workspace: Workspace,
        readonly engine: Engine,
    ) {}
}

// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Controller: turns KWin signals into engine commands, applied in one batch
// per event-loop tick, then asks the driver to reconcile. It reads KWin but
// never writes tiles (enforced by eslint.config.js).

import type { Workspace } from "kwin-api";
import { Engine } from "../engine/index.js";
import { Driver } from "../driver/index.js";

/** Placeholder until Phase 2. */
export class Controller {
    readonly engine = new Engine();
    readonly driver: Driver;

    constructor(readonly workspace: Workspace) {
        this.driver = new Driver(workspace, this.engine);
    }
}

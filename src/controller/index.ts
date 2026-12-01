// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Controller: turns KWin signals into engine commands, applied in one batch
// per event-loop tick, then asks the driver to reconcile. It reads KWin but
// never writes tiles (enforced by eslint.config.js).

import type { Workspace } from "kwin-api";
import type { Console } from "kwin-api/qt";
import { Engine } from "../engine/index.js";
import { Driver } from "../driver/index.js";
import { NO_UI, type Ui } from "../ui/index.js";

// QML's console; src/ is type-checked without Node's or the DOM's types.
declare const console: Console;

// Logged when the controller starts and stops; test/integration/package.itest.ts
// and `make dev` look for these.
const STARTED = "Tessellate started";
const STOPPED = "Tessellate stopped";

/** Placeholder until Phase 2: it only logs that it started and stopped. */
export class Controller {
    readonly engine = new Engine();
    readonly driver: Driver;

    /** `ui`: what main.qml draws for the controller (src/ui). */
    constructor(readonly workspace: Workspace, readonly ui: Ui = NO_UI) {
        // Placeholder WinRef: the window's internal id.
        this.driver = new Driver(workspace, { window: (ref) => workspace.windowList().find((w) => String(w.internalId) === ref) ?? null });
        // info, not log: a Plasma session shows only info and above.
        console.info(STARTED);
    }

    /** Called when KWin unloads the script. */
    dispose(): void {
        console.info(STOPPED);
    }
}

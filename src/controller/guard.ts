// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Keeping the controller's errors out of KWin, and its signal connections
// accounted for (PLAN.md, "Delivery with AI agents": every connection is
// disconnected when its window goes away).

import type { Signal } from "kwin-api/qt";

/**
 * Runs handlers so that nothing they throw reaches KWin: the error is
 * caught, logged the first time it happens in that context (a signal
 * handler, a workspace's apply), and the controller carries on.
 */
export class Guard {
    private readonly logged = new Set<string>();

    constructor(private readonly log: (message: string) => void) {}

    run(context: string, f: () => void): void {
        try {
            f();
        } catch (err) {
            if (this.logged.has(context)) return;
            this.logged.add(context);
            const detail = err instanceof Error ? `${err.message}${err.stack ? `\n${err.stack}` : ""}` : String(err);
            this.log(`Tessellate: ${context} failed (logged once): ${detail}`);
        }
    }

    /** f as a signal handler that runs under run(context). */
    wrap<A extends unknown[]>(context: string, f: (...args: A) => void): (...args: A) => void {
        return (...args: A) => this.run(context, () => f(...args));
    }
}

/** Connections made through it, so that all of them can be undone at once. */
export class Connections {
    private readonly undo: (() => void)[] = [];

    // eslint-disable-next-line @typescript-eslint/no-unsafe-function-type -- kwin-api's Signal<T extends Function>
    connect<T extends Function>(signal: Signal<T>, handler: T): void {
        signal.connect(handler);
        this.undo.push(() => signal.disconnect(handler));
    }

    /** Disconnects everything; a sender that is already gone is skipped. */
    disconnectAll(): void {
        for (const f of this.undo.splice(0)) {
            try {
                f();
            } catch {
                // The sender was destroyed with its connections.
            }
        }
    }
}

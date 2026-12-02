// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Configures per operation (PLAN.md, Testing strategy, Performance): how
// many xdg_toplevel.configure events each traced test window gets for an
// action, as its client saw them (WAYLAND_DEBUG, TestWindow.configures).

import type { Probe, ProbeState } from "./probe.js";
import { sleep } from "./session.js";
import type { TestWindow } from "./clients.js";
import { tilesFilled } from "./probe.js";

/** The configures each window got, by caption. */
export type Counts = Record<string, number>;

/**
 * How long nothing may happen before an action counts as done: no
 * configure reaches any traced client and the probe reports nothing. No
 * event says that no more configures will come (one KWin sends for a
 * state, such as focus, changes no frame), so this is a quiet time, not a
 * condition. One that comes later still is counted for the next action,
 * whose exact counts then fail: too short a time fails, it can't pass
 * wrongly.
 */
export const QUIET_MS = 500;

export class ConfigureMeter {
    readonly windows = new Map<string, TestWindow>();

    constructor(private readonly probe: Probe) {}

    add(w: TestWindow): void {
        this.windows.set(w.title, w);
    }

    delete(title: string): void {
        this.windows.delete(title);
    }

    private total(): number {
        let n = 0;
        this.windows.forEach((w) => { n += w.configures.length; });
        return n;
    }

    /**
     * Waits until `ready` holds (default: every tiled window fills its
     * tile), then until nothing happens for QUIET_MS.
     */
    async quiet(ready: (s: ProbeState) => boolean = tilesFilled, timeoutMs = 20_000): Promise<ProbeState> {
        const deadline = Date.now() + timeoutMs;
        await this.probe.waitFor(ready, { timeoutMs, description: "the action's result" });
        let last = `${this.total()} ${this.probe.mark()}`;
        let since = Date.now();
        while (Date.now() < deadline) {
            await sleep(50);
            const now = `${this.total()} ${this.probe.mark()}`;
            if (now !== last) {
                last = now;
                since = Date.now();
            } else if (Date.now() - since >= QUIET_MS && ready(this.probe.latest())) {
                return this.probe.latest();
            }
        }
        throw new Error(`still busy after ${timeoutMs} ms`);
    }

    /**
     * Runs the action once all is quiet, and returns the configures each
     * traced window got for it, once all is quiet again and `ready` holds,
     * and how long after the action started the last of them reached its
     * client (lastMs; 0 if none came). A window that closes meanwhile is
     * left out.
     */
    async count(action: () => Promise<unknown>, ready?: (s: ProbeState) => boolean): Promise<{ counts: Counts; state: ProbeState; lastMs: number }> {
        await this.quiet();
        const before = new Map([...this.windows].map(([title, w]) => [title, w.configures.length]));
        const start = Date.now();
        await action();
        const state = await this.quiet(ready);
        const counts: Counts = {};
        let last = start;
        this.windows.forEach((w, title) => {
            const got = w.configures.slice(before.get(title) ?? 0);
            counts[title] = got.length;
            got.forEach((c) => { last = Math.max(last, c.at); });
        });
        return { counts, state, lastMs: last - start };
    }
}

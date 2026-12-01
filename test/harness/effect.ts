// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// KWin JavaScript effects in a test session (spike S7). An effect package is
// put on the session's XDG_DATA_DIRS, where KWin's effect loader finds it,
// and loaded over D-Bus. Effects can't be asked anything, so the
// test effect logs every event as "TESSELLATE_EFFECT <json>" (console.log,
// which reaches KWin's stderr) and tests wait for those lines.

import { cpSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gvString } from "./dbus.js";
import { REPO_ROOT, type KWinSession } from "./session.js";

export const EFFECT_MARKER = "TESSELLATE_EFFECT ";
export const S7_EFFECT_DIR = fileURLToPath(new URL("../fixtures/s7-effect", import.meta.url));

/** One line logged by test/fixtures/s7-effect. */
export interface EffectEvent {
    /** Position in the session's effect log, from 1. */
    n: number;
    ev: "loaded" | "attached" | "detached" | "sync" | "tabBoxAdded" | "tabBoxClosed" | "fullScreenChanged" | "badState";
    tabBox: boolean;
    /** effects.hasActiveFullScreenEffect when it was logged. */
    fullScreen: boolean;
    /** Captions of the windows the effect hides at paint level. */
    hidden: string[];
    [key: string]: unknown;
}

function effectId(dir: string): string {
    return (JSON.parse(readFileSync(path.join(dir, "metadata.json"), "utf8")) as { KPlugin: { Id: string } }).KPlugin.Id;
}

export class TestEffect {
    readonly events: EffectEvent[] = [];
    private readonly waiters = new Set<() => void>();

    private constructor(readonly session: KWinSession, readonly id: string) {}

    /**
     * Environment that lets KWin find the effect package in `dir`: KWin lists effect packages once, at
     * startup, so the package must be on XDG_DATA_DIRS before the session starts (pass this as `extraEnv`).
     */
    static env(dir = S7_EFFECT_DIR): Record<string, string> {
        const id = effectId(dir);
        const data = path.join(REPO_ROOT, "test-artifacts/.build/effects", id);
        rmSync(data, { recursive: true, force: true });
        cpSync(dir, path.join(data, "kwin/effects", id), { recursive: true });
        return {
            XDG_DATA_DIRS: `${data}:${process.env.XDG_DATA_DIRS ?? "/usr/local/share:/usr/share"}`,
            // KWin loads scripted effects only where it animates, which a software renderer doesn't.
            KWIN_EFFECTS_FORCE_ANIMATIONS: "1",
        };
    }

    /** Load the effect in `dir` (made findable by env()); resolves once it has logged "loaded". */
    static async load(session: KWinSession, dir = S7_EFFECT_DIR): Promise<TestEffect> {
        const effect = new TestEffect(session, effectId(dir));
        session.onLine((line) => {
            const i = line.indexOf(EFFECT_MARKER);
            if (i < 0) return;
            const event = JSON.parse(line.slice(i + EFFECT_MARKER.length)) as EffectEvent;
            effect.events.push({ ...event, n: effect.events.length + 1 });
            for (const wake of [...effect.waiters]) wake();
        });
        const [ok] = await session.bus.call("org.kde.KWin", "/Effects", "org.kde.kwin.Effects.loadEffect", [gvString(effect.id)]);
        if (ok !== true) throw new Error(`KWin did not load the effect ${effect.id} (started without TestEffect.env()?)\n${session.tail()}`);
        await effect.waitFor((e) => e.ev === "loaded", "effect loaded");
        return effect;
    }

    async unload(): Promise<void> {
        await this.session.bus.call("org.kde.KWin", "/Effects", "org.kde.kwin.Effects.unloadEffect", [gvString(this.id)]);
    }

    /** The last event logged so far, or undefined. */
    latest(): EffectEvent | undefined {
        return this.events.at(-1);
    }

    /**
     * The first event after the `after`-th that matches (any logged so far count). A predicate
     * that throws doesn't match, as in StateStream.waitFor.
     */
    waitFor(pred: (e: EffectEvent) => boolean, description: string, after = 0, timeoutMs = 10_000): Promise<EffectEvent> {
        const matches = (e: EffectEvent) => {
            try {
                return e.n > after && pred(e);
            } catch {
                return false;
            }
        };
        const find = () => this.events.find(matches);
        const found = find();
        if (found) return Promise.resolve(found);
        return new Promise((resolve, reject) => {
            const wake = () => {
                const e = find();
                if (e) { clearTimeout(timer); this.waiters.delete(wake); resolve(e); }
            };
            const timer = setTimeout(() => {
                this.waiters.delete(wake);
                reject(new Error(`Timed out after ${timeoutMs} ms waiting for ${description}; last effect event: ${JSON.stringify(this.latest())}`));
            }, timeoutMs);
            this.waiters.add(wake);
        });
    }
}

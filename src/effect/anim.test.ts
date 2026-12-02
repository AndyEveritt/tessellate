// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later

import { beforeEach, describe, expect, it } from "vitest";
import { Animator, MARK_MS, SETTLE_MS, significant, type AnimHost, type AnimWindow, type Rect } from "./anim.js";

interface FakeWindow extends AnimWindow {
    caption: string;
    geometry: Rect;
    managed: boolean;
    normalWindow: boolean;
    internalWindow: unknown;
    outline: boolean;
    deleted: boolean;
    visible: boolean;
    fullScreen: boolean;
    minimized: boolean;
    move: boolean;
    resize: boolean;
}

const rect = (x: number, y: number, width: number, height: number): Rect => ({ x, y, width, height });

function win(caption: string, geometry = rect(0, 0, 800, 600)): FakeWindow {
    return {
        caption, geometry, managed: true, normalWindow: true, internalWindow: null, outline: false,
        deleted: false, visible: true, fullScreen: false, minimized: false, move: false, resize: false,
    };
}

/** A host that records calls; animations run until `end`ed. */
class FakeHost implements AnimHost<FakeWindow> {
    time = 1000;
    speed = 250;
    next = 1;
    readonly live = new Map<number, FakeWindow>();
    readonly calls: string[] = [];
    readonly events: { ev: string; window: string; extra: Record<string, unknown> }[] = [];
    now() { return this.time; }
    duration() { return this.speed; }
    animate(window: FakeWindow, from: Rect, to: Rect, duration: number) {
        const ids = [this.next++, this.next++];
        for (const id of ids) this.live.set(id, window);
        this.calls.push(`animate ${window.caption} ${JSON.stringify([from, to])} ${duration}`);
        return ids;
    }
    retarget(ids: number[], to: Rect) {
        this.calls.push(`retarget ${ids.join()} ${JSON.stringify(to)}`);
        return ids.every((id) => this.live.has(id));
    }
    cancel(ids: number[]) {
        for (const id of ids) this.live.delete(id);
        this.calls.push(`cancel ${ids.join()}`);
    }
    log(ev: string, window: FakeWindow, extra: Record<string, unknown>) {
        this.events.push({ ev, window: window.caption, extra });
    }
    reasons() { return this.events.filter((e) => e.ev === "skip" || e.ev === "cancel").map((e) => e.extra.reason); }
}

describe("tessellate-anim's Animator", () => {
    let host: FakeHost;
    let anim: Animator<FakeWindow>;
    /** Moves w to `to` as KWin would, and tells the animator. */
    const change = (w: FakeWindow, to: Rect) => {
        const old = w.geometry;
        w.geometry = to;
        anim.geometryChanged(w, old);
    };

    beforeEach(() => {
        host = new FakeHost();
        anim = new Animator(host);
    });

    it("animates a normal window from its old frame to the new one, at the animation speed", () => {
        const a = win("a");
        change(a, rect(800, 0, 800, 600));
        expect(host.calls).toEqual([`animate a ${JSON.stringify([rect(0, 0, 800, 600), rect(800, 0, 800, 600)])} 250`]);
        expect(anim.animating(a)).toBe(true);
        anim.ended(a);
        expect(anim.animating(a)).toBe(false);
    });

    it("retargets a running animation on the next change, however small, and starts again once it has ended", () => {
        const a = win("a");
        change(a, rect(0, 0, 400, 600));
        change(a, rect(0, 0, 401, 600));
        expect(host.calls[1]).toBe(`retarget 1,2 ${JSON.stringify(rect(0, 0, 401, 600))}`);
        // KWin ended it (retarget fails) before it heard: a new one, from the frame shown.
        host.live.clear();
        change(a, rect(0, 0, 800, 600));
        expect(host.calls.slice(2)).toEqual([
            `retarget 1,2 ${JSON.stringify(rect(0, 0, 800, 600))}`,
            "cancel 1,2",
            `animate a ${JSON.stringify([rect(0, 0, 401, 600), rect(0, 0, 800, 600)])} 250`,
        ]);
    });

    it("skips small changes, empty frames and instant animation speed", () => {
        expect(significant(rect(0, 0, 100, 100), rect(2, 0, 98, 100))).toBe(false);
        expect(significant(rect(0, 0, 100, 100), rect(0, 0, 100, 103))).toBe(true);
        const a = win("a");
        change(a, rect(2, 2, 798, 598));
        a.geometry = rect(0, 0, 0, 0);
        change(a, rect(0, 0, 800, 600));
        host.speed = 1;
        change(a, rect(800, 0, 800, 600));
        expect(host.reasons()).toEqual(["small", "empty", "instant"]);
        expect(host.calls).toEqual([]);
    });

    it("skips windows that aren't managed normal windows, or are hidden or fullscreen", () => {
        const cases: Partial<FakeWindow>[] = [
            { normalWindow: false }, { managed: false }, { internalWindow: {} }, { outline: true }, { deleted: true },
            { visible: false }, { minimized: true }, { fullScreen: true },
        ];
        for (const props of cases) change({ ...win("x"), ...props }, rect(800, 0, 800, 600));
        // Internal windows move often (the focus frame): not logged.
        expect(host.reasons()).toEqual(["hidden", "hidden", "fullScreen"]);
        expect(host.calls).toEqual([]);
    });

    it("skips every window during an interactive move or resize, and changes just after a resize", () => {
        const [a, b] = [win("a"), win("b", rect(800, 0, 800, 600))];
        change(b, rect(900, 0, 700, 600));
        a.resize = true;
        anim.interactiveStarted(a);
        change(a, rect(0, 0, 900, 600));
        // b follows a's edge: the running animation stops, b shows its frame.
        change(b, rect(1000, 0, 600, 600));
        a.resize = false;
        anim.interactiveFinished(a);
        host.time += SETTLE_MS - 1;
        change(a, rect(0, 0, 1000, 600));
        host.time += 2;
        change(a, rect(0, 0, 500, 600));
        expect(host.reasons()).toEqual(["interactive", "interactive", "settling"]);
        expect(host.calls.at(-1)).toMatch(/^animate a /);
        // A move stops the window's animation; no settling after it, so the drop animates at once.
        a.move = true;
        anim.interactiveStarted(a);
        expect(anim.animating(a)).toBe(false);
        a.move = false;
        anim.interactiveFinished(a);
        change(a, rect(0, 0, 800, 600));
        expect(host.calls.at(-1)).toMatch(/^animate a /);
    });

    it("leaves maximise, fullscreen, unminimise and opening changes to other effects, within a second of the mark", () => {
        const a = win("a");
        change(a, rect(0, 0, 400, 600));
        anim.mark(a, "maximize");
        expect(anim.animating(a)).toBe(false);
        change(a, rect(0, 0, 1600, 900));
        change(a, rect(0, 0, 800, 600));
        expect(host.calls.at(-1)).toMatch(/^animate a /);
        anim.ended(a);
        for (const reason of ["fullScreenChange", "unminimize", "added"] as const) {
            anim.mark(a, reason);
            change(a, rect(0, 0, 400, 300));
            change(a, rect(0, 0, 800, 600));
            anim.ended(a);
        }
        anim.mark(a, "added");
        host.time += MARK_MS + 1;
        change(a, rect(0, 0, 400, 300));
        expect(host.reasons()).toEqual(["maximize", "maximize", "fullScreenChange", "unminimize", "added"]);
        expect(host.calls.filter((c) => c.startsWith("animate"))).toHaveLength(6);
    });

    it("forgets a window that closes, mid-animation or mid-move", () => {
        const a = win("a");
        change(a, rect(0, 0, 400, 600));
        a.move = true;
        anim.interactiveStarted(a);
        anim.closed(a);
        expect(anim.animating(a)).toBe(false);
        const b = win("b");
        change(b, rect(0, 0, 400, 600));
        expect(host.calls.at(-1)).toMatch(/^animate b /);
    });
});

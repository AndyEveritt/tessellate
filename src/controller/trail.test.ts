// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// PLAN.md D17 against the fake KWin: Meta+arrow right after the opposite
// one goes back to the window it came from, and what ends that.

import type { Window } from "kwin-api";
import { describe, expect, it } from "vitest";
import { setup } from "./setup.testing.js";

const TWO_OUTPUTS = [
    { name: "Virtual-0", geometry: { x: 0, y: 0, width: 1600, height: 900 } },
    { name: "Virtual-1", geometry: { x: 1600, y: 0, width: 1600, height: 900 } },
];

/** A controller on two outputs, captions opened in turn on output o, and press(dir) for Tessellate Focus dir. */
function keys() {
    const t = setup({ outputs: TWO_OUTPUTS, desktops: 2 });
    const openAll = (captions: string[], o = 0): Window[] =>
        captions.map((c) => {
            const w = t.open(c, { output: t.kwin.outputs[o] });
            t.settle();
            return w;
        });
    const press = (...dirs: string[]): (string | undefined)[] =>
        dirs.map((d) => {
            t.controller.trigger(d.startsWith("Tessellate") ? d : `Tessellate Focus ${d}`);
            t.settle();
            return t.kwin.workspace.activeWindow?.caption;
        });
    /** row[a, column[b, c]] with c focused: the user's example. */
    const example = () => {
        const [a, b, c] = openAll(["a", "b", "c"]);
        expect(t.tree()).toBe("row[a, column[b, c]]");
        return { a: a!, b: b!, c: c! };
    };
    return { ...t, openAll, press, example };
}

describe("D17: Meta+arrow back the way it came", () => {
    it("the user's example: row[a, column[b, c*]], Left gives a, Right gives c again, where the walk alone gives b", () => {
        const t = keys();
        t.example();
        expect(t.press("Left", "Right")).toEqual(["a", "c"]);
        // Retraced, the next Right is the walk's again (none: c is at the edge, and no window on the other screen).
        expect(t.press("Left", "Right", "Right")).toEqual(["a", "c", "c"]);
    });

    it("retraces a chain of jumps newest first, then walks on", () => {
        const t = keys();
        t.example();
        // c Up b, b Left a; then Right goes back to b, Down to c.
        expect(t.press("Up", "Left", "Right", "Down")).toEqual(["b", "a", "b", "c"]);
        // Not the opposite: a new chain from where focus is.
        expect(t.press("Left", "Up", "Down", "Right")).toEqual(["a", "a", "a", "c"]);
    });

    it("not across screens: after a press onto another screen, the opposite arrow walks that screen's tree", () => {
        const t = keys();
        const [, b] = t.openAll(["a", "b"]);
        const [, y] = t.openAll(["x", "y"], 1);
        t.kwin.activate(y!);
        t.kwin.activate(b!);
        t.settle();
        // b Right: y, the other screen's last focused; Left walks to x beside it, not back to b; Left again,
        // past the edge, gives the first screen's last focused: b, the window it left.
        expect(t.press("Right", "Left", "Left")).toEqual(["y", "x", "b"]);
    });

    it("onto a screen with no window, where KWin activates its desktop: the opposite arrow is the edge rule's, not a retrace", () => {
        const t = keys();
        // row[a, column[b, c]] on the right screen, c focused; the left one empty.
        const [a] = t.openAll(["a", "b", "c"], 1);
        // Switch to Screen activates the screen's desktop window (KWIN-NOTES.md 139), a window Tessellate ignores.
        const desktop = t.kwin.addWindow({ caption: "desktop 0", output: t.kwin.outputs[0], type: { desktopWindow: true, normalWindow: false } });
        expect(t.press("Left", "Left")).toEqual(["a", "a"]);
        expect(t.kwin.plasma).toEqual(["slotSwitchToLeftScreen"]);
        t.kwin.activate(desktop);
        t.settle();
        // Right: the right screen's last focused, a; Right again walks from a, to b, not back to c.
        expect(t.press("Right", "Right")).toEqual(["a", "b"]);
        expect(a!.output.name).toBe("Virtual-1");
    });

    it("a press onto another screen ends the chain made before it: back on the first screen, the arrows walk", () => {
        const t = keys();
        t.openAll(["x"]);
        // row[a, column[b, c]] on the right screen, c focused.
        t.openAll(["a", "b", "c"], 1);
        expect(t.tree(1)).toBe("row[a, column[b, c]]");
        expect(t.kwin.workspace.activeWindow?.caption).toBe("c");
        // c Left a, a Left x on the other screen; Right comes back to a by the edge rule, and Right again walks to b,
        // where the chain c to a, had it lasted, would go back to c.
        expect(t.press("Left", "Left", "Right", "Right")).toEqual(["a", "x", "a", "b"]);
    });

    describe("with floating windows (D15)", () => {
        /** row[a, column[b, c]], c focused, and a floating dialog f left of the column, nearer b's height than c's. */
        const floating = () => {
            const t = keys();
            const w = t.example();
            const f = t.open("f", { type: { transient: true }, frame: { x: 450, y: 330, width: 300, height: 200 } });
            t.settle();
            t.kwin.activate(w.c);
            t.settle();
            return { ...t, ...w, f };
        };

        it("tiled to floating and back: c Left gives f, Right gives c again, where from f the nearest is b", () => {
            const t = floating();
            expect(t.press("Left", "Right")).toEqual(["f", "c"]);
            t.kwin.activate(t.f);
            t.settle();
            expect(t.press("Right")).toEqual(["b"]);
        });

        it("floating to tiled and back; never to a floating window minimised, closed or now on another desktop", () => {
            const t = floating();
            t.kwin.activate(t.f);
            t.settle();
            expect(t.press("Right", "Left")).toEqual(["b", "f"]);
            const gone: ((f: Window) => void)[] = [
                (f) => {
                    f.minimized = true;
                },
                (f) => {
                    f.desktops = [t.kwin.desktops[1]!];
                },
                (f) => f.closeWindow(),
            ];
            for (const away of gone) {
                t.kwin.activate(t.f);
                t.settle();
                expect(t.press("Right")).toEqual(["b"]);
                away(t.f);
                // Then Left walks: past f, to a.
                expect(t.press("Left")).toEqual(["a"]);
                if (away !== gone[2]) {
                    t.f.minimized = false;
                    t.f.desktops = [t.kwin.desktops[0]!];
                    t.settle();
                }
            }
        });
    });

    const events: [string, (t: ReturnType<typeof keys>, w: { a: Window; b: Window; c: Window }) => void][] = [
        ["a click on another window and back", (t, w) => {
            t.kwin.activate(w.b);
            t.kwin.activate(w.a);
        }],
        ["the origin minimised and back", (t, w) => {
            w.c.minimized = true;
            t.settle();
            w.c.minimized = false;
            t.kwin.activate(w.a);
        }],
        ["a selection grown and shrunk", (t) => void t.press("Tessellate Grow Selection", "Tessellate Shrink Selection")],
        ["monocle on and off", (t) => void t.press("Tessellate Toggle Monocle", "Tessellate Toggle Monocle")],
        ["a move and its undo", (t) => void t.press("Tessellate Move Right", "Tessellate Move Left")],
    ];
    it.each(events)("after %s, Right is the walk's: b", (_name, event) => {
        const t = keys();
        const w = t.example();
        expect(t.press("Left")).toEqual(["a"]);
        event(t, w);
        t.settle();
        expect(t.press("Right")).toEqual(["b"]);
    });

    it("keeps the chain through a press that goes nowhere (Up from a: no window, no screen)", () => {
        const t = keys();
        t.example();
        expect(t.press("Left", "Up", "Right")).toEqual(["a", "a", "c"]);
    });

    it("not from a selection (D11's narrowing included) nor in monocle", () => {
        const t = keys();
        t.example();
        // column[b, c] selected from c: Left walks to a; Right walks back in, to b.
        expect(t.press("Tessellate Grow Selection", "Left", "Right")).toEqual(["c", "a", "b"]);
        const m = keys();
        m.example();
        expect(m.press("Tessellate Toggle Monocle", "Left", "Right")).toEqual(["c", "b", "c"]);
    });

    it("not to a window that has closed: the walk instead", () => {
        const t = keys();
        const { c } = t.example();
        t.press("Up");
        c.closeWindow();
        t.settle();
        expect(t.press("Down")).toEqual(["b"]);
    });
});

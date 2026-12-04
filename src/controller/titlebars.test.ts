// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The hideTitleBars setting: tiled windows lose their title bars
// (Window.noBorder), and every window gets back the one it had as it
// leaves the layouts, as tiling goes off, as the setting does and as
// Tessellate stops (Driver.hideTitleBar, giveBackTitleBars).

import type { Window } from "kwin-api";
import { describe, expect, it } from "vitest";
import type { ControllerOptions } from "./index.js";
import { HIDERS_KEY } from "./memory.js";
import { DEFAULT_SETTINGS } from "./settings.js";
import { setup } from "./setup.testing.js";

const TITLE_BAR = 30;
const ON: Partial<ControllerOptions> = { settings: { hideTitleBars: true } };

/** Whether KWin draws w's title bar: its frame is taller than its client area. */
const titled = (w: Window) => w.frameGeometry.height !== w.clientGeometry.height;

/** row[a, b] of windows KWin decorates, with the setting on unless `options` say otherwise. */
function two(options: Partial<ControllerOptions> = ON, opts = {}) {
    const t = setup(opts, undefined, options);
    const a = t.open("a", { titleBar: TITLE_BAR });
    const b = t.open("b", { titleBar: TITLE_BAR });
    t.settle();
    const shortcut = (name: string) => {
        t.controller.trigger(`Tessellate ${name}`);
        t.settle();
    };
    return { ...t, a, b, shortcut };
}

describe("Controller: hiding title bars", () => {
    it("leaves them by default", () => {
        const t = two({ settings: {} });
        expect([t.tree(), t.a.noBorder, t.b.noBorder, titled(t.a), titled(t.b)]).toEqual(["row[a, b]", false, false, true, true]);
    });

    it("hides them on tiled windows, which fill their tiles, in the configure that tiles a new window", () => {
        const t = two();
        expect([t.tree(), t.a.noBorder, t.b.noBorder, titled(t.a), titled(t.b)]).toEqual(["row[a, b]", true, true, false, false]);
        const c = t.open("c", { titleBar: TITLE_BAR });
        t.settle();
        expect([t.tree(), c.noBorder, titled(c), c.clientGeometry]).toEqual(["row[a, column[b, c]]", true, false, c.frameGeometry]);
        // One configure: its tile and its decoration together.
        expect(t.kwin.configures(c)).toHaveLength(1);
    });

    it("hides them on every member of a stack and in monocle", () => {
        const t = two();
        t.shortcut("Toggle Stack");
        t.shortcut("Toggle Monocle");
        const c = t.open("c", { titleBar: TITLE_BAR });
        t.settle();
        expect([t.a.noBorder, t.b.noBorder, c.noBorder]).toEqual([true, true, true]);
    });

    it("keeps a stack's hidden members without their title bars as its tabs switch: no title bar is given back and hidden again", () => {
        const t = setup({}, undefined, ON);
        const a = t.open("a", { titleBar: TITLE_BAR });
        t.settle();
        t.controller.trigger("Tessellate Toggle Stack");
        t.settle();
        const b = t.open("b", { titleBar: TITLE_BAR });
        t.settle();
        expect(t.tree()).toBe("column[_, a+b]");
        const writes: boolean[] = [];
        for (const w of [a, b]) {
            let value = w.noBorder;
            Object.defineProperty(w, "noBorder", {
                configurable: true,
                get: () => value,
                set: (v: boolean) => {
                    writes.push(v);
                    value = v;
                },
            });
        }
        const shown: string[] = [];
        for (let i = 0; i < 3; i++) {
            t.controller.trigger("Tessellate Next");
            t.settle();
            shown.push(a.minimized ? "b" : "a");
            expect([a.noBorder, b.noBorder]).toEqual([true, true]);
        }
        expect(shown).toEqual(["a", "b", "a"]);
        expect(writes).toEqual([]);
    });

    it("gives the title bar back to a window floated by Meta+F, and hides it again as it is tiled", () => {
        const t = two();
        t.shortcut("Toggle Float");
        expect([t.tree(), t.b.noBorder, titled(t.b), t.a.noBorder]).toEqual(["a", false, true, true]);
        t.shortcut("Toggle Float");
        expect([t.tree(), t.b.noBorder, titled(t.b)]).toEqual(["row[a, b]", true, false]);
    });

    it("gives them back as tiling goes off on the desktop (Meta+Y), and hides them as it comes back on", () => {
        const t = two();
        t.shortcut("Toggle Tiling");
        expect([t.tree(), t.a.noBorder, t.b.noBorder, titled(t.a)]).toEqual(["empty", false, false, true]);
        t.shortcut("Toggle Tiling");
        expect([t.tree(), t.a.noBorder, t.b.noBorder]).toEqual(["row[a, b]", true, true]);
    });

    it("follows the setting: off gives them all back, on hides them on screen at once and elsewhere when shown", () => {
        const t = two({ settings: {} }, { desktops: 2 });
        const [one, other] = t.kwin.desktops;
        t.kwin.setCurrentDesktop(other!);
        const c = t.open("c", { titleBar: TITLE_BAR, desktops: [other!] });
        t.settle();
        t.kwin.setCurrentDesktop(one!);
        t.settle();
        t.controller.configure({ ...DEFAULT_SETTINGS, hideTitleBars: true });
        t.settle();
        expect([t.a.noBorder, t.b.noBorder, c.noBorder]).toEqual([true, true, false]);
        t.kwin.setCurrentDesktop(other!);
        t.settle();
        expect(c.noBorder).toBe(true);
        t.controller.configure({ ...DEFAULT_SETTINGS, hideTitleBars: false });
        t.settle();
        expect([t.a.noBorder, t.b.noBorder, c.noBorder, titled(t.a), titled(c)]).toEqual([false, false, false, true, true]);
    });

    it("gives them back as Tessellate stops", () => {
        const t = two();
        t.controller.dispose();
        t.kwin.flush();
        expect([t.a.noBorder, t.b.noBorder, titled(t.a), titled(t.b)]).toEqual([false, false, true, true]);
    });

    it("never touches a window that draws its own title bar, or one whose title bar someone else hid", () => {
        const t = setup({}, undefined, ON);
        const own = t.open("own");
        const bare = t.open("bare", { titleBar: TITLE_BAR });
        bare.noBorder = true;
        t.settle();
        expect([t.tree(), own.noBorder, bare.noBorder]).toEqual(["row[own, bare]", false, true]);
        t.controller.trigger("Tessellate Toggle Float");
        t.settle();
        expect(bare.noBorder).toBe(true);
        t.controller.dispose();
        expect([own.noBorder, bare.noBorder]).toEqual([false, true]);
    });

    it("leaves a title bar given back while tiled (the window menu) till the window leaves the layout", () => {
        const t = two();
        t.b.noBorder = false;
        t.open("c", { titleBar: TITLE_BAR });
        t.settle();
        expect([t.tree(), t.b.noBorder]).toEqual(["row[a, column[b, c]]", false]);
        t.kwin.activate(t.b);
        t.shortcut("Toggle Float");
        t.shortcut("Toggle Float");
        expect(t.b.noBorder).toBe(true);
    });

    it("gives it back to a maximised window, unless KWin hides the title bars of maximised windows itself", () => {
        for (const kwinHides of [false, true]) {
            const t = two({ settings: { hideTitleBars: true }, borderlessMaximized: () => kwinHides });
            t.b.setMaximize(true, true);
            t.settle();
            // KWin's option: it hid the title bar as it maximised, and gives it back as it unmaximises (Window::changeMaximize).
            expect([t.tree(), t.b.noBorder]).toEqual(["a", kwinHides]);
        }
    });

    it("keeps it hidden while the window is dragged, and gives it back if it is dropped floating", () => {
        const t = two();
        const f = t.b.frameGeometry;
        t.kwin.startMove(t.b, { x: f.x + 100, y: f.y + 10 });
        t.kwin.stepMove(t.b, { x: f.x + 300, y: f.y + 200 });
        t.settle();
        expect(t.b.noBorder).toBe(true);
        t.controller.trigger("Tessellate Toggle Float");
        t.settle();
        expect(t.b.noBorder).toBe(true);
        t.kwin.finishMove(t.b);
        t.settle();
        expect([t.tree(), t.b.noBorder]).toEqual(["a", false]);
    });
});

/** A state file in memory, as StateFile keeps its values: by key. */
function memoryFile(values: Record<string, string> = {}) {
    const map = new Map(Object.entries(values));
    return { read: (key: string) => map.get(key) ?? "", save: (key: string, value: string) => void map.set(key, value), map };
}

/** The apps the state file says hid their title bars last, as `app:hider`. */
function hidersIn(file: ReturnType<typeof memoryFile>): string[] {
    const raw = file.map.get(HIDERS_KEY) ?? "";
    return raw === "" ? [] : (JSON.parse(raw) as { apps: [string, string][] }).apps.map(([app, by]) => `${app}:${by}`);
}

/**
 * A controller whose state file says Tessellate hid kate's title bars last
 * and the user konsole's, with the setting as `settings` say (on by
 * default); reopen(caption, app) opens a window of app as KWin restores it
 * from session data: without its title bar (KWIN-NOTES.md 195).
 */
function restored(settings: Partial<ControllerOptions["settings"]> = { hideTitleBars: true }) {
    const file = memoryFile({ [HIDERS_KEY]: JSON.stringify({ version: 1, apps: [["kate", "tessellate"], ["konsole", "user"]] }) });
    const t = setup({}, undefined, { settings, store: file });
    const reopen = (caption: string, app: string, titleBar = TITLE_BAR) => {
        const w = t.open(caption, { titleBar, noBorder: true, type: { resourceClass: app } });
        t.settle();
        return w;
    };
    const shortcut = (name: string) => {
        t.controller.trigger(`Tessellate ${name}`);
        t.settle();
    };
    return { ...t, file, reopen, shortcut };
}

describe("Controller: title bars left hidden by an earlier session (driver/hiders.ts)", () => {
    it("notes Tessellate as an app's last hider as it hides one, and the user as the window menu hides or gives back one", () => {
        const file = memoryFile();
        const t = setup({}, undefined, { ...ON, store: file });
        const a = t.open("a", { titleBar: TITLE_BAR, type: { resourceClass: "kate" } });
        t.settle();
        expect(hidersIn(file)).toEqual(["kate:tessellate"]);
        const c = t.open("c", { titleBar: TITLE_BAR, type: { resourceClass: "konsole" } });
        t.settle();
        t.controller.trigger("Tessellate Toggle Float");
        t.settle();
        c.noBorder = true;
        t.settle();
        expect(hidersIn(file)).toEqual(["kate:tessellate", "konsole:user"]);
        a.noBorder = false;
        t.settle();
        expect(hidersIn(file)).toEqual(["konsole:user", "kate:user"]);
    });

    it("never notes KWin hiding a maximised window's title bar itself", () => {
        const file = memoryFile();
        const t = setup({}, undefined, { borderlessMaximized: () => true, store: file });
        const a = t.open("a", { titleBar: TITLE_BAR, type: { resourceClass: "kate" } });
        t.settle();
        a.setMaximize(true, true);
        // KWin's option hides it as it maximises (X11Window::changeMaximize, XdgToplevelWindow::maximize).
        a.noBorder = true;
        t.settle();
        expect(hidersIn(file)).toEqual([]);
    });

    it("gives a window of an app Tessellate hid last its title bar back as it is floated, keeping it hidden while tiled", () => {
        const t = restored();
        const k = t.reopen("k", "kate");
        expect([t.tree(), k.noBorder]).toEqual(["k", true]);
        t.shortcut("Toggle Float");
        expect([t.tree(), k.noBorder, titled(k)]).toEqual(["empty", false, true]);
    });

    it("gives it back as tiling goes off (Meta+Y), as Tessellate stops, and at once with the setting off", () => {
        const y = restored();
        const k = y.reopen("k", "kate");
        y.shortcut("Toggle Tiling");
        expect([k.noBorder, titled(k)]).toEqual([false, true]);
        const stop = restored();
        const s = stop.reopen("s", "kate");
        stop.controller.dispose();
        stop.kwin.flush();
        expect([s.noBorder, titled(s)]).toEqual([false, true]);
        const off = restored({});
        const o = off.reopen("o", "kate");
        expect([off.tree(), o.noBorder, titled(o)]).toEqual(["o", false, true]);
    });

    it("gives it back as the setting goes off", () => {
        const t = restored();
        const k = t.reopen("k", "kate");
        t.controller.configure({ ...DEFAULT_SETTINGS, hideTitleBars: false });
        t.settle();
        expect([k.noBorder, titled(k)]).toEqual([false, true]);
    });

    it("never takes one of an app the user hid last, or of an app it doesn't know, nor a window that draws its own title bar", () => {
        const t = restored();
        const user = t.reopen("user", "konsole");
        const unknown = t.reopen("unknown", "dolphin");
        const own = t.open("own", { type: { resourceClass: "kate" } });
        t.settle();
        expect(t.tree()).toBe("row[user, column[unknown, own]]");
        t.controller.dispose();
        t.kwin.flush();
        expect([user.noBorder, unknown.noBorder, own.noBorder, titled(own)]).toEqual([true, true, false, false]);
    });

    it("keeps the record across a restart, through the state file", () => {
        const file = memoryFile();
        const first = setup({}, undefined, { ...ON, store: file });
        first.open("a", { titleBar: TITLE_BAR, type: { resourceClass: "kate" } });
        first.settle();
        first.controller.dispose();
        const next = setup({}, undefined, { store: file });
        const k = next.open("k", { titleBar: TITLE_BAR, noBorder: true, type: { resourceClass: "kate" } });
        next.settle();
        expect([k.noBorder, titled(k)]).toEqual([false, true]);
    });
});

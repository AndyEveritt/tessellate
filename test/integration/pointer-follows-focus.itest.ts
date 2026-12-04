// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The pointerFollowsFocus setting (src/controller/pointer.ts) in a real
// KWin: KWin's MoveMouseToFocus, with no key, triggered over D-Bus
// (KWIN-NOTES.md 192), and the pointer after Tessellate's keyboard
// actions, KWin's Switch to Screen and desktop switches, a click, and with
// the setting off. Every assertion is on the pointer and focus as the
// probe reports them.

import { rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
    globalShortcuts, inputFor, KWinSession, openTestWindow, Probe, REPO_ROOT, screenshot, tilesFilled, windowByCaption,
    type InputClient, type ProbeState, type Rect,
} from "../harness/index.js";
import { installPackage, messagesFromPackage, run, STARTED, until } from "../harness/package.js";
import { describeWithKWin } from "../harness/require-kwin.js";

type Point = { x: number; y: number };
const centre = (r: Rect): Point => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
const near = (a: Point, b: Point) => Math.abs(a.x - b.x) <= 1 && Math.abs(a.y - b.y) <= 1;

describeWithKWin("the pointer following focus in a real KWin", () => {
    let session: KWinSession;
    let probe: Probe;
    let input: InputClient;

    const frame = (s: ProbeState, caption: string): Rect => windowByCaption(s, caption)!.frame;
    const active = (caption: string) => probe.waitFor((s) => windowByCaption(s, caption)?.id === s.activeWindow, { description: `${caption} active` });
    /** Waits until the pointer is at p. */
    const pointerAt = (p: Point, since?: number) => probe.waitFor((s) => near(s.cursor, p), { since, description: `the pointer at ${p.x},${p.y}` });
    /** Waits until the pointer is at the centre of caption's frame, with every window in its tile. */
    const pointerIn = (caption: string) =>
        probe.waitFor((s) => tilesFilled(s) && near(s.cursor, centre(frame(s, caption))), { description: `the pointer at the centre of ${caption}` });
    /** Moves the pointer to p, as the user would, and waits until the probe reports it there. */
    async function place(p: Point): Promise<void> {
        const m = probe.mark();
        await input.move(p);
        await pointerAt(p, m);
    }
    /** Whether the pointer was anywhere but at one of `at` in a report since mark m (a fresh one included). */
    async function strayedSince(m: number, at: Point[]): Promise<boolean> {
        await probe.dump();
        return probe.waitFor((s) => !at.some((p) => near(s.cursor, p)), { since: m, timeoutMs: 1 }).then(() => true, () => false);
    }

    beforeAll(async () => {
        const data = path.join(REPO_ROOT, "test-artifacts/.build/pointer-follows-focus-data");
        rmSync(data, { recursive: true, force: true });
        const mainQml = await installPackage(data);
        session = await KWinSession.start({
            name: "pointer-follows-focus", outputs: 2, width: 1600, height: 900,
            kwinrc: ["[Script-tessellate]", "pointerFollowsFocus=true", "debug=true"],
        });
        probe = await Probe.load(session);
        // No key on KWin's action, as for a user who took Meta+F5 for something else: invokeShortcut needs none.
        await session.bus.call("org.kde.kglobalaccel", "/kglobalaccel", "org.kde.KGlobalAccel.setForeignShortcut", ["['kwin', 'MoveMouseToFocus', '', '']", "@ai []"]);
        await session.loadScript(mainQml, "tessellate");
        await until(session, STARTED, () => session.lines.some((l) => l.endsWith(STARTED)));
        input = await inputFor(session);
    });

    afterAll(async () => {
        await session?.stop();
    });

    it("KWin's MoveMouseToFocus, with no key, puts the pointer at the active window's centre when invoked over D-Bus", async () => {
        const keys = (await globalShortcuts(session.bus)).find((s) => s.component === "kwin" && s.action === "MoveMouseToFocus")?.keys;
        expect(keys).toEqual([]);
        await openTestWindow(session, { title: "a", width: 400, height: 300 }, probe);
        const s = await probe.waitFor((x) => tilesFilled(x) && !!windowByCaption(x, "a"), { description: "a tiled" });
        await place({ x: 2400, y: 450 });
        await session.bus.call("org.kde.kglobalaccel", "/component/kwin", "org.kde.kglobalaccel.Component.invokeShortcut", ["'MoveMouseToFocus'"]);
        await pointerAt(centre(frame(s, "a")));
    });

    it("follows Meta+arrow focus to the neighbour, and stays where it is when it is over the window already", async () => {
        await openTestWindow(session, { title: "b", width: 400, height: 300 }, probe);
        await probe.waitFor((x) => tilesFilled(x) && x.windows.filter((w) => w.caption === "a" || w.caption === "b").length === 2 && frame(x, "a").width < 800, { description: "a and b side by side" });
        await active("b");
        await place({ x: 2400, y: 450 });
        await session.invokeShortcut("Tessellate Focus Left");
        await active("a");
        await pointerIn("a");
        await screenshot(session, "1-followed-focus");

        // Over b already: Meta+Right focuses b and leaves the pointer where it is.
        const s = probe.latest();
        const over = { x: frame(s, "b").x + 40, y: frame(s, "b").y + 40 };
        await place(over);
        const m = probe.mark();
        await session.invokeShortcut("Tessellate Focus Right");
        await active("b");
        // Then back to a, which moves it: had the first warped it, a report since m shows it elsewhere.
        await session.invokeShortcut("Tessellate Focus Left");
        await active("a");
        const t = await pointerIn("a");
        expect(await strayedSince(m, [over, centre(frame(t, "a"))])).toBe(false);
    });

    it("follows the focused window moved to another screen, once it is there", async () => {
        await session.invokeShortcut("Tessellate Move to Screen Right");
        const s = await probe.waitFor((x) => tilesFilled(x) && windowByCaption(x, "a")!.frame.x >= 1600, { description: "a on Virtual-1" });
        await active("a");
        await pointerIn("a");
        expect(near(probe.latest().cursor, centre(frame(s, "a")))).toBe(true);
        await screenshot(session, "2-followed-move");
    });

    it("never moves for a click", async () => {
        const s = probe.latest();
        const at = { x: frame(s, "b").x + 60, y: frame(s, "b").y + 60 };
        await place(at);
        const m = probe.mark();
        await input.click(at);
        await active("b");
        expect(await strayedSince(m, [at])).toBe(false);
    });

    it("follows focus onto another screen: KWin's Switch to Screen, and an activation from outside, as Alt+Tab's", async () => {
        // The pointer over b on Virtual-0, b focused (the click above); a is alone on Virtual-1.
        await session.invokeShortcut("Switch to Screen to the Right");
        await active("a");
        await pointerIn("a");
        await probe.invoke("activate", { caption: "b" });
        await active("b");
        await pointerIn("b");
    });

    it("follows KWin's desktop switches to the window focused there, unless it is over it already; an empty screen's centre, but an empty desktop leaves it on its screen", async () => {
        const first = probe.latest().currentDesktop!;
        const two = String(await probe.invoke("createDesktop", { name: "Two" }));
        const three = String(await probe.invoke("createDesktop", { name: "Three" }));
        await openTestWindow(session, { title: "d", width: 400, height: 300 }, probe);
        await active("d");
        await probe.invoke("setWindowDesktops", { caption: "d", desktops: [two] });
        await probe.waitFor((s) => tilesFilled(s) && frame(s, "b").width > 1000, { description: "b alone on Virtual-0" });
        // In the gap at the screen's corner: over no window, on Virtual-0.
        await place({ x: 2, y: 2 });
        await session.invokeShortcut("Switch One Desktop to the Right");
        await probe.waitFor((s) => s.currentDesktop === two, { description: "desktop Two" });
        await active("d");
        await pointerIn("d");
        await screenshot(session, "3-followed-desktop-switch");

        // Back to the first desktop with the pointer over b's place: b gets focus, and the pointer stays.
        const over = { x: 200, y: 200 };
        await place(over);
        let m = probe.mark();
        await session.invokeShortcut("Switch One Desktop to the Left");
        await probe.waitFor((s) => s.currentDesktop === first, { description: "the first desktop" });
        await active("b");
        expect(await strayedSince(m, [over])).toBe(false);

        // Any switch, here a script's as a pager's: the empty desktop has nothing to focus, and the pointer is on
        // the screen KWin would centre it in already (a pointer motion makes its screen active), so it stays (Q34).
        const here = { x: 100, y: 100 };
        await place(here);
        m = probe.mark();
        await probe.invoke("setDesktop", { desktop: three });
        await probe.waitFor((s) => s.currentDesktop === three && s.activeWindow === null, { description: "desktop Three, nothing focused" });
        expect(await strayedSince(m, [here])).toBe(false);

        // On Two, d gets focus with the pointer over it already, so it stays.
        m = probe.mark();
        await probe.invoke("setDesktop", { desktop: two });
        await active("d");
        expect(await strayedSince(m, [here])).toBe(false);
        // Virtual-1 is empty there: Meta+Right from d focuses that screen, and the pointer goes to its centre.
        await session.invokeShortcut("Tessellate Focus Right");
        await pointerAt({ x: 2400, y: 450 });

        await place(over);
        m = probe.mark();
        await probe.invoke("setDesktop", { desktop: first });
        await probe.waitFor((s) => s.currentDesktop === first, { description: "the first desktop again" });
        await active("b");
        expect(await strayedSince(m, [over])).toBe(false);
    });

    it("never moves with the setting off", async () => {
        const env = { XDG_CONFIG_HOME: session.dirs.config, DBUS_SESSION_BUS_ADDRESS: session.bus.address };
        await run("kwriteconfig6", ["--file", "kwinrc", "--group", "Script-tessellate", "--key", "pointerFollowsFocus", "false"], env);
        // Tessellate rereads kwinrc within a second and, with debug on, logs the settings it applies.
        await until(session, "the setting off", () => session.lines.some((l) => l.includes("Tessellate debug: settings") && l.includes('"pointerFollowsFocus":false')));
        const at = { x: 800, y: 450 };
        await place(at);
        const m = probe.mark();
        await session.invokeShortcut("Tessellate Focus Right");
        await active("a");
        expect(await strayedSince(m, [at])).toBe(false);
        expect([messagesFromPackage(session), session.lines.filter((l) => l.includes("could not move the pointer"))]).toEqual([[], []]);
    });
});

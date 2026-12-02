// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// KWin's own windows as a screen reader sees them, over AT-SPI (the session's
// accessibility bus; spike S7, KWIN-NOTES.md 64): to read what a
// script's internal window says, and to find a control to click. A
// control's extents are in global logical compositor coordinates, as
// inputFor takes them: Qt knows where KWin put its internal windows.
// KWin is on the bus only when started with A11Y_ENV in extraEnv.

import { SessionBus, type GValue } from "./dbus.js";
import { sleep, type KWinSession } from "./session.js";

export interface A11yNode {
    dest: string;
    path: string;
    role: string;
    name: string;
    /** AT-SPI's state bits 0-31 (atspi-constants.h). */
    states: number;
    children: A11yNode[];
}

/** ATSPI_STATE_SHOWING: on screen (a hidden control may still be on the bus). */
const SHOWING = 1 << 25;

export function showing(n: A11yNode): boolean {
    return (n.states & SHOWING) !== 0;
}

const ACCESSIBLE = "org.a11y.atspi.Accessible";

/** Environment that puts KWin's Qt on the accessibility bus. */
export const A11Y_ENV = { QT_LINUX_ACCESSIBILITY_ALWAYS_ON: "1" };

/** The session's accessibility bus. */
export async function a11yBus(session: KWinSession): Promise<SessionBus> {
    const [address] = await session.bus.call("org.a11y.Bus", "/org/a11y/bus", "org.a11y.Bus.GetAddress");
    return new SessionBus(String(address));
}

async function node(bus: SessionBus, dest: string, path: string, depth: number): Promise<A11yNode> {
    const [role] = await bus.call(dest, path, `${ACCESSIBLE}.GetRoleName`);
    const name = await bus.property(dest, path, ACCESSIBLE, "Name");
    const [states] = await bus.call(dest, path, `${ACCESSIBLE}.GetState`);
    const [kids] = await bus.call(dest, path, `${ACCESSIBLE}.GetChildren`);
    const children = depth <= 0 ? [] : await Promise.all((kids as GValue[][]).map(([d, p]) => node(bus, String(d), String(p), depth - 1)));
    return { dest, path, role: String(role), name: String(name), states: (states as number[])[0] ?? 0, children };
}

/** KWin's top-level window (role "frame") named `title`, down to `depth` levels; undefined if there is none now. */
export async function kwinWindow(bus: SessionBus, title: string, depth = 12): Promise<A11yNode | undefined> {
    const desktop = await node(bus, "org.a11y.atspi.Registry", "/org/a11y/atspi/accessible/root", 1);
    const kwin = desktop.children.find((app) => app.role === "application" && app.name === "kwin");
    if (!kwin) return undefined;
    const app = await node(bus, kwin.dest, kwin.path, 1);
    const frame = app.children.find((w) => w.role === "frame" && w.name === title);
    return frame && node(bus, frame.dest, frame.path, depth);
}

/** Waits until KWin has a window named `title` on the accessibility bus (or, with `gone`, until it hasn't). */
export async function waitForKWinWindow(bus: SessionBus, title: string, opts: { gone?: boolean; timeoutMs?: number } = {}): Promise<A11yNode | undefined> {
    const deadline = Date.now() + (opts.timeoutMs ?? 15_000);
    for (;;) {
        const w = await kwinWindow(bus, title);
        if (!w === !!opts.gone) return w;
        if (Date.now() > deadline) throw new Error(`KWin window "${title}" ${opts.gone ? "still" : "never"} on the accessibility bus`);
        await sleep(100);
    }
}

/** Every node under n, depth first. */
export function descendants(n: A11yNode): A11yNode[] {
    return n.children.flatMap((c) => [c, ...descendants(c)]);
}

/** The centre of a node on screen (AT-SPI Component extents in screen coordinates). */
export async function centreOf(bus: SessionBus, n: A11yNode): Promise<{ x: number; y: number }> {
    const [extents] = await bus.call(n.dest, n.path, "org.a11y.atspi.Component.GetExtents", ["uint32 0"]);
    const [x, y, width, height] = extents as number[];
    return { x: Math.round(x! + width! / 2), y: Math.round(y! + height! / 2) };
}

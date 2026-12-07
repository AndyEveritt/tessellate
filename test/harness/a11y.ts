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

/** How many calls a level of findA11y makes at once: each is a gdbus process. */
const PARALLEL = 8;

/** f of each item, at most `limit` at a time, in order. */
async function mapLimited<T, R>(items: T[], limit: number, f: (item: T) => Promise<R>): Promise<R[]> {
    const out: R[] = new Array<R>(items.length);
    let next = 0;
    const worker = async () => {
        for (let i = next++; i < items.length; i = next++) out[i] = await f(items[i]!);
    };
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
    return out;
}

/** A node's (dest, path) children. */
async function childRefs(bus: SessionBus, dest: string, path: string): Promise<[string, string][]> {
    const [kids] = await bus.call(dest, path, `${ACCESSIBLE}.GetChildren`);
    return (kids as GValue[][]).map(([d, p]) => [String(d), String(p)]);
}

async function node(bus: SessionBus, dest: string, path: string, depth: number): Promise<A11yNode> {
    const [[role], name, [states]] = await Promise.all([
        bus.call(dest, path, `${ACCESSIBLE}.GetRoleName`),
        bus.property(dest, path, ACCESSIBLE, "Name"),
        bus.call(dest, path, `${ACCESSIBLE}.GetState`),
    ]);
    const children = depth <= 0 ? [] : await mapLimited(await childRefs(bus, dest, path), PARALLEL, ([d, p]) => node(bus, d, p, depth - 1));
    return { dest, path, role: String(role), name: String(name), states: (states as number[])[0] ?? 0, children };
}

/** KWin's top-level window (role "frame") named `title`, down to `depth` levels; undefined if there is none now. */
export async function kwinWindow(bus: SessionBus, title: string, depth = 12): Promise<A11yNode | undefined> {
    const kwin = await a11yApp(bus, "kwin");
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

/** ATSPI_STATE_ACTIVE (a window: its application's focus window), ATSPI_STATE_CHECKED and ATSPI_STATE_FOCUSED. */
export const ACTIVE = 1 << 1;
export const CHECKED = 1 << 4;
export const FOCUSED = 1 << 12;

/**
 * The application named `app` (e.g. "plasmashell") on the bus, as a node
 * without children; undefined if it isn't there now. An application that
 * doesn't answer is skipped: one that has just started can be busy for
 * seconds on a loaded host before it answers (plasmashell loading its
 * panel), and one that is going may never; pass this to `eventually`.
 */
export async function a11yApp(bus: SessionBus, app: string): Promise<A11yNode | undefined> {
    const apps = await childRefs(bus, "org.a11y.atspi.Registry", "/org/a11y/atspi/accessible/root");
    const nodes = await mapLimited(apps, PARALLEL, ([d, p]) => node(bus, d, p, 0).catch(() => undefined));
    return nodes.find((a) => a?.role === "application" && a.name === app);
}

/**
 * The first node under `from`, breadth first down to `depth` levels, that
 * `match` takes (its children not read), or undefined; with `under`, only
 * below nodes it takes (`showing`: not in a hidden window, where Qt's
 * items are all hidden too). Reads a level at a time, several calls at
 * once, so it costs only what it walks: a whole application's tree is
 * hundreds of D-Bus calls, each a gdbus process, tens of ms on a loaded
 * host; plasmashell's hidden windows alone are hundreds of nodes.
 */
export async function findA11y(
    bus: SessionBus, from: A11yNode, match: (n: A11yNode) => boolean | Promise<boolean>,
    opts: { depth?: number; under?: (n: A11yNode) => boolean } = {},
): Promise<A11yNode | undefined> {
    let level = [from];
    for (let d = 0; d < (opts.depth ?? 30) && level.length > 0; d++) {
        const next: A11yNode[] = [];
        // A node can go while it is read (a list's rows made again): it and what was under it are skipped.
        const kids = (await mapLimited(level, PARALLEL, (n) => childRefs(bus, n.dest, n.path).catch(() => []))).flat();
        for (const child of await mapLimited(kids, PARALLEL, ([dest, path]) => node(bus, dest, path, 0).catch(() => undefined))) {
            if (child === undefined) continue;
            if (await match(child)) return child;
            if (!opts.under || opts.under(child)) next.push(child);
        }
        level = next;
    }
    return undefined;
}

/** A node read again: its name and states now, and its children down to depth. */
export function refresh(bus: SessionBus, n: A11yNode, depth = 0): Promise<A11yNode> {
    return node(bus, n.dest, n.path, depth);
}

/** The centre of a node on screen (AT-SPI Component extents in screen coordinates). */
export async function centreOf(bus: SessionBus, n: A11yNode): Promise<{ x: number; y: number }> {
    const { x, y, width, height } = await extentsOf(bus, n);
    return { x: Math.round(x + width / 2), y: Math.round(y + height / 2) };
}

/** A node's rectangle on screen. */
export async function extentsOf(bus: SessionBus, n: A11yNode): Promise<{ x: number; y: number; width: number; height: number }> {
    const [extents] = await bus.call(n.dest, n.path, "org.a11y.atspi.Component.GetExtents", ["uint32 0"]);
    const [x, y, width, height] = extents as number[];
    return { x: x!, y: y!, width: width!, height: height! };
}

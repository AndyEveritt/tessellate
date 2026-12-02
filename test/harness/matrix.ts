// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Helpers for the environment matrix (PLAN.md, Testing strategy): changing
// the session's outputs at runtime with kscreen-doctor, as System Settings'
// Display page and a monitor plugged in or out do, and the checks every
// matrix test makes on what the probe reports: each window tiled, on
// screen, in a tile of its own output, exactly once, and Tessellate
// running with nothing in kwin.log.

import { openTestWindow, type TestWindow, type TestWindowOptions } from "./clients.js";
import { contains, leaves, tilesFilled, windowByCaption, type Probe, type ProbeState, type ProbeTile, type Rect } from "./probe.js";
import type { KWinSession } from "./session.js";

/**
 * Runs kscreen-doctor in the session with these arguments (such as
 * `output.Virtual-1.disable`, `output.Virtual-0.scale.2`,
 * `output.Virtual-0.rotation.left`): KWin's output management protocol,
 * which applies a change to its outputs as a real one would (an output
 * disabled is gone from `workspace.screens`, as one unplugged is).
 */
export async function kscreen(session: KWinSession, ...args: string[]): Promise<void> {
    const child = session.spawnClient("kscreen-doctor", args);
    const code = await new Promise<number | null>((resolve) => child.once("exit", resolve));
    if (code !== 0) throw new Error(`kscreen-doctor ${args.join(" ")} exited with ${code}\n${session.tail(20)}`);
}

/** An output's tile tree in setup.testing.ts's notation, captions for windows ("a+b" for a stack's tile, "_" for none). */
export function treeOf(s: ProbeState, output: string): string {
    const captions = new Map(s.windows.map((w) => [w.id, w.caption]));
    const show = (t: ProbeTile): string => {
        if (t.children.length === 0) return t.windows.length > 0 ? t.windows.map((id) => captions.get(id) ?? id).sort().join("+") : "_";
        return `${t.dir === "v" ? "column" : "row"}[${t.children.map(show).join(", ")}]`;
    };
    const root = s.tiles[output];
    if (!root || root.children.length === 0) return "empty";
    if (root.children.length === 1 && root.children[0]!.children.length === 0) return show(root.children[0]!);
    return show(root);
}

/** Every output's tree, by output name in the order KWin lists them: "Virtual-0: row[a, b] | Virtual-1: c". */
export function treesOf(s: ProbeState): string {
    return s.screens.map((o) => `${o.name}: ${treeOf(s, o.name)}`).join(" | ");
}

/**
 * What is wrong with `captions` in s, as the matrix wants them (empty if
 * nothing): each is open, on the current desktop, not minimised (but for
 * `hidden`, a stack's hidden members), on an output KWin has, with its
 * frame on that output and in the tile of that output's tree it is in,
 * and in exactly one tile of all the trees; no tile holds a window KWin
 * no longer has.
 */
export function tilingProblems(s: ProbeState, captions: string[], hidden: string[] = [], frames = true): string[] {
    const problems: string[] = [];
    const where = new Map<string, { output: string; tile: ProbeTile }[]>();
    for (const [output, root] of Object.entries(s.tiles)) {
        if (!root) continue;
        const walk = (t: ProbeTile): void => {
            for (const id of t.windows) where.set(id, [...(where.get(id) ?? []), { output, tile: t }]);
            t.children.forEach(walk);
        };
        walk(root);
        for (const leaf of leaves(root)) {
            for (const id of leaf.windows) if (!s.windows.some((w) => w.id === id)) problems.push(`${output}'s tiles hold a window KWin no longer has (${id})`);
        }
    }
    for (const caption of captions) {
        const w = windowByCaption(s, caption);
        if (!w) {
            problems.push(`${caption} is gone`);
            continue;
        }
        const tiles = where.get(w.id) ?? [];
        const screen = s.screens.find((o) => o.name === w.output);
        if (!screen) problems.push(`${caption} is on ${w.output ?? "no output"}, which KWin doesn't have`);
        if (w.minimized && hidden.indexOf(caption) < 0) problems.push(`${caption} is minimised`);
        if (w.desktops.length > 0 && s.currentDesktop && w.desktops.indexOf(s.currentDesktop) < 0) problems.push(`${caption} isn't on the current desktop`);
        if (tiles.length !== 1) problems.push(`${caption} is in ${tiles.length} tiles (${tiles.map((t) => t.output).join(", ")})`);
        const [at] = tiles;
        if (!at || !screen) continue;
        if (at.output !== w.output) problems.push(`${caption} is on ${w.output} but in ${at.output}'s tiles`);
        if (w.minimized || !frames) continue;
        if (!contains(screen.geometry, w.frame)) problems.push(`${caption}'s frame ${rect(w.frame)} isn't on ${screen.name} (${rect(screen.geometry)})`);
        if (!contains(at.tile.abs, w.frame)) problems.push(`${caption}'s frame ${rect(w.frame)} isn't in its tile ${rect(at.tile.abs)}`);
    }
    return problems;
}

/**
 * What Tessellate reported going wrong in kwin.log, from line `from` of
 * session.lines on: a handler that threw (its Guard logs it once per
 * context) and QML or JavaScript warnings from its package.
 */
export function tessellateErrors(session: KWinSession, from = 0): string[] {
    return session.lines.slice(from).filter((l) => l.includes("/tessellate/contents/") || /Tessellate: .* failed/.test(l));
}

export interface SettledOptions {
    /** treesOf(s), exactly. */
    trees?: string;
    /** The outputs KWin has, by name, in its order: what an output change must have done first. */
    screens?: string[];
    /**
     * Whether frames must be where their tiles are (default true). While the
     * screen is locked clients aren't drawn, so they don't take new sizes
     * until it is unlocked: then only the trees are checked.
     */
    frames?: boolean;
    /** Stack members hidden (minimised) by Tessellate. */
    hidden?: string[];
    description?: string;
    timeoutMs?: number;
}

/**
 * Waits until `captions` are as tilingProblems wants them, every tiled
 * window fills its tile (tilesFilled: KWin has applied the layout and each
 * client has acked it) and, with `trees`, treesOf(s) is that; on timeout
 * the error says what is still wrong.
 */
export async function settled(probe: Probe, captions: string[], opts: SettledOptions = {}): Promise<ProbeState> {
    const description = opts.description ?? opts.trees ?? `${captions.join(", ")} tiled`;
    const screens = (s: ProbeState) => opts.screens === undefined || s.screens.map((o) => o.name).join() === opts.screens.join();
    const frames = opts.frames ?? true;
    const ok = (s: ProbeState) => screens(s) && tilingProblems(s, captions, opts.hidden, frames).length === 0 && (!frames || tilesFilled(s)) && (opts.trees === undefined || treesOf(s) === opts.trees);
    try {
        return await probe.waitFor(ok, { description, timeoutMs: opts.timeoutMs });
    } catch (err) {
        const s = probe.latest();
        const problems = tilingProblems(s, captions, opts.hidden, frames);
        throw new Error(`${description}: have ${s.screens.map((o) => o.name).join(", ")}: ${treesOf(s)}${problems.length > 0 ? `; ${problems.join("; ")}` : ""}${!frames || tilesFilled(s) ? "" : "; a window doesn't fill its tile"}\n${(err as Error).message.slice(0, 2000)}`);
    }
}

/** Opens a test window, then sends it to `output` (unless it is there) as Plasma's Window to Screen does, and waits until it is tiled there. */
export async function openOn(session: KWinSession, probe: Probe, output: string, opts: TestWindowOptions): Promise<TestWindow> {
    const w = await openTestWindow(session, { width: 400, height: 300, ...opts }, probe);
    const tiled = (s: ProbeState, o?: string) => {
        const x = windowByCaption(s, opts.title);
        return !!x && x.tile !== null && (o === undefined || x.output === o);
    };
    // Tiled, and every client has taken its tile's size: a window sent away while KWin still configures it into its tile can be put back there.
    const s = await probe.waitFor((x) => tiled(x) && tilesFilled(x), { description: `${opts.title} tiled` });
    if (windowByCaption(s, opts.title)?.output !== output) await probe.invoke("sendToScreen", { caption: opts.title, screen: output });
    await probe.waitFor((x) => tiled(x, output) && tilesFilled(x), { description: `${opts.title} tiled on ${output}` });
    return w;
}

function rect(r: Rect): string {
    return `${r.x},${r.y} ${r.width}x${r.height}`;
}

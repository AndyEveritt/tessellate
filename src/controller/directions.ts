// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-FileCopyrightText: 1999, 2000 Matthias Ettrich <ettrich@kde.org>
// SPDX-FileCopyrightText: 2003 Lubos Lunak <l.lunak@kde.org>
// SPDX-FileCopyrightText: 2019 Vlad Zahorodnii <vlad.zahorodnii@kde.org>
// SPDX-FileCopyrightText: 2022 Natalie Clarius <natalie_clarius@yahoo.de>
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The screen in a direction, as KWin finds it for its own "Switch to Screen
// to the Left" and "Window to Screen to the Left" actions, so Tessellate's
// keys go where Plasma's would. Ported from KWin 6.8.3: Workspace::findOutput
// (src/workspace.cpp). Pure: plain rectangles and lists in.

import type { Direction, Rect } from "../engine/index.js";

/**
 * The output after (right, down) or before (left, up) `from` among the
 * outputs that share a horizontal (left, right) or vertical (up, down) band
 * with it, ordered by their centres; null if `from` is the last one that way.
 * KWin's findOutput without wrapping around (KWin's geometry is exclusive of
 * right and bottom, as x + width and y + height here).
 */
export function outputInDirection<T extends { geometry: Rect }>(outputs: readonly T[], from: T, dir: Direction): T | null {
    const g = from.geometry;
    const across = dir === "left" || dir === "right";
    const relevant = outputs.filter((o) => {
        const r = o.geometry;
        return across ? r.y < g.y + g.height && r.y + r.height > g.y : r.x < g.x + g.width && r.x + r.width > g.x;
    });
    // KWin's Rect::center: integer halves.
    const centre = (r: Rect) => (across ? r.x + Math.floor(r.width / 2) : r.y + Math.floor(r.height / 2));
    // A stable sort, as std::sort on KWin's outputs list mostly is for distinct centres.
    const sorted = relevant.map((o, i) => ({ o, i })).sort((a, b) => centre(a.o.geometry) - centre(b.o.geometry) || a.i - b.i).map((x) => x.o);
    const index = sorted.indexOf(from);
    if (index < 0) return null;
    const next = sorted[index + (dir === "right" || dir === "down" ? 1 : -1)];
    return next ?? null;
}

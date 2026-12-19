// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-FileCopyrightText: 1999, 2000 Matthias Ettrich <ettrich@kde.org>
// SPDX-FileCopyrightText: 2003 Lubos Lunak <l.lunak@kde.org>
// SPDX-FileCopyrightText: 2009 Lucas Murray <lmurray@undefinedfire.com>
// SPDX-FileCopyrightText: 2012 Martin Gräßlin <mgraesslin@kde.org>
// SPDX-FileCopyrightText: 2019 Vlad Zahorodnii <vlad.zahorodnii@kde.org>
// SPDX-FileCopyrightText: 2022 Natalie Clarius <natalie_clarius@yahoo.de>
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The screen and the virtual desktop in a direction, as KWin finds them for
// its own "Switch to Screen to the Left", "Window to Screen to the Left" and
// "Window One Desktop to the Left" actions, so Tessellate's keys go where
// Plasma's would. Ported from KWin 6.8.3: Workspace::findOutput
// (src/workspace.cpp) and VirtualDesktopManager::toLeft/toRight/above/below
// (src/virtualdesktops.cpp). Also where a new column or row of desktops goes
// in that grid, and which empty ones at its edges go (the dynamicDesktops
// setting, desktopgrid.ts). Pure: plain rectangles and lists in.

import type { Direction, Rect } from "../engine/index.js";

/**
 * The output after (right, down) or before (left, up) `from` among the
 * outputs that share a horizontal (left, right) or vertical (up, down) band
 * with it, ordered by their centres; null if `from` is the last one that way,
 * or with `wrap` the first one at the other end (which can be `from`
 * itself), as KWin's Switch to Screen actions wrap. KWin's findOutput (its
 * geometry is exclusive of right and bottom, as x + width and y + height here).
 */
export function outputInDirection<T extends { geometry: Rect }>(outputs: readonly T[], from: T, dir: Direction, wrap = false): T | null {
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
    const step = dir === "right" || dir === "down" ? 1 : -1;
    const next = sorted[wrap ? (index + step + sorted.length) % sorted.length : index + step];
    return next ?? null;
}

/**
 * The desktop next to `from` in Plasma's desktop grid: `columns` wide,
 * desktops filled row by row (VirtualDesktopGrid::update), skipping empty
 * cells of a short last row. Past the grid's edge, the other end of the row
 * or column if `wrap` (KWin's "rollOverDesktops" option, honoured by its
 * Window One Desktop actions), else null.
 */
export function desktopInDirection<T>(desktops: readonly T[], columns: number, from: T, dir: Direction, wrap: boolean): T | null {
    const width = Math.max(1, columns);
    const height = Math.ceil(desktops.length / width);
    const index = desktops.indexOf(from);
    if (index < 0) return null;
    let [x, y] = [index % width, Math.floor(index / width)];
    const [dx, dy] = dir === "left" ? [-1, 0] : dir === "right" ? [1, 0] : dir === "up" ? [0, -1] : [0, 1];
    for (;;) {
        [x, y] = [x + dx, y + dy];
        if (x < 0 || x >= width || y < 0 || y >= height) {
            if (!wrap) return null;
            x = x < 0 ? width - 1 : x >= width ? 0 : x;
            y = y < 0 ? height - 1 : y >= height ? 0 : y;
        }
        const d = desktops[y * width + x];
        // KWin loops until it finds a desktop: back at `from`, that is where it stops.
        if (d !== undefined) return d === from ? null : d;
    }
}

/**
 * The positions in the desktop list, ascending, of the column (left, right)
 * or row (up, down) at that edge of Plasma's grid of `count` desktops,
 * `size` columns by rows, filled row by row. A short last row has no desktop
 * in the columns past its end.
 */
export function gridEdge(count: number, size: { width: number; height: number }, dir: Direction): number[] {
    const { width, height } = size;
    const at = (i: number) =>
        dir === "left" ? i % width === 0
        : dir === "right" ? i % width === width - 1
        : Math.floor(i / width) === (dir === "up" ? 0 : height - 1);
    return Array.from({ length: count }, (_, i) => i).filter(at);
}

/**
 * Columns or rows of desktops added or removed: the positions of those
 * desktops in the desktop list, ascending (once added; before they are
 * removed), and the grid's rows then.
 */
export interface GridChange {
    positions: number[];
    rows: number;
}

/**
 * Where a new column (left, right) or row (up, down) of desktops goes on
 * that side of Plasma's grid of `count` desktops, `size` columns by rows,
 * filled row by row (VirtualDesktopGrid::update), so that every desktop
 * keeps its place in the grid: a column puts a desktop at the start or end
 * of each row, a row a whole row at the top or bottom. Null if the grid
 * isn't full (a short or empty last row), or if the new desktops would take
 * the count past `maximum` (KWIN-NOTES.md 211).
 */
export function gridGrowth(count: number, size: { width: number; height: number }, dir: Direction, maximum: number): GridChange | null {
    const { width, height } = size;
    if (width < 1 || height < 1 || width * height !== count) return null;
    const across = dir === "left" || dir === "right";
    const added = across ? height : width;
    if (count + added > maximum) return null;
    const positions: number[] = [];
    for (let i = 0; i < added; i++) {
        if (across) positions.push(i * (width + 1) + (dir === "right" ? width : 0));
        else positions.push((dir === "down" ? count : 0) + i);
    }
    return { positions, rows: across ? height : height + 1 };
}

/**
 * The columns and rows at the edges of Plasma's grid (`size` columns by
 * rows, filled row by row) whose every desktop is `removable` (by position
 * in the desktop list), again and again until none is: right, bottom, left,
 * then top first. Never the last column or row, and nothing in a grid that
 * isn't full. Null if there is nothing to remove.
 */
export function gridShrink(removable: readonly boolean[], size: { width: number; height: number }): GridChange | null {
    if (size.width < 1 || size.height < 1 || size.width * size.height !== removable.length) return null;
    // The grid's cells as positions in the desktop list, row by row.
    let grid = Array.from({ length: size.height }, (_, y) => Array.from({ length: size.width }, (_, x) => y * size.width + x));
    const all = (cells: number[]) => cells.every((i) => removable[i]);
    for (let changed = true; changed; ) {
        const width = grid[0]!.length;
        const height = grid.length;
        changed = true;
        if (width > 1 && all(grid.map((row) => row[width - 1]!))) grid = grid.map((row) => row.slice(0, -1));
        else if (height > 1 && all(grid[height - 1]!)) grid = grid.slice(0, -1);
        else if (width > 1 && all(grid.map((row) => row[0]!))) grid = grid.map((row) => row.slice(1));
        else if (height > 1 && all(grid[0]!)) grid = grid.slice(1);
        else changed = false;
    }
    const kept = new Set(([] as number[]).concat(...grid));
    const positions = removable.map((_, i) => i).filter((i) => !kept.has(i));
    return positions.length > 0 ? { positions, rows: grid.length } : null;
}

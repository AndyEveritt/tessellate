// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// What KWin 6.8's tile API offers scripts beyond the kwin-api typings
// (6.8.1), merged into them. The driver and its fake
// (fake-kwin.testing.ts) import this, so both are typed against the same
// surface; the lint rule for tile writes (eslint.config.js) still sees these
// members as kwin-api's.

import type { LayoutDirection, Window } from "kwin-api";
import type { QSize } from "kwin-api/qt";

declare module "kwin-api" {
    interface Tile {
        /** Relative to the output, default 0.15 x 0.15, copied from the parent when a tile is created (KWIN-NOTES.md 22). */
        minimumSize: QSize;
        /** CustomTile.split returns the resulting tiles (KWIN-NOTES.md 2). */
        split(direction: LayoutDirection): Tile[];
        /** False if the window isn't on the tile's desktop (KWIN-NOTES.md 1). */
        manage(window: Window): boolean;
        /** False if the tile didn't manage the window. */
        unmanage(window: Window): boolean;
    }

    interface RootTile {
        /** The leaf under the point, or the nearest one (KWIN-NOTES.md 33). */
        pick(x: number, y: number): Tile | null;
    }
}

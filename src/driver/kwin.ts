// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// What KWin 6.8's scripting API offers beyond the kwin-api typings
// (6.8.1), merged into them. The driver and its fake
// (fake-kwin.testing.ts) import this, so both are typed against the same
// surface, and so is the controller, which imports the driver; the lint rule for tile writes (eslint.config.js) still sees these
// members as kwin-api's.

import type { LayoutDirection, MaximizeMode, VirtualDesktop, Window } from "kwin-api";
import type { QSize, Signal } from "kwin-api/qt";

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

    interface Window {
        /** The maximize mode the client has acked; changes with maximizedChanged (window.h). */
        readonly maximizeMode: MaximizeMode;
        /** noBorder's change signal (window.h): the decoration policy changed, whoever changed it (KWIN-NOTES.md 193). */
        readonly decorationPolicyChanged: Signal<() => void>;
    }

    interface RootTile {
        /** The leaf under the point, or the nearest one (KWIN-NOTES.md 33). */
        pick(x: number, y: number): Tile | null;
    }
}

// A declarative script's workspace (KWin.Workspace in QML), which the
// driver and controller get: it has `windows`, not `windowList()`.
declare module "kwin-api/qml" {
    interface Workspace {
        /** workspace_wrapper.h; also emitted with virtualScreenSizeChanged. */
        readonly virtualScreenGeometryChanged: Signal<() => void>;
        // KWin's own actions on the active window, as its shortcuts run them
        // (workspace_wrapper.h public slots; KWIN-NOTES.md 84).
        slotWindowQuickTileLeft(): void;
        slotWindowQuickTileRight(): void;
        slotWindowQuickTileTop(): void;
        slotWindowQuickTileBottom(): void;
        slotWindowToPrevScreen(): void;
        slotWindowToNextScreen(): void;
        slotWindowToDesktopLeft(): void;
        slotWindowToDesktopRight(): void;
        slotWindowToDesktopUp(): void;
        slotWindowToDesktopDown(): void;
        // Switch One Desktop <direction>, on the active screen (221).
        slotSwitchDesktopLeft(): void;
        slotSwitchDesktopRight(): void;
        slotSwitchDesktopUp(): void;
        slotSwitchDesktopDown(): void;
        slotSwitchToLeftScreen(): void;
        slotSwitchToRightScreen(): void;
        slotSwitchToAboveScreen(): void;
        slotSwitchToBelowScreen(): void;
        /** Keeps `above` directly over `below` in every restack, until either goes (KWIN-NOTES.md 41, 140). */
        constrain(below: Window, above: Window): void;
        /** Removes that pair's constraint, whoever made it (141). */
        unconstrain(below: Window, above: Window): void;
        /** The desktop grid's rows; a write lays the grid out again at once, but KWin doesn't save it (KWIN-NOTES.md 210). */
        desktopGridHeight: number;
        /** Moves a desktop to position in the desktop list (KWIN-NOTES.md 209). */
        moveDesktop(desktop: VirtualDesktop, position: number): void;
        /** Removes a desktop (KWIN-NOTES.md 213); kwin-api's removeDestkop(position) is misspelt and wrongly typed. */
        removeDesktop(desktop: VirtualDesktop): void;
    }
}

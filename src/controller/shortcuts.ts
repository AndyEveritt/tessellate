// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Tessellate's keyboard actions (PLAN.md, Keyboard shortcuts). main.qml
// registers each one as a global shortcut (a KWin.ShortcutHandler per entry,
// KWIN-NOTES.md 83), so they are listed under KWin in System Settings →
// Shortcuts, where users can rebind them, and calls Controller.trigger with
// its name. Names are KGlobalAccel action ids: users' bindings are saved
// under them, so they never change.

import type { CycleDirection, Direction } from "../engine/index.js";

/** What a shortcut does; Controller.trigger runs it (actions.ts). */
export type Action =
    | { kind: "toggleTiling" | "grow" | "shrink" | "monocle" | "float" | "stack" | "flip" }
    | { kind: Directional; dir: Direction }
    | { kind: "cycle"; dir: CycleDirection };

export interface Shortcut {
    /** The KGlobalAccel action id: stable. */
    readonly name: string;
    /** What System Settings shows. */
    readonly text: string;
    /**
     * The key it is bound to the first time it is registered (Qt's portable
     * text), or "" for none. Only keys no Plasma 6.8 default uses
     * (docs/plasma-shortcuts.md); the keys that would take one of Plasma's
     * (focus, move, move to desktop, float) are left for the opt-in preset
     * (keypreset.ts), and users can bind them meanwhile.
     */
    readonly key: string;
    /**
     * The key the opt-in COSMIC key preset gives it, taking it from whatever
     * Plasma action has it (keypreset.ts), or absent: those with a key of
     * their own, and those COSMIC has no key for.
     */
    readonly preset?: string;
    readonly action: Action;
}

type Directional = "focus" | "move" | "moveToScreen" | "moveToDesktop" | "resize" | "swap";

/** Each direction's word in names and keys, and the place it names in text. */
const DIRECTIONS: [Direction, string, string][] = [
    ["left", "Left", "to the Left"],
    ["right", "Right", "to the Right"],
    ["up", "Up", "Above"],
    ["down", "Down", "Below"],
];

/**
 * Four shortcuts, one per direction: `${name} Left` and so on; key + "+Left"
 * and so on, if key; the same with preset, the preset's modifiers, if given.
 */
function directional(kind: Directional, name: string, text: (word: string, place: string) => string, key = "", preset = ""): Shortcut[] {
    return DIRECTIONS.map(([dir, word, place]) => ({
        name: `${name} ${word}`, text: `Tessellate: ${text(word, place)}`, key: key && `${key}+${word}`, action: { kind, dir },
        ...(preset ? { preset: `${preset}+${word}` } : {}),
    }));
}

/**
 * Every action. Nothing takes Esc to end a selection: a script can only
 * bind it globally (KWIN-NOTES.md 86). COSMIC's swap mode (hold Super+X,
 * pick a window with the arrows, release) needs the release, which scripts
 * never see (KWIN-NOTES.md 120): Swap swaps with the neighbour that way,
 * one press each, and Meta+X stays free (PLAN.md D14).
 */
export const SHORTCUTS: readonly Shortcut[] = [
    { name: "Tessellate Toggle Tiling", text: "Tessellate: Toggle Tiling on This Desktop", key: "Meta+Y", action: { kind: "toggleTiling" } },
    ...directional("focus", "Tessellate Focus", (_, place) => `Focus the Window ${place}`, "", "Meta"),
    ...directional("move", "Tessellate Move", (word) => `Move Window or Selection ${word}`, "", "Meta+Shift"),
    ...directional("moveToScreen", "Tessellate Move to Screen", (_, place) => `Move Window or Selection to the Screen ${place}`, "Meta+Ctrl+Alt"),
    ...directional("moveToDesktop", "Tessellate Move to Desktop", (_, place) => `Move Window or Selection to the Desktop ${place}`, "", "Meta+Ctrl+Shift"),
    ...directional("resize", "Tessellate Resize", (word) => `Resize Window or Selection ${word}`, "Meta+Alt+Shift"),
    ...directional("swap", "Tessellate Swap", (_, place) => `Swap Window or Selection with the Window ${place}`, "Meta+Ctrl+Alt+Shift"),
    { name: "Tessellate Grow Selection", text: "Tessellate: Grow Selection", key: "Meta+U", action: { kind: "grow" } },
    { name: "Tessellate Shrink Selection", text: "Tessellate: Shrink Selection", key: "Meta+Shift+U", action: { kind: "shrink" } },
    { name: "Tessellate Toggle Monocle", text: "Tessellate: Toggle Monocle on This Screen", key: "Meta+M", action: { kind: "monocle" } },
    { name: "Tessellate Next", text: "Tessellate: Next Tab or Monocle Window", key: "Meta+/", action: { kind: "cycle", dir: "next" } },
    // Meta+Shift+/ arrives as Meta+? (KWIN-NOTES.md 37).
    { name: "Tessellate Previous", text: "Tessellate: Previous Tab or Monocle Window", key: "Meta+?", action: { kind: "cycle", dir: "previous" } },
    { name: "Tessellate Toggle Float", text: "Tessellate: Float or Tile Window or Selection", key: "", preset: "Meta+G", action: { kind: "float" } },
    { name: "Tessellate Toggle Stack", text: "Tessellate: Stack or Unstack Window or Selection", key: "Meta+S", action: { kind: "stack" } },
    { name: "Tessellate Toggle Orientation", text: "Tessellate: Toggle Orientation", key: "Meta+O", action: { kind: "flip" } },
];

// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// What the panel applet shows: whether tiling is on where it is, from
// Tessellate's saved state (AGENTS.md, Saved state; saved.ts reads it as
// Tessellate does). The applet reads the file only; Tessellate writes it
// within a second of tiling changing.

import { parseState, SOME_DROPPED } from "../controller/saved.js";

/** On, off, or unknown: Tessellate isn't running, or its file can't be read. */
export type Tiling = "on" | "off" | "unknown";

/** Where the applet is: the current activity and desktop, and its panel's screen. */
export interface Place {
    /** The current activity's id; "" without an activity manager. */
    activity: string;
    /** The screen's connector name (QML's Screen.name, KWin's Output.name). */
    output: string;
    /** The current virtual desktop's id. */
    desktop: string;
}

/**
 * Whether tiling is on at place, from the state file's value (anything:
 * the file is untrusted, KWIN-NOTES.md 149) and whether Tessellate runs.
 * A workspace the file doesn't list has tiling on, the default; a file
 * that isn't a document of the version Tessellate writes says nothing.
 * KWin keys workspaces by activity "" where it runs without activities,
 * which plasmashell may still name, so "" stands in for any activity.
 */
export function tilingAt(raw: unknown, running: boolean, place: Place): Tiling {
    if (!running || !place.output || !place.desktop) return "unknown";
    const { state, problem } = parseState(raw);
    if (problem !== null && problem !== SOME_DROPPED) return "unknown";
    const here = state.workspaces.filter((w) => w.output === place.output && w.desktop === place.desktop);
    const entry = here.find((w) => w.activity === place.activity) ?? here.find((w) => w.activity === "");
    return entry?.tiling === false ? "off" : "on";
}

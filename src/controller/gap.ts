// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The gap between windows (KWin tile padding, which the driver writes) from
// the gap setting (PLAN.md, Visual integration and Settings).

import { DEFAULT_GAP } from "../driver/index.js";
import type { Ui } from "../ui/index.js";

/**
 * The gap for a setting, in logical px: the setting (a number, or text
 * that is one; anything else gives DEFAULT_GAP), but at least the focus
 * border's width plus 2 px, because the border is drawn in the gap.
 */
export function gapFor(setting: unknown, ui: Ui): number {
    const value = typeof setting === "number" || typeof setting === "string" ? Number(setting) : NaN;
    const gap = Number.isFinite(value) && String(setting).trim() !== "" ? value : DEFAULT_GAP;
    return Math.max(gap, (ui.focus.borderWidth ?? 0) + 2);
}

// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The panel applet's logic (applet/, PLAN.md: Panel applet), bundled by
// `make build` into build/applet.mjs, which `make package` ships as the
// applet's contents/code/applet.mjs for its QML to import. The applet
// talks to Tessellate as tests do: it triggers Tessellate's shortcut
// actions with KGlobalAccel's invokeShortcut, reads the saved state for
// what it shows, and writes settings to kwinrc with kwriteconfig6, which
// Tessellate reads within a second (AGENTS.md, Settings).

import { KEY_PRESET_ACTIONS } from "../controller/keypreset-dbus.js";
import { readSettings, SETTINGS } from "../controller/settings.js";

export { keysByAction, keyText, shortcutRows } from "./keys.js";
export { tilingAt } from "./state.js";
export { readSettings };

/** Tessellate's plugin id: KWin's Scripting.isScriptLoaded says whether it runs. */
export const SCRIPT_ID = "tessellate";

/** The shortcut actions the applet triggers (KGlobalAccel's kwin component). */
export const ACTIONS = {
    toggleTiling: "Tessellate Toggle Tiling",
    applyKeys: KEY_PRESET_ACTIONS.apply.name,
    restoreKeys: KEY_PRESET_ACTIONS.restore.name,
};

/** kcmshell6's arguments that open Tessellate's settings page, as System Settings does (KWIN-NOTES.md 131, 153). */
export const SETTINGS_PAGE = ["kwin/effects/configs/kcm_kwin4_genericscripted", "--args", "tessellate KWin/Script", "--caption", "Tessellate"];

/** The settings the popup changes, and the gap's range (its least is borderWidth + 2: readSettings). */
export type QuickSetting = "gap" | "highlight" | "animations";
export const GAP_MAX = SETTINGS.gap.max;

/** text as one word for sh: in single quotes, each ' as '\''. */
export function shellQuote(text: string): string {
    return `'${text.replace(/'/g, "'\\''")}'`;
}

/**
 * The command that sets a quick setting in kwinrc [Script-tessellate], for
 * the executable data source (a shell command line): kwriteconfig6, which
 * writes through KConfig as the settings page does (never QSettings on
 * KConfig's files). null for a value the setting can't take.
 */
export function writeSettingCommand(key: QuickSetting, value: unknown): string | null {
    let text: string;
    if (key === "gap") {
        if (typeof value !== "number" || !Number.isInteger(value) || value < SETTINGS.gap.min || value > SETTINGS.gap.max) return null;
        text = String(value);
    } else if (key === "highlight") {
        if ((SETTINGS.highlight.choices as readonly string[]).indexOf(String(value)) < 0) return null;
        text = String(value);
    } else {
        if (typeof value !== "boolean") return null;
        text = String(value);
    }
    return ["kwriteconfig6", "--file", "kwinrc", "--group", "Script-tessellate", "--key", key, text].map(shellQuote).join(" ");
}

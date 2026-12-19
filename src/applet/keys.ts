// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The panel applet's list of Tessellate's shortcuts (PLAN.md, Keyboard
// shortcuts, Discoverability) with the keys they have now: KGlobalAccel's
// allShortcutInfos for the kwin component, which lists every action with
// its keys as Qt key codes (KWIN-NOTES.md 155), so a key the user rebound
// in System Settings shows as it is. The four directions of an action are
// one row when their keys are the same modifiers with each arrow.

import { KEY_PRESET_ACTIONS } from "../controller/keypreset-dbus.js";
import { SHORTCUTS } from "../controller/shortcuts.js";

/** One row of the list: what it does, and its keys as Qt's portable text ("Meta+Y"); none: no key. */
export interface ShortcutRow {
    text: string;
    keys: string[];
}

const SHIFT = 0x02000000;
const CTRL = 0x04000000;
const ALT = 0x08000000;
const META = 0x10000000;
const KEYPAD = 0x20000000;
/** Qt::KeyboardModifierMask. */
const MODIFIERS = 0xfe000000;

/** Qt's names for its special keys (Qt::Key, 0x01000000 and up) that a shortcut may use. */
const SPECIAL: { [code: number]: string } = {
    0x01000000: "Esc", 0x01000001: "Tab", 0x01000002: "Backtab", 0x01000003: "Backspace", 0x01000004: "Return",
    0x01000005: "Enter", 0x01000006: "Ins", 0x01000007: "Del", 0x01000008: "Pause", 0x01000009: "Print",
    0x0100000a: "SysReq", 0x0100000b: "Clear", 0x01000010: "Home", 0x01000011: "End", 0x01000012: "Left",
    0x01000013: "Up", 0x01000014: "Right", 0x01000015: "Down", 0x01000016: "PgUp", 0x01000017: "PgDown",
    0x01000024: "CapsLock", 0x01000025: "NumLock", 0x01000026: "ScrollLock", 0x01000055: "Menu",
};
const ARROWS = ["Left", "Right", "Up", "Down"];

/**
 * A key code (Qt's int: a Qt::Key or'ed with its modifiers) as Qt's
 * portable text, modifiers first as Plasma writes them (Meta+Ctrl+Alt+Shift);
 * "" for 0 (no key) or a key it can't name.
 */
export function keyText(code: number): string {
    if (!Number.isInteger(code) || code <= 0) return "";
    const key = code & ~MODIFIERS;
    let name = SPECIAL[key];
    if (name === undefined && key >= 0x01000030 && key <= 0x01000052) name = `F${key - 0x01000030 + 1}`;
    if (name === undefined && key === 0x20) name = "Space";
    if (name === undefined && key > 0x20 && key < 0x01000000) name = String.fromCharCode(key).toUpperCase();
    if (name === undefined) return "";
    const mods = [[META, "Meta"], [CTRL, "Ctrl"], [ALT, "Alt"], [SHIFT, "Shift"], [KEYPAD, "Num"]] as const;
    return mods.filter(([bit]) => (code & bit) !== 0).map(([, text]) => `${text}+`).join("") + name;
}

/** A D-Bus value as the applet's D-Bus module gives it to QML: a basic one wrapped as { value }. */
function unwrap(v: unknown): unknown {
    return v !== null && typeof v === "object" && !isArrayLike(v) && "value" in v ? (v as { value: unknown }).value : v;
}

function isArrayLike(v: unknown): v is ArrayLike<unknown> {
    return v !== null && typeof v === "object" && typeof (v as { length?: unknown }).length === "number";
}

/** Array.from for the array-likes QML hands JavaScript (a QVariantList isn't an Array). */
function list(v: unknown): unknown[] {
    const u = unwrap(v);
    if (!isArrayLike(u)) return [];
    const out: unknown[] = [];
    for (let i = 0; i < u.length; i++) out.push(u[i]);
    return out;
}

/**
 * Each action's keys from allShortcutInfos' reply (a(ssssssaiai): action
 * id, its text, component, its text, context, its text, keys, default
 * keys), by action id.
 */
export function keysByAction(reply: unknown): { [action: string]: string[] } {
    const out: { [action: string]: string[] } = {};
    for (const info of list(reply)) {
        const fields = list(info);
        const action = unwrap(fields[0]);
        if (typeof action !== "string") continue;
        out[action] = list(fields[6]).map((k) => keyText(Number(unwrap(k)))).filter((k) => k !== "");
    }
    return out;
}

/** "Meta+Shift+Left" → ["Meta+Shift+", "Left"]: modifiers and key, when the key is an arrow. */
function splitArrow(key: string): [string, string] | null {
    for (const arrow of ARROWS) {
        if (key.length > arrow.length && key.slice(-arrow.length - 1) === `+${arrow}`) return [key.slice(0, -arrow.length), arrow];
    }
    return null;
}

/** Texts of the rows standing for an action's four directions. */
const GROUPS: { [prefix: string]: string } = {
    "Tessellate Focus": "Focus the Window in That Direction",
    "Tessellate Move": "Move Window or Selection",
    "Tessellate Move to Screen": "Move Window or Selection to the Screen in That Direction",
    "Tessellate Move to Desktop": "Move Window or Selection to the Desktop in That Direction",
    "Tessellate Switch Desktop": "Switch to the Desktop in That Direction",
    "Tessellate Resize": "Resize Window or Selection",
    "Tessellate Swap": "Swap Window or Selection with the Window in That Direction",
    "Tessellate Swap Desktop": "Swap Desktop with the Desktop in That Direction",
};

/**
 * Tessellate's shortcuts in the order System Settings registers them
 * (SHORTCUTS, then the key preset's actions), each with its keys now
 * (keysByAction). The four directions of an action are one row, with keys
 * "Meta+arrows", when each has one key, the same modifiers with its own
 * arrow, or none at all; else a row each. Texts lose their "Tessellate: ".
 */
export function shortcutRows(keys: { [action: string]: string[] }): ShortcutRow[] {
    const rows: ShortcutRow[] = [];
    const strip = (text: string) => text.replace(/^Tessellate: /, "");
    const all = [...SHORTCUTS.map((s) => ({ name: s.name, text: s.text })), KEY_PRESET_ACTIONS.apply, KEY_PRESET_ACTIONS.restore];
    for (let i = 0; i < all.length; i++) {
        const s = all[i]!;
        const prefix = s.name.slice(0, s.name.lastIndexOf(" "));
        const group = GROUPS[prefix];
        if (group !== undefined && s.name === `${prefix} Left`) {
            const four = all.slice(i, i + 4).map((d) => keys[d.name] ?? []);
            const split = four.map((k) => (k.length === 1 ? splitArrow(k[0]!) : null));
            const mods = split[0]?.[0];
            if (four.every((k) => k.length === 0)) {
                rows.push({ text: group, keys: [] });
                i += 3;
                continue;
            }
            if (mods !== undefined && split.every((p, d) => p !== null && p[0] === mods && p[1] === ARROWS[d])) {
                rows.push({ text: group, keys: [`${mods}arrows`] });
                i += 3;
                continue;
            }
        }
        rows.push({ text: strip(s.text), keys: keys[s.name] ?? [] });
    }
    return rows;
}

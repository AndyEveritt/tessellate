// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later

import { describe, expect, it } from "vitest";
import { SHORTCUTS } from "../controller/shortcuts.js";
import { keysByAction, keyText, shortcutRows } from "./keys.js";

const META = 0x10000000;
const SHIFT = 0x02000000;
const CTRL = 0x04000000;
const ALT = 0x08000000;
const KEYPAD = 0x20000000;
const LEFT = 0x01000012;

describe("keyText", () => {
    it("names keys as Qt's portable text, modifiers in Plasma's order", () => {
        expect(keyText(META | 0x59)).toBe("Meta+Y");
        expect(keyText(META | SHIFT | ALT | CTRL | LEFT)).toBe("Meta+Ctrl+Alt+Shift+Left");
        expect(keyText(META | 0x2f)).toBe("Meta+/");
        expect(keyText(META | 0x3f)).toBe("Meta+?");
        expect(keyText(META | 0x01000030)).toBe("Meta+F1");
        expect(keyText(ALT | 0x20)).toBe("Alt+Space");
        expect(keyText(0x01000016)).toBe("PgUp");
        expect(keyText(META | CTRL | SHIFT | KEYPAD | LEFT)).toBe("Meta+Ctrl+Shift+Num+Left");
    });

    it("gives nothing for no key or one it can't name", () => {
        expect(keyText(0)).toBe("");
        expect(keyText(-1)).toBe("");
        expect(keyText(Number.NaN)).toBe("");
        expect(keyText(META | 0x01ffffff)).toBe("");
    });
});

/** One action as allShortcutInfos' reply has it through the applet's D-Bus module: basic values wrapped. */
const info = (action: string, keys: number[]) => [action, `Tessellate: ${action}`, "kwin", "KWin", "default", "Default Context"]
    .map((value) => ({ value }))
    .concat([keys.map((value) => ({ value })) as never, [] as never]);

describe("keysByAction", () => {
    it("reads each action's keys, skipping what isn't an action", () => {
        const reply = [info("Tessellate Toggle Tiling", [META | 0x59]), info("Overview", [META | 0x57, META | 0x01000015]), { value: 3 }, [{ value: 4 }]];
        expect(keysByAction(reply)).toEqual({ "Tessellate Toggle Tiling": ["Meta+Y"], Overview: ["Meta+W", "Meta+Down"] });
    });

    it("takes array-likes, as QML hands them over, and anything else as nothing", () => {
        const arrayLike = { length: 1, 0: info("Tessellate Toggle Float", [META | 0x46]) };
        expect(keysByAction(arrayLike)).toEqual({ "Tessellate Toggle Float": ["Meta+F"] });
        expect(keysByAction(null)).toEqual({});
        expect(keysByAction("x")).toEqual({});
    });
});

describe("shortcutRows", () => {
    const defaults = keysByAction(SHORTCUTS.filter((s) => s.key).map((s) => info(s.name, [keyCode(s.key)])));

    it("lists every action once, the directions of each as one row when their keys agree", () => {
        const rows = shortcutRows(defaults);
        expect(rows[0]).toEqual({ text: "Toggle Tiling on This Desktop", keys: ["Meta+Y"] });
        expect(rows).toContainEqual({ text: "Focus the Window in That Direction", keys: [] });
        expect(rows).toContainEqual({ text: "Resize Window or Selection", keys: ["Meta+Alt+Shift+arrows"] });
        expect(rows).toContainEqual({ text: "Swap Window or Selection with the Window in That Direction", keys: ["Meta+Ctrl+Alt+Shift+arrows"] });
        expect(rows).toContainEqual({ text: "Previous Tab or Monocle Window", keys: ["Meta+?"] });
        expect(rows.slice(-2)).toEqual([{ text: "Apply Tiling Keys…", keys: [] }, { text: "Restore Plasma Shortcuts", keys: [] }]);
        expect(rows.every((r) => !r.text.startsWith("Tessellate"))).toBe(true);
        expect(rows).toContainEqual({ text: "Swap Desktop with the Desktop in That Direction", keys: ["Meta+Ctrl+Shift+Num+arrows"] });
        expect(rows).toContainEqual({ text: "Switch to the Desktop in That Direction", keys: [] });
        const groups = 8;
        expect(rows).toHaveLength(SHORTCUTS.length - groups * 3 + 2);
    });

    it("shows the tiling keys once they are applied, each action's four arrows as one row", () => {
        const applied = keysByAction(SHORTCUTS.filter((s) => s.preset).map((s) => info(s.name, [keyCode(s.preset!)])));
        expect(shortcutRows(applied).filter((r) => r.keys.length > 0)).toEqual([
            { text: "Focus the Window in That Direction", keys: ["Meta+arrows"] },
            { text: "Move Window or Selection", keys: ["Meta+Shift+arrows"] },
            { text: "Move Window or Selection to the Desktop in That Direction", keys: ["Meta+Ctrl+Shift+arrows"] },
            { text: "Switch to the Desktop in That Direction", keys: ["Meta+Ctrl+arrows"] },
        ]);
    });

    it("shows a rebound key, and each direction on its own when one differs", () => {
        const keys = { ...defaults, "Tessellate Toggle Tiling": ["Meta+T", "Meta+Ctrl+T"], "Tessellate Resize Up": ["Meta+K"] };
        const rows = shortcutRows(keys);
        expect(rows[0]).toEqual({ text: "Toggle Tiling on This Desktop", keys: ["Meta+T", "Meta+Ctrl+T"] });
        expect(rows).toContainEqual({ text: "Resize Window or Selection Up", keys: ["Meta+K"] });
        expect(rows).toContainEqual({ text: "Resize Window or Selection Left", keys: ["Meta+Alt+Shift+Left"] });
        expect(rows.find((r) => r.text === "Resize Window or Selection")).toBeUndefined();
    });
});

/** "Meta+Alt+Shift+Left" as a Qt key code, for the defaults' keys. */
function keyCode(text: string): number {
    const bits: { [m: string]: number } = { Meta: META, Ctrl: CTRL, Alt: ALT, Shift: SHIFT, Num: KEYPAD };
    const parts = text.split("+");
    const key = parts.pop()!;
    const keys: { [k: string]: number } = { Left: LEFT, Up: 0x01000013, Right: 0x01000014, Down: 0x01000015 };
    // "Meta+?" and "Meta+/" end with a "+"-free key, so split leaves them whole.
    return parts.reduce((code, m) => code | bits[m]!, keys[key] ?? key.charCodeAt(0));
}

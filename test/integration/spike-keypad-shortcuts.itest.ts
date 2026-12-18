// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Spike: which key strings a global shortcut needs to fire for
// Meta+Ctrl+Shift and Meta+Ctrl with a keypad arrow key (KP4, KP6, KP8,
// KP2), with NumLock off and on (KWIN-NOTES.md 220). KWin adds Qt's
// KeypadModifier ("Num") for a keypad keysym and drops a modifier xkb says
// the key consumed; kglobalacceld then looks the key up as it is. So the
// keymap decides. In xkeyboard-config's default, Shift doesn't change the
// keypad's level and is kept, and NumLock alone picks the arrow or the
// digit. With the numpad:pc option Shift cancels NumLock and is dropped.
// The probe's key-check action is given each candidate in turn, and real
// key presses go through KWin's EIS input.

import { spawnSync } from "node:child_process";
import { afterAll, beforeAll, expect, it } from "vitest";
import { inputFor, KWinSession, parseProbeLine, Probe, PROBE_SHORTCUTS, setShortcutKeys, type InputClient, type Modifier } from "../harness/index.js";
import { describeWithKWin } from "../harness/require-kwin.js";

/** Evdev codes: the keypad's arrow keys, and NumLock. */
const KEYPAD = { Left: 75, Right: 77, Up: 72, Down: 80 } as const;
const DIGIT = { Left: "4", Right: "6", Up: "8", Down: "2" } as const;
const NUMLOCK = 69;

/**
 * What a press gives KWin's global shortcuts in each keymap, NumLock off
 * and on: with Shift, and without. "A" stands for the arrow (Num+Right),
 * "D" for the digit (Num+6).
 */
interface Expected { off: [string, string]; on: [string, string] }

/**
 * KWin's keymap: xkeyboard-config's default (its numpad(numlock_only)
 * types: Shift leaves the level alone, NumLock picks the digits), or a
 * numpad option from System Settings' keyboard page, written to kxkbrc as
 * the page writes it.
 */
const KEYMAPS: { label: string; options: string; keypad: string; expected: Expected }[] = [
    { label: "the default keymap", options: "", keypad: "modifiers= NumLock; map[NumLock]= 2;", expected: { off: ["Meta+Ctrl+Shift+Num+A", "Meta+Ctrl+Num+A"], on: ["Meta+Ctrl+Shift+Num+D", "Meta+Ctrl+Num+D"] } },
    // Shift cancels NumLock: it picks the other level, so KWin drops it as consumed.
    { label: "numpad:pc", options: "numpad:pc", keypad: "modifiers= Shift+NumLock; map[Shift]= 2; map[NumLock]= 2;", expected: { off: ["Meta+Ctrl+Num+D", "Meta+Ctrl+Num+A"], on: ["Meta+Ctrl+Num+A", "Meta+Ctrl+Num+D"] } },
    // Shift gives the arrows whatever NumLock says, and is kept.
    { label: "numpad:microsoft", options: "numpad:microsoft", keypad: "modifiers= Shift+NumLock; map[Shift]= 1; preserve[Shift]= Shift; map[NumLock]= 2;", expected: { off: ["Meta+Ctrl+Shift+Num+A", "Meta+Ctrl+Num+A"], on: ["Meta+Ctrl+Shift+Num+A", "Meta+Ctrl+Num+D"] } },
];

/**
 * The rules of the KEYPAD key type, which the keypad's digit keys have, in
 * the keymap xkbcommon compiles for the US layout with `options`, as KWin
 * does: its modifiers and maps, one line.
 */
function keypadType(options: string): string {
    const out = spawnSync("xkbcli", ["compile-keymap", "--layout", "us", ...(options ? ["--options", options] : [])], { encoding: "utf8" }).stdout;
    const type = /type "KEYPAD" \{([^}]*)\}/.exec(out)?.[1] ?? "";
    return type.split("\n").map((l) => l.trim()).filter((l) => /^(modifiers|map|preserve)/.test(l)).join(" ");
}

for (const { label, options, keypad, expected } of KEYMAPS) {
    // The numpad options' types changed with xkeyboard-config: in 2.48 (Plasma 6.7's root) numpad:pc and
    // numpad:microsoft still give the default type; in 2.49 they give their own.
    const type = keypadType(options);
    const itWithType = type === keypad ? it : it.skip;
    if (type !== keypad) console.info(`skipped: ${label} gives the KEYPAD type "${type}" here, not "${keypad}"`);

    describeWithKWin(`spike: global shortcuts on the keypad's arrow keys, ${label}`, () => {
        let session: KWinSession;
        let probe: Probe;
        let input: InputClient;
        let fired = 0;

        beforeAll(async () => {
            session = await KWinSession.start({
                name: `spike-keypad-shortcuts${options ? `-${options.replace(":", "-")}` : ""}`, outputs: 1, width: 1280, height: 800,
                ...(options ? { kxkbrc: `[Layout]\nLayoutList=us\nOptions=${options}\nResetOldOptions=true` } : {}),
            });
            probe = await Probe.load(session);
            input = await inputFor(session);
            session.onLine((line) => {
                if (parseProbeLine(line)?.reason === "keyCheck") fired++;
            });
        });

        afterAll(async () => {
            await session?.stop();
        });

        /** Which of the candidate bindings the key press fires, each tried alone. */
        const firing = async (dir: keyof typeof KEYPAD, modifiers: Modifier[]): Promise<string[]> => {
            const candidates = [`Meta+Ctrl+Shift+Num+${dir}`, `Meta+Ctrl+Num+${dir}`, `Meta+Ctrl+Num+${DIGIT[dir]}`, `Meta+Ctrl+Shift+Num+${DIGIT[dir]}`];
            const out: string[] = [];
            for (const key of candidates) {
                await setShortcutKeys(session.bus, "kwin", PROBE_SHORTCUTS.keyCheck, [key]);
                const before = fired;
                await input.keyPress(KEYPAD[dir], modifiers);
                // Shortcut signals reach the probe in order: once this dump is reported, a key-check report would have arrived too.
                await probe.dump();
                if (fired > before) out.push(key);
            }
            return out;
        };

        /** For each keypad arrow, with and without Shift, the bindings that fire. */
        const table = async (): Promise<Record<string, string[]>> => {
            const out: Record<string, string[]> = {};
            for (const dir of Object.keys(KEYPAD) as (keyof typeof KEYPAD)[]) {
                out[`Meta+Ctrl+Shift+KP${DIGIT[dir]}`] = await firing(dir, ["Meta", "Ctrl", "Shift"]);
                out[`Meta+Ctrl+KP${DIGIT[dir]}`] = await firing(dir, ["Meta", "Ctrl"]);
            }
            return out;
        };
        /** The table `[shifted, plain]` stands for: exactly one binding fires for each press. */
        const want = ([shifted, plain]: [string, string]): Record<string, string[]> => {
            const out: Record<string, string[]> = {};
            const key = (t: string, dir: keyof typeof KEYPAD) => t.replace(/A$/, dir).replace(/D$/, DIGIT[dir]);
            for (const dir of Object.keys(KEYPAD) as (keyof typeof KEYPAD)[]) {
                out[`Meta+Ctrl+Shift+KP${DIGIT[dir]}`] = [key(shifted, dir)];
                out[`Meta+Ctrl+KP${DIGIT[dir]}`] = [key(plain, dir)];
            }
            return out;
        };

        itWithType(`NumLock off, as KWin starts with no NumLock setting: with Shift ${expected.off[0]}, without ${expected.off[1]}`, async () => {
            expect(await table()).toEqual(want(expected.off));
        });

        itWithType(`NumLock on: with Shift ${expected.on[0]}, without ${expected.on[1]}`, async () => {
            await input.keyPress(NUMLOCK, []);
            expect(await table()).toEqual(want(expected.on));
        });
    });
}

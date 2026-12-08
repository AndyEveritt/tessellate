// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { classesFor, colorFor, DEFAULT_SETTINGS, readSettings, SETTINGS } from "./settings.js";

const MAIN_XML = readFileSync(new URL("../../package/contents/config/main.xml", import.meta.url), "utf8");

/** main.xml's entries: name, type, default, min, max and choices, in order. */
function entries(xml: string) {
    const text = (body: string, tag: string) => new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(body)?.[1];
    return [...xml.matchAll(/<entry name="([^"]+)" type="([^"]+)">([\s\S]*?)<\/entry>/g)].map(([, name, type, body]) => {
        const choices = [...body!.matchAll(/<choice name="([^"]+)"\/>/g)].map((m) => m[1]);
        const min = text(body!, "min");
        const max = text(body!, "max");
        return {
            name,
            type,
            default: text(body!, "default") ?? "",
            ...(min === undefined ? {} : { min: Number(min) }),
            ...(max === undefined ? {} : { max: Number(max) }),
            ...(choices.length > 0 ? { choices } : {}),
            label: text(body!, "label") ?? "",
        };
    });
}

describe("settings", () => {
    it("are the ones main.xml declares, with the same types, defaults and ranges, each with a label", () => {
        const declared = entries(MAIN_XML);
        expect(declared.map((e) => e.name)).toEqual(Object.keys(SETTINGS));
        for (const e of declared) {
            const s = SETTINGS[e.name as keyof typeof SETTINGS];
            const { name, label, ...rest } = e;
            expect({ name, ...rest }).toEqual({ name, ...s, default: String(s.default) });
            expect(label).not.toBe("");
        }
    });

    it("default to main.xml's defaults", () => {
        expect(DEFAULT_SETTINGS).toEqual({
            gap: 8, highlight: "Border", borderWidth: 3, useAccentColor: true, borderColor: "#3daee9", matchWindowCorners: true,
            borderRadius: 8, hideTitleBars: false, joinActiveStack: true, moveCrossesScreens: false, pointerFollowsFocus: false, floatingClasses: [], keyboardResizeStep: 48, minimumWindowWidth: 360,
            minimumWindowHeight: 240, maxWindowWidth: 0, maxWindowHeight: 0, debug: false,
        });
    });

    it("read kwinrc's text (QSettings gives strings), and numbers and booleans", () => {
        const kwinrc: Record<string, unknown> = {
            gap: "12", highlight: "diminactive", borderWidth: 4, useAccentColor: "false", borderColor: "#E91E63", matchWindowCorners: "false",
            borderRadius: "0", hideTitleBars: "yes", joinActiveStack: "False",
            moveCrossesScreens: "true", pointerFollowsFocus: "yes", floatingClasses: "Steam\norg.kde.kcalc", keyboardResizeStep: "100",
            minimumWindowWidth: "400", minimumWindowHeight: 300, limitWindowWidth: "true", maxWindowWidth: "1200", limitWindowHeight: true, maxWindowHeight: 900,
            debug: true,
        };
        expect(readSettings((k) => kwinrc[k])).toEqual({
            gap: 12, highlight: "DimInactive", borderWidth: 4, useAccentColor: false, borderColor: "#e91e63", matchWindowCorners: false,
            borderRadius: 0, hideTitleBars: true, joinActiveStack: false, moveCrossesScreens: true, pointerFollowsFocus: true,
            floatingClasses: ["steam", "org.kde.kcalc"], keyboardResizeStep: 100, minimumWindowWidth: 400, minimumWindowHeight: 300,
            maxWindowWidth: 1200, maxWindowHeight: 900, debug: true,
        });
    });

    it("clamp numbers to main.xml's ranges, round them, and take the default for anything else", () => {
        const read = (value: unknown) => readSettings((k) => (k === "highlight" || k === "floatingClasses" ? undefined : value));
        expect(read("5000")).toMatchObject({ gap: 64, borderWidth: 16, borderRadius: 32, keyboardResizeStep: 400, minimumWindowWidth: 2000, minimumWindowHeight: 2000 });
        const limited = (value: unknown) => readSettings((k) => (k.startsWith("limit") ? "true" : k === "highlight" || k === "floatingClasses" ? undefined : value));
        expect(limited("20000")).toMatchObject({ maxWindowWidth: 16384, maxWindowHeight: 16384 });
        expect(read(-5)).toMatchObject({ gap: 3, borderWidth: 1, borderRadius: 0, keyboardResizeStep: 8, minimumWindowWidth: 100, minimumWindowHeight: 100 });
        expect(limited(-5)).toMatchObject({ minimumWindowWidth: 100, minimumWindowHeight: 100, maxWindowWidth: 100, maxWindowHeight: 100 });
        expect(read(" 50.6 ")).toMatchObject({ gap: 51, borderWidth: 16, keyboardResizeStep: 51 });
        for (const junk of ["", "wide", null, Infinity, {}, "maybe"]) expect(read(junk)).toEqual(DEFAULT_SETTINGS);
        expect(read("1")).toMatchObject({ hideTitleBars: true, joinActiveStack: true, debug: true });
        expect(read("off")).toMatchObject({ joinActiveStack: false, moveCrossesScreens: false, pointerFollowsFocus: false });
    });

    it("keep the gap at least the border width plus 2 px, as the border is drawn in the gap", () => {
        const gap = (gap: unknown, borderWidth: unknown) => readSettings((k) => ({ gap, borderWidth })[k]).gap;
        expect([gap(4, 3), gap(0, 3), gap(-3, 3), gap(5, 3), gap(8, 10), gap(8, 4), gap(0, 1)]).toEqual([5, 5, 5, 5, 12, 8, 3]);
    });

    it("limit a window's size only on an axis whose limit is on (0: no limit), and never below the minimum", () => {
        const max = (raw: Record<string, unknown>) => {
            const s = readSettings((k) => raw[k]);
            return [s.maxWindowWidth, s.maxWindowHeight];
        };
        const on = { limitWindowWidth: "true", limitWindowHeight: "true" };
        // Off by default, whatever the values.
        expect(max({ maxWindowWidth: 1000, maxWindowHeight: 700 })).toEqual([0, 0]);
        expect(max({ limitWindowWidth: "false", maxWindowWidth: 1000, limitWindowHeight: "junk", maxWindowHeight: 700 })).toEqual([0, 0]);
        // On: the value, or the default without one.
        expect(max({ ...on, maxWindowWidth: 1000, maxWindowHeight: 700 })).toEqual([1000, 700]);
        expect(max(on)).toEqual([1600, 1200]);
        expect(max({ limitWindowHeight: "true", maxWindowWidth: 1000, maxWindowHeight: 700 })).toEqual([0, 700]);
        // Below the minimum (written with kwriteconfig6, say): raised to it.
        expect(max({ ...on, maxWindowWidth: 200, maxWindowHeight: 100 })).toEqual([360, 240]);
        expect(max({ ...on, maxWindowHeight: 1000, minimumWindowHeight: 1200 })).toEqual([1600, 1200]);
    });

    it("match the windows' corners by default, and take an old borderRadius=-1 (matching, before the checkbox) as the page shows it", () => {
        const corners = (raw: Record<string, unknown>) => {
            const s = readSettings((k) => raw[k]);
            return [s.matchWindowCorners, s.borderRadius];
        };
        expect(corners({})).toEqual([true, 8]);
        expect(corners({ matchWindowCorners: "false", borderRadius: "12" })).toEqual([false, 12]);
        // The page shows -1 as 0 with Match the windows checked (unset: the default), and so does Tessellate: matching.
        expect(corners({ borderRadius: "-1" })).toEqual([true, 0]);
        // Should -1 stay with matching off (written so, or by a page that kept it): square, as the page shows 0.
        expect(corners({ matchWindowCorners: "false", borderRadius: "-1" })).toEqual([false, 0]);
        // A radius set before the checkbox: matching, as the page shows it checked by default.
        expect(corners({ borderRadius: "12" })).toEqual([true, 12]);
    });

    it("take a colour as #rrggbb, #rgb or KConfig's r,g,b, in lower case; anything else is the default", () => {
        expect([colorFor("#E91E63"), colorFor(" #abc "), colorFor("233,30,99"), colorFor(["233", "30", "99"]), colorFor("0, 0, 0")])
            .toEqual(["#e91e63", "#aabbcc", "#e91e63", "#e91e63", "#000000"]);
        for (const junk of ["", "red", "#12345", "#1234567", "256,0,0", "1,2", undefined, 7]) expect(colorFor(junk)).toBe("#3daee9");
    });

    it("take floating classes one per line or separated by commas, in lower case, without blanks or repeats", () => {
        expect(classesFor("Steam, org.kde.kcalc\n\n  firefox \nsteam")).toEqual(["steam", "org.kde.kcalc", "firefox"]);
        // QSettings reads an unquoted value with commas as a list.
        expect(classesFor(["steam", " gimp"])).toEqual(["steam", "gimp"]);
        expect([classesFor(undefined), classesFor(""), classesFor(3)]).toEqual([[], [], []]);
    });
});

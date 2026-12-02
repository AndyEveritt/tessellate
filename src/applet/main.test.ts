// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later

import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { SHORTCUTS } from "../controller/shortcuts.js";
import { ACTIONS, shellQuote, writeSettingCommand } from "./main.js";

describe("shellQuote", () => {
    it("gives sh each text as one word, as it is", () => {
        for (const text of ["", "a b", "it's", "'", "$HOME `x` \\ \"q\" ; |"]) {
            expect(execFileSync("sh", ["-c", `printf %s ${shellQuote(text)}`]).toString()).toBe(text);
        }
    });
});

describe("writeSettingCommand", () => {
    it("writes each quick setting to Tessellate's kwinrc group with kwriteconfig6", () => {
        expect(writeSettingCommand("gap", 12)).toBe("'kwriteconfig6' '--file' 'kwinrc' '--group' 'Script-tessellate' '--key' 'gap' '12'");
        expect(writeSettingCommand("highlight", "DimInactive")).toContain("'--key' 'highlight' 'DimInactive'");
        expect(writeSettingCommand("animations", false)).toContain("'--key' 'animations' 'false'");
    });

    it("refuses a value the setting can't take", () => {
        for (const [key, value] of [["gap", 65], ["gap", -1], ["gap", 1.5], ["gap", "8"], ["highlight", "border"], ["highlight", "x'; rm -rf ~"], ["animations", "true"]] as const) {
            expect(writeSettingCommand(key, value)).toBeNull();
        }
    });
});

describe("ACTIONS", () => {
    it("names the toggle Tessellate registers", () => {
        expect(SHORTCUTS.map((s) => s.name)).toContain(ACTIONS.toggleTiling);
    });
});

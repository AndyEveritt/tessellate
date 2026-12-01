// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later

import { describe, expect, it } from "vitest";
import { gvString, parseGVariant } from "../harness/dbus.js";

describe("parseGVariant", () => {
    it.each([
        ["(5,)", [5]],
        ["(int32 5,)", [5]],
        ["(uint32 7,)", [7]],
        ["(true,)", [true]],
        ["(false,)", [false]],
        ["()", []],
        ["('hello',)", ["hello"]],
        ['("it\'s",)', ["it's"]],
        ["(['a', 'b'],)", [["a", "b"]]],
        ["(@as [],)", [[]]],
        ["(objectpath '/Scripting/Script3',)", ["/Scripting/Script3"]],
        ["(-1,)", [-1]],
        ["(0.5, 'x')", [0.5, "x"]],
        ["(<['a', 'b']>,)", [["a", "b"]]],
        ["(<'a>b'>,)", ["a>b"]],
        ["(<@as []>,)", [[]]],
    ])("parses %s", (text, expected) => {
        expect(parseGVariant(text + "\n")).toEqual(expected);
    });

    it("unescapes quotes and backslashes", () => {
        expect(parseGVariant("('a\\'b\\\\c',)")).toEqual(["a'b\\c"]);
    });

    it("decodes GLib escape sequences", () => {
        expect(parseGVariant("('caf\\u00e9',)")).toEqual(["café"]);
        expect(parseGVariant("('\\U0001f600',)")).toEqual(["\u{1f600}"]);
        expect(parseGVariant("('a\\r\\n\\tb',)")).toEqual(["a\r\n\tb"]);
        expect(parseGVariant("('\\x41\\101\\0',)")).toEqual(["AA\0"]);
    });

    it("parses signed hex, inf and nan", () => {
        expect(parseGVariant("(-0x1f, 0x10, inf, -inf)")).toEqual([-31, 16, Infinity, -Infinity]);
        expect(parseGVariant("(nan,)")).toEqual([NaN]);
    });

    it("rejects garbage", () => {
        expect(() => parseGVariant("(5,) junk")).toThrow(/trailing/);
        expect(() => parseGVariant("('open")).toThrow(/unterminated/);
    });
});

describe("gvString", () => {
    it("round-trips through the parser", () => {
        for (const s of ["plain", "it's", "back\\slash", "/tmp/a b/main.qml", "TessellateProbe Dump"]) {
            expect(parseGVariant(`(${gvString(s)},)`)).toEqual([s]);
        }
    });
});

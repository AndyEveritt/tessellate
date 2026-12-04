// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later

import { describe, expect, it } from "vitest";
import { Hiders, HIDERS_KEPT, parseHiders } from "./hiders.js";

describe("hiders: who hid each app's title bars last", () => {
    it("keeps the last hider of each app, the most recently noted last", () => {
        const h = new Hiders();
        h.note("kate", "tessellate");
        h.note("konsole", "user");
        h.note("kate", "user");
        expect([h.of("kate"), h.of("konsole"), h.of("dolphin")]).toEqual(["user", "user", undefined]);
        expect(JSON.parse(h.serialise())).toEqual({ version: 1, apps: [["konsole", "user"], ["kate", "user"]] });
    });

    it(`keeps the ${HIDERS_KEPT} apps noted most recently`, () => {
        const h = new Hiders();
        for (let i = 0; i <= HIDERS_KEPT; i++) h.note(`app${i}`, "tessellate");
        expect([h.of("app0"), h.of("app1"), h.of(`app${HIDERS_KEPT}`)]).toEqual([undefined, "tessellate", "tessellate"]);
        h.note("app1", "tessellate");
        h.note("new", "user");
        expect([h.of("app1"), h.of("app2")]).toEqual(["tessellate", undefined]);
    });

    it("saves nothing while it keeps nothing, and reads back what it saved", () => {
        expect(new Hiders().serialise()).toBe("");
        const h = new Hiders([["kate", "tessellate"], ["konsole", "user"]]);
        const back = parseHiders(h.serialise());
        expect([back.problem, back.hiders.serialise()]).toEqual([null, h.serialise()]);
    });

    it("reads anything it can't as nothing kept, saying so, and drops a damaged entry on its own", () => {
        expect(parseHiders("").problem).toBeNull();
        for (const raw of ["{", "[]", "null", '{"version":2,"apps":[]}', '{"version":1}']) {
            const { hiders, problem } = parseHiders(raw);
            expect([hiders.serialise(), problem !== null]).toEqual(["", true]);
        }
        const { hiders, problem } = parseHiders('{"version":1,"apps":[["kate","tessellate"],["", "user"],["x","kwin"],"y",["konsole","user"]]}');
        expect([problem, hiders.of("kate"), hiders.of("konsole"), hiders.of("x")]).toEqual(["some apps dropped", "tessellate", "user", undefined]);
    });
});

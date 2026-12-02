// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// KWin's QML engine (QV4) running the kinds of JavaScript the bundle
// contains (KWIN-NOTES.md 77). The bundle is an ES module, so strict code;
// each case runs in KWin through the probe's evalQml and in Node, which
// gives the right answer.

import { writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { KWinSession, Probe } from "../harness/index.js";
import { describeWithKWin } from "../harness/require-kwin.js";

/** A strict function body; it returns JSON. g(x) is a call that returns { x }. */
const strict = (body: string) => `(function () { "use strict"; const g = (x) => ({ x }); const o = { m: null }; ${body} })()`;

const CASES: { name: string; code: string; kwin: string }[] = [
    {
        name: "an arrow whose expression body assigns a call's result: the store is lost",
        code: strict("[1].forEach((t) => o.m = g(t)); return JSON.stringify(o);"),
        kwin: '{"m":null}',
    },
    {
        name: "the same, parenthesised: still lost",
        code: strict("[1].forEach((t) => (o.m = g(t))); return JSON.stringify(o);"),
        kwin: '{"m":null}',
    },
    {
        name: "return a.b = call(): returns the call's result, but the store is lost",
        code: strict("const h = (t) => { return o.m = g(t); }; const r = h(1); return JSON.stringify([r, o]);"),
        kwin: '[{"x":1},{"m":null}]',
    },
    {
        name: "a block body: stored",
        code: strict("[1].forEach((t) => { o.m = g(t); }); return JSON.stringify(o);"),
        kwin: '{"m":{"x":1}}',
    },
    {
        name: "an object literal on the right (no call): stored",
        code: strict("[1].forEach((t) => o.m = { x: t }); return JSON.stringify(o);"),
        kwin: '{"m":{"x":1}}',
    },
    {
        name: "sloppy code: stored",
        code: "(function () { const g = (x) => ({ x }); const o = { m: null }; [1].forEach((t) => o.m = g(t)); return JSON.stringify(o); })()",
        kwin: '{"m":{"x":1}}',
    },
    {
        name: "esbuild's lowering of ?? and ?. (an assignment inside a comparison): fine",
        code: strict("const f = () => { let _a; return (_a = g(1)) != null ? _a : null; }; const k = () => { let _b; return (_b = g(2)) == null ? void 0 : _b.x; }; return JSON.stringify([f(), k()]);"),
        kwin: '[{"x":1},2]',
    },
];

describeWithKWin("KWin's QML engine runs strict JavaScript", () => {
    let session: KWinSession;
    let probe: Probe;

    beforeAll(async () => {
        session = await KWinSession.start({ name: "qml-engine", outputs: 1 });
        probe = await Probe.load(session);
    });

    afterAll(async () => {
        await session?.stop();
    });

    it.each(CASES)("$name", async ({ code, kwin }) => {
        const value = await probe.invoke("evalQml", { qml: `import QtQuick\nQtObject { property var value: ${code} }` });
        expect(value).toBe(kwin);
    });

    it("has KDE's i18n functions in every script's QML: i18nd with a script's own domain, i18n in KWin's (KWIN-NOTES.md 116)", async () => {
        const value = await probe.invoke("evalQml", {
            qml: 'import QtQuick\nQtObject { property var value: JSON.stringify([i18nd("tessellate", "Close %1", "x"), i18n("Tabs"), i18ndp("tessellate", "%1 tab", "%1 tabs", 2)]) }',
        });
        // No catalogue installed: the source strings, with the arguments put in.
        expect(value).toBe('["Close x","Tabs","2 tabs"]');
    });

    it("has no i18n functions in an ES module the QML imports, as the bundle is: they belong to QML's context (KWIN-NOTES.md 122)", async () => {
        const module = path.join(session.artifactsDir, "i18n-probe.mjs");
        writeFileSync(module, "export function probe() { return [typeof i18nd, typeof i18n, typeof console, typeof Qt].join(); }\n");
        const value = await probe.invoke("evalQml", { qml: `import QtQuick\nimport "${pathToFileURL(module).href}" as M\nQtObject { property var value: M.probe() + " " + typeof i18nd }` });
        // The module has the engine's globals (console, Qt) but not i18nd or i18n, which the QML importing it has.
        expect(value).toBe("undefined,undefined,object,object function");
    });

    it("Node gets every case right, so the lost stores are KWin's", () => {
        const right = CASES.map((c) => (0, eval)(c.code) as string);
        expect(right.slice(0, 3)).toEqual(['{"m":{"x":1}}', '{"m":{"x":1}}', '[{"x":1},{"m":{"x":1}}]']);
    });
});

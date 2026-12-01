// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Proves the layer-boundary lint rules in eslint.config.js fire on violations
// and stay quiet on allowed code, by linting fixture strings as if they were
// files at the given paths.

import path from "node:path";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "../..");
// Fixture files don't exist on disk, so the type-aware rules get them from
// typescript-eslint's default project, built from our tsconfig.json.
const eslint = new ESLint({
    cwd: root,
    overrideConfig: {
        languageOptions: {
            parserOptions: {
                projectService: {
                    allowDefaultProject: ["src/fixture.ts", "src/*/fixture.ts", "src/*/*/fixture.ts", "src/*/fixture.test.ts", "src/*/fixture.testing.ts"],
                    defaultProject: "tsconfig.json",
                    // One fixture path per layer, more than the default 8.
                    maximumDefaultProjectFileMatchCount_THIS_WILL_SLOW_DOWN_LINTING: 16,
                },
            },
        },
    },
});

async function ruleIds(file: string, code: string): Promise<string[]> {
    const [result] = await eslint.lintText(code, { filePath: path.join(root, file) });
    return (result?.messages ?? []).map((m) => m.ruleId ?? `fatal: ${m.message}`);
}

const tileWrite = `
import type { Tile, Window } from "kwin-api";
export function f(tile: Tile | null, w: Window): void {
    tile?.split(1);
    w.tile = null;
}
`;

// The first lint builds a TypeScript program (several seconds cold, more on a
// loaded machine); later ones reuse it.
describe("lint boundaries", { timeout: 60_000 }, () => {
    it.each([
        ["kwin-api", `import type { Tile } from "kwin-api";\nexport type T = Tile;`],
        ["the driver", `import { Driver } from "../driver/index.js";\nexport const d = Driver;`],
        ["a package", `export * from "fast-check";`],
        ["a type-only import()", `export type T = import("../controller/index.js").Controller;`],
    ])("src/engine may not import %s", async (_what, code) => {
        expect(await ruleIds("src/engine/fixture.ts", code)).toContain("tessellate/engine-boundary");
    });

    it("src/engine may import within src/engine", async () => {
        expect(await ruleIds("src/engine/sub/fixture.ts", `export { Engine } from "../index.js";`)).toEqual([]);
    });

    it("src/engine tests and test helpers may import only the test libraries", async () => {
        const code = `import { it } from "vitest";\nimport fc from "fast-check";\nexport { it, fc };`;
        expect(await ruleIds("src/engine/fixture.test.ts", code)).toEqual([]);
        expect(await ruleIds("src/engine/fixture.testing.ts", code)).toEqual([]);
        expect(await ruleIds("src/engine/fixture.ts", code)).toContain("tessellate/engine-boundary");
        const kwin = `import type { Tile } from "kwin-api";\nexport type T = Tile;`;
        expect(await ruleIds("src/engine/fixture.test.ts", kwin)).toContain("tessellate/engine-boundary");
    });

    it("kwin-api is restricted to src/driver, src/controller and src/ui", async () => {
        const code = `import type { Workspace } from "kwin-api";\nexport type W = Workspace;`;
        expect(await ruleIds("src/fixture.ts", code)).toContain("no-restricted-imports");
        expect(await ruleIds("src/controller/fixture.ts", code)).toEqual([]);
        expect(await ruleIds("src/driver/fixture.ts", code)).toEqual([]);
        expect(await ruleIds("src/ui/fixture.ts", code)).toEqual([]);
    });

    it("only src/driver writes KWin tiles", async () => {
        expect(await ruleIds("src/controller/fixture.ts", tileWrite)).toEqual([
            "tessellate/tile-writes",
            "tessellate/tile-writes",
        ]);
        expect(await ruleIds("src/driver/fixture.ts", tileWrite)).toEqual([]);
    });

    it("only tests and test helpers import test helpers (*.testing.ts)", async () => {
        const code = `import { FakeKWin } from "./fake-kwin.testing.js";\nexport const k = FakeKWin;`;
        expect(await ruleIds("src/driver/fixture.ts", code)).toContain("tessellate/testing-boundary");
        expect(await ruleIds("src/driver/fixture.test.ts", code)).toEqual([]);
    });

    it("reading tiles and calling non-tile methods is fine outside the driver", async () => {
        const code = `
import type { Tile } from "kwin-api";
export function f(tile: Tile, engine: { remove(id: string): void }): number {
    engine.remove("a");
    return tile.windows.length + tile.padding;
}
`;
        expect(await ruleIds("src/controller/fixture.ts", code)).toEqual([]);
    });
    it("src/ uses no module-level const, let or class before its declaration (KWin's QML compiler warns), but may call hoisted functions", async () => {
        const rule = "@typescript-eslint/no-use-before-define";
        const late = (decl: string) => `export function f(): number {\n    return g(1) + h(2);\n}\n${decl}\n`;
        expect(await ruleIds("src/driver/fixture.ts", late("const g = (x: number): number => x;\nlet h = (x: number): number => x;\nh = g;"))).toEqual([rule, rule]);
        expect(await ruleIds("src/driver/fixture.ts", "export const a = (): C => new C();\nclass C {}\n")).toEqual([rule]);
        expect(await ruleIds("src/driver/fixture.ts", late("function g(x: number): number {\n    return x;\n}\nfunction h(x: number): number {\n    return x;\n}"))).toEqual([]);
        expect(await ruleIds("src/driver/fixture.ts", "export type A = B;\ninterface B { x: number }\n")).toEqual([]);
    });
    it("shipped src/ never assigns in a return or an arrow's expression body (KWin's QML engine can drop the store), tests may", async () => {
        const rule = "no-return-assign";
        const code = "export function f(o: { m: number }, g: () => number): number {\n    [1].forEach(() => (o.m = g()));\n    return (o.m = g());\n}\n";
        expect(await ruleIds("src/driver/fixture.ts", code)).toEqual([rule, rule]);
        expect(await ruleIds("src/driver/fixture.ts", "export function f(o: { m: number }, g: () => number): void {\n    [1].forEach(() => {\n        o.m = g();\n    });\n}\n")).toEqual([]);
        expect(await ruleIds("src/driver/fixture.test.ts", code)).toEqual([]);
    });
});

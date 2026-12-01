// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// ESLint flat config. Besides typescript-eslint's recommended rules it
// enforces the layer boundaries from AGENTS.md:
//   - src/engine imports nothing outside src/engine (no KWin, no packages),
//     except that its tests and test helpers (*.test.ts, *.testing.ts) may
//     import the test libraries;
//   - in src/, no module-level const, let or class is used before its
//     declaration (KWin's QML compiler warns about it in the bundle), and
//     no assignment in a return or an arrow's expression body (KWin's QML
//     engine can drop the store);
//   - only src/driver, src/controller and src/ui may import kwin-api;
//   - only src/driver may write KWin tiles (type-aware: any call of a
//     mutating Tile method, assignment to a Tile property, or Window.tile);
//   - test helpers (*.testing.ts) are imported only by tests and other test
//     helpers, so they never reach the shipped bundle.
// test/unit/lint-boundaries.test.ts proves each rule fires.
import path from "node:path";
import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";

const engineDir = path.join(import.meta.dirname, "src", "engine");
const isInside = (dir, file) => {
    const rel = path.relative(dir, file);
    return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
};

const testLibraries = new Set(["vitest", "fast-check"]);

const engineBoundary = {
    meta: {
        type: "problem",
        messages: { outside: "src/engine must import nothing outside src/engine (found '{{spec}}')." },
        schema: [],
    },
    create(context) {
        const check = (source) => {
            if (!source) return;
            const spec = source.type === "Literal" ? source.value : null;
            const ok =
                typeof spec === "string" &&
                ((spec.startsWith(".") && isInside(engineDir, path.resolve(path.dirname(context.filename), spec))) ||
                    (/\.test(ing)?\.ts$/.test(context.filename) && testLibraries.has(spec)));
            if (!ok) context.report({ node: source, messageId: "outside", data: { spec: String(spec) } });
        };
        return {
            ImportDeclaration: (node) => check(node.source),
            ExportNamedDeclaration: (node) => check(node.source),
            ExportAllDeclaration: (node) => check(node.source),
            ImportExpression: (node) => check(node.source),
            TSImportType: (node) => check(node.source ?? node.argument?.literal),
            TSExternalModuleReference: (node) => check(node.expression),
        };
    },
};

const testingBoundary = {
    meta: {
        type: "problem",
        messages: { testing: "Only tests and test helpers may import test helpers (found '{{spec}}')." },
        schema: [],
    },
    create(context) {
        const check = (source) => {
            const spec = source?.type === "Literal" ? source.value : null;
            if (typeof spec === "string" && /\.testing(\.[cm]?[jt]s)?$/.test(spec)) {
                context.report({ node: source, messageId: "testing", data: { spec } });
            }
        };
        return {
            ImportDeclaration: (node) => check(node.source),
            ExportNamedDeclaration: (node) => check(node.source),
            ExportAllDeclaration: (node) => check(node.source),
            ImportExpression: (node) => check(node.source),
        };
    },
};

// Members of kwin-api's Tile/RootTile that change KWin's tile tree.
const tileMutators = new Set(["remove", "split", "manage", "unmanage", "resizeByPixels", "moveByPixels"]);

const tileWritesInDriver = {
    meta: {
        type: "problem",
        messages: { write: "Only src/driver may write KWin tiles ('{{member}}')." },
        schema: [],
    },
    create(context) {
        const services = context.sourceCode.parserServices;
        const checker = services.program.getTypeChecker();
        // The kwin-api interface (Tile, RootTile, Window) a node's type comes from.
        const kwinType = (node) => {
            const type = checker.getNonNullableType(services.getTypeAtLocation(node));
            for (const t of type.isUnion() ? type.types : [type]) {
                const decl = t.getSymbol()?.getDeclarations()?.[0];
                const file = decl?.getSourceFile().fileName ?? "";
                if (file.includes("/node_modules/kwin-api/")) return t.getSymbol().getName();
            }
            return null;
        };
        const name = (member) => (member.property.type === "Identifier" ? member.property.name : null);
        const isTile = (member) => ["Tile", "RootTile"].includes(kwinType(member.object));
        const report = (node, member) => context.report({ node, messageId: "write", data: { member } });
        const checkTarget = (node, target) => {
            if (target.type !== "MemberExpression") return;
            if (isTile(target) || (name(target) === "tile" && kwinType(target.object) === "Window")) {
                report(node, name(target) ?? "[computed]");
            }
        };
        return {
            CallExpression(node) {
                const callee = node.callee;
                if (callee.type === "MemberExpression" && tileMutators.has(name(callee)) && isTile(callee)) {
                    report(node, name(callee));
                }
            },
            AssignmentExpression: (node) => checkTarget(node, node.left),
            UpdateExpression: (node) => checkTarget(node, node.argument),
        };
    },
};

const kwinOnly = "Only src/driver, src/controller and src/ui may use kwin-api.";

export default defineConfig(
    { ignores: ["build/", "node_modules/", "test-artifacts/", ".claude/"] },
    tseslint.configs.recommended,
    {
        // Leading underscore marks a deliberately unused parameter (stubs).
        rules: { "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }] },
    },
    {
        files: ["src/**/*.ts"],
        languageOptions: { parserOptions: { projectService: true } },
        plugins: {
            tessellate: { rules: { "engine-boundary": engineBoundary, "tile-writes": tileWritesInDriver, "testing-boundary": testingBoundary } },
        },
    },
    {
        files: ["src/**/*.ts"],
        ignores: ["src/**/*.test.ts", "src/**/*.testing.ts"],
        rules: { "tessellate/testing-boundary": "error" },
    },
    {
        files: ["src/engine/**/*.ts"],
        rules: { "tessellate/engine-boundary": "error" },
    },
    {
        // KWin's QML compiler warns (qt.qml.usedbeforedeclared) when the bundle
        // uses a module-level const, let or class before its declaration, even
        // from inside a function declared earlier; package.itest.ts rejects any
        // warning. Hoisted function declarations are fine.
        files: ["src/**/*.ts"],
        rules: { "@typescript-eslint/no-use-before-define": ["error", { functions: false, classes: true, variables: true, enums: true, typedefs: false, ignoreTypeReferences: true }] },
    },
    {
        // KWin's QML engine (Qt 6.12) loses the store in `return a.b = f()` and
        // in an arrow `=> a.b = f()` in strict code, which the ES module is: it
        // makes f() a tail call and returns its result unassigned
        // (KWIN-NOTES.md 77). So src/ never assigns in a return or an arrow's
        // expression body.
        files: ["src/**/*.ts"],
        ignores: ["src/**/*.test.ts", "src/**/*.testing.ts"],
        rules: { "no-return-assign": ["error", "always"] },
    },
    {
        files: ["src/**/*.ts"],
        ignores: ["src/driver/**", "src/controller/**", "src/ui/**"],
        rules: {
            "no-restricted-imports": [
                "error",
                {
                    paths: [{ name: "kwin-api", message: kwinOnly }],
                    patterns: [{ group: ["kwin-api/*"], message: kwinOnly }],
                },
            ],
        },
    },
    {
        files: ["src/**/*.ts"],
        ignores: ["src/driver/**"],
        rules: { "tessellate/tile-writes": "error" },
    },
);

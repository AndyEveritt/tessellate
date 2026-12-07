// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// tools/plasma_root.py, which builds older Plasma versions' roots and runs
// the tests in them (AGENTS.md, Older Plasma versions): what it installs and
// how it lays the root out, without building one (that needs sudo, the
// network and user namespaces; `make itest PLASMA=…` does it).

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { REPO_ROOT } from "../harness/session.js";

/** The value of a Python expression over the tool's module, as JSON. */
function tool(expression: string): unknown {
    const script = `import json, sys; sys.path.insert(0, "tools"); import plasma_root as t; print(json.dumps(${expression}))`;
    return JSON.parse(execFileSync("python3", ["-I", "-c", script], { cwd: REPO_ROOT, encoding: "utf8" }));
}

describe("plasma_root.py", () => {
    it("installs the packages packages.txt lists, which the image installs too", () => {
        const listed = tool("t.packages()") as string[];
        expect(listed).toEqual(expect.arrayContaining(["kwin", "breeze", "libei", "nodejs", "python", "plasma-workspace"]));
        for (const name of listed) expect(name).toMatch(/^[a-z0-9][a-z0-9+._-]*$/);
        const dockerfile = readFileSync(path.join(REPO_ROOT, ".devcontainer/Dockerfile"), "utf8");
        expect(dockerfile).toContain("COPY .devcontainer/packages.txt /tmp/packages.txt");
        expect(dockerfile).toContain("$(sed -e 's/#.*//' /tmp/packages.txt)");
    });

    it("has a snapshot for each version, newest first", () => {
        const versions = tool("t.VERSIONS") as Record<string, string>;
        expect(Object.keys(versions)).toEqual(["6.7", "6.6", "6.5", "6.4", "6.3"]);
        const snapshots = Object.values(versions);
        for (const snapshot of snapshots) expect(snapshot).toMatch(/^\d{4}\/\d{2}\/\d{2}$/);
        expect([...snapshots].sort().reverse()).toEqual(snapshots);
    });

    it("rebuilds a root when its packages change", () => {
        // Evaluated left to right: the stamp, then packages.txt listing kwin alone, then the stamp again.
        const [before, , after] = tool(`[t.wanted("6.7"), setattr(t, "packages", lambda: ["kwin"]), t.wanted("6.7")]`) as object[];
        expect(before).toMatchObject({ version: "6.7", snapshot: "2026/10/13" });
        expect(after).not.toEqual(before);
    });

    it("runs a command with the root at /, the repository in place and the version's own test-artifacts", () => {
        const args = tool(`t.sandbox("6.6", ["npm", "run", "itest"])`) as string[];
        const binds = new Map<string, string>();
        args.forEach((arg, i) => {
            const [source, target] = args.slice(i + 1, i + 3);
            if (arg === "--bind" && source !== undefined && target !== undefined) binds.set(target, source);
        });
        expect(args[0]).toBe("bwrap");
        // The checkout's, which its worktrees share.
        const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: REPO_ROOT, encoding: "utf8" }).trim();
        const checkout = path.basename(common) === ".git" ? path.dirname(common) : REPO_ROOT;
        expect(binds.get("/")).toBe(path.join(checkout, "test-artifacts/.roots/6.6"));
        expect(binds.get(path.join(REPO_ROOT, "test-artifacts"))).toBe(path.join(REPO_ROOT, "test-artifacts/plasma-6.6"));
        expect([...binds.keys()].some((target) => REPO_ROOT === target || REPO_ROOT.startsWith(`${target}/`))).toBe(true);
        expect(binds.get("/tmp")).toBe("/tmp");
        expect(args.slice(-3)).toEqual(["npm", "run", "itest"]);
    });
});

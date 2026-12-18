// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// tools/kwin_source.py, which fetches KWin's source for the installed KWin
// (AGENTS.md, Environment): the version it reads and where the source goes,
// without the network (the clone itself is checked by running the tool).

import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { REPO_ROOT } from "../harness/session.js";

/** Runs a Python script over the tool's module (imported as `t`). */
function tool(script: string): { status: number | null; stdout: string; stderr: string } {
    const prelude = `import json, sys; sys.path.insert(0, "tools"); import kwin_source as t\n`;
    return spawnSync("python3", ["-I", "-c", prelude + script], { cwd: REPO_ROOT, encoding: "utf8" });
}

describe("kwin_source.py", () => {
    it("reads the version kwin_wayland --version prints", () => {
        expect(tool(`print(t.parse_version("kwin 6.8.3\\n"))`).stdout).toBe("6.8.3\n");
        const none = tool(`t.parse_version("kwin unknown")`);
        expect(none.status).not.toBe(0);
        expect(none.stderr).toContain("kwin_source: no KWin version in 'kwin unknown'");
    });

    it("keeps the source in the checkout's test-artifacts, which its worktrees share", () => {
        const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: REPO_ROOT, encoding: "utf8" }).trim();
        const checkout = path.basename(common) === ".git" ? path.dirname(common) : REPO_ROOT;
        expect(tool(`print(t.destination("6.8.3"))`).stdout.trim()).toBe(path.join(checkout, "test-artifacts/.build/kwin-src/v6.8.3"));
    });

    it("does nothing but return the folder when the source is there", () => {
        const scratch = mkdtempSync(path.join(tmpdir(), "tessellate-kwin-src-"));
        const folder = path.join(scratch, "v6.8.3");
        mkdirSync(folder);
        // Any command it ran would fail.
        const script = [
            `t.destination = lambda version: __import__("pathlib").Path(${JSON.stringify(folder)})`,
            `t.subprocess.run = lambda *args, **kwargs: sys.exit("ran " + repr(args))`,
            `print(t.fetch("6.8.3"))`,
        ].join("\n");
        try {
            expect(tool(script)).toMatchObject({ status: 0, stdout: `${folder}\n` });
        } finally {
            rmSync(scratch, { recursive: true });
        }
    });

    it("refuses a version that isn't MAJOR.MINOR.PATCH", () => {
        for (const bad of ["6.8", "v6.8.3", "6.8.3-rc1"]) {
            const done = spawnSync("python3", ["tools/kwin_source.py", "--version", bad], { cwd: REPO_ROOT, encoding: "utf8" });
            expect(done.status, bad).toBe(2);
            expect(done.stderr).toContain(`--version is '${bad}': a version is MAJOR.MINOR.PATCH`);
        }
    });
});

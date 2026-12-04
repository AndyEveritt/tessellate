// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// test/git-env.setup.ts: tests never see the variables that point git at a
// repository, so a test's scratch repository can't write to this one, even
// under `git rebase --exec` in a linked worktree, which sets GIT_DIR.

import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

describe("the tests' git environment", () => {
    it("has none of the variables that choose git's repository", () => {
        const names = execFileSync("git", ["rev-parse", "--local-env-vars"], { encoding: "utf8" }).split("\n").filter((n) => n !== "");
        expect(names).toContain("GIT_DIR");
        expect(names.filter((n) => process.env[n] !== undefined)).toEqual([]);
    });

    it("gives a scratch folder its own repository", () => {
        const dir = mkdtempSync(join(tmpdir(), "tessellate-git-env-"));
        try {
            execFileSync("git", ["init", "-q"], { cwd: dir, env: process.env });
            const top = execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd: dir, env: process.env, encoding: "utf8" }).trim();
            expect(top).toBe(realpathSync(dir));
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

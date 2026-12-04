// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// A build's version (tools/kwinscript.py version(), TESSELLATE_VERSION) and
// a nightly build's (nightly-version). dist.itest.ts checks that a build
// stamps it everywhere.

import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { REPO_ROOT } from "../harness/session.js";

const TOOL = path.join(REPO_ROOT, "tools/kwinscript.py");
const packageVersion = (JSON.parse(readFileSync(path.join(REPO_ROOT, "package.json"), "utf8")) as { version: string }).version;

/** kwinscript.version() with TESSELLATE_VERSION set to `override`. */
function version(override: string): { status: number | null; stdout: string; stderr: string } {
    const script = "import sys; sys.path.insert(0, 'tools'); import kwinscript; print(kwinscript.version())";
    return spawnSync("python3", ["-c", script], { cwd: REPO_ROOT, encoding: "utf8", env: { ...process.env, TESSELLATE_VERSION: override } });
}

describe("a build's version", () => {
    it("is package.json's unless TESSELLATE_VERSION is set and not empty", () => {
        expect(version("").stdout.trim()).toBe(packageVersion);
        for (const ok of ["1.2.3", "0.1.0-nightly.20261204.gbc5e61e", "1.0.0-rc.2-nightly.20261204.g0123abc"]) {
            expect(version(ok)).toMatchObject({ status: 0, stdout: `${ok}\n` });
        }
    });

    it("refuses an override the tarball's name or the recipes couldn't take", () => {
        for (const bad of ["1.2", "v1.2.3", "1.2.3+build.1", "1.2.3-rc 1", "1.2.3-", "1.2.3-rc..1", "1.2.3_rc", "1.2.3-rc/1"]) {
            const done = version(bad);
            expect(done.status, bad).not.toBe(0);
            expect(done.stderr).toContain(`TESSELLATE_VERSION is '${bad}': a version is MAJOR.MINOR.PATCH`);
        }
    });
});

describe("nightly-version", () => {
    it("is package.json's version, the commit's date in UTC and its short hash, the same each time", () => {
        const nightly = () => execFileSync("python3", [TOOL, "nightly-version"], { cwd: REPO_ROOT, encoding: "utf8" }).trim();
        const [time, commit] = execFileSync("git", ["log", "-1", "--format=%ct %H"], { cwd: REPO_ROOT, encoding: "utf8" }).trim().split(" ");
        const date = new Date(Number(time) * 1000).toISOString().slice(0, 10).replace(/-/g, "");
        const first = nightly();
        expect(first).toBe(`${packageVersion}-nightly.${date}.g${commit!.slice(0, 7)}`);
        expect(nightly()).toBe(first);
        expect(version(first)).toMatchObject({ status: 0, stdout: `${first}\n` });
    });
});

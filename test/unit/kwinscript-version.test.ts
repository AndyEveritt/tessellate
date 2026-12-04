// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// A build's version (tools/kwinscript.py version(), TESSELLATE_VERSION) and
// a nightly build's (nightly-version). dist.itest.ts checks that a build
// stamps it everywhere.

import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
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
        for (const ok of ["1.2.3", "0.1.1-nightly.20261204.gbc5e61e", "1.0.0-rc.2.nightly.20261204.g0123abc"]) {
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

/** nightly-version in a scratch repository whose package.json has `released`, and its commit's date and hash. */
function nightly(released: string): { version: string; date: string; commit: string } {
    const repo = mkdtempSync(path.join(tmpdir(), "tessellate-nightly-version-"));
    // A commit late on 4 December in UTC, the 5th further east: the date is UTC's.
    const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_COMMITTER_DATE: "2026-12-05T01:30:00+02:00" };
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", ...args], { cwd: repo, env, encoding: "utf8" }).trim();
    git("init", "-q");
    writeFileSync(path.join(repo, "package.json"), JSON.stringify({ version: released }));
    git("add", ".");
    git("commit", "-q", "-m", "x");
    const script = "import sys, pathlib; sys.path.insert(0, sys.argv[1]); import kwinscript; print(kwinscript.nightly_version(pathlib.Path('.')))";
    const run = () => execFileSync("python3", ["-c", script, path.join(REPO_ROOT, "tools")], { cwd: repo, encoding: "utf8" }).trim();
    const version = run();
    expect(run()).toBe(version);
    return { version, date: "20261204", commit: git("rev-parse", "--short=7", "HEAD") };
}

describe("nightly-version", () => {
    it("is the next patch's nightly pre-release after a release, with the commit's date in UTC and its short hash", () => {
        for (const [released, base] of [["0.0.0", "0.0.1-"], ["0.1.0", "0.1.1-"], ["1.2.9", "1.2.10-"]]) {
            const { version, date, commit } = nightly(released!);
            expect(version).toBe(`${base}nightly.${date}.g${commit}`);
        }
    });

    it("follows a pre-release's own number after one", () => {
        for (const released of ["0.2.0-alpha.1", "1.0.0-rc.2"]) {
            const { version, date, commit } = nightly(released);
            expect(version).toBe(`${released}.nightly.${date}.g${commit}`);
        }
    });

    it("is HEAD's here, and a version a build takes", () => {
        const first = execFileSync("python3", [TOOL, "nightly-version"], { cwd: REPO_ROOT, encoding: "utf8" }).trim();
        expect(first).toMatch(new RegExp(`^\\d+\\.\\d+\\.\\d+(-[a-z]+\\.\\d+\\.|-)nightly\\.\\d{8}\\.g[0-9a-f]{7}$`));
        expect(first.startsWith(packageVersion)).toBe(packageVersion.includes("-"));
        expect(version(first)).toMatchObject({ status: 0, stdout: `${first}\n` });
    });
});

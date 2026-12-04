// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// tools/nightly.py, which the nightly workflow runs after a build
// (.github/workflows/nightly.yml, docs/publishing.md): in a scratch repository
// with a bare one as its origin, and test/fixtures/gh.py as gh.

import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { REPO_ROOT } from "../harness/session.js";

const TOOL = path.join(REPO_ROOT, "tools/nightly.py");
const VERSION = "1.2.0-nightly.20261204.gabcdef0";
const FILES = [`tessellate-${VERSION}.tar.gz`, "tessellate.kwinscript", "tessellate-toggle.plasmoid"];
const ENV: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Maintainer",
    GIT_AUTHOR_EMAIL: "maintainer@example.com",
    GIT_COMMITTER_NAME: "Maintainer",
    GIT_COMMITTER_EMAIL: "maintainer@example.com",
    GITHUB_SERVER_URL: "https://github.com",
    GITHUB_REPOSITORY: "owner/tessellate",
};

const git = (repo: string, ...args: string[]) => execFileSync("git", args, { cwd: repo, env: ENV, encoding: "utf8" }).trim();

/** A repository with two commits, its origin's `nightly` tag at the first, and build/ as `make dist` leaves it for `version`. */
function scratch(version = VERSION) {
    const dir = mkdtempSync(path.join(tmpdir(), "tessellate-nightly-"));
    const repo = path.join(dir, "repo");
    const origin = path.join(dir, "origin.git");
    const bin = path.join(dir, "bin");
    git(dir, "init", "-q", "--bare", origin);
    git(dir, "init", "-q", repo);
    for (const message of ["first", "second"]) git(repo, "commit", "-q", "--allow-empty", "-m", message);
    git(repo, "remote", "add", "origin", origin);
    git(repo, "push", "-q", "origin", "HEAD~1:refs/tags/nightly");
    mkdirSync(path.join(repo, "build/tessellate"), { recursive: true });
    writeFileSync(path.join(repo, "build/tessellate/metadata.json"), JSON.stringify({ KPlugin: { Version: version } }));
    for (const file of [`tessellate-${version}.tar.gz`, "tessellate.kwinscript", "tessellate-toggle.plasmoid"]) {
        writeFileSync(path.join(repo, "build", file), file);
    }
    mkdirSync(bin);
    symlinkSync(path.join(REPO_ROOT, "test/fixtures/gh.py"), path.join(bin, "gh"));
    const log = path.join(dir, "gh.log");
    writeFileSync(log, "");
    /** Runs `publish`, with the release's assets (undefined: no release yet); what gh was asked, and where the tag is after. */
    const publish = (assets?: string[]) => {
        const env = { ...ENV, PATH: `${bin}:${process.env.PATH}`, TESSELLATE_GH_LOG: log };
        const run = spawnSync("python3", [TOOL, "publish"], { cwd: repo, env: assets ? { ...env, TESSELLATE_GH_ASSETS: assets.join("\n") } : env, encoding: "utf8" });
        const calls = readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as { args: string[]; notes: string | null });
        return { run, calls, tag: git(origin, "rev-parse", "nightly") };
    };
    return { repo, head: git(repo, "rev-parse", "HEAD"), first: git(repo, "rev-parse", "HEAD~1"), publish };
}

const built = (repo: string) => FILES.map((f) => path.join(repo, "build", f));

describe("nightly.py publish", () => {
    it("creates the pre-release at HEAD with the three files, then moves the tag there", () => {
        const { repo, head, publish } = scratch();
        const { run, calls, tag } = publish();
        expect(run.stderr).toBe("");
        expect(calls.map((c) => c.args.slice(0, 2))).toEqual([["release", "view"], ["release", "create"]]);
        const create = calls[1]!.args;
        expect(create.slice(2, 5)).toEqual(["nightly", "--target", head]);
        expect(create).toEqual(expect.arrayContaining(["--prerelease", "--latest=false", "--title", `Nightly build ${VERSION}`]));
        expect(create.slice(-3)).toEqual(built(repo));
        expect(calls[1]!.notes).toContain(`Tessellate ${VERSION}, built from \`master\` at ${head}`);
        expect(calls[1]!.notes).toContain("[Nightly builds](https://github.com/owner/tessellate#nightly-builds)");
        expect(tag).toBe(head);
    });

    it("updates a release: uploads the new files, removes the previous build's, edits it, then moves the tag", () => {
        const { repo, head, publish } = scratch();
        const { run, calls, tag } = publish(["tessellate-1.2.0-nightly.20261203.g1234567.tar.gz", "tessellate.kwinscript", "tessellate-toggle.plasmoid"]);
        expect(run.status).toBe(0);
        expect(calls.map((c) => c.args)).toEqual([
            ["release", "view", "nightly", "--json", "assets", "--jq", ".assets[].name"],
            ["release", "upload", "nightly", "--clobber", ...built(repo)],
            ["release", "delete-asset", "nightly", "tessellate-1.2.0-nightly.20261203.g1234567.tar.gz", "--yes"],
            ["release", "edit", "nightly", "--target", head, ...calls[3]!.args.slice(5)],
        ]);
        expect(calls[3]!.notes).toContain(VERSION);
        expect(tag).toBe(head);
    });

    it("refuses a build that isn't a nightly, leaving the release and the tag", () => {
        const { first, publish } = scratch("1.2.0");
        const { run, calls, tag } = publish([]);
        expect(run.status).toBe(1);
        expect(run.stderr).toContain("build/ is version 1.2.0, not a nightly");
        expect(calls).toEqual([]);
        expect(tag).toBe(first);
    });

    it("takes a pre-release's nightly", () => {
        const { head, publish } = scratch("1.2.0-rc.1.nightly.20261204.gabcdef0");
        const { run, tag } = publish();
        expect(run.stderr).toBe("");
        expect(tag).toBe(head);
    });
});

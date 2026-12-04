// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// tools/release.py's signers and prepare, which the maintainer runs to
// cut a release (docs/publishing.md): in a scratch repository with a bare one
// as its origin, a throwaway SSH key to sign with, the real npm, and
// test/fixtures/gh.py as gh.

import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { REPO_ROOT } from "../harness/session.js";

const TOOL = path.join(REPO_ROOT, "tools/release.py");
const SPEC = "packaging/rpm/kwin-tessellate.spec";
let keys: string;
let ENV: NodeJS.ProcessEnv;
const key = (name: string) => path.join(keys, name);
const signer = (name: string) => `maintainer@example.com namespaces="git" ${readFileSync(`${key(name)}.pub`, "utf8").trim()}`;

beforeAll(() => {
    keys = mkdtempSync(path.join(tmpdir(), "tessellate-prepare-keys-"));
    for (const name of ["maintainer", "stranger"]) execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", name, "-f", key(name)]);
    // Git's settings as the maintainer's: signing with SSH, the key a path to the private half.
    const config = path.join(keys, "gitconfig");
    const settings = ["user.name=Maintainer", "user.email=maintainer@example.com", "gpg.format=ssh", `user.signingkey=${key("maintainer")}`, "init.defaultBranch=master"];
    for (const setting of settings) execFileSync("git", ["config", "--file", config, ...setting.split("=")]);
    const bin = path.join(keys, "bin");
    mkdirSync(bin);
    symlinkSync(path.join(REPO_ROOT, "test/fixtures/gh.py"), path.join(bin, "gh"));
    ENV = { ...process.env, GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: "1", PATH: `${bin}:${process.env.PATH}`, npm_config_update_notifier: "false" };
    for (const name of ["RELEASE_ALLOWED_SIGNERS", "TESSELLATE_VERSION", "GIT_EDITOR", "VISUAL", "EDITOR", "TESSELLATE_GH_VARIABLE"]) delete ENV[name];
    for (const name of Object.keys(ENV)) if (/^GIT_(AUTHOR|COMMITTER)_/.test(name)) delete ENV[name];
});

const git = (repo: string, ...args: string[]) => execFileSync("git", args, { cwd: repo, env: ENV, encoding: "utf8" }).trim();
/** package.json and its lock at a version, as npm writes them. */
const FILES = (version: string) => ({
    "package.json": { name: "tessellate", version },
    "package-lock.json": { name: "tessellate", version, lockfileVersion: 3, requires: true, packages: { "": { name: "tessellate", version } } },
});

/** Released 1.1.0 (tag v1.1.0, package.json's version), then a merge and two commits, all pushed to the bare origin. */
function scratch() {
    const dir = mkdtempSync(path.join(tmpdir(), "tessellate-prepare-"));
    const repo = path.join(dir, "repo");
    const origin = path.join(dir, "origin.git");
    git(dir, "init", "-q", "--bare", origin);
    git(dir, "init", "-q", repo);
    mkdirSync(path.join(repo, "packaging/rpm"), { recursive: true });
    writeFileSync(path.join(repo, SPEC), "Name: kwin-tessellate\n\n%changelog\n* Wed Dec 02 2026 Maintainer - 1.1.0-1\n- First\n");
    for (const [file, value] of Object.entries(FILES("1.1.0"))) writeFileSync(path.join(repo, file), JSON.stringify(value, null, 2) + "\n");
    git(repo, "add", ".");
    git(repo, "commit", "-q", "-m", "release: 1.1.0");
    git(repo, "tag", "-a", "v1.1.0", "-m", "Tessellate 1.1.0");
    git(repo, "checkout", "-q", "-b", "feat/stacks");
    git(repo, "commit", "-q", "--allow-empty", "-m", "feat(stacks): keep their order");
    git(repo, "checkout", "-q", "master");
    git(repo, "merge", "-q", "--no-ff", "-m", "Merge branch 'feat/stacks': stacks keep their order across restarts", "feat/stacks");
    git(repo, "commit", "-q", "--allow-empty", "-m", "fix(drag)!: a dropped window lands where it was dropped");
    git(repo, "commit", "-q", "--allow-empty", "-m", "docs: 100% of the README");
    git(repo, "remote", "add", "origin", origin);
    git(repo, "push", "-q", "origin", "master", "v1.1.0");
    const log = path.join(dir, "gh.log");
    writeFileSync(log, "");
    const release = (args: string[], vars: Record<string, string> = {}) =>
        spawnSync("python3", [TOOL, ...args], { cwd: repo, env: { ...ENV, TESSELLATE_GH_LOG: log, ...vars }, encoding: "utf8" });
    const calls = () => readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as { args: string[]; stdin: string | null });
    const state = () => [git(repo, "rev-parse", "HEAD"), git(repo, "status", "--porcelain"), git(repo, "tag"), git(origin, "show-ref")];
    return { dir, repo, origin, release, calls, state };
}

const SIGNED = () => ({ RELEASE_ALLOWED_SIGNERS: signer("maintainer") });

describe("release.py prepare", () => {
    it("bumps the version, writes the changelog entry, commits, tags, verifies and pushes both", () => {
        const { dir, repo, origin, release } = scratch();
        const notes = path.join(dir, "notes");
        writeFileSync(notes, "# dropped\n- Stacks keep their order\n    across restarts\n\n- 100% of the windows tile\n");
        const run = release(["prepare", "minor", "--notes", notes, "--yes"], SIGNED());
        expect(run.status).toBe(0);
        expect(run.stdout).toContain("minor bumps package.json's version, 1.1.0, to 1.2.0.");
        expect(run.stdout).toContain("gh release download v1.2.0 -D build/release");
        expect(JSON.parse(readFileSync(path.join(repo, "package-lock.json"), "utf8"))).toMatchObject({ version: "1.2.0", packages: { "": { version: "1.2.0" } } });
        const header = `* ${new Date().toDateString()} Maintainer <maintainer@example.com> - 1.2.0-1`;
        expect(readFileSync(path.join(repo, SPEC), "utf8")).toContain(
            `%changelog\n${header}\n- Stacks keep their order\n  across restarts\n- 100%% of the windows tile\n\n* Wed Dec 02 2026 Maintainer - 1.1.0-1\n`,
        );
        expect(release(["notes"]).stdout).toBe("- Stacks keep their order across restarts\n- 100% of the windows tile\n");
        expect(git(repo, "log", "-1", "--format=%s")).toBe("release: 1.2.0");
        expect(git(repo, "status", "--porcelain")).toBe("");
        expect(git(repo, "cat-file", "-p", "v1.2.0")).toContain("Tessellate 1.2.0\n-----BEGIN SSH SIGNATURE-----");
        expect(git(origin, "rev-parse", "master", "v1.2.0^{commit}")).toBe(`${git(repo, "rev-parse", "HEAD")}\n${git(repo, "rev-parse", "HEAD")}`);
    });

    it("drafts the notes from the history since the last release, in git's editor, and --no-push pushes nothing", () => {
        const { dir, repo, origin, release } = scratch();
        const draft = path.join(dir, "draft");
        const run = release(["prepare", "1.2.0-rc.1", "--yes", "--no-push"], { ...SIGNED(), GIT_EDITOR: `tee ${draft} >/dev/null <` });
        expect(run.status).toBe(0);
        const items = ["- Stacks keep their order across restarts", "- A dropped window lands where it was dropped", "- 100% of the README"];
        expect(readFileSync(draft, "utf8")).toMatch(new RegExp(`^# Tessellate 1\\.2\\.0-rc\\.1's release notes[^]*\\n\\n${items.join("\\n")}\\n$`));
        expect(release(["notes"]).stdout).toBe(items.join("\n") + "\n");
        expect(readFileSync(path.join(repo, SPEC), "utf8")).toContain("- 1.2.0~rc.1-1\n");
        expect(run.stdout).toContain("git push --atomic origin master v1.2.0-rc.1");
        expect(git(origin, "tag")).toBe("v1.1.0");
    });

    it("refuses, changing nothing, unless master is clean, at origin, the version a new release's, and the signers known", () => {
        const { dir, repo, release, state } = scratch();
        const notes = path.join(dir, "notes");
        writeFileSync(notes, "- A change\n");
        const refused = (version: string, message: string, vars: Record<string, string> = SIGNED()) => {
            const before = state();
            const run = release(["prepare", version, "--notes", notes, "--yes"], vars);
            expect(run.stderr).toContain(message);
            expect(run.status).toBe(1);
            expect(state()).toEqual(before);
            return run.stderr;
        };
        refused("1.2.0-nightly.1", "1.2.0-nightly.1 isn't a release's version");
        refused("1.2", "1.2 isn't a release's version");
        expect(refused("1.1.0", "1.1.0 isn't greater than package.json's version, 1.1.0")).toContain("1.1.0 isn't greater than the latest release, v1.1.0");
        refused("1.0.9", "1.0.9 isn't greater than package.json's version, 1.1.0");
        refused("Minor", "Minor isn't a release's version: X.Y.Z, or a release candidate's X.Y.Z-rc.N (or major, minor or patch)");
        writeFileSync(path.join(repo, SPEC), "* Fri Dec 04 2026 Maintainer - 1.2.0-1\n- Tagged before\n", { flag: "a" });
        git(repo, "commit", "-q", "-am", "an entry for 1.2.0");
        git(repo, "push", "-q", "origin", "master");
        refused("minor", "has an entry for 1.2.0 already: to tag again, tag and push by hand");
        refused("1.2.0", "TESSELLATE_VERSION is set", { ...SIGNED(), TESSELLATE_VERSION: "1.2.0" });
        refused("1.2.0", "RELEASE_ALLOWED_SIGNERS isn't set: run `python3 tools/release.py signers`", {});
        // Release candidates by number, before the release; no alpha or beta.
        for (const version of ["1.2.0-alpha.1", "1.2.0-beta.1"]) refused(version, `${version} isn't a release's version`);
        git(repo, "tag", "v1.2.0-rc.9");
        refused("1.2.0-rc.8", "1.2.0-rc.8 isn't greater than the latest release, v1.2.0-rc.9");
        expect(refused("1.2.0-rc.9", "The tag v1.2.0-rc.9 exists already")).toContain("isn't greater");
        for (const version of ["1.2.0-rc.10", "1.2.0"]) expect(refused(version, "RELEASE_ALLOWED_SIGNERS isn't set", {})).not.toContain("greater");
        writeFileSync(path.join(repo, SPEC), "\n", { flag: "a" });
        refused("1.2.0", "The working tree has uncommitted changes");
        git(repo, "checkout", "-q", "--", ".");
        git(repo, "checkout", "-q", "-b", "other");
        refused("1.2.0", "The current branch is other: check out master");
        git(repo, "checkout", "-q", "master");
        git(repo, "commit", "-q", "--allow-empty", "-m", "unpushed");
        refused("1.2.0", "HEAD isn't origin/master");
    });

    it("refuses a tag that exists on origin only", () => {
        const { dir, repo, origin, release } = scratch();
        git(repo, "push", "-q", "origin", "HEAD:refs/tags/v1.3.0");
        writeFileSync(path.join(dir, "notes"), "- A change\n");
        const run = release(["prepare", "1.3.0", "--notes", path.join(dir, "notes"), "--yes"], SIGNED());
        expect(run.stderr).toContain("The tag v1.3.0 exists on origin");
        expect(git(origin, "rev-parse", "master")).toBe(git(repo, "rev-parse", "HEAD"));
        expect(git(repo, "status", "--porcelain")).toBe("");
    });

    it("deletes the tag and undoes the commit, its changes staged, if the tag doesn't verify", () => {
        const { dir, repo, origin, release } = scratch();
        const notes = path.join(dir, "notes");
        writeFileSync(notes, "- A change\n");
        const head = git(repo, "rev-parse", "HEAD");
        const run = release(["prepare", "1.2.1", "--notes", notes, "--yes"], { RELEASE_ALLOWED_SIGNERS: signer("stranger") });
        expect(run.status).toBe(1);
        expect(run.stderr).toContain("v1.2.1 doesn't pass verify");
        expect(git(repo, "rev-parse", "HEAD")).toBe(head);
        expect(git(repo, "tag")).toBe("v1.1.0");
        expect(git(repo, "diff", "--cached", "--name-only")).toBe(`package-lock.json\npackage.json\n${SPEC}`);
        expect(git(origin, "tag")).toBe("v1.1.0");
    });

    it("undoes its edits when not told to commit: stdin isn't a terminal and there is no --yes", () => {
        const { dir, repo, release } = scratch();
        writeFileSync(path.join(dir, "notes"), "- A change\n");
        const run = release(["prepare", "1.2.0", "--notes", path.join(dir, "notes")], SIGNED());
        expect(run.stdout).toContain("Commit and tag v1.2.0? no (stdin is not a terminal");
        expect(run.status).toBe(1);
        expect(git(repo, "status", "--porcelain")).toBe("");
    });

    it("bumps as npm does, finishing a pre-release, and checks the result as a version given", () => {
        const { repo, release } = scratch();
        const bumps: [string, string, string][] = [
            ["0.0.0", "minor", "0.1.0"],
            ["1.1.0", "patch", "1.1.1"],
            ["1.1.0", "major", "2.0.0"],
            ["1.2.0-rc.1", "patch", "1.2.0"],
            ["1.2.0-rc.1", "minor", "1.2.0"],
            ["1.2.0-rc.1", "major", "2.0.0"],
            ["2.0.0-rc.2", "major", "2.0.0"],
        ];
        for (const [from, bump, to] of bumps) {
            writeFileSync(path.join(repo, "package.json"), JSON.stringify({ name: "tessellate", version: from }));
            const run = release(["prepare", bump, "--yes"], SIGNED());
            expect(run.stdout, `${from} ${bump}`).toContain(`${bump} bumps package.json's version, ${from}, to ${to}.`);
            expect(run.stderr).toContain(`Can't prepare the release ${to}:\nThe working tree has uncommitted changes`);
        }
        // Behind a tag made by hand: the bump is checked as a version given is, and nothing changes.
        writeFileSync(path.join(repo, "package.json"), JSON.stringify({ name: "tessellate", version: "1.0.0" }));
        expect(release(["prepare", "patch"], SIGNED()).stderr).toContain("1.0.1 isn't greater than the latest release, v1.1.0");
        expect(JSON.parse(readFileSync(path.join(repo, "package.json"), "utf8")).version).toBe("1.0.0");
    });
});

describe("release.py signers", () => {
    it("adds the signing key's line to RELEASE_ALLOWED_SIGNERS, after the lines it has, unless it is there", () => {
        const { repo, release, calls } = scratch();
        expect(release(["signers"]).status).toBe(1); // Not a terminal: not set.
        expect(release(["signers", "--yes"]).status).toBe(0);
        expect(release(["signers", "--yes"], { TESSELLATE_GH_VARIABLE: signer("stranger") }).status).toBe(0);
        const sets = calls().filter((c) => c.args[1] === "set");
        expect(sets.map((c) => c.stdin)).toEqual([`${signer("maintainer")}\n`, `${signer("stranger")}\n${signer("maintainer")}\n`]);
        // A literal key, as git takes one, gives the same line, and one already there isn't added again.
        git(repo, "config", "user.signingkey", `key::${readFileSync(`${key("maintainer")}.pub`, "utf8").trim()}`);
        const run = release(["signers", "--yes"], { TESSELLATE_GH_VARIABLE: signer("maintainer") });
        expect(run.stdout).toContain(`Your key's line:\n${signer("maintainer")}\n`);
        expect(run.stdout).toContain("Your key is in RELEASE_ALLOWED_SIGNERS already");
        expect(calls().filter((c) => c.args[1] === "set")).toHaveLength(2);
        git(repo, "config", "gpg.format", "openpgp");
        expect(release(["signers", "--yes"]).stderr).toContain("git doesn't sign with SSH");
    });
});

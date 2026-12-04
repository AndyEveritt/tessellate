// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// tools/release.py, which the release workflow runs on a pushed tag
// (.github/workflows/release.yml, docs/publishing.md): in scratch
// repositories, with tags signed by throwaway SSH keys.

import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { REPO_ROOT } from "../harness/session.js";

const TOOL = path.join(REPO_ROOT, "tools/release.py");
// Neither the user's nor the system's git settings (commit.gpgSign, a signing key) reach the scratch repositories.
const ENV: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Maintainer",
    GIT_AUTHOR_EMAIL: "maintainer@example.com",
    GIT_COMMITTER_NAME: "Maintainer",
    GIT_COMMITTER_EMAIL: "maintainer@example.com",
};
delete ENV.RELEASE_ALLOWED_SIGNERS;
delete ENV.TESSELLATE_VERSION;

let keys: string;
const key = (name: string) => path.join(keys, name);
/** An allowed_signers line for a key, as the repository variable holds it. */
const signer = (name: string) => `maintainer@example.com namespaces="git" ${readFileSync(`${key(name)}.pub`, "utf8").trim()}`;

beforeAll(() => {
    keys = mkdtempSync(path.join(tmpdir(), "tessellate-release-keys-"));
    for (const name of ["maintainer", "stranger"]) {
        execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", name, "-f", key(name)]);
    }
});

const git = (repo: string, ...args: string[]) => execFileSync("git", args, { cwd: repo, env: ENV, encoding: "utf8" });

const SPEC_HEAD = "Name: kwin-tessellate\nVersion: 0.0.0\n\n%changelog\n";
const ENTRIES = [
    "* Fri Dec 04 2026 Maintainer <maintainer@example.com> - 1.2.0-1",
    "- Stacks keep their order",
    "  across restarts",
    "- 100%% of the windows tile",
    "",
    "* Wed Dec 02 2026 Maintainer - 1.0.0~rc.1-1",
    "- First release candidate",
    "",
].join("\n");

/** A scratch repository with one commit: package.json at `version`, and the spec's %changelog. */
function repo(version: string, changelog = ENTRIES): string {
    const dir = mkdtempSync(path.join(tmpdir(), "tessellate-release-"));
    mkdirSync(path.join(dir, "packaging/rpm"), { recursive: true });
    writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "tessellate", version }));
    writeFileSync(path.join(dir, "packaging/rpm/kwin-tessellate.spec"), SPEC_HEAD + changelog);
    git(dir, "init", "-q");
    git(dir, "add", ".");
    git(dir, "commit", "-q", "-m", `release: ${version}`);
    return dir;
}

/** Tags HEAD: signed with a key, annotated but unsigned, or lightweight. */
function tag(dir: string, name: string, how: "signed" | "unsigned" | "lightweight", signingKey = "maintainer"): void {
    if (how === "signed") git(dir, "-c", "gpg.format=ssh", "-c", `user.signingkey=${key(signingKey)}`, "tag", "-s", name, "-m", name);
    else if (how === "unsigned") git(dir, "tag", "-a", name, "-m", name);
    else git(dir, "tag", name);
}

/** Runs the tool in `dir`, with RELEASE_ALLOWED_SIGNERS set to `signers` (null: unset). */
function release(dir: string, args: string[], signers: string | null = signer("maintainer")) {
    const env = signers === null ? ENV : { ...ENV, RELEASE_ALLOWED_SIGNERS: signers };
    return spawnSync("python3", [TOOL, ...args], { cwd: dir, env, encoding: "utf8" });
}

function expectRefused(run: ReturnType<typeof release>, ...messages: string[]): void {
    expect(run.status).toBe(1);
    for (const message of messages) expect(run.stderr).toContain(message);
}

describe("release.py verify", () => {
    it("passes a signed annotated tag v<version> at HEAD, signed by a key in the list, with a changelog entry", () => {
        const dir = repo("1.2.0");
        tag(dir, "v1.2.0", "signed");
        const run = release(dir, ["verify", "v1.2.0"], `${signer("stranger")}\n${signer("maintainer")}`);
        expect(run.stderr).toBe("");
        expect(run.status).toBe(0);
        expect(run.stdout).toContain('Good "git" signature for maintainer@example.com');
    });

    it("passes a pre-release, whose changelog entry has the version as RPM writes it", () => {
        const dir = repo("1.0.0-rc.1");
        tag(dir, "v1.0.0-rc.1", "signed");
        expect(release(dir, ["verify", "v1.0.0-rc.1"]).status).toBe(0);
    });

    it("refuses an annotated tag that isn't signed, and a lightweight one", () => {
        const dir = repo("1.2.0");
        tag(dir, "v1.2.0", "unsigned");
        expectRefused(release(dir, ["verify", "v1.2.0"]), "v1.2.0's signature doesn't verify against RELEASE_ALLOWED_SIGNERS", "no signature found");
        git(dir, "tag", "-d", "v1.2.0");
        tag(dir, "v1.2.0", "lightweight");
        expectRefused(release(dir, ["verify", "v1.2.0"]), "v1.2.0 is a lightweight tag");
    });

    it("refuses a tag signed by a key that isn't in the list", () => {
        const dir = repo("1.2.0");
        tag(dir, "v1.2.0", "signed", "stranger");
        expectRefused(release(dir, ["verify", "v1.2.0"]), "v1.2.0's signature doesn't verify", "No principal matched");
    });

    it("refuses with the list unset or empty, saying which variable to set", () => {
        const dir = repo("1.2.0");
        tag(dir, "v1.2.0", "signed");
        for (const signers of [null, " \n"]) {
            expectRefused(release(dir, ["verify", "v1.2.0"], signers), "set the repository variable RELEASE_ALLOWED_SIGNERS");
        }
    });

    it("refuses a tag that isn't v<package.json's version>, or isn't there", () => {
        const dir = repo("1.2.0");
        tag(dir, "v1.2.1", "signed");
        expectRefused(release(dir, ["verify", "v1.2.1"]), "The tag is v1.2.1, but package.json's version is 1.2.0");
        expectRefused(release(dir, ["verify", "v1.2.0"]), "There is no tag v1.2.0 here");
    });

    it("refuses with TESSELLATE_VERSION set, which the build would stamp instead of package.json's version", () => {
        const dir = repo("1.2.0");
        tag(dir, "v1.2.0", "signed");
        const run = spawnSync("python3", [TOOL, "verify", "v1.2.0"], {
            cwd: dir, env: { ...ENV, RELEASE_ALLOWED_SIGNERS: signer("maintainer"), TESSELLATE_VERSION: "1.2.0" }, encoding: "utf8",
        });
        expectRefused(run, "TESSELLATE_VERSION is set");
    });

    it("refuses a tag that isn't at HEAD", () => {
        const dir = repo("1.2.0");
        tag(dir, "v1.2.0", "signed");
        git(dir, "commit", "-q", "--allow-empty", "-m", "later");
        expectRefused(release(dir, ["verify", "v1.2.0"]), "v1.2.0 isn't at HEAD");
    });

    it("refuses a version with no changelog entry, or an entry with no changes", () => {
        for (const changelog of [ENTRIES.replace("1.2.0-1", "1.1.0-1"), "* Fri Dec 04 2026 Maintainer - 1.2.0-1\n\n"]) {
            const dir = repo("1.2.0", changelog);
            tag(dir, "v1.2.0", "signed");
            expectRefused(release(dir, ["verify", "v1.2.0"]), "kwin-tessellate.spec's %changelog has no entry for 1.2.0", "ending in `- 1.2.0-1`");
        }
    });
});

describe("release.py notes", () => {
    it("prints the version's changelog items as Markdown, package.json's version by default", () => {
        const dir = repo("1.2.0");
        const notes = "- Stacks keep their order across restarts\n- 100% of the windows tile\n";
        expect(release(dir, ["notes"]).stdout).toBe(notes);
        expect(release(dir, ["notes", "1.2.0"]).stdout).toBe(notes);
        expect(release(dir, ["notes", "1.0.0-rc.1"]).stdout).toBe("- First release candidate\n");
    });

    it("fails for a version with no entry", () => {
        expectRefused(release(repo("1.2.0"), ["notes", "1.3.0"]), "has no entry for 1.3.0");
    });
});

// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Loaded before every test file (vitest.config.ts, vitest.integration.config.ts):
// takes out of the environment the variables that tell git which repository
// to use (GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE and the rest of
// `git rev-parse --local-env-vars`). Tests that run git in a scratch
// repository (the release, nightly and version tools' tests) pass
// process.env on to it, and `git rebase --exec` in a linked worktree sets
// GIT_DIR to that worktree's git folder: run under it, their `git init` and
// commits went to the real repository, moving master and adding tags and
// branches. Without these variables git finds the repository from its
// working folder, as the tests mean it to.

import { execFileSync } from "node:child_process";

for (const name of execFileSync("git", ["rev-parse", "--local-env-vars"], { encoding: "utf8" }).split("\n")) {
    if (name !== "") delete process.env[name];
}

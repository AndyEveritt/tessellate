// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Integration tests: each test file starts its own headless KWin session, so
// files run in parallel in separate processes, and tests within a file run in
// order against that file's session.
//
// Each file's session is a KWin, its clients and sometimes plasmashell, all
// rendering in software, so one file keeps more than one core busy. Vitest's
// default of one file per core overloaded the machine (load around three
// times the cores) and turned waits into timeouts at random; at most a
// third of the cores' files at once keeps the suite reliable.
// TESSELLATE_ITEST_WORKERS overrides it.
import { availableParallelism } from "node:os";
import { defineConfig } from "vitest/config";

const workers = Number(process.env.TESSELLATE_ITEST_WORKERS) || Math.max(2, Math.floor(availableParallelism() / 3));

export default defineConfig({
    test: {
        include: ["test/integration/**/*.itest.ts"],
        environment: "node",
        // No GIT_DIR and the like from outside (test/git-env.setup.ts).
        setupFiles: ["test/git-env.setup.ts"],
        pool: "forks",
        fileParallelism: true,
        maxWorkers: workers,
        minWorkers: 1,
        testTimeout: 30_000,
        hookTimeout: 60_000,
        sequence: { concurrent: false },
    },
});

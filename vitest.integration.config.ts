// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Integration tests: each test file starts its own headless KWin session, so
// files run in parallel in separate processes, and tests within a file run in
// order against that file's session.
import { defineConfig } from "vitest/config";

export default defineConfig({
    test: {
        include: ["test/integration/**/*.itest.ts"],
        environment: "node",
        pool: "forks",
        fileParallelism: true,
        testTimeout: 30_000,
        hookTimeout: 60_000,
        sequence: { concurrent: false },
    },
});

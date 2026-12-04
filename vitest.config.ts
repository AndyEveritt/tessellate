// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Unit tests: pure TypeScript, no KWin. Must stay fast (seconds).
import { defineConfig } from "vitest/config";

export default defineConfig({
    test: {
        include: ["test/unit/**/*.test.ts", "src/**/*.test.ts"],
        environment: "node",
        // No GIT_DIR and the like from outside (test/git-env.setup.ts).
        setupFiles: ["test/git-env.setup.ts"],
    },
});

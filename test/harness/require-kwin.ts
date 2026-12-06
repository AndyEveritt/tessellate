// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Integration tests need kwin_wayland. Outside the devcontainer they are
// skipped with a clear message; inside it (TESSELLATE_REQUIRE_KWIN=1) a
// missing KWin is a failure, so CI can never pass by skipping.

import { accessSync, constants } from "node:fs";
import path from "node:path";
import { describe, it, type TestFunction } from "vitest";
import { kwinAtLeast, kwinVersion, rendersWithOpenGL } from "./session.js";

export function kwinAvailable(): boolean {
    for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
        try {
            accessSync(path.join(dir, "kwin_wayland"), constants.X_OK);
            return true;
        } catch {
            // keep looking
        }
    }
    return false;
}

export function describeWithKWin(name: string, body: () => void): void {
    if (kwinAvailable()) {
        describe(name, body);
    } else if (process.env.TESSELLATE_REQUIRE_KWIN === "1") {
        describe(name, () => {
            it("needs kwin_wayland", () => {
                throw new Error("kwin_wayland not found but TESSELLATE_REQUIRE_KWIN=1; is this the devcontainer image?");
            });
        });
    } else {
        describe.skip(`${name} (skipped: kwin_wayland not installed; run inside the devcontainer)`, body);
    }
}

/**
 * A test that needs headless KWin to composite with OpenGL: it reads a
 * screenshot back, or needs Overview, a JavaScript effect or Geometry Change.
 * Before 6.8 headless KWin composites with QPainter, and the test is skipped
 * there, saying so in its name (rendersWithOpenGL, session.ts).
 */
export function itWithOpenGL(name: string, fn: TestFunction, timeout?: number): void {
    if (kwinAvailable() && !rendersWithOpenGL()) it.skip(`${name} (skipped: KWin composites with QPainter here)`, fn, timeout);
    else it(name, fn, timeout);
}

/**
 * A test of what KWin does from `since` ([major, minor, patch]) on: older
 * KWins do otherwise (KWIN-NOTES.md says how), so it is skipped there,
 * saying so in its name.
 */
export function itSinceKWin(since: [number, number, number], name: string, fn: TestFunction, timeout?: number): void {
    if (kwinAvailable() && !kwinAtLeast(kwinVersion(), ...since)) it.skip(`${name} (skipped: KWin before ${since.join(".")})`, fn, timeout);
    else it(name, fn, timeout);
}

/**
 * A test of what Tessellate does in a KWin before `before` ([major, minor,
 * patch]), which it refuses (docs/kde-versions.md): skipped in that KWin and
 * later ones, saying so in its name. It runs in the older Plasmas' roots
 * (`make itest PLASMA=<version>`).
 */
export function itBeforeKWin(before: [number, number, number], name: string, fn: TestFunction, timeout?: number): void {
    if (kwinAvailable() && kwinAtLeast(kwinVersion(), ...before)) it.skip(`${name} (skipped: KWin ${before.join(".")} or later)`, fn, timeout);
    else it(name, fn, timeout);
}

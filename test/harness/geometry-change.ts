// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Geometry Change, the KWin effect Tessellate recommends for animating
// layout changes (PLAN.md, Animations): a KDE Store effect by Peter
// Fajdiga, GPL-3.0, github.com/peterfajdiga/kwin4_effect_geometry_change.
// It isn't in the repository: tests and `make media` fetch its release
// archive once, at a pinned version, check it against its checksum, and
// unpack it into test-artifacts/.build/, under a lock (test files run in
// parallel).

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gvString } from "./dbus.js";
import { run, withLock } from "./package.js";
import { REPO_ROOT, type KWinSession } from "./session.js";

/** The release filmed and tested: v1.5, the KDE Store's (tag a7a490c; the archive holds that tag's package/ folder). */
export const GEOMETRY_CHANGE = {
    id: "kwin4_effect_geometry_change",
    version: "1.5",
    url: "https://github.com/peterfajdiga/kwin4_effect_geometry_change/releases/download/v1.5/kwin4_effect_geometry_change_1_5.tar.gz",
    sha256: "76651a24465f83c832eb96dc9d34b3ac12c75d1b71298c2ac461a8a4b2cc0850",
} as const;

const DIR = path.join(REPO_ROOT, `test-artifacts/.build/geometry-change-${GEOMETRY_CHANGE.version}`);
const LOCK = path.join(REPO_ROOT, "test-artifacts/.build/geometry-change.lock");

/** kwinrc lines that enable it, as System Settings → Desktop Effects does: KWin loads it at start. */
export const GEOMETRY_CHANGE_ENABLED = ["[Plugins]", `${GEOMETRY_CHANGE.id}Enabled=true`];

/** Its package folder (with metadata.json), fetched and checked on first use. */
export async function geometryChangePackage(): Promise<string> {
    const pkg = path.join(DIR, GEOMETRY_CHANGE.id);
    if (existsSync(path.join(pkg, "metadata.json"))) return pkg;
    await withLock(LOCK, async () => {
        if (existsSync(path.join(pkg, "metadata.json"))) return;
        const response = await fetch(GEOMETRY_CHANGE.url);
        if (!response.ok) throw new Error(`fetching Geometry Change: ${response.status} ${GEOMETRY_CHANGE.url}`);
        const archive = Buffer.from(await response.arrayBuffer());
        const sum = createHash("sha256").update(archive).digest("hex");
        if (sum !== GEOMETRY_CHANGE.sha256) throw new Error(`Geometry Change's archive has sha256 ${sum}, not ${GEOMETRY_CHANGE.sha256}`);
        mkdirSync(path.dirname(DIR), { recursive: true });
        const tmp = mkdtempSync(`${DIR}.`);
        writeFileSync(path.join(tmp, "archive.tar.gz"), archive);
        await run("tar", ["-xzf", path.join(tmp, "archive.tar.gz"), "-C", tmp]);
        rmSync(path.join(tmp, "archive.tar.gz"));
        rmSync(DIR, { recursive: true, force: true });
        renameSync(tmp, DIR);
    });
    return pkg;
}

/**
 * Installs it into dataHome (an XDG_DATA_HOME, or a folder put on
 * XDG_DATA_DIRS before KWin starts, KWIN-NOTES.md 61), with kpackagetool6
 * as Get New Effects does.
 */
export async function installGeometryChange(dataHome: string): Promise<void> {
    await run("kpackagetool6", ["--type=KWin/Effect", "--install", await geometryChangePackage()], { XDG_DATA_HOME: dataHome });
}

/** Whether KWin has it loaded in the session. */
export async function geometryChangeLoaded(session: KWinSession): Promise<boolean> {
    const [loaded] = await session.bus.call("org.kde.KWin", "/Effects", "org.kde.kwin.Effects.isEffectLoaded", [gvString(GEOMETRY_CHANGE.id)]);
    return loaded === true;
}

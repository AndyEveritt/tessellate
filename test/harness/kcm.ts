// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// A KWin script's settings page, opened and applied as System Settings does,
// with no screen: test/fixtures/kcm-check (C++, Qt and KDE Frameworks),
// compiled on first use into test-artifacts/.build/, like the ei-client.

import { execFile } from "node:child_process";
import { mkdirSync, renameSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { REPO_ROOT, type KWinSession } from "./session.js";

const execFileP = promisify(execFile);
const SOURCE = fileURLToPath(new URL("../fixtures/kcm-check/kcm-check.cpp", import.meta.url));
const BINARY = path.join(REPO_ROOT, "test-artifacts", ".build", "kcm-check");
/** KDE Frameworks ship no pkg-config files: their headers' folders. */
const KF6_INCLUDES = ["KCMUtils", "KCMUtilsCore", "KCoreAddons", "KConfigCore", "KConfigGui", "KConfigWidgets", "KWidgetsAddons"];
let built: Promise<string> | undefined;

/** Compiles the helper if the binary is missing or older than its source; to a temporary name, then renamed. */
export function buildKcmCheck(): Promise<string> {
    built ??= (async () => {
        const mtime = (f: string) => { try { return statSync(f).mtimeMs; } catch { return -1; } };
        if (mtime(BINARY) >= mtime(SOURCE)) return BINARY;
        mkdirSync(path.dirname(BINARY), { recursive: true });
        const { stdout: flags } = await execFileP("pkg-config", ["--cflags", "--libs", "Qt6Widgets"]);
        const tmp = `${BINARY}.${process.pid}`;
        await execFileP("c++", [
            "-std=c++20", "-O1", "-fPIC", "-Wall", "-Wextra", "-o", tmp, SOURCE, ...flags.trim().split(/\s+/),
            ...KF6_INCLUDES.map((d) => `-I/usr/include/KF6/${d}`), "-lKF6KCMUtils", "-lKF6CoreAddons",
        ]);
        renameSync(tmp, BINARY);
        return BINARY;
    })();
    built.catch(() => { built = undefined; });
    return built;
}

/**
 * A kcfg_<key> widget of the page: its Qt class, value (a combo box's
 * index), and whether it is enabled and visible (as the page loaded only:
 * after Apply the dialog has closed, quitting, and nothing is visible).
 */
export interface KcmWidget {
    class: string;
    value: string | number | boolean | null;
    enabled: boolean;
    visible: boolean;
}

/** The page as kcm-check saw it: whether the script's form loaded, its labels' texts, and its kcfg_ widgets by key. */
export interface KcmPage {
    form: boolean;
    labels: string[];
    widgets: Record<string, KcmWidget>;
}

/**
 * Opens plugin's settings page with the session's config folder (so it
 * reads and writes the session's kwinrc) and bus, finding the script's
 * package in dataHome; with `set` (key: value, as kcm-check takes them),
 * changes those widgets and presses Apply. Returns the page as it loaded,
 * the page after Apply (null without `set`), and what Qt printed.
 */
export async function settingsPage(session: KWinSession, dataHome: string, plugin: string, set: Record<string, string> = {}): Promise<{ loaded: KcmPage; applied: KcmPage | null; stderr: string }> {
    const binary = await buildKcmCheck();
    const args = [plugin, ...Object.entries(set).map(([k, v]) => `${k}=${v}`)];
    const env = { ...session.clientEnv, QT_QPA_PLATFORM: "offscreen", XDG_DATA_HOME: dataHome };
    const { stdout, stderr } = await execFileP(binary, args, { env });
    const [loaded, applied] = stdout.trim().split("\n").map((l) => JSON.parse(l) as KcmPage);
    return { loaded: loaded!, applied: applied ?? null, stderr };
}

// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// What the docs' media show besides Tessellate: Plasma's wallpaper
// (wallpaper.qml) and windows that look like apps (demo-window.qml), each
// with an app id whose .desktop file, in the session's data folder, gives
// its title bar and the task manager a Breeze icon. Fonts and colours are
// fixed, so every run draws the same pixels.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveQmlRuntime, windowByCaption, type KWinSession, type Probe } from "../harness/index.js";

const DEMO_WINDOW_QML = fileURLToPath(new URL("demo-window.qml", import.meta.url));
const WALLPAPER_QML = fileURLToPath(new URL("wallpaper.qml", import.meta.url));

export type DemoKind = "editor" | "terminal" | "notes" | "files";

/** Each kind's app: its name and Breeze icon, for its .desktop file. */
const APPS: Record<DemoKind, { name: string; icon: string }> = {
    editor: { name: "Editor", icon: "accessories-text-editor" },
    terminal: { name: "Terminal", icon: "utilities-terminal" },
    notes: { name: "Notes", icon: "knotes" },
    files: { name: "Files", icon: "system-file-manager" },
};

/**
 * Plasma's defaults, as System Settings writes them: the Breeze Light
 * colour scheme, Noto Sans and Hack, and Breeze's icons; for KWin's title
 * bars and Plasma's shell.
 */
export const KDEGLOBALS = [
    readFileSync("/usr/share/color-schemes/BreezeLight.colors", "utf8"),
    "[General]",
    "ColorScheme=BreezeLight",
    "[General]",
    "font=Noto Sans,10,-1,5,400,0,0,0,0,0,0,0,0,0,0,1",
    "fixed=Hack,10,-1,5,400,0,0,0,0,0,0,0,0,0,0,1",
    "menuFont=Noto Sans,10,-1,5,400,0,0,0,0,0,0,0,0,0,0,1",
    "smallestReadableFont=Noto Sans,8,-1,5,400,0,0,0,0,0,0,0,0,0,0,1",
    "toolBarFont=Noto Sans,10,-1,5,400,0,0,0,0,0,0,0,0,0,0,1",
    "",
    "[WM]",
    "activeFont=Noto Sans,10,-1,5,400,0,0,0,0,0,0,0,0,0,0,1",
    "",
    "[Icons]",
    "Theme=breeze",
].join("\n");

/** The app id Qt gives a demo window of this kind (demo-window.qml's --dw-app). */
const appDomain = (kind: DemoKind) => `${kind}.demo.tessellate`;
export const appId = (kind: DemoKind) => `tessellate.demo.${kind}.qml`;

/** Writes each kind's .desktop file into the session's applications folder, where KWin finds a window's icon by its app id. */
export function installDemoApps(session: KWinSession): void {
    const dir = path.join(session.dirs.data, "applications");
    mkdirSync(dir, { recursive: true });
    for (const [kind, app] of Object.entries(APPS) as [DemoKind, (typeof APPS)[DemoKind]][]) {
        writeFileSync(path.join(dir, `${appId(kind)}.desktop`), [
            "[Desktop Entry]", "Type=Application", `Name=${app.name}`, `Icon=${app.icon}`, "Exec=true", "NoDisplay=true", "",
        ].join("\n"));
    }
}

/** Client environment: no xdg-toplevel-icon (the qml runtime's own icon), so KWin takes the .desktop file's. */
const CLIENT_ENV = { QT_WAYLAND_DISABLED_INTERFACES: "xdg_toplevel_icon_manager_v1" };

export interface DemoWindowOptions {
    kind: DemoKind;
    /** Unique in the session. */
    title: string;
    width?: number;
    height?: number;
}

/** Opens a demo window and waits until KWin has mapped it. */
export async function openDemoWindow(session: KWinSession, probe: Probe, o: DemoWindowOptions): Promise<void> {
    const args = [`--dw-kind=${o.kind}`, `--dw-title=${o.title}`, `--dw-app=${appDomain(o.kind)}`];
    if (o.width) args.push(`--dw-width=${o.width}`);
    if (o.height) args.push(`--dw-height=${o.height}`);
    session.spawnClient(resolveQmlRuntime(), [DEMO_WINDOW_QML, "--", ...args], CLIENT_ENV);
    await probe.waitFor((s) => windowByCaption(s, o.title) !== undefined, { description: `window "${o.title}" to map` });
}

/** Shows the wallpaper on every output, on the background layer, and waits until KWin has it. */
export async function startWallpaper(session: KWinSession, probe: Probe): Promise<void> {
    session.spawnClient(resolveQmlRuntime(), [WALLPAPER_QML], { QT_WAYLAND_SHELL_INTEGRATION: "layer-shell" });
    await probe.waitFor((s) => s.windows.some((w) => w.resourceClass === "qml" && !w.normal), { description: "the wallpaper" });
}

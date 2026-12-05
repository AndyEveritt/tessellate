// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Where Tessellate refuses to start (docs/kde-versions.md): KWin before 6.7,
// which lacks per-screen desktops among much else, and KWin's X11 session,
// which has no internal windows for the frames and tab bars. main.qml asks
// before it starts the controller, and on a refusal logs the reason and shows
// it on the OSD instead.

/** Why Tessellate can't run here, or undefined where it can. workspace is KWin's; platform is Qt.platform.pluginName. */
export function unsupported(workspace: object, platform: string): string | undefined {
    // KWin's X11 session forces Qt's xcb plugin (KWIN-NOTES.md 204).
    if (platform === "xcb") return "Tessellate needs a Plasma Wayland session";
    // currentDesktopForScreen came with KWin 6.7.0 (KWIN-NOTES.md 201).
    if (typeof (workspace as { currentDesktopForScreen?: unknown }).currentDesktopForScreen !== "function") return "Tessellate needs Plasma 6.7 or later";
    return undefined;
}

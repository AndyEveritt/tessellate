// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Script entry point, bundled by `make build` into build/main.mjs, which
// `make package` ships as contents/code/main.mjs. The package's QML
// (package/contents/ui/main.qml) imports it and constructs a Controller with
// KWin's workspace, registers SHORTCUTS as global shortcuts, and reads the
// settings with readSettings (Config.qml), and the window decoration's corners
// with readDecoration and titleFont, which FocusFrame.qml matches with
// frameCorners. KeyPreset.qml makes a KeyPreset. unsupported says where
// Tessellate refuses to start.

export { Controller } from "./controller/index.js";
export { frameCorners, readDecoration, titleFont } from "./controller/corners.js";
export { readSettings } from "./controller/settings.js";
export { SHORTCUTS } from "./controller/shortcuts.js";
export { unsupported } from "./controller/support.js";
export { KEY_PRESET_ACTIONS, KeyPreset } from "./controller/keypreset-dbus.js";

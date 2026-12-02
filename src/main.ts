// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Script entry point, bundled by `make build` into build/main.mjs, which
// `make package` ships as contents/code/main.mjs. The package's QML
// (package/contents/ui/main.qml) imports it and constructs a Controller with
// KWin's workspace, registers SHORTCUTS as global shortcuts, and reads the
// settings with readSettings (Config.qml). KeyPreset.qml makes a KeyPreset.

export { Controller } from "./controller/index.js";
export { readSettings } from "./controller/settings.js";
export { SHORTCUTS } from "./controller/shortcuts.js";
export { KEY_PRESET_ACTIONS, KeyPreset } from "./controller/keypreset-dbus.js";

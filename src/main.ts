// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Script entry point, bundled by `make build` into build/main.mjs, which
// `make package` ships as contents/code/main.mjs. The package's QML
// (package/contents/ui/main.qml) imports it and constructs a Controller with
// KWin's workspace, and registers SHORTCUTS as global shortcuts.

export { Controller } from "./controller/index.js";
export { SHORTCUTS } from "./controller/shortcuts.js";

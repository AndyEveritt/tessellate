// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Script entry point, bundled by `make build` into build/main.mjs. The
// declarative script's QML will import it and construct a Controller with
// KWin's workspace.

export { Controller } from "./controller/index.js";

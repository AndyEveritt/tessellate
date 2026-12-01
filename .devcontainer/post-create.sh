#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Tessellate contributors
# SPDX-License-Identifier: GPL-2.0-or-later
set -euo pipefail

cd "$(dirname "$0")/.."

if [[ -f package-lock.json ]]; then
    npm ci
else
    npm install
fi

echo
echo "Toolchain:"
echo "  node        $(node --version)"
echo "  kwin        $(kwin_wayland --version 2>/dev/null || echo 'NOT FOUND')"
echo "  qml runtime $(command -v qml6 || command -v qml || ls /usr/lib/qt6/bin/qml 2>/dev/null || echo 'NOT FOUND')"
echo
echo "Next: 'make test' (unit), 'make itest' (headless KWin), 'npm run session -- --probe' (manual session)."

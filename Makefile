# SPDX-FileCopyrightText: 2026 Tessellate contributors
# SPDX-License-Identifier: GPL-2.0-or-later

.PHONY: install typecheck test itest ci session clean

# Installs exactly what package-lock.json pins. Use `npm install` yourself
# when changing dependencies.
install:
	npm ci

typecheck:
	npm run typecheck

# Unit tests: no KWin needed.
test:
	npm test

# Integration tests: headless KWin per test file. Logs and screenshots go to
# test-artifacts/<test file>/.
itest:
	npm run itest

# What CI runs inside the devcontainer image.
ci: typecheck test itest

# Manual session for spikes: prints the env to attach clients and gdbus.
session:
	npm run session -- --outputs 2 --probe

clean:
	rm -rf test-artifacts node_modules

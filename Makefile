# SPDX-FileCopyrightText: 2026 Tessellate contributors
# SPDX-License-Identifier: GPL-2.0-or-later

.PHONY: install typecheck lint build package dist dev test itest ci session shortcuts-doc media promo hw-check kwin-source clean

# Installs exactly what package-lock.json pins. Use `npm install` yourself
# when changing dependencies.
install:
	npm ci

typecheck:
	npm run typecheck

# ESLint (including the layer-boundary rules), SPDX headers (REUSE),
# Markdown that isn't hard-wrapped (tools/markdown_wrap.py; `fix` joins
# it), and the Python scripts: mypy --strict and ruff (settings in
# pyproject.toml).
lint:
	npm run lint
	reuse lint
	git ls-files -z '*.md' | xargs -0 python3 tools/markdown_wrap.py check
	mypy
	ruff check
	ruff format --check

# Bundles the script into build/main.mjs and the panel applet's logic into
# build/applet.mjs (ES2016; src/tsconfig.json says why).
build:
	npm run build

# The installable KWin script: build/tessellate.kwinscript (and the same
# package unzipped in build/tessellate/), and the panel applet,
# build/tessellate-toggle.plasmoid. AGENTS.md says how to install them.
package: build
	python3 tools/kwinscript.py package

# The release tarball, build/tessellate-<version>.tar.gz: the sources and both
# packages built, reproducibly; distro packages build from it, offline. Also
# writes the recipes in packaging/ with its version and checksum to build/
# (AGENTS.md, Distro packages).
dist: package
	python3 tools/dist.py tarball

# Reloads the freshly built script into a running `make session`.
dev: build
	python3 tools/kwinscript.py dev

# Unit tests: no KWin needed.
test:
	npm test

# PLASMA=6.7 runs itest or session in an older Plasma's root instead of the
# image's Plasma (tools/plasma_root.py; AGENTS.md, Older Plasma versions).
IN_PLASMA = $(if $(PLASMA),python3 tools/plasma_root.py run $(PLASMA) --)

# Integration tests: headless KWin per test file. Logs and screenshots go to
# test-artifacts/<test file>/ (with PLASMA, test-artifacts/plasma-<version>/
# <test file>/). ITEST=<files> runs only those. Under KWIN_LOCK (see media).
itest:
	@mkdir -p $(dir $(KWIN_LOCK))
	flock $(KWIN_LOCK) $(IN_PLASMA) npm run itest -- $(ITEST)

# What CI runs inside the devcontainer image.
ci: typecheck lint package test itest

# Manual session for spikes: prints the env to attach clients and gdbus.
# Options go in ARGS, e.g. make session ARGS='--animations 1' (effects on).
session:
	$(IN_PLASMA) npm run session -- --outputs 2 --probe $(ARGS)

# Spike S5: regenerate docs/plasma-shortcuts.md from a headless Plasma session.
shortcuts-doc:
	npm run shortcuts-doc

# The docs' screenshots and GIFs (docs/images/), filmed in headless KWin
# sessions (test/media/): after any visual change. ONLY=name[,name] makes
# just those (a scenario or a take), FORCE=1 rewrites clips whose settled
# frames haven't changed. Layout changes are animated by Geometry Change, as
# users see them (fetched once at its pinned release, test/harness/
# geometry-change.ts); EFFECT=none films without it, EFFECT=id[=package]
# with another effect. KWin sessions start under the lock KWIN_LOCK, so two
# runs never share the machine (filming needs the CPU to itself).
KWIN_LOCK ?= test-artifacts/.build/kwin-sessions.lock
media: package
	@mkdir -p $(dir $(KWIN_LOCK))
	flock $(KWIN_LOCK) npm run --silent media -- $(if $(ONLY),--only $(ONLY)) $(if $(FORCE),--force) $(if $(EFFECT),--effect $(EFFECT))

# The release video, test-artifacts/promo/ (test/media/promo.ts): filmed in
# headless KWin sessions like media, under the same lock. ONLY=scene[,scene]
# films just those and reuses the others' last takes; REUSE=1 films nothing
# and only cuts the videos again. MUSIC=1 then adds four music tracks
# (test/media/music.ts, with fluidsynth) to both videos, in promo/music/.
promo: package
	@mkdir -p $(dir $(KWIN_LOCK))
	flock $(KWIN_LOCK) npm run --silent media:promo -- $(if $(ONLY),--only $(ONLY)) $(if $(REUSE),--reuse) $(if $(MUSIC),--music)

# Real-hardware checks of spikes S3, S4 and S7: run in a terminal on a Plasma
# Wayland desktop, outside the devcontainer (AGENTS.md, Real-hardware checks).
# Options go in ARGS, e.g. make hw-check ARGS='--only s4-blink'.
hw-check:
	python3 test/hw-check/run.py $(ARGS)

# KWin's source for the installed KWin, to read: src/scripting/*.h says what a
# script can do (AGENTS.md, Environment). Cloned once into the checkout's
# test-artifacts/.build/kwin-src/v<version>/; prints the folder.
kwin-source:
	python3 tools/kwin_source.py

# Older Plasma versions' roots are root's: plasma_root.py deletes them with sudo.
clean:
	python3 tools/plasma_root.py remove all
	rm -rf build test-artifacts node_modules

# SPDX-FileCopyrightText: 2026 Tessellate contributors
# SPDX-License-Identifier: GPL-2.0-or-later
#
# Development and CI image for Tessellate: Plasma 6.8+ KWin that runs headless
# (kwin_wayland --virtual), plus the Node toolchain for the script itself.
#
# Arch is used because it ships each Plasma release within days. For
# reproducible builds, pin the base image by digest:
#   docker buildx imagetools inspect archlinux:base-devel
#   docker build --build-arg BASE_IMAGE=archlinux:base-devel@sha256:<digest> ...
# CI tests this stable KWin only: images from the KWin beta and master were
# decided against (PLAN.md, Decisions log).

ARG BASE_IMAGE=archlinux:base-devel
FROM ${BASE_IMAGE}

# Optional: extra CA certificates (e.g. a corporate proxy). Put *.crt files in
# .devcontainer/extra-ca/ and they are trusted system-wide.
COPY .devcontainer/extra-ca/ /tmp/extra-ca/
RUN find /tmp/extra-ca -name '*.crt' -exec cp {} /etc/ca-certificates/trust-source/anchors/ \; \
    && update-ca-trust \
    && rm -rf /tmp/extra-ca

# Runtime: KWin and what a headless session needs.
#   kwin             - compositor (pulls in kglobalacceld, kdecoration, Qt 6)
#   breeze           - default window decoration, so title bars look realistic
#   qt6-wayland      - Wayland platform plugin for the test clients
#   qt6-declarative  - the `qml` runtime used by test/fixtures/test-window.qml
#   qt6-tools        - qdbus6, handy for manual poking
#   xorg-xwayland    - X11 app tests (kwin_wayland --xwayland)
#   xorg-xprop       - sets an X11 window's properties in those tests
#                      (invisible.itest.ts: _NET_WM_WINDOW_OPACITY)
#   mesa             - software rendering (llvmpipe) when there is no GPU
#   dbus, glib2      - private session bus per test; gdbus for harness calls
#   kpackage         - kpackagetool6, to install/package the script
#   spectacle        - headless screenshots (authorised for KWin's screenshot API)
#   libei            - emulated input for tests; test/fixtures/ei-client links it
#                      and GIO, compiled with base-devel's gcc and pkgconf
#   kactivitymanagerd - activities beyond the built-in one (spike S1 activity
#                      test); started by the harness, as Plasma does
#   ttf-dejavu       - fonts so screenshots are legible
#   noto-fonts, ttf-hack - Plasma's default fonts, which the docs' media use
#                      (test/media/demo.ts)
#   ffmpeg           - `make media` encodes the docs' PNGs and GIFs with it
# Plasma components that register global shortcuts, for spike S5's map of
# Plasma's defaults (docs/plasma-shortcuts.md, spike-s5-shortcuts.itest.ts):
#   plasma-workspace - plasmashell, kded6 session and media modules, KRunner
#   plasma-desktop   - default panel (launcher, task manager), activity
#                      switcher, emoji picker, screen reader; pulls in
#                      systemsettings (Meta+I)
#   plasma-pa        - volume and microphone keys (a kded module)
#   powerdevil       - power profile (Meta+B), brightness and sleep keys
#   kscreen          - display switcher (Meta+P)
#   plasma-systemmonitor, konsole, dolphin
#                    - launch shortcuts (Meta+Esc, Ctrl+Alt+T, Meta+E)
#   kdeplasma-addons - KWin effects that are off by default (Cube: Meta+C)
# Toolchain: nodejs/npm (TypeScript, Vitest), git, make.
#   openssh          - ssh client for git; Arch's git only lists it as optional.
#                      VS Code forwards the host ssh-agent via SSH_AUTH_SOCK.
#   github-cli       - gh, for pull requests and CI runs (the dev container
#                      feature for it installs with apt-get, so not on Arch)
#   reuse            - `make lint` checks every file's SPDX licence header
#   python           - the repository's scripts (test/hw-check and the
#                      devcontainer's post-create and post-start scripts),
#                      which need Python 3.14
#   mypy, ruff       - `make lint` checks the Python scripts: mypy --strict
#                      and ruff, settings in pyproject.toml
# Publishing (tools/release.py, docs/publishing.md); makepkg is base-devel's:
#   rpm-tools        - rpmbuild, for the source RPM COPR builds
#   copr-cli         - submits it to COPR
RUN pacman -Syu --noconfirm --needed \
        kwin breeze \
        qt6-wayland qt6-declarative qt6-tools \
        xorg-xwayland xorg-xprop mesa \
        dbus glib2 \
        kpackage spectacle libei kactivitymanagerd \
        ttf-dejavu noto-fonts ttf-hack ffmpeg \
        plasma-workspace plasma-desktop plasma-pa powerdevil kscreen \
        plasma-systemmonitor konsole dolphin kdeplasma-addons \
        nodejs npm git openssh github-cli make sudo reuse python mypy ruff \
        rpm-tools copr-cli \
    && pacman -Scc --noconfirm \
    && setcap -r /usr/bin/kwin_wayland

# osc, OBS's client, isn't packaged for Arch: PyPI's, pinned, in a venv of its own.
RUN python -m venv /opt/osc \
    && /opt/osc/bin/pip install --no-cache-dir osc==1.28.0 \
    && ln -s /opt/osc/bin/osc /usr/local/bin/osc

# kwin_wayland ships with the file capability cap_sys_nice=ep (for realtime
# scheduling). Docker's default bounding set lacks CAP_SYS_NICE, and the
# kernel refuses to exec a file whose capabilities it can't grant (EPERM).
# Headless tests don't need realtime priority, so the capability is removed
# above. Reinstalling kwin with pacman puts it back.

# Non-root user matching the usual host UID, with passwordless sudo for
# installing extra packages during spikes.
ARG USERNAME=dev
ARG USER_UID=1000
RUN useradd --create-home --uid "${USER_UID}" --shell /bin/bash "${USERNAME}" \
    && echo "${USERNAME} ALL=(ALL) NOPASSWD:ALL" > "/etc/sudoers.d/${USERNAME}" \
    && chmod 0440 "/etc/sudoers.d/${USERNAME}"

# Integration tests must fail (not skip) in this image if KWin is missing.
ENV TESSELLATE_REQUIRE_KWIN=1 \
    LIBGL_ALWAYS_SOFTWARE=1

USER ${USERNAME}
WORKDIR /workspaces/tessellate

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

# The packages the tests need (a headless KWin session and the toolchain),
# listed and explained in packages.txt, which tools/plasma_root.py also
# installs into older Plasma versions' roots. Only development and
# publishing need the rest:
#   openssh          - ssh client for git; Arch's git only lists it as optional.
#                      VS Code forwards the host ssh-agent via SSH_AUTH_SOCK.
#   github-cli       - gh, for pull requests and CI runs (the dev container
#                      feature for it installs with apt-get, so not on Arch)
#   reuse            - `make lint` checks every file's SPDX licence header
#   mypy, ruff       - `make lint` checks the Python scripts: mypy --strict
#                      and ruff, settings in pyproject.toml
#   sudo             - for the dev user, below; tools/plasma_root.py builds
#                      older Plasma versions' roots with it
#   bubblewrap       - bwrap, which runs the tests in those roots (it needs
#                      user namespaces: devcontainer.json's seccomp option)
#   fluidsynth, soundfont-fluid - render the release video's music with the
#                      FluidR3 GM soundfont (make promo MUSIC=1)
# Publishing (tools/release.py, docs/publishing.md); makepkg is base-devel's:
#   rpm-tools        - rpmbuild, for the source RPM COPR builds
#   copr-cli         - submits it to COPR
COPY .devcontainer/packages.txt /tmp/packages.txt
RUN pacman -Syu --noconfirm --needed \
        $(sed -e 's/#.*//' /tmp/packages.txt) \
        openssh github-cli reuse mypy ruff sudo bubblewrap \
        fluidsynth soundfont-fluid \
        rpm-tools copr-cli \
    && pacman -Scc --noconfirm \
    && rm /tmp/packages.txt \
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

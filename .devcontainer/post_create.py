#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 Tessellate contributors
# SPDX-License-Identifier: GPL-2.0-or-later
"""Installs the Node dependencies and reports the toolchain (postCreateCommand)."""

import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).absolute().parents[1]

# The qml runtime is found as the tests find it. test/hw-check isn't a package
# (its name has a hyphen), so its modules are imported from its directory.
sys.path.insert(0, str(REPO / "test/hw-check"))
from probe import resolve_qml  # noqa: E402


def version(*command: str) -> str:
    """A tool's --version output, or NOT FOUND if it doesn't run."""
    try:
        done = subprocess.run([*command, "--version"], capture_output=True, text=True, check=True)
    except OSError, subprocess.CalledProcessError:
        return "NOT FOUND"
    return done.stdout.strip()


def main() -> None:
    lock = REPO / "package-lock.json"
    subprocess.run(["npm", "ci" if lock.is_file() else "install"], cwd=REPO, check=True)

    print()
    print("Toolchain:")
    print(f"  node        {version('node')}")
    print(f"  kwin        {version('kwin_wayland')}")
    print(f"  qml runtime {resolve_qml() or 'NOT FOUND'}")
    print()
    print("Next: 'make test' (unit), 'make itest' (headless KWin), 'npm run session -- --probe' (manual session).")


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as error:
        sys.exit(error.returncode)
    except OSError as error:
        sys.exit(f"post_create: {error}")

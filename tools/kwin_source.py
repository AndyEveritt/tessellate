#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 Tessellate contributors
# SPDX-License-Identifier: GPL-2.0-or-later
"""KWin's source for the installed KWin, to read (AGENTS.md, Environment).

The kwin-api typings and /usr/include/kwin don't say everything a script can
do: KWin's src/scripting/*.h does. This makes sure the source of the KWin that
`kwin_wayland --version` reports (or of --version) is in the checkout's
test-artifacts/.build/kwin-src/v<version>/, shared by its worktrees, with a
shallow clone of that tag, and prints the folder. If it is there already, it
only prints it. In an older Plasma's root (tools/plasma_root.py run) it is
that root's KWin (in a root run from the checkout itself, whose test-artifacts/
is the root's own, the folder is under test-artifacts/plasma-<version>/).
Standard library only.
"""

import argparse
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from plasma_root import checkout

URL = "https://invent.kde.org/plasma/kwin.git"


def parse_version(text: str) -> str:
    """The MAJOR.MINOR.PATCH in TEXT, such as `kwin 6.8.3`; exits if there is none."""
    match = re.search(r"\b(\d+\.\d+\.\d+)\b", text)
    if match is None:
        sys.exit(f"kwin_source: no KWin version in {text.strip()!r}")
    return match.group(1)


def installed_version() -> str:
    try:
        done = subprocess.run(["kwin_wayland", "--version"], capture_output=True, text=True, check=True)
    except (OSError, subprocess.CalledProcessError) as error:
        sys.exit(f"kwin_source: can't run `kwin_wayland --version`: {error}")
    return parse_version(done.stdout)


def destination(version: str) -> Path:
    return checkout() / f"test-artifacts/.build/kwin-src/v{version}"


def fetch(version: str) -> Path:
    """VERSION's source folder, cloned first unless it is there. The clone goes
    to a temporary folder beside it and is renamed into place once complete,
    so an interrupted run never leaves a folder that looks done."""
    target = destination(version)
    if target.is_dir():
        return target
    target.parent.mkdir(parents=True, exist_ok=True)
    print(f"Fetching KWin v{version}'s source from {URL}", file=sys.stderr)
    scratch = Path(tempfile.mkdtemp(prefix=f".v{version}-", dir=target.parent))
    try:
        clone = ["clone", "--quiet", "--depth", "1", "--branch", f"v{version}", URL, str(scratch)]
        done = subprocess.run(["git", "-c", "advice.detachedHead=false", *clone], capture_output=True, text=True, check=False)
        if done.returncode != 0:
            lines = done.stderr.strip().splitlines()
            sys.exit(f"kwin_source: couldn't clone v{version} from {URL}: {lines[-1] if lines else f'git exited {done.returncode}'}")
        if not target.exists():  # another run may have finished first
            scratch.rename(target)
    finally:
        shutil.rmtree(scratch, ignore_errors=True)
    return target


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--version", help="another KWin version, MAJOR.MINOR.PATCH, than the installed one")
    args = parser.parse_args()
    if args.version is not None and re.fullmatch(r"\d+\.\d+\.\d+", args.version) is None:
        parser.error(f"--version is {args.version!r}: a version is MAJOR.MINOR.PATCH")
    version = installed_version() if args.version is None else args.version
    print(fetch(version))


if __name__ == "__main__":
    main()

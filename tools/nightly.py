#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 Tessellate contributors
# SPDX-License-Identifier: GPL-2.0-or-later
"""The nightly workflow's GitHub pre-release (.github/workflows/nightly.yml;
docs/publishing.md, Nightly builds).

  publish  publishes build/ as `TESSELLATE_VERSION=<nightly version> make dist`
           left it (tools/kwinscript.py nightly-version) as the rolling
           pre-release `nightly`: creates it (at HEAD, which creates the tag if
           missing), or uploads the new files to it, removes the previous
           build's (the tarball's name holds the version) and updates its title
           and notes. Then it moves the tag `nightly` to HEAD (`git push --force
           origin`), last: the workflow builds only while the tag isn't at
           master's HEAD, so a run that fails before this is retried by the next.

The repository is the one the current folder is in; gh needs GH_TOKEN, and the
notes' links GITHUB_SERVER_URL and GITHUB_REPOSITORY, as a workflow has them.
This runs on the CI runner, outside the devcontainer, where Python is 3.12:
so it uses no newer syntax and imports no other tool (kwinscript.py needs
3.14), and takes the version from the built package's metadata.json.
Standard library only.
"""

import argparse
import json
import os
import subprocess
import sys
import tempfile
from datetime import UTC, datetime
from pathlib import Path

TAG = "nightly"


def run(root: Path, *args: str) -> str:
    """The command's output; exits, with its error, if it fails."""
    result = subprocess.run(args, cwd=root, capture_output=True, text=True, check=False)
    if result.returncode != 0:
        sys.exit(f"`{' '.join(args[:3])}` failed: {result.stderr.strip()}")
    return result.stdout


def built(root: Path) -> tuple[str, list[Path]]:
    """The nightly version build/ was stamped with, and the files to publish."""
    metadata = root / "build/tessellate/metadata.json"
    if not metadata.is_file():
        sys.exit(f"{metadata} is missing: build first, with `make dist`.")
    version: str = json.loads(metadata.read_text())["KPlugin"]["Version"]
    # X.Y.Z-nightly.… after a release, X.Y.Z-rc.N.nightly.… after a pre-release (kwinscript.py nightly_version).
    if "nightly." not in version:
        sys.exit(
            f"build/ is version {version}, not a nightly: build with TESSELLATE_VERSION=$(python3 tools/kwinscript.py nightly-version)."
        )
    files = [root / f"build/tessellate-{version}.tar.gz", root / "build/tessellate.kwinscript", root / "build/tessellate-toggle.plasmoid"]
    missing = [str(f.relative_to(root)) for f in files if not f.is_file()]
    if missing:
        sys.exit(f"Not built: {', '.join(missing)} (`make dist`).")
    return version, files


def notes(version: str, commit: str) -> str:
    url = f"{os.environ.get('GITHUB_SERVER_URL', 'https://github.com')}/{os.environ['GITHUB_REPOSITORY']}"
    return (
        f"Tessellate {version}, built from `master` at {commit} on {datetime.now(UTC):%Y-%m-%d}.\n\n"
        "Nightly builds are made automatically from each day's changes, and nobody has tried them by hand: expect bugs,"
        f" and please [report them]({url}/issues). [Nightly builds]({url}#nightly-builds) in the README says how to"
        f" install one, and how to go back to the [latest release]({url}/releases/latest).\n"
    )


def publish(root: Path) -> None:
    version, files = built(root)
    commit = run(root, "git", "rev-parse", "HEAD").strip()
    with tempfile.NamedTemporaryFile("w", suffix=".md") as notes_file:
        notes_file.write(notes(version, commit))
        notes_file.flush()
        details = ["--title", f"Nightly build {version}", "--notes-file", notes_file.name, "--prerelease", "--latest=false"]
        view = subprocess.run(
            ["gh", "release", "view", TAG, "--json", "assets", "--jq", ".assets[].name"],
            cwd=root,
            capture_output=True,
            text=True,
            check=False,
        )
        if view.returncode != 0 and "release not found" not in view.stderr:
            sys.exit(f"`gh release view {TAG}` failed: {view.stderr.strip()}")
        if view.returncode != 0:
            run(root, "gh", "release", "create", TAG, "--target", commit, *details, *map(str, files))
        else:
            run(root, "gh", "release", "upload", TAG, "--clobber", *map(str, files))
            for stale in sorted(set(view.stdout.split()) - {f.name for f in files}):
                run(root, "gh", "release", "delete-asset", TAG, stale, "--yes")
            run(root, "gh", "release", "edit", TAG, "--target", commit, *details)
    run(root, "git", "push", "--force", "origin", f"{commit}:refs/tags/{TAG}")
    print(f"Published {version} as the pre-release {TAG}, at {commit}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("publish", help="publish build/ as the GitHub pre-release `nightly` and move its tag")
    parser.parse_args()
    root = Path(run(Path.cwd(), "git", "rev-parse", "--show-toplevel").strip())
    publish(root)


if __name__ == "__main__":
    main()

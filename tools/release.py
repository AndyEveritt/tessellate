#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 Tessellate contributors
# SPDX-License-Identifier: GPL-2.0-or-later
"""What the release workflow (.github/workflows/release.yml) runs for a pushed
tag before it publishes the release (docs/publishing.md).

  verify TAG       fails, saying why, unless TAG is v<version> (package.json's
                   version), an annotated tag of HEAD, signed by a key in
                   RELEASE_ALLOWED_SIGNERS (the repository variable: an ssh
                   allowed_signers file's lines), and the RPM spec's
                   %changelog has an entry for the version; and unless
                   TESSELLATE_VERSION is unset or empty, as the build would
                   otherwise stamp it instead (tools/kwinscript.py).
  notes [VERSION]  prints the release notes in Markdown: the `- ` lines of the
                   version's %changelog entry (default: package.json's
                   version), so the changelog is written once.

The trust anchor is the variable, never a file in the tagged tree: whoever can
push a tag could add their key to that in the same commit. A version's
%changelog entry is the one whose header ends in `- <version>-1`, the version
as RPM writes it, as the spec's Version has it (a pre-release `1.0.0-rc.1` as
`1.0.0~rc.1`, tools/dist.py): rpmlint wants the two to agree. The repository
is the one the current folder is in. Standard library only.
"""

import argparse
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

import dist
from kwinscript import VERSION_ENV, package_version

SIGNERS = "RELEASE_ALLOWED_SIGNERS"
SPEC = dist.SPEC.relative_to(dist.REPO)
# A %changelog entry's header: `* Wed Dec 02 2026 Name <email> - 1.0.0-1`.
HEADER = re.compile(r"^\*\s.*\s-\s(?P<evr>\S+)\s*$")


def git(root: Path, *args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(["git", *args], cwd=root, capture_output=True, text=True, check=False)


def repo_root() -> Path:
    result = git(Path.cwd(), "rev-parse", "--show-toplevel")
    if result.returncode != 0:
        sys.exit(f"Not in a git repository: {result.stderr.strip()}")
    return Path(result.stdout.strip())


def changelog_items(root: Path, ver: str) -> list[str]:
    """The `- ` lines of the version's %changelog entry, each one line of
    Markdown (an item's continuation lines joined to it); none if it has no entry."""
    lines = (root / SPEC).read_text().splitlines()
    start = next((i + 1 for i, line in enumerate(lines) if line.strip() == "%changelog"), len(lines))
    wanted = f"{dist.rpm_version(ver)}-1"
    items: list[str] = []
    inside = False
    for line in lines[start:]:
        header = HEADER.match(line)
        if header:
            if inside:
                break
            inside = header["evr"] == wanted
        elif inside and line.startswith("- "):
            items.append(line.replace("%%", "%"))
        elif inside and items and line[:1].isspace() and line.strip():
            items[-1] += " " + line.strip().replace("%%", "%")
    return items


def no_entry(ver: str) -> str:
    return (
        f"{SPEC}'s %changelog has no entry for {ver}: add one, its header ending in `- {dist.rpm_version(ver)}-1`, "
        "then a `- ` line per change (docs/publishing.md, Each release)."
    )


def signature_problem(root: Path, tag: str) -> str | None:
    """Why the tag's signature doesn't verify against the allowed signers, or None if it does."""
    signers = os.environ.get(SIGNERS, "").strip()
    if not signers:
        return f"{SIGNERS} is empty or unset: set the repository variable {SIGNERS} (docs/publishing.md, One-time setup)."
    with tempfile.TemporaryDirectory() as folder:
        allowed = Path(folder) / "allowed_signers"
        allowed.write_text(signers + "\n")
        # minTrustLevel: a good signature by a key not in the list never passes, whatever git's version.
        result = git(root, "-c", f"gpg.ssh.allowedSignersFile={allowed}", "-c", "gpg.minTrustLevel=fully", "verify-tag", tag)
    if result.returncode != 0:
        return f"{tag}'s signature doesn't verify against {SIGNERS}:\n{result.stderr.strip()}"
    print(result.stderr.strip())
    return None


def verify(tag: str) -> None:
    root = repo_root()
    ver = package_version(root)
    problems: list[str] = []
    if os.environ.get(VERSION_ENV):
        problems.append(f"{VERSION_ENV} is set: a release is stamped with package.json's version, so unset it.")
    if tag != f"v{ver}":
        problems.append(f"The tag is {tag}, but package.json's version is {ver}: the tag is v<version>.")
    if not changelog_items(root, ver):
        problems.append(no_entry(ver))
    kind = git(root, "cat-file", "-t", f"refs/tags/{tag}").stdout.strip()
    if not kind:
        problems.append(f"There is no tag {tag} here: git fetch --force origin refs/tags/{tag}:refs/tags/{tag}")
    else:
        if git(root, "rev-parse", f"refs/tags/{tag}^{{commit}}").stdout != git(root, "rev-parse", "HEAD").stdout:
            problems.append(f"{tag} isn't at HEAD: check out the tag.")
        if kind != "tag":
            problems.append(f"{tag} is a lightweight tag: a release needs an annotated, signed one (git tag -s).")
        elif problem := signature_problem(root, tag):
            problems.append(problem)
    if problems:
        sys.exit("\n".join(problems))
    print(f"{tag} is a signed release tag of {ver}, at HEAD, with its changelog entry.")


def notes(ver: str | None) -> None:
    root = repo_root()
    ver = ver or package_version(root)
    items = changelog_items(root, ver)
    if not items:
        sys.exit(no_entry(ver))
    print("\n".join(items))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    check = commands.add_parser("verify", help="check that a pushed tag may be released")
    check.add_argument("tag", help="the tag, v<version>")
    check.set_defaults(run=lambda args: verify(args.tag))
    text = commands.add_parser("notes", help="print a version's release notes, from its %%changelog entry")
    text.add_argument("version", nargs="?", help="the version (default: package.json's)")
    text.set_defaults(run=lambda args: notes(args.version))
    args = parser.parse_args()
    args.run(args)


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 Tessellate contributors
# SPDX-License-Identifier: GPL-2.0-or-later
"""What the release workflow (.github/workflows/release.yml) runs for a pushed
tag before it publishes the release (docs/publishing.md).

  verify TAG       fails, saying why, unless TAG is v<version> (package.json's
                   version) in a release's form, vX.Y.Z or a pre-release's
                   vX.Y.Z-alpha.N, -beta.N or -rc.N (RELEASE_TAG, the
                   workflow's tag filters), an annotated tag of HEAD, signed by a key in
                   RELEASE_ALLOWED_SIGNERS (the repository variable: an ssh
                   allowed_signers file's lines), and the RPM spec's
                   %changelog has an entry for the version; and unless
                   TESSELLATE_VERSION is unset or empty, as the build would
                   otherwise stamp it instead (tools/kwinscript.py).
  notes [VERSION]  prints the release notes in Markdown: the `- ` lines of the
                   version's %changelog entry (default: package.json's
                   version), so the changelog is written once.
  aur, copr, obs   publish `make dist`'s build/ to the AUR, COPR and OBS (the
                   workflow's distros job; docs/publishing.md, steps 5-7).
                   Each takes its credentials from the environment and skips,
                   with a GitHub Actions warning, if its secret is unset;
                   --dry-run does everything but the push, build or commit.

The trust anchor is the variable, never a file in the tagged tree: whoever can
push a tag could add their key to that in the same commit. A version's
%changelog entry is the one whose header ends in `- <version>-1`, the version
as RPM writes it, as the spec's Version has it (a pre-release `1.0.0-rc.1` as
`1.0.0~rc.1`, tools/dist.py): rpmlint wants the two to agree. The repository
is the one the current folder is in. Standard library only.
"""

import argparse
import configparser
import os
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

import dist
from kwinscript import VERSION_ENV, package_version

SIGNERS = "RELEASE_ALLOWED_SIGNERS"
# The tags a release is made from, as release.yml's tag filters have them: alpha, beta and rc sort in that
# order before the release, in RPM's form (`~`) and Arch's (`-` dropped) alike.
RELEASE_TAG = re.compile(r"v\d+\.\d+\.\d+(-(alpha|beta|rc)\.\d+)?")
SPEC = dist.SPEC.relative_to(dist.REPO)
# A %changelog entry's header: `* Wed Dec 02 2026 Name <email> - 1.0.0-1`.
HEADER = re.compile(r"^\*\s.*\s-\s(?P<evr>\S+)\s*$")
# The secrets, which no command the tool runs inherits.
SECRETS = ("AUR_SSH_KEY", "COPR_CONFIG", "OBS_PASSWORD")
# AUR's Ed25519 host key (ssh-keyscan aur.archlinux.org): its fingerprint,
# SHA256:RFzBCUItH9LZS0cKB5UE6ceAYhBD5C8GeOBip8Z11+4, is the one aur.archlinux.org's home page lists.
AUR_HOST_KEY = "aur.archlinux.org ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIEuBKrPzbawxA/k2g6NcyV5jmqwJ2s+zpgZGZ7tpLIcN"
AUR_REMOTE = "ssh://aur@aur.archlinux.org/{package}.git"
MAINTAINER = re.compile(r"^# Maintainer:.*$", re.MULTILINE)
BOT = ("Tessellate release bot", "release-bot@tessellate.invalid")
OBS_API = "https://api.opensuse.org"


def git(root: Path, *args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(["git", *args], cwd=root, capture_output=True, text=True, check=False)


def repo_root() -> Path:
    result = git(Path.cwd(), "rev-parse", "--show-toplevel")
    if result.returncode != 0:
        sys.exit(f"Not in a git repository: {result.stderr.strip()}")
    return Path(result.stdout.strip())


def changelog_items(spec: Path, wanted: str) -> list[str]:
    """The `- ` lines of the spec's %changelog entry for `wanted` (<Version>-<Release>), each one line of
    Markdown (an item's continuation lines joined to it); none if it has no entry."""
    lines = spec.read_text().splitlines()
    start = next((i + 1 for i, line in enumerate(lines) if line.strip() == "%changelog"), len(lines))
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
    if not RELEASE_TAG.fullmatch(tag):
        problems.append(f"{tag} isn't a release tag: vX.Y.Z, or a pre-release's vX.Y.Z-alpha.N, -beta.N or -rc.N.")
    if tag != f"v{ver}":
        problems.append(f"The tag is {tag}, but package.json's version is {ver}: the tag is v<version>.")
    if not changelog_items(root / SPEC, f"{dist.rpm_version(ver)}-1"):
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
    items = changelog_items(root / SPEC, f"{dist.rpm_version(ver)}-1")
    if not items:
        sys.exit(no_entry(ver))
    print("\n".join(items))


def secret(name: str, channel: str) -> str | None:
    """The secret's value, or None, with a warning that the channel is skipped, if it is unset or empty."""
    value = os.environ.get(name, "")
    if not value.strip():
        print(f"::warning::{channel} skipped: set the secret {name} (docs/publishing.md, One-time setup)")
        return None
    return value


def setting(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        sys.exit(f"{name} is unset: set the repository variable {name} (docs/publishing.md, One-time setup).")
    return value


def run(command: list[str], cwd: Path | None = None, env: dict[str, str] | None = None, capture: bool = False) -> str:
    """Runs a command with no secret in its environment and no input; exits if it fails."""
    clean = {key: value for key, value in (env or os.environ).items() if key not in SECRETS}
    try:
        stdout = subprocess.PIPE if capture else None
        result = subprocess.run(command, cwd=cwd, env=clean, stdin=subprocess.DEVNULL, stdout=stdout, text=True, check=False)
    except FileNotFoundError:
        sys.exit(f"{command[0]} isn't installed: run this in the devcontainer image.")
    if result.returncode != 0:
        sys.exit(f"`{shlex.join(command)}` failed with exit status {result.returncode}; its output is above.")
    return result.stdout or ""


def private_file(folder: Path, name: str, text: str) -> Path:
    """A file only its owner can read, for a secret: never on a command line, where it would be logged."""
    path = folder / name
    with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as file:
        file.write(text if text.endswith("\n") else text + "\n")
    return path


@contextmanager
def folders(channel: str, dry_run: bool) -> Iterator[tuple[Path, Path]]:
    """A folder for secrets, always removed, and one to work in, kept after a dry run to look at."""
    with tempfile.TemporaryDirectory() as private, tempfile.TemporaryDirectory() as scratch:
        yield Path(private), Path(tempfile.mkdtemp(prefix=f"tessellate-{channel}-")) if dry_run else Path(scratch)


def field(text: str, pattern: str, where: Path) -> str:
    found = re.search(pattern, text, re.MULTILINE)
    if not found:
        sys.exit(f"{where} has no line matching {pattern}")
    return found[1]


def aur(package: str, pkgbuild: Path, dry_run: bool) -> None:
    key = secret("AUR_SSH_KEY", "AUR")
    if key is None:
        return
    text = pkgbuild.read_text()
    maintainer = os.environ.get("AUR_MAINTAINER", "").strip()
    author = re.fullmatch(r"(.+?)\s*<(.+)>", maintainer)
    name, email = (author[1], author[2].replace(" at ", "@").replace(" dot ", ".")) if author else BOT
    remote = (os.environ.get("AUR_REMOTE") or AUR_REMOTE).format(package=package)
    with folders("aur", dry_run) as (private, work):
        known_hosts = shlex.quote(str(private_file(private, "known_hosts", AUR_HOST_KEY)))
        identity = shlex.quote(str(private_file(private, "key", key)))
        ssh = f"ssh -i {identity} -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile={known_hosts}"
        env = {**os.environ, "GIT_SSH_COMMAND": ssh, "GIT_TERMINAL_PROMPT": "0"}
        clone = work / package
        run(["git", "-c", "init.defaultBranch=master", "clone", "-q", remote, str(clone)], env=env)
        theirs = MAINTAINER.search((clone / "PKGBUILD").read_text()) if (clone / "PKGBUILD").is_file() else None
        line = f"# Maintainer: {maintainer}" if maintainer else theirs[0] if theirs else None
        if line is None:
            sys.exit("AUR_MAINTAINER is unset and the AUR's PKGBUILD has no `# Maintainer:` line to keep: set the repository variable.")
        text, count = MAINTAINER.subn(lambda _: line, text)
        if count != 1:
            sys.exit(f"{pkgbuild} has {count} `# Maintainer:` lines, not 1")
        (clone / "PKGBUILD").write_text(text)
        (clone / ".SRCINFO").write_text(run(["makepkg", "--printsrcinfo"], cwd=clone, capture=True))
        run(["git", "add", "PKGBUILD", ".SRCINFO"], cwd=clone)
        if not run(["git", "status", "--porcelain"], cwd=clone, capture=True).strip():
            print(f"The AUR's {package} is up to date: nothing to push.")
            return
        pkgver, pkgrel = field(text, r"^pkgver=(\S+)", pkgbuild), field(text, r"^pkgrel=(\S+)", pkgbuild)
        message = "Update recipe" if package.endswith("-git") else f"Update to {pkgver}-{pkgrel}"
        identity_args = ["-c", f"user.name={name}", "-c", f"user.email={email}", "-c", "commit.gpgSign=false"]
        run(["git", *identity_args, "commit", "-q", "-m", message], cwd=clone)
        if dry_run:
            print(f"Dry run: would push `{message}` from {clone} to {remote}")
        else:
            run(["git", "push", "-q", "origin", "HEAD:master"], cwd=clone, env=env)
            print(f"Pushed `{message}` to the AUR's {package}.")


def copr(project: str, spec: Path, dry_run: bool) -> None:
    config = secret("COPR_CONFIG", "COPR")
    if config is None:
        return
    parsed = configparser.ConfigParser(interpolation=None)
    try:
        parsed.read_string(config)
    except configparser.Error:  # Its message would quote the secret.
        sys.exit("COPR_CONFIG isn't a copr-cli configuration: paste the whole file from COPR's API page.")
    owner = os.environ.get("COPR_OWNER", "").strip() or parsed.get("copr-cli", "username", fallback="")
    if not owner:
        sys.exit("COPR_CONFIG has no username and COPR_OWNER is unset: say whose project to build in.")
    expiry = re.search(r"expiration date:\s*(\d{4}-\d{2}-\d{2})", config)
    if expiry and date.fromisoformat(expiry[1]) - date.today() < timedelta(days=30):
        print(f"::warning::COPR's API token expires on {expiry[1]}: renew it and set COPR_CONFIG again (docs/publishing.md)")
    with folders("copr", dry_run) as (private, work):
        defines = {"_topdir": work, "_sourcedir": spec.parent.absolute(), "_srcrpmdir": work}
        run(["rpmbuild", "-bs", *(arg for k, v in defines.items() for arg in ("--define", f"{k} {v}")), str(spec)])
        srpm = next(work.glob("*.src.rpm"))
        target = f"{owner}/{project}"
        if dry_run:
            print(f"Dry run: would run `copr-cli build {target} {srpm}`")
        else:
            # copr-cli waits for the build and fails if any chroot's build fails, so the job shows it.
            run(["copr-cli", "--config", str(private_file(private, "copr", config)), "build", target, str(srpm)])


def changes_entry(email: str, items: list[str]) -> str:
    """An entry of an OBS package's .changes file, as `osc vc` writes it."""
    stamp = datetime.now(UTC).strftime("%a %b %e %H:%M:%S UTC %Y")
    return "-" * 67 + f"\n{stamp} - {email}\n\n" + "\n".join(items) + "\n\n"


def obs(project: str | None, package: str, spec: Path, checkout: Path | None, dry_run: bool) -> None:
    password = secret("OBS_PASSWORD", "OBS")
    if password is None:
        return
    user, email = setting("OBS_USER"), setting("OBS_EMAIL")
    project = project or f"home:{user}"
    text = spec.read_text()
    upstream = field(text, r"^%global upstream_version\s+(\S+)", spec)
    evr = f"{field(text, r'^Version:\s*(\S+)', spec)}-{field(text, r'^Release:\s*(\d+)', spec)}"
    items = changelog_items(spec, evr)
    if not items:
        sys.exit(f"{spec}'s %changelog has no entry for {evr}, which the .changes entry is made from.")
    tarball = spec.parent / f"tessellate-{upstream}.tar.gz"
    with folders("obs", dry_run) as (private, work):
        manager = "osc.credentials.PlaintextConfigFileCredentialsManager"
        oscrc = f"[general]\napiurl = {OBS_API}\n\n[{OBS_API}]\nuser = {user}\npass = {password}\ncredentials_mgr_class = {manager}\n"
        osc = ["osc", "--config", str(private_file(private, "oscrc", oscrc))]
        folder = checkout or work / project / package
        if checkout is None:
            run([*osc, "checkout", project, package], cwd=work)
        theirs = [folder / spec.name, folder / tarball.name]
        if all(t.is_file() and t.read_bytes() == o.read_bytes() for t, o in zip(theirs, [spec, tarball], strict=True)):
            print(f"OBS's {project}/{package} has {evr} already: nothing to commit.")
            return
        for old in folder.glob("tessellate-*.tar.gz"):
            old.unlink()
        shutil.copyfile(spec, theirs[0])
        shutil.copyfile(tarball, theirs[1])
        changes = folder / f"{spec.stem}.changes"
        changes.write_text(changes_entry(email, items) + (changes.read_text() if changes.is_file() else ""))
        message = f"Update to {evr}"
        if dry_run:
            print(f"Dry run: would run `osc addremove` and `osc commit -m '{message}'` in {folder}")
        else:
            run([*osc, "addremove"], cwd=folder)
            run([*osc, "commit", "-m", message], cwd=folder)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    check = commands.add_parser("verify", help="check that a pushed tag may be released")
    check.add_argument("tag", help="the tag, v<version>")
    check.set_defaults(run=lambda args: verify(args.tag))
    text = commands.add_parser("notes", help="print a version's release notes, from its %%changelog entry")
    text.add_argument("version", nargs="?", help="the version (default: package.json's)")
    text.set_defaults(run=lambda args: notes(args.version))
    spec = dist.BUILD / dist.SPEC.name
    publish = commands.add_parser("aur", help="push build/PKGBUILD and its .SRCINFO to the AUR")
    publish.add_argument("--package", default="kwin-tessellate", help="the AUR package (default: kwin-tessellate)")
    publish.add_argument("--pkgbuild", type=Path, default=dist.BUILD / "PKGBUILD", help="the recipe (default: build/PKGBUILD)")
    publish.set_defaults(run=lambda args: aur(args.package, args.pkgbuild, args.dry_run))
    build = commands.add_parser("copr", help="build the source RPM and build it in COPR, waiting for the result")
    build.add_argument("--project", default="tessellate", help="the COPR project (default: tessellate)")
    build.add_argument("--spec", type=Path, default=spec, help="the spec, the tarball next to it (default: build/'s)")
    build.set_defaults(run=lambda args: copr(args.project, args.spec, args.dry_run))
    commit = commands.add_parser("obs", help="commit the spec, the tarball and a .changes entry to OBS")
    commit.add_argument("--project", help="the OBS project (default: home:<OBS_USER>)")
    commit.add_argument("--package", default="kwin-tessellate", help="the OBS package (default: kwin-tessellate)")
    commit.add_argument("--spec", type=Path, default=spec, help="the spec, the tarball next to it (default: build/'s)")
    commit.add_argument("--checkout", type=Path, help="update this checkout of the package instead of a fresh one")
    commit.set_defaults(run=lambda args: obs(args.project, args.package, args.spec, args.checkout, args.dry_run))
    for channel in (publish, build, commit):
        channel.add_argument("--dry-run", action="store_true", help="do everything but publish, and keep the result")
    sys.stdout.reconfigure(line_buffering=True)  # type: ignore[union-attr]  # In order with the commands' output.
    args = parser.parse_args()
    args.run(args)


if __name__ == "__main__":
    main()

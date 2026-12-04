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

And what the maintainer runs to cut one (docs/publishing.md, Each release):

  signers          adds git's SSH signing key to RELEASE_ALLOWED_SIGNERS (gh).
  prepare VERSION  checks master can release VERSION, has the notes written
                   (a draft from the history since the last release, in git's
                   editor, or --notes FILE), sets package.json's version, adds
                   the %changelog entry, commits, makes the signed tag, runs
                   verify on it (undoing both if it fails) and pushes.
  next VERSION     sets master's version to the next one and commits it.

Each asks before it changes anything shared; --yes answers yes, and without it
a stdin that isn't a terminal answers no.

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
from typing import NoReturn

import dist
from kwinscript import VERSION_ENV, VERSION_FORMAT, package_version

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


def run(
    command: list[str], cwd: Path | None = None, env: dict[str, str] | None = None, capture: bool = False, feed: str | None = None
) -> str:
    """Runs a command with no secret in its environment and only `feed` as its input; exits if it fails."""
    clean = {key: value for key, value in (env or os.environ).items() if key not in SECRETS}
    try:
        stdout = subprocess.PIPE if capture else None
        stdin = subprocess.DEVNULL if feed is None else None
        result = subprocess.run(command, cwd=cwd, env=clean, stdin=stdin, input=feed, stdout=stdout, text=True, check=False)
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


# The release, cut by hand: signers, prepare and next (docs/publishing.md, Each release).
DAYS = ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")
MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
CHANGELOG = re.compile(r"^%changelog\n", re.MULTILINE)
MERGE = re.compile(r"Merge branch '[^']+'(?: into \S+)?: (?P<what>.+)")
CONVENTIONAL = re.compile(r"^[a-z]+(\([^)]*\))?!?:\s*")
INTERNAL = re.compile(r"^release: |^chore: .* in development$")
NOTES_HELP = """\
# Tessellate {version}'s release notes: these lines become the spec's %changelog entry and the
# GitHub release's notes, so write them for users. One `- ` item per change (an item may go on
# over indented lines); delete the internal ones (tests, refactoring, CI, docs only users skip).
# Lines starting with `#` are dropped. With no items left, nothing is changed.
"""


def version_key(ver: str) -> tuple[tuple[int, ...], bool, tuple[tuple[int, int, str], ...]]:
    """Semver's precedence for a VERSION_FORMAT version: a pre-release before its release, its identifiers
    compared in turn, numbers by value and before words, which compare as text (alpha < beta < rc)."""
    core, _, pre = ver.partition("-")
    ids = tuple((0, int(i), "") if i.isdigit() else (1, 0, i) for i in pre.split(".")) if pre else ()
    return tuple(int(n) for n in core.split(".")), not pre, ids


def newer_problem(ver: str, than: str, what: str) -> str | None:
    if not VERSION_FORMAT.fullmatch(than):
        return f"{what}, {than!r}, isn't a version (MAJOR.MINOR.PATCH[-pre-release])."
    return None if version_key(ver) > version_key(than) else f"{ver} isn't greater than {what}, {than}."


def latest_tag(root: Path) -> str | None:
    tags = [tag for tag in git(root, "tag", "--list", "v*").stdout.split() if RELEASE_TAG.fullmatch(tag)]
    return max(tags, key=lambda tag: version_key(tag[1:]), default=None)


def branch_problems(root: Path) -> list[str]:
    problems = []
    if (branch := git(root, "symbolic-ref", "--short", "-q", "HEAD").stdout.strip()) != "master":
        problems.append(f"The current branch is {branch or 'none (a detached HEAD)'}: check out master.")
    if git(root, "status", "--porcelain", "--untracked-files=no").stdout.strip():
        problems.append("The working tree has uncommitted changes: commit or stash them.")
    return problems


def allowed_signers(root: Path) -> tuple[str | None, str | None]:
    """The repository variable's value (None if it is unset), and why it can't be read, if it can't."""
    try:
        result = subprocess.run(["gh", "variable", "get", SIGNERS], cwd=root, capture_output=True, text=True, check=False)
    except FileNotFoundError:
        return None, "gh isn't installed"
    if result.returncode == 0:
        return result.stdout, None
    return None, None if "was not found" in result.stderr else f"`gh variable get {SIGNERS}` failed: {result.stderr.strip()}"


def release_problems(root: Path, ver: str) -> tuple[list[str], str]:
    """Why VERSION can't be released from here, all at once, and the allowed signers to verify its tag with."""
    problems = branch_problems(root)
    # Its tags too, so the latest release is the latest anyone made.
    if (fetch := git(root, "fetch", "-q", "--tags", "origin")).returncode != 0:
        problems.append(f"`git fetch --tags origin` failed: {fetch.stderr.strip()}")
    elif git(root, "rev-parse", "HEAD").stdout != git(root, "rev-parse", "-q", "--verify", "origin/master").stdout:
        problems.append("HEAD isn't origin/master: pull, or push what master has first.")
    tag, current, latest = f"v{ver}", package_version(root), latest_tag(root)
    if os.environ.get(VERSION_ENV):
        problems.append(f"{VERSION_ENV} is set: a release is stamped with package.json's version, so unset it.")
    if not RELEASE_TAG.fullmatch(tag):
        problems.append(f"{ver} isn't a release's version: X.Y.Z, or a pre-release's X.Y.Z-alpha.N, -beta.N or -rc.N.")
    else:
        # package.json holds the next release (or pre-release) as master develops it: VERSION may be it, or a
        # pre-release of it, but not behind it; it must be ahead of every release made.
        problems += filter(None, [newer_problem(ver, latest[1:], f"the latest release, {latest}") if latest else None])
        if VERSION_FORMAT.fullmatch(current) and version_key(ver)[0] < version_key(current)[0]:
            problems.append(f"{ver} is behind package.json's version, {current}.")
    if not CHANGELOG.search((root / SPEC).read_text()):
        problems.append(f"{SPEC} has no %changelog line to add the entry under.")
    elif changelog_items(root / SPEC, f"{dist.rpm_version(ver)}-1"):
        problems.append(f"{SPEC} has an entry for {ver} already: to tag again, tag and push by hand (docs/publishing.md, step 2).")
    if git(root, "rev-parse", "-q", "--verify", f"refs/tags/{tag}").returncode == 0:
        problems.append(f"The tag {tag} exists already.")
    remote = git(root, "ls-remote", "--tags", "origin", f"refs/tags/{tag}")
    if remote.returncode != 0:
        problems.append(f"`git ls-remote --tags origin` failed: {remote.stderr.strip()}")
    elif remote.stdout.strip():
        problems.append(f"The tag {tag} exists on origin.")
    signers, error = (os.environ[SIGNERS], None) if os.environ.get(SIGNERS, "").strip() else allowed_signers(root)
    if not (signers or "").strip():
        problems.append(f"{SIGNERS} isn't set{f' ({error})' if error else ''}: run `python3 tools/release.py signers`.")
    return problems, signers or ""


def draft_notes(root: Path) -> list[str]:
    """A `- ` item per first-parent commit since the latest release, oldest first: a merge's `<what it brings>`,
    another commit's subject without its conventional-commit prefix; the releases' own commits left out."""
    since = latest_tag(root)
    subjects = git(root, "log", "--first-parent", "--reverse", "--format=%s", f"{since}..HEAD" if since else "HEAD").stdout
    items = []
    for subject in subjects.splitlines():
        if not INTERNAL.match(subject):
            merge = MERGE.fullmatch(subject)
            text = merge["what"] if merge else CONVENTIONAL.sub("", subject, count=1)
            items.append(f"- {text[:1].upper()}{text[1:]}")
    return items


def parse_notes(text: str) -> list[str]:
    """The notes' lines as the spec's entry takes them: `- ` items, each with its indented continuation lines."""
    lines: list[str] = []
    for line in text.splitlines():
        if line.startswith("- "):
            lines.append(line.rstrip())
        elif lines and line[:1].isspace() and line.strip():
            lines.append("  " + line.strip())
        elif line.strip() and not line.startswith("#"):
            sys.exit(f"This line of the notes is neither a `- ` item nor an indented continuation: {line!r}. Nothing is changed.")
    if not lines:
        sys.exit("The release notes have no `- ` items: nothing is changed.")
    return lines


def release_notes(root: Path, ver: str, notes_file: Path | None) -> list[str]:
    if notes_file is not None:
        if not notes_file.is_file():
            sys.exit(f"There is no file {notes_file}: nothing is changed.")
        return parse_notes(notes_file.read_text())
    editor = run(["git", "var", "GIT_EDITOR"], cwd=root, capture=True).strip()
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / "RELEASE_NOTES"
        path.write_text(NOTES_HELP.format(version=ver) + "\n" + "\n".join(draft_notes(root)) + "\n")
        # As git runs it: through the shell, as it may hold arguments.
        if subprocess.run(["sh", "-c", f'{editor} "$@"', editor, str(path)], cwd=root, check=False).returncode != 0:
            sys.exit(f"The editor ({editor}) failed: nothing is changed.")
        return parse_notes(path.read_text())


def changelog_header(root: Path, ver: str, day: date) -> str:
    """The entry's header, in RPM's English day and month names whatever the locale, with the commit's author."""
    ident = run(["git", "var", "GIT_COMMITTER_IDENT"], cwd=root, capture=True)
    author = re.sub(r"\s+\d+ [+-]\d{4}$", "", ident.strip())
    return f"* {DAYS[day.weekday()]} {MONTHS[day.month - 1]} {day.day:02} {day.year} {author} - {dist.rpm_version(ver)}-1"


def ask(question: str, yes: bool) -> bool:
    """The answer on stdin; yes with --yes, and no, unasked, when stdin isn't a terminal."""
    if yes or not sys.stdin.isatty():
        print(f"{question} {'yes (--yes)' if yes else 'no (stdin is not a terminal; --yes answers yes)'}")
        return yes
    return input(f"{question} [y/N] ").strip().lower() in ("y", "yes")


def set_version(root: Path, ver: str) -> None:
    """package.json's and package-lock.json's version, as npm writes them."""
    run(["npm", "version", ver, "--no-git-tag-version", "--allow-same-version"], cwd=root, capture=True)


def undo_release(root: Path, tag: str, why: str) -> NoReturn:
    git(root, "tag", "-d", tag)
    git(root, "reset", "-q", "--soft", "HEAD~1")
    sys.exit(
        f"{why}\nThe tag {tag} is deleted and the commit undone, its changes staged: fix the cause, then commit and tag them"
        " (docs/publishing.md), or drop them (`git reset --hard`) and run prepare again."
    )


def prepare(ver: str, notes_file: Path | None, yes: bool, push: bool) -> None:
    root = repo_root()
    problems, signers = release_problems(root, ver)
    if problems:
        sys.exit("\n".join(["Can't prepare the release:", *problems]))
    lines = [line.replace("%", "%%") for line in release_notes(root, ver, notes_file)]
    tag = f"v{ver}"
    entry = "\n".join([changelog_header(root, ver, date.today()), *lines]) + "\n"
    set_version(root, ver)
    spec = root / SPEC
    spec.write_text(CHANGELOG.sub(lambda found: f"{found[0]}{entry}\n", spec.read_text(), count=1))
    print(run(["git", "diff", "--stat"], cwd=root, capture=True) + f"\n{SPEC}'s new %changelog entry:\n{entry}")
    if not ask(f"Commit and tag {tag}?", yes):
        run(["git", "checkout", "--", "."], cwd=root)
        sys.exit("Nothing is committed, and the edits are undone.")
    run(["git", "commit", "-q", "--all", "--message", f"release: {ver}"], cwd=root)
    signed = git(root, "tag", "-s", tag, "-m", f"Tessellate {ver}")
    if signed.returncode != 0:
        undo_release(root, tag, f"`git tag -s {tag}` failed: {signed.stderr.strip()}")
    if subprocess.run([sys.executable, __file__, "verify", tag], cwd=root, env={**os.environ, SIGNERS: signers}, check=False).returncode:
        undo_release(root, tag, f"{tag} doesn't pass verify, as the release workflow would refuse it.")
    if not push or not ask(f"Push master and {tag} to origin?", yes):
        print(f"Not pushed. To release, push them: git push --atomic origin master {tag}")
        return
    run(["git", "push", "--atomic", "origin", "master", tag], cwd=root)
    print(
        f"Pushed. The workflow `release` publishes the GitHub release, then the AUR, COPR and OBS: watch it with"
        f" `gh run watch`, or in the repository's Actions tab.\nThen the KDE Store, by hand (docs/publishing.md, step 4),"
        f" from the release's files: gh release download {tag} -D build/release\n"
        "Then set master's next version: python3 tools/release.py next <version>"
    )


def next_version(ver: str, yes: bool, push: bool) -> None:
    root = repo_root()
    problems = branch_problems(root)
    if not VERSION_FORMAT.fullmatch(ver):
        problems.append(f"{ver} isn't a version: MAJOR.MINOR.PATCH, optionally with a pre-release (`-rc.1`).")
    elif problem := newer_problem(ver, package_version(root), "package.json's version"):
        problems.append(problem)
    if problems:
        sys.exit("\n".join(["Can't set the next version:", *problems]))
    set_version(root, ver)
    run(["git", "commit", "-q", "--all", "--message", f"chore: {ver} in development"], cwd=root)
    if push and ask("Push master to origin?", yes):
        run(["git", "push", "origin", "master"], cwd=root)
    else:
        print("Not pushed. To push it: git push origin master")


def signer_line(root: Path) -> str:
    """The allowed_signers line for git's signing key and user.email."""
    config = {key: git(root, "config", key).stdout.strip() for key in ("gpg.format", "user.signingkey", "user.email")}
    if config["gpg.format"] != "ssh":
        sys.exit("git doesn't sign with SSH: git config --global gpg.format ssh (docs/publishing.md, One-time setup).")
    if not config["user.signingkey"] or not config["user.email"]:
        sys.exit("git has no signing key or no email: set user.signingkey and user.email (docs/publishing.md, One-time setup).")
    key = config["user.signingkey"]
    if key.startswith(("key::", "ssh-")):  # A literal key, as git takes one.
        public = key.removeprefix("key::")
    else:
        path = Path(key).expanduser()
        path = path if path.suffix == ".pub" else path.with_name(path.name + ".pub")
        if not path.is_file():
            sys.exit(f"user.signingkey is {key}, but there is no public key {path}.")
        public = path.read_text().strip()
    return f'{config["user.email"]} namespaces="git" {public}'


def signers(yes: bool) -> None:
    root = repo_root()
    line = signer_line(root)
    current, error = allowed_signers(root)
    if error:
        sys.exit(error)
    print(f"Your key's line:\n{line}\n\n{SIGNERS} now:\n{(current or '').strip() or '(unset)'}\n")
    if line.split()[3] in (current or "").split():
        print(f"Your key is in {SIGNERS} already.")
        return
    lines = [*(current or "").strip().splitlines(), line]
    if not ask(f"Set {SIGNERS} to these {len(lines)} lines, adding yours?", yes):
        sys.exit("Nothing is changed.")
    run(["gh", "variable", "set", SIGNERS], cwd=root, feed="\n".join(lines) + "\n")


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
    keys = commands.add_parser("signers", help=f"add your signing key to the repository variable {SIGNERS}")
    keys.set_defaults(run=lambda args: signers(args.yes))
    cut = commands.add_parser("prepare", help="set the version, write its changelog entry, commit, tag, verify and push")
    cut.add_argument("version", help="the release's version, X.Y.Z or X.Y.Z-alpha.N, -beta.N, -rc.N")
    cut.add_argument("--notes", type=Path, help="the release notes' `- ` items, instead of editing a draft")
    cut.set_defaults(run=lambda args: prepare(args.version, args.notes, args.yes, args.push))
    bump = commands.add_parser("next", help="after a release, set master's version to the next one and commit it")
    bump.add_argument("version", help="the next version, e.g. the next release's")
    bump.set_defaults(run=lambda args: next_version(args.version, args.yes, args.push))
    for asking in (keys, cut, bump):
        asking.add_argument("--yes", action="store_true", help="answer yes to every question")
    for pushing in (cut, bump):
        pushing.add_argument("--no-push", dest="push", action="store_false", help="don't push, only say how")
    sys.stdout.reconfigure(line_buffering=True)  # type: ignore[union-attr]  # In order with the commands' output.
    args = parser.parse_args()
    args.run(args)


if __name__ == "__main__":
    main()

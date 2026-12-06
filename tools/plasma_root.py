#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 Tessellate contributors
# SPDX-License-Identifier: GPL-2.0-or-later
"""Older Plasma versions for the tests, in the devcontainer (AGENTS.md, Older
Plasma versions).

The devcontainer's image has the current Arch's Plasma. For each older version
in VERSIONS, this builds a root folder from the Arch Linux Archive's snapshot
of the day before Arch moved on to the next one: the packages the image
installs (.devcontainer/packages.txt) as they were then, with that release's
KWin, Qt and Breeze. Commands then run in it with bwrap, which puts that root
at / and the repository, /tmp, /dev and the home folder at their own paths, so
`make itest` runs there exactly as in the image.

  versions             lists the versions and their snapshots
  create VERSION       builds VERSION's root, unless it is built from the same
                       snapshot and packages.txt already (needs sudo: pacman
                       installs as root)
  run VERSION -- CMD   runs CMD in VERSION's root, building it first if needed;
                       the root's test-artifacts/ is test-artifacts/plasma-VERSION/
                       (its own compiled helpers, logs and screenshots)
  remove VERSION|all   deletes a root (with sudo)

Roots are in the checkout's test-artifacts/.roots/, which its worktrees share,
with one package cache for them all (about 4 GB a version, from 1 GB of
downloads), all root's. bwrap needs user namespaces, which Docker's default
seccomp filter refuses: devcontainer.json runs the container without it.
Standard library only.
"""

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path

REPO = Path(__file__).absolute().parents[1]
PACKAGES = REPO / ".devcontainer/packages.txt"
STAMP = ".tessellate-root.json"

# Plasma version -> the last Arch Linux Archive snapshot with its final point
# release in [extra], the day before the next version's .0 arrived (the
# archive's packages/k/kwin/ lists when each was published).
VERSIONS = {
    "6.7": "2026/10/13",  # KWin 6.7.5, Qt 6.12.0
    "6.6": "2026/06/15",  # KWin 6.6.5, Qt 6.11.1
    "6.5": "2026/02/16",  # KWin 6.5.5, Qt 6.10.2
    "6.4": "2025/10/20",  # KWin 6.4.5, Qt 6.10.0, Python 3.13
    "6.3": "2025/06/17",  # KWin 6.3.5, Qt 6.9.1, Python 3.13
}

# The image's base, archlinux:base-devel, has these already.
BASE = ["base", "base-devel"]

# Host files the root gets in place of its own: who the user is, the network,
# and D-Bus's machine id (bound only where they exist).
HOST_FILES = ["/etc/passwd", "/etc/group", "/etc/resolv.conf", "/etc/hosts", "/etc/machine-id"]


def checkout() -> Path:
    """The repository's own folder, or for a worktree the whole checkout, whose .git it reads."""
    common = Path(
        subprocess.run(
            ["git", "rev-parse", "--path-format=absolute", "--git-common-dir"], cwd=REPO, capture_output=True, text=True, check=True
        ).stdout.strip()
    )
    return common.parent if common.name == ".git" else REPO


def roots() -> Path:
    """Where the roots are: the checkout's test-artifacts/.roots/, which its
    worktrees share (a root is 4 GB), never a worktree's."""
    return checkout() / "test-artifacts/.roots"


def packages() -> list[str]:
    """The packages packages.txt lists, in order."""
    names: list[str] = []
    for line in PACKAGES.read_text().splitlines():
        names += line.split("#", 1)[0].split()
    return names


def wanted(version: str) -> dict[str, object]:
    """What a root of VERSION is built from: a root with another stamp is rebuilt."""
    listed = BASE + packages()
    return {"version": version, "snapshot": VERSIONS[version], "packages": hashlib.sha256(" ".join(listed).encode()).hexdigest()}


def root_of(version: str) -> Path:
    return roots() / version


def built(version: str) -> bool:
    stamp = root_of(version) / STAMP
    return stamp.is_file() and json.loads(stamp.read_text()) == wanted(version)


def as_root(*command: str, attempts: int = 1) -> None:
    """Runs a command as root (with sudo unless already root); exits if it
    fails ATTEMPTS times."""
    prefix = [] if os.geteuid() == 0 else ["sudo", "--non-interactive"]
    for attempt in range(1, attempts + 1):
        if subprocess.run([*prefix, *command], check=False).returncode == 0:
            return
        if attempt < attempts:
            print(f"`{' '.join(command[:3])}` failed: trying again ({attempt + 1} of {attempts}).", file=sys.stderr)
    sys.exit(f"`{' '.join(command[:3])}` failed (see above).")


def pacman_conf(snapshot: str, folder: Path) -> Path:
    """A pacman.conf whose repositories are the snapshot's, on the Arch Linux
    Archive. It throttles many downloads at once, so two at a time."""
    servers = f"Server = https://archive.archlinux.org/repos/{snapshot}/$repo/os/$arch\n"
    conf = folder / "pacman.conf"
    conf.write_text(
        "[options]\n"
        "Architecture = x86_64\n"
        "SigLevel = Required DatabaseOptional\n"
        "LocalFileSigLevel = Optional\n"
        "ParallelDownloads = 2\n"
        f"[core]\n{servers}"
        f"[extra]\n{servers}"
    )
    return conf


def pacman(root: Path, conf: Path, gnupg: Path) -> list[str]:
    """pacman's command line for a sync into ROOT from CONF's snapshot,
    checking signatures with the keyring in GNUPG."""
    return [
        "pacman",
        "--root",
        str(root),
        "--config",
        str(conf),
        "--cachedir",
        str(roots() / "cache"),
        "--gpgdir",
        str(gnupg),
        "--sync",
        "--refresh",
        "--noconfirm",
        "--noprogressbar",
        "--disable-download-timeout",
    ]


def snapshot_keyring(root: Path, conf: Path, gnupg: Path) -> None:
    """Makes GNUPG a pacman keyring of the snapshot's own archlinux-keyring.
    The host's keyring disables keys packagers have retired since, which
    signed the older snapshots' packages (heftig's, 6.3's), so pacman would
    refuse them; it checks only the signature of the snapshot's keyring
    package, whose keys then check the rest."""
    host = Path("/etc/pacman.d/gnupg")
    # The package alone (--nodeps twice: not even its dependencies).
    alone = ["--nodeps", "--nodeps", "archlinux-keyring"]
    as_root(*pacman(root, conf, host), "--downloadonly", *alone, attempts=3)
    name = subprocess.run(
        ["pacman", "--root", str(root), "--config", str(conf), "--sync", "--print", "--print-format", "%f", *alone],
        capture_output=True,
        text=True,
        check=True,
    ).stdout.strip()
    keyrings = gnupg.parent / "keyrings"
    with tarfile.open(roots() / "cache" / name, "r:zst") as archive:
        members = [m for m in archive.getmembers() if m.isfile() and m.name.startswith("usr/share/pacman/keyrings/")]
        for member in members:
            member.name = Path(member.name).name
        archive.extractall(keyrings, members=members, filter="data")
    as_root("pacman-key", "--gpgdir", str(gnupg), "--init")
    as_root("pacman-key", "--gpgdir", str(gnupg), "--populate-from", str(keyrings), "--populate", "archlinux")


def create(version: str) -> None:
    """Builds VERSION's root, unless it is built from the same snapshot and packages."""
    if built(version):
        return
    root = root_of(version)
    if root.exists():
        print(f"Plasma {version}: rebuilding its root (packages.txt or its snapshot changed).", file=sys.stderr)
        as_root("rm", "-rf", "--one-file-system", str(root))
    print(f"Plasma {version}: building its root from the {VERSIONS[version]} snapshot into {root}/.", file=sys.stderr)
    # Root's, as everything pacman installs: nothing run as the user (git
    # worktree remove, rm -rf test-artifacts) can delete part of a root.
    as_root("mkdir", "-p", str(roots() / "cache"), str(root / "var/lib/pacman"))
    with tempfile.TemporaryDirectory() as folder:
        conf = pacman_conf(VERSIONS[version], Path(folder))
        gnupg = Path(folder) / "gnupg"
        try:
            snapshot_keyring(root, conf, gnupg)
            # Two hooks fail with no /proc in pacman's chroot (systemd-tmpfiles
            # and the journal's catalog); bwrap gives /tmp and /run itself, and
            # nothing in the tests reads the catalog.
            as_root(
                *pacman(root, conf, gnupg),
                "--needed",
                *BASE,
                *packages(),
                # Downloads it got before a failure stay in the cache.
                attempts=3,
            )
        finally:
            # pacman-key made it as root.
            as_root("rm", "-rf", str(gnupg))
    # As the Dockerfile does: the kernel refuses to run a file with
    # capabilities Docker's bounding set lacks (cap_sys_nice).
    as_root("setcap", "-r", str(root / "usr/bin/kwin_wayland"))
    installed = subprocess.run(
        ["pacman", "--root", str(root), "--query", "kwin"], capture_output=True, text=True, check=True
    ).stdout.split()[1]
    if not installed.startswith(f"{version}."):
        sys.exit(f"Plasma {version}: the snapshot has KWin {installed}; fix VERSIONS in {Path(__file__).name}.")
    stamp = Path(tempfile.mkstemp()[1])
    stamp.write_text(json.dumps(wanted(version)))
    as_root("install", "--mode=0644", str(stamp), str(root / STAMP))
    stamp.unlink()
    print(f"Plasma {version}: KWin {installed}.", file=sys.stderr)


def mount_points(version: str) -> None:
    """Makes the folders and files bwrap binds the host's onto, where VERSION's
    root lacks them: bwrap, unprivileged, can't create them in root's folders."""
    root = root_of(version)
    folders = [Path.home(), checkout(), REPO]
    files = [Path(host) for host in HOST_FILES if Path(host).exists()]
    missing_folders = [str(root / f.relative_to("/")) for f in folders if not (root / f.relative_to("/")).exists()]
    missing_files = [str(root / f.relative_to("/")) for f in files if not (root / f.relative_to("/")).exists()]
    if missing_folders:
        as_root("mkdir", "-p", *missing_folders)
    if missing_files:
        as_root("touch", *missing_files)


def sandbox(version: str, command: list[str]) -> list[str]:
    """The bwrap command line that runs COMMAND in VERSION's root."""
    root = root_of(version)
    artifacts = REPO / f"test-artifacts/plasma-{version}"
    artifacts.mkdir(parents=True, exist_ok=True)
    home = Path.home()
    checkout_folder = checkout()
    args = ["bwrap", "--die-with-parent", "--unshare-user", "--bind", str(root), "/"]
    args += ["--dev-bind", "/dev", "/dev", "--bind", "/proc", "/proc", "--ro-bind", "/sys", "/sys"]
    args += ["--bind", "/tmp", "/tmp", "--tmpfs", "/run", "--bind", str(home), str(home)]
    # Xwayland's sockets: KWin wants their folder owned by root or the user,
    # and root isn't mapped in bwrap's user namespace (the host's reads as
    # nobody). The lock files beside it stay the host's, so displays never clash.
    args += ["--perms", "1777", "--tmpfs", "/tmp/.X11-unix"]
    args += ["--bind", str(checkout_folder), str(checkout_folder)]
    if not REPO.is_relative_to(checkout_folder):
        args += ["--bind", str(REPO), str(REPO)]
    args += ["--bind", str(artifacts), str(REPO / "test-artifacts")]
    for host in HOST_FILES:
        if Path(host).exists():
            args += ["--ro-bind", host, host]
    return [*args, "--chdir", str(Path.cwd()), "--setenv", "PATH", "/usr/local/sbin:/usr/local/bin:/usr/bin", *command]


def run(version: str, command: list[str]) -> int:
    create(version)
    if shutil.which("bwrap") is None:
        sys.exit("bwrap isn't installed (pacman -S bubblewrap; the devcontainer image has it).")
    if subprocess.run(["bwrap", "--unshare-user", "--bind", "/", "/", "true"], capture_output=True, check=False).returncode != 0:
        sys.exit(
            "bwrap can't create a user namespace: start the devcontainer with devcontainer.json's"
            " --security-opt=seccomp=unconfined (rebuild the container)."
        )
    mount_points(version)
    return subprocess.run(sandbox(version, command), check=False).returncode


def remove(which: str) -> None:
    for version in VERSIONS if which == "all" else [which]:
        if root_of(version).exists():
            as_root("rm", "-rf", "--one-file-system", str(root_of(version)))
    if which == "all" and (roots() / "cache").exists():
        as_root("rm", "-rf", str(roots() / "cache"))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="action", required=True)
    sub.add_parser("versions", help="list the versions and their snapshots")
    sub.add_parser("create", help="build a version's root").add_argument("version", choices=VERSIONS)
    running = sub.add_parser("run", help="run a command in a version's root")
    running.add_argument("version", choices=VERSIONS)
    running.add_argument("command", nargs=argparse.REMAINDER)
    sub.add_parser("remove", help="delete a root").add_argument("version", choices=[*VERSIONS, "all"])
    args = parser.parse_args()
    if args.action == "versions":
        for version, snapshot in VERSIONS.items():
            print(f"{version}  {snapshot}  {'built' if built(version) else 'not built'}")
    elif args.action == "create":
        create(args.version)
    elif args.action == "run":
        command: list[str] = args.command[1:] if args.command[:1] == ["--"] else args.command
        if not command:
            parser.error("run needs a command, after --")
        sys.exit(run(args.version, command))
    else:
        remove(args.version)


if __name__ == "__main__":
    main()

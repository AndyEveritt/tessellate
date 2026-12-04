#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 Tessellate contributors
# SPDX-License-Identifier: GPL-2.0-or-later
"""The release tarball that distro packages build from, and their install step.

  tarball  build/tessellate-<version>.tar.gz (`make dist`): the tracked sources
           (dot-files and LEFT_OUT aside) and the built packages,
           build/tessellate/ and build/tessellate-toggle/ (`make package`),
           under tessellate-<version>/.
           The same commit and build give the same bytes: sorted entries, every
           mtime the commit's (or SOURCE_DATE_EPOCH), owner root, no gzip name
           or time. Next to it, the recipes in packaging/ with the version and
           the tarball's checksum filled in: build/PKGBUILD and
           build/kwin-tessellate.spec.
  install  copies the built script to <destdir><datadir>/kwin/scripts/tessellate,
           where KWin finds system-wide packages (KWIN-NOTES.md 147), and the
           panel applet to
           .../plasma/plasmoids/org.tessellate.toggle, where Plasma finds
           system-wide applets. What the recipes run, from the unpacked
           tarball: distro builders have no network, so they can't run npm, and
           don't need to.

The version is kwinscript.py's version() (package.json's, or
TESSELLATE_VERSION), which both built packages must carry: RPM writes a
pre-release `1.0.0-rc.1` as `1.0.0~rc.1`, Arch as `1.0.0rc.1`; both sort it
before 1.0.0. Standard library only. `install` runs on the distro's Python,
3.11 or later, so this file uses no newer syntax and imports
tools/kwinscript.py only for `tarball`.
"""

import argparse
import gzip
import hashlib
import io
import os
import re
import shutil
import subprocess
import sys
import tarfile
from pathlib import Path

REPO = Path(__file__).absolute().parents[1]
BUILD = REPO / "build"
# Package folder in build/ and where it goes under <datadir>: KWin's script, and Plasma's applet.
PACKAGES = (
    ("tessellate", "kwin/scripts/tessellate"),
    ("tessellate-toggle", "plasma/plasmoids/org.tessellate.toggle"),
)
PKGBUILD = REPO / "packaging/arch/PKGBUILD"
SPEC = REPO / "packaging/rpm/kwin-tessellate.spec"
# Tracked folders the tarball leaves out, as well as the dot-files: nothing a
# package builds or installs needs them, and the tarball is downloaded by every
# distro build. docs/images/: the README's screenshots and GIFs (`make media`),
# about 27 MB; the packages ship README.md, whose images then show only on GitHub.
LEFT_OUT = ("docs/images/",)


def rpm_version(ver: str) -> str:
    """The version as RPM writes it: a pre-release's `-` as `~`, which sorts it before the release."""
    return ver.replace("-", "~")


def git(*args: str) -> str:
    return subprocess.run(["git", *args], cwd=REPO, capture_output=True, text=True, check=True).stdout


def sources() -> dict[str, bool]:
    """Each tracked file outside the dot-folders and LEFT_OUT, and whether it is executable."""
    files: dict[str, bool] = {}
    for entry in git("ls-files", "--stage", "-z").split("\0"):
        if not entry:
            continue
        meta, name = entry.split("\t", 1)
        if not name.startswith(".") and not name.startswith(LEFT_OUT) and (REPO / name).is_file():
            files[name] = meta.split()[0] == "100755"
    return files


def source_date() -> int:
    """SOURCE_DATE_EPOCH if set (reproducible-builds.org), else the commit's time."""
    return int(os.environ.get("SOURCE_DATE_EPOCH") or git("log", "-1", "--format=%ct").strip())


def write_tarball(path: Path, top: str, files: dict[str, tuple[Path, bool]], mtime: int) -> None:
    """files maps each path in the tarball (under top/) to its source and whether it is executable.
    Every folder gets its own entry, before what it holds."""
    folders = {top}
    for name in files:
        parts = name.split("/")[:-1]
        folders.update(f"{top}/{'/'.join(parts[: i + 1])}" for i in range(len(parts)))
    entries = sorted([(f, None) for f in folders] + [(f"{top}/{n}", s) for n, s in files.items()], key=lambda e: e[0])
    raw = io.BytesIO()
    # No file name and mtime 0 in the gzip header: only the content counts.
    with (
        gzip.GzipFile(filename="", mode="wb", fileobj=raw, mtime=0) as gz,
        tarfile.open(fileobj=gz, mode="w", format=tarfile.PAX_FORMAT) as tar,
    ):
        for name, source in entries:
            info = tarfile.TarInfo(name)
            info.mtime = mtime
            info.uid = info.gid = 0
            info.uname = info.gname = "root"
            if source is None:
                info.type = tarfile.DIRTYPE
                info.mode = 0o755
                tar.addfile(info)
                continue
            data = source[0].read_bytes()
            info.size = len(data)
            info.mode = 0o755 if source[1] else 0o644
            tar.addfile(info, io.BytesIO(data))
    path.write_bytes(raw.getvalue())


def fill_in(recipe: Path, values: dict[str, str]) -> str:
    """The recipe with each `<key>=...` / `<key>: ...` / `%global <key> ...` line given its value."""
    text = recipe.read_text()
    for key, value in values.items():
        pattern = re.compile(rf"^({re.escape(key)}(?:=|:\s+|\s+))\S.*$", re.MULTILINE)

        # A function, not a replacement string: the value's backslashes stay as they are.
        def replace(match: re.Match[str], value: str = value) -> str:
            return match.group(1) + value

        text, count = pattern.subn(replace, text)
        if count != 1:
            sys.exit(f"{recipe.relative_to(REPO)} has {count} lines for {key}, not 1")
    return text


def tarball(out: Path, allow_dirty: bool) -> None:
    # Here, not at the top: kwinscript.py needs Python 3.14, and `install` runs on older ones.
    from kwinscript import check_built, package_lock, version

    if not allow_dirty and git("status", "--porcelain", "--untracked-files=no").strip():
        sys.exit("Tracked files have uncommitted changes: commit them (a release is made from a commit), or pass --allow-dirty.")
    ver = version()
    check_built(ver)
    top = f"tessellate-{ver}"
    files = {name: (REPO / name, executable) for name, executable in sources().items()}
    out.mkdir(parents=True, exist_ok=True)
    path = out / f"{top}.tar.gz"
    with package_lock():
        for name, _ in PACKAGES:
            for file in (BUILD / name).rglob("*"):
                if file.is_file():
                    files[file.relative_to(REPO).as_posix()] = (file, False)
        write_tarball(path, top, files, source_date())
    checksum = hashlib.sha256(path.read_bytes()).hexdigest()
    arch_ver = ver.replace("-", "")
    (out / "PKGBUILD").write_text(fill_in(PKGBUILD, {"pkgver": arch_ver, "_version": ver, "sha256sums": f"('{checksum}')"}))
    (out / SPEC.name).write_text(fill_in(SPEC, {"Version": rpm_version(ver), "%global upstream_version": ver}))
    print(f"Wrote {path} (sha256 {checksum}), and its recipes {out / 'PKGBUILD'} and {out / SPEC.name}")


def install(destdir: Path, datadir: str) -> None:
    for name, where in PACKAGES:
        source = BUILD / name
        if not (source / "metadata.json").is_file():
            sys.exit(f"{source} is missing: build from the release tarball (`make dist`), which has it built, or run `make package`.")
        target = destdir / datadir.lstrip("/") / where
        if target.exists():
            shutil.rmtree(target)
        shutil.copytree(source, target)
        for folder, _, names in os.walk(target):
            Path(folder).chmod(0o755)
            for file in names:
                (Path(folder) / file).chmod(0o644)
        print(f"Installed {target}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    tar = commands.add_parser("tarball", help="write the release tarball and its recipes")
    tar.add_argument("--out", type=Path, default=BUILD, help="folder for the tarball and recipes (default: build/)")
    tar.add_argument("--allow-dirty", action="store_true", help="take tracked files as they are, uncommitted changes included")
    inst = commands.add_parser("install", help="install the built packages under destdir, as a distro package does")
    inst.add_argument("--destdir", type=Path, required=True, help="staging root, e.g. $pkgdir or %%{buildroot}")
    inst.add_argument("--datadir", default="/usr/share", help="the system's data folder (default: /usr/share)")
    args = parser.parse_args()
    if args.command == "tarball":
        tarball(args.out, args.allow_dirty)
    else:
        install(args.destdir, args.datadir)


if __name__ == "__main__":
    main()

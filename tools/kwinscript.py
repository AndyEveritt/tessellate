#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 Tessellate contributors
# SPDX-License-Identifier: GPL-2.0-or-later
"""Packages Tessellate as a KWin script.

  package  build/tessellate/ (the package folder) and build/tessellate.kwinscript
           (the same, zipped, for kpackagetool6 and the KDE Store), from package/
           and the bundle build/main.mjs (`make build`). KPlugin.Version comes
           from package.json.

Standard library only.
"""

import argparse
import json
import shutil
import sys
import zipfile
from pathlib import Path

REPO = Path(__file__).absolute().parents[1]
BUILD = REPO / "build"
STAGE = BUILD / "tessellate"
ARCHIVE = BUILD / "tessellate.kwinscript"


def package() -> None:
    bundle = BUILD / "main.mjs"
    if not bundle.is_file():
        sys.exit(f"{bundle} is missing: run `make build` first")
    shutil.rmtree(STAGE, ignore_errors=True)
    shutil.copytree(REPO / "package", STAGE)
    (STAGE / "contents/code").mkdir()
    shutil.copyfile(bundle, STAGE / "contents/code/main.mjs")
    shutil.copytree(REPO / "LICENSES", STAGE / "LICENSES")
    metadata = json.loads((STAGE / "metadata.json").read_text())
    metadata["KPlugin"]["Version"] = json.loads((REPO / "package.json").read_text())["version"]
    (STAGE / "metadata.json").write_text(json.dumps(metadata, indent=4, ensure_ascii=False) + "\n")

    # Sorted, with fixed timestamps, so the same sources give the same archive.
    with zipfile.ZipFile(ARCHIVE, "w", zipfile.ZIP_DEFLATED) as archive:
        for file in sorted(p for p in STAGE.rglob("*") if p.is_file()):
            info = zipfile.ZipInfo(file.relative_to(STAGE).as_posix(), date_time=(1980, 1, 1, 0, 0, 0))
            info.external_attr = 0o644 << 16
            archive.writestr(info, file.read_bytes(), zipfile.ZIP_DEFLATED)
    print(f"Packaged {ARCHIVE.relative_to(REPO)} (version {metadata['KPlugin']['Version']})")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("package", help="build build/tessellate.kwinscript")
    parser.parse_args()
    package()


if __name__ == "__main__":
    main()

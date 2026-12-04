#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 Tessellate contributors
# SPDX-License-Identifier: GPL-2.0-or-later
"""A stand-in for gh as tools/nightly.py and tools/release.py run it
(nightly-tool.test.ts and release-prepare.test.ts put it on PATH as `gh`):
each call's arguments, its --notes-file's text and, for `variable set`, its
input go to TESSELLATE_GH_LOG as a JSON line. `release view` lists
TESSELLATE_GH_ASSETS's lines as the release's assets, or says "release not
found" while it is unset; `variable get` prints TESSELLATE_GH_VARIABLE, or
says "variable ... was not found" while it is unset.
"""

import json
import os
import sys
from pathlib import Path


def main() -> None:
    args = sys.argv[1:]
    notes = Path(args[args.index("--notes-file") + 1]).read_text() if "--notes-file" in args else None
    stdin = sys.stdin.read() if args[:2] == ["variable", "set"] else None
    with Path(os.environ["TESSELLATE_GH_LOG"]).open("a") as log:
        log.write(json.dumps({"args": args, "notes": notes, "stdin": stdin}) + "\n")
    if args[:2] == ["release", "view"]:
        assets = os.environ.get("TESSELLATE_GH_ASSETS")
        if assets is None:
            sys.exit("release not found")
        print(assets)
    if args[:2] == ["variable", "get"]:
        value = os.environ.get("TESSELLATE_GH_VARIABLE")
        if value is None:
            sys.exit(f"variable {args[2]} was not found")
        print(value)


if __name__ == "__main__":
    main()

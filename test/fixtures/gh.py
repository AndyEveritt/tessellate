#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 Tessellate contributors
# SPDX-License-Identifier: GPL-2.0-or-later
"""A stand-in for gh as tools/nightly.py runs it (nightly-tool.test.ts puts it
on PATH as `gh`): each call's arguments, and its --notes-file's text, go to
TESSELLATE_GH_LOG as a JSON line. `release view` lists TESSELLATE_GH_ASSETS's
lines as the release's assets, or says "release not found" while it is unset.
"""

import json
import os
import sys
from pathlib import Path


def main() -> None:
    args = sys.argv[1:]
    notes = Path(args[args.index("--notes-file") + 1]).read_text() if "--notes-file" in args else None
    with Path(os.environ["TESSELLATE_GH_LOG"]).open("a") as log:
        log.write(json.dumps({"args": args, "notes": notes}) + "\n")
    if args[:2] == ["release", "view"]:
        assets = os.environ.get("TESSELLATE_GH_ASSETS")
        if assets is None:
            sys.exit("release not found")
        print(assets)


if __name__ == "__main__":
    main()

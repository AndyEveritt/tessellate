#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 Tessellate contributors
# SPDX-License-Identifier: GPL-2.0-or-later
"""A stand-in for `journalctl --user` as tools/kwinscript.py `load` runs it
(package.itest.ts puts it on PATH as `journalctl`): the journal is the file
TESSELLATE_JOURNAL (a session's kwin.log), a cursor the number of its lines.

  --lines=1 --show-cursor            the last line and `-- cursor: <lines>`
  --after-cursor=<n> --output=cat    the lines after the first n, then
                                     TESSELLATE_JOURNAL_APPEND if they hold
                                     "Tessellate started" (a line KWin didn't
                                     write, for what `load` makes of it)
"""

import os
import sys
from pathlib import Path


def main() -> None:
    lines = Path(os.environ["TESSELLATE_JOURNAL"]).read_text(errors="replace").splitlines()
    after = next((arg.removeprefix("--after-cursor=") for arg in sys.argv[1:] if arg.startswith("--after-cursor=")), None)
    if after is None:
        print("\n".join([*lines[-1:], f"-- cursor: {len(lines)}"]))
        return
    out = lines[int(after) :]
    append = os.environ.get("TESSELLATE_JOURNAL_APPEND", "")
    if append and any("Tessellate started" in line for line in out):
        out.append(append)
    print("\n".join(out))


if __name__ == "__main__":
    main()

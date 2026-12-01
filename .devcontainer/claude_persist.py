#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 Tessellate contributors
# SPDX-License-Identifier: GPL-2.0-or-later
"""Keeps Claude Code's per-project state in the workspace, not the container home.

The workspace is a bind mount from the host and therefore survives a rebuild.

All of .claude/ is gitignored, memories included: they hold personal and
machine-specific details, and project knowledge that should be shared belongs
in CLAUDE.md instead. Durable knowledge (memory, plans) sits at the top level
where it is easy to find and back up; churning session state (transcripts,
sessions, file history, backups) is kept apart under .claude/local/.

Credentials are deliberately left in the container home: a rebuild loses the
login, which is the price of keeping a secret out of the working tree.

Idempotent: safe to run on every container start (postStartCommand).
"""

import contextlib
import os
import shutil
import sys
from pathlib import Path

REPO = Path(__file__).absolute().parents[1]


def copy_new(src: str, dst: str) -> str:
    """Copies a file as `cp -a` does, unless something is already at dst."""
    if not os.path.lexists(dst):
        shutil.copy2(src, dst, follow_symlinks=False)
    return dst


def link(home_path: Path, repo_path: Path) -> None:
    """Points a path in the container home at a directory in the workspace.

    Anything already there is migrated. Existing files in the workspace win, so
    a rebuild that starts with a fresh home never overwrites persisted state.
    """
    repo_path.mkdir(parents=True, exist_ok=True)

    if home_path.is_symlink():
        # Already linked; re-point it in case the destination moved.
        home_path.unlink()
        home_path.symlink_to(repo_path)
        return

    if home_path.exists():
        # Best effort, as `cp -an home/. repo/ || true`: whatever can't be
        # copied is skipped, and the original is removed regardless.
        with contextlib.suppress(OSError):
            shutil.copytree(home_path, repo_path, symlinks=True, copy_function=copy_new, dirs_exist_ok=True)
        if home_path.is_dir():
            shutil.rmtree(home_path)
        else:
            home_path.unlink()

    home_path.parent.mkdir(parents=True, exist_ok=True)
    home_path.symlink_to(repo_path)


def main() -> None:
    home_claude = Path(os.environ["HOME"]) / ".claude"
    projects = home_claude / "projects"

    # Claude Code names each project directory after its path with the
    # separators replaced by dashes, e.g. /workspaces/Foo -> -workspaces-Foo.
    slug = str(REPO).replace("/", "-")
    home_project = projects / slug

    projects.mkdir(parents=True, exist_ok=True)

    # Transcripts and the rest of the project directory. The memory
    # subdirectory is re-pointed at .claude/memory below, so it does not stay
    # buried under local/.
    link(home_project, REPO / ".claude/local/projects" / slug)
    link(home_project / "memory", REPO / ".claude/memory")

    # Sessions started inside .claude/worktrees/ get their own project
    # directory, named after the worktree path. Catch any that already exist
    # (dangling links are left alone).
    for path in sorted(projects.iterdir()):
        if path.name.startswith(f"{slug}-") and path.exists():
            link(path, REPO / ".claude/local/projects" / path.name)

    link(home_claude / "plans", REPO / ".claude/plans")
    link(home_claude / "sessions", REPO / ".claude/local/sessions")
    link(home_claude / "file-history", REPO / ".claude/local/file-history")
    link(home_claude / "backups", REPO / ".claude/local/backups")

    print(f"Claude state persisted under {REPO}/.claude")


if __name__ == "__main__":
    try:
        main()
    except OSError as error:
        sys.exit(f"claude_persist: {error}")

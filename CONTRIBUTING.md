<!--
SPDX-FileCopyrightText: 2026 Tessellate contributors
SPDX-License-Identifier: GPL-2.0-or-later
-->

# Contributing to Tessellate

Thanks for helping. This page is the way in for people; the detail lives in other files, which it links rather than repeats:

| File | What it holds |
| --- | --- |
| [AGENTS.md](AGENTS.md) | How to build, test and package, the test harness, the settings and state formats, and the rules every change follows (for people and AI agents alike) |
| [PLAN.md](PLAN.md) | The design: architecture, every feature, Tessellate's deliberate differences from the engine spec (D1, D2, …), the roadmap and the decisions log |
| [docs/cosmic-tiling-rules.md](docs/cosmic-tiling-rules.md) | The tiling engine's behaviour spec, as test cases |
| [KWIN-NOTES.md](KWIN-NOTES.md) | Every KWin behaviour the code relies on, with its evidence, by row number |
| [INVARIANTS.md](INVARIANTS.md) | What the engine's tree always satisfies, checked by property tests |
| [docs/questions.md](docs/questions.md) | Decisions waiting for the maintainer |
| [docs/known-issues.md](docs/known-issues.md) | Open bugs and limits |
| [docs/manual-testing/](docs/manual-testing/) | What to try on a real desktop, per phase |

## Setting up

Everything runs in the devcontainer (`.devcontainer/`): an Arch Linux image with KWin, Qt 6, Node and the rest, in which a real KWin runs headless for the tests, with no GPU or root. Open the repository in VS Code and choose "Reopen in Container", or use the `devcontainer` CLI. CI runs the same image.

The host needs the `udmabuf` kernel module, or KWin finds no render device:

```sh
sudo modprobe udmabuf
echo udmabuf | sudo tee /etc/modules-load.d/udmabuf.conf   # to load it at boot
```

Then, in the container:

```sh
make install   # the Node packages
make ci        # everything CI runs: typecheck, lint, package, unit and integration tests
```

The container also fetches KWin's source for its KWin, and `make kwin-source` prints its folder, fetching it first if it is missing. Its `src/scripting/*.h` files say what a KWin script can do, more completely than the `kwin-api` typings.

## Make targets

The ones you use most; [AGENTS.md](AGENTS.md#commands) lists them all.

| Command | When |
| --- | --- |
| `make test` and `make lint` | after every change (seconds) |
| `make typecheck` | with them, if your editor doesn't |
| `make itest` | before opening a PR: each test file starts its own headless KWin |
| `make package` | to build what users install, in `build/` |
| `make session`, then `make dev` | to try a change by hand in a headless KWin: `make dev` reloads it after each edit |
| `make hw-check` | on your own Plasma desktop, outside the container, for what only a person can judge |
| `make media` | after any visual change: regenerates the README's screenshots and GIFs in `docs/images/` |

A change that touches only documentation or CI workflows (`.github/`) needs only `make lint`, because it can't change what the tests see. This doesn't cover `docs/plasma-shortcuts.md`, which tests read. Any other change needs the tests too.

To try a build on your own desktop with no logout, run `make package` in the container, then on the host `python3 tools/kwinscript.py load`, and `unload` to stop it ([AGENTS.md](AGENTS.md#trying-it-on-your-desktop)). If you also have Tessellate installed, `load --upgrade` upgrades the installed script and applet to the build first, so the next login starts it too.

## How work is organised

- **Reuse before adding.** Before implementing a feature or fix, look for existing code that could be improved to do the job. A second way of doing what something already does is a maintenance burden and isn't accepted. Implementations are robust and maintainable.
- **Branches** are named `<type>/<description>`, using conventional-commit types, from `master`: for example `feat/panel-applet`, `fix/unload-untiles-everything`, `docs/readme`, `test/environment-matrix`, `build/distro-packaging`, `perf/…`.
- **Worktrees**: one per branch, so several changes can go on side by side and `master` stays clean. Give the folder the branch's readable description (never a generated name) and keep it inside the repository folder, so the devcontainer sees it; `.claude/` is ignored by git:

  ```sh
  git worktree add .claude/worktrees/panel-applet -b feat/panel-applet master
  cd .claude/worktrees/panel-applet && make install
  ```

  Remove it (`git worktree remove`) and delete the branch once merged.
- **Commits**: commit as you go, each one a step that passes `make test` and `make lint` (only `make lint` for documentation or CI workflows, as Make targets says). The subject names the area and what changed (`controller: …`, `driver: …`, `test(harness): …`, `docs(plan): …`); the body says why. Commits carry no `Co-Authored-By` or other attribution trailers.
- **Pull requests** stay under about 400 changed lines and include their tests. Split anything bigger into PRs that each make sense alone. Attach screenshots of any visual change (the integration tests save them under `test-artifacts/`), and say what you tried on a real desktop.
- **The README's screenshots and GIFs** (`docs/images/`) are generated: after any visual change, run `make media`, look at what changed, and commit it with the change ([AGENTS.md](AGENTS.md#the-docs-media) says how it works).
- **Merging**: the branch is rebased onto `master`, `make test`, `make lint` and `make itest` run again on the result (only `make lint` for a branch that changes only documentation or CI workflows), and it is merged with one merge commit (`git merge --no-ff`): one merge per branch, never a branch merged in parts. The merge commit's message is a full pull-request description: the subject "Merge branch '<branch>': <what it brings>", then the reason for the change (the bug or request behind it), what changed, why this implementation was chosen over the alternatives, how it was tested, and anything left open (questions, limits, follow-ups). A single-commit branch may be fast-forwarded, its commit message then carrying the same. Before merging, check the comparison with other tilers (`docs/comparison.md`) and update it in the branch if needed: any row the change makes wrong, the lists of what Tessellate does that the others don't and the reverse, and a new row in the table of tiling scripts for a new core feature. Merging needs green CI and a maintainer's review.

When a change alters behaviour that a doc describes (README, AGENTS.md, PLAN.md, known issues), update the doc in the same PR.

## Rules the code follows

[AGENTS.md, Rules](AGENTS.md#rules) has them all; the main ones:

- **Layers.** The engine (`src/engine`) is pure TypeScript and imports nothing outside itself. Only the driver, the controller and the UI import KWin's API, and only the driver writes KWin's tiles. `make lint` enforces these.
- **Evidence for KWin.** Every KWin behaviour the code relies on has a row in [KWIN-NOTES.md](KWIN-NOTES.md), with a link to KWin's source or a passing spike test. Add the row, with its evidence, before relying on something new; cite rows by number in comments and docs.
- **Tests assert on KWin**, through the probe, not on what our code thinks it did. No fixed sleeps: wait for the state.
- **Licensing.** Every file starts with an SPDX header, `GPL-2.0-or-later` (files with no comments, such as JSON and images, are listed in `REUSE.toml`); `reuse lint` checks it. Code taken from another project keeps its copyright lines.
- **Markdown** is never hard-wrapped: each paragraph and list item is one line. `make lint` checks it; `python3 tools/markdown_wrap.py fix FILE...` joins wrapped lines.
- **Python**, never shell scripts: tools are strictly typed (`mypy --strict`, ruff); anything that runs on the host uses the standard library only.
- **Words.** User-facing text describes Tessellate itself: it never names COSMIC, whose rules the code and design docs cite.

## Questions and decisions

When a change needs a decision that isn't yours to make (a behaviour, a default, a name users will keep), add it to [docs/questions.md](docs/questions.md), numbered after the last one, with its context, the options and the answer you assume, and carry on with that assumption. The maintainer answers there or in the PR; answered questions move to PLAN.md's decisions log.

## Checking on a real desktop

The headless tests can't judge feel, flicker, real GPUs, real apps, screen readers or screencasts. For those:

- `make hw-check` (or `python3 test/hw-check/run.py --list`, `--only ID`) runs guided checks in a terminal on a real Plasma Wayland desktop. It needs only Python 3.14, `gdbus` and Qt 6's `qml`, works on a desktop of its own, asks OK / problem / skip for each step, cleans up after itself, and writes a report to `test-artifacts/hw-check/` to attach to the PR ([AGENTS.md](AGENTS.md#real-hardware-checks)).
- `docs/manual-testing/` has each phase's checklist.

## Reporting bugs

See [README.md, Reporting bugs](README.md#reporting-bugs): what you did and saw, your Plasma version, and the journal with the `debug` setting on (`journalctl --user -b -g Tessellate`). Check [docs/known-issues.md](docs/known-issues.md) first.

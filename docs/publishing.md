<!--
SPDX-FileCopyrightText: 2026 Tessellate contributors
SPDX-License-Identifier: GPL-2.0-or-later
-->

# Publishing a release

This is the maintainer's checklist for releasing Tessellate. One release goes out through four channels:

- the KDE Store, the main channel, where users install from System Settings;
- the AUR (Arch);
- COPR (Fedora);
- OBS (openSUSE).

Every channel ships the same build. The KDE Store takes `tessellate.kwinscript` and the panel applet's `.plasmoid`. The distro packages build from the release tarball on GitHub. How the tarball and recipes are made is in `AGENTS.md`, "Distro packages".

Pushing a signed tag `v<version>`, in the form `vX.Y.Z` or, for a release candidate, `vX.Y.Z-rc.N` (the workflow ignores other tags, and `verify` refuses them), publishes the GitHub release, with those three files, automatically: the workflow `release` (`.github/workflows/release.yml`) checks the tag, runs `make ci`, builds the files and creates the release, with no approval step. Its second job then publishes the tarball and its recipes to the AUR, COPR and OBS (`tools/release.py aur`, `copr`, `obs`). Only the KDE Store is still updated by hand, from the release's files.

Commands run from the repository root unless a step says otherwise. Steps marked *(devcontainer)* need its tools: Node for the build, and `makepkg`, `rpmbuild`, `copr-cli` and `osc` for publishing to the distros by hand. The others run anywhere with `git` and `gh`.

## One-time setup

Set up each account once, before the first release:

| Channel | You need | Where |
| --- | --- | --- |
| GitHub releases | push access to the repository, an SSH key to sign tags with, and `gh` logged in (`gh auth login`) | github.com |
| KDE Store | a KDE Store account (the store runs on Pling/OpenDesktop) | store.kde.org |
| AUR | an AUR account | aur.archlinux.org → My Account |
| COPR | a Fedora account (FAS) | copr.fedorainfracloud.org |
| OBS | an openSUSE account | build.opensuse.org |

Then set up the release workflow and create the projects:

1. **GitHub:** sign tags with your SSH key, if git doesn't already: `git config --global gpg.format ssh` and `git config --global user.signingkey ~/.ssh/<key>.pub`. The workflow publishes a tag only if its signature verifies against the repository variable `RELEASE_ALLOWED_SIGNERS`: one line per key allowed to sign releases, in ssh's allowed_signers format. Add yours with `python3 tools/release.py signers`, which shows your key's line and the variable's lines and asks before adding it to them. By hand, which replaces them:
   ```sh
   echo "$(git config user.email) namespaces=\"git\" $(git config user.signingkey)" | gh variable set RELEASE_ALLOWED_SIGNERS
   ```

   For several maintainers by hand, put each one's line in a file and `gh variable set RELEASE_ALLOWED_SIGNERS < file`. The list is a variable, not a file in the repository, on purpose: whoever can push a tag could add their key to a file in the tagged commit, while only the repository's admins can change a variable.

   Also restrict who may create `v*` tags: Settings → Rules → Rulesets → New tag ruleset, targeting `v*`, with Restrict creations, Restrict updates and Restrict deletions on, and the maintainers (Repository admin) in its bypass list.
2. **COPR:** create the project `tessellate`, owned by the FAS account `tessellate` (copr.fedorainfracloud.org/coprs/tessellate/tessellate), with the chroots `fedora-44-x86_64`, `fedora-45-x86_64` and `fedora-rawhide-x86_64`. The package is noarch, so one architecture per release is enough. Fedora 43 and older have KWin 6.7, which Tessellate doesn't support.
3. **OBS:** in your home project (`home:<user>`), add the repository *openSUSE Tumbleweed* (Repositories → Add from a distribution), then create the package (Create Package, or with `osc`, which asks for the account on its first run):
   ```sh
   osc checkout home:<user>
   cd home:<user> && osc mkpac kwin-tessellate && osc commit -m "kwin-tessellate"
   ```
4. **AUR:** nothing to create in advance. The first push in step 5 creates the package `kwin-tessellate`.
5. **The distros job's secrets and variables**, set with `gh secret set NAME` and `gh variable set NAME`, which ask for the value or read it from standard input (`gh secret set AUR_SSH_KEY < aur-release`), so it isn't in your shell's history. A channel whose secret is unset is skipped with a warning, so the others and the GitHub release still go out:

   | Channel | Secrets | Variables |
   | --- | --- | --- |
   | AUR | `AUR_SSH_KEY`: the private half of an ed25519 key made for this alone (`ssh-keygen -t ed25519 -N '' -f aur-release`), its public half added to the AUR account (My Account → SSH Public Key) | `AUR_MAINTAINER`: the PKGBUILD's `# Maintainer:` line, in the AUR's style (`Name <user at example dot com>`); also the commit's author |
   | COPR | `COPR_CONFIG`: the whole text copr.fedorainfracloud.org → API gives for `~/.config/copr` (https://copr.fedorainfracloud.org/api/) | `COPR_OWNER`, only if the project isn't the token's user's |
   | OBS | `OBS_PASSWORD`: the account's password (osc has no token that can commit) | `OBS_USER`, and `OBS_EMAIL` for `.changes` entries |

   COPR's token expires after 180 days: the job warns in the month before, and fails after. Renew it on the API page and set `COPR_CONFIG` again; a calendar reminder helps.

## Each release

### 1. Check the build

- `make ci` is green.
- The manual checks for what changed have been done on a real desktop: `make hw-check`, and the lists in `docs/manual-testing/`.
- Nothing in `docs/questions.md` blocks the release.

### 2. Set the version and tag it

On an up-to-date, clean `master`, in the devcontainer, run `python3 tools/release.py prepare <major|minor|patch|version>`. `package.json` holds the last release's version (`0.0.0` before the first), and `major`, `minor` or `patch` bumps it as `npm version` does: from `0.1.0`, `major` gives `1.0.0`, `minor` `0.2.0` and `patch` `0.1.1`. The first release is `prepare minor`, `0.1.0`. A release candidate takes an explicit version, `0.2.0-rc.1` (RPM and Arch sort it before the release), and so does any version a bump doesn't give. There is no alpha or beta: the workflow runs only for `X.Y.Z` and `X.Y.Z-rc.N`, as a patch's alpha or beta would sort before the nightlies of the release before it (Nightly builds, below). After a release candidate, any bump finishes it, as npm does: from `0.2.0-rc.1`, `patch` and `minor` give `0.2.0`, `major` gives `1.0.0` (from `1.0.0-rc.1`, all three give `1.0.0`). It says which version a bump gives and checks everything first, the version ahead of `package.json`'s and of the latest release's tag, then opens a draft of the release notes in git's editor: a line per change merged since the last release. Keep the ones users care about, reworded for them: they become the spec's `%changelog` entry and the GitHub release's notes. It then sets the version in `package.json` (nothing else holds it: `make package` and `make dist` write it where it goes), adds the entry, shows the diff and asks before it commits `release: <version>` and makes the signed tag `v<version>`, which it checks as the workflow will (`tools/release.py verify`), undoing both if that fails. Last, it asks before it pushes `master` and the tag.

By hand, it is: the version in `package.json`; an entry at the top of `%changelog` in `packaging/rpm/kwin-tessellate.spec`, `* Wed Dec 02 2026 Your Name <you@example.com> - <version>-1` (a release candidate's version with `~` for `-`, `0.1.0~rc.1`) and a `- ` line per change; `git commit -am "release: <version>"`; `git tag -s v<version> -m "Tessellate <version>"`; `git push --atomic origin master v<version>`.

### 3. The GitHub release and the distro packages (automatic)

The tag starts the workflow `release` (the repository's Actions tab, or `gh run watch`). In the devcontainer image, as CI, it:

1. checks the tag (`tools/release.py verify`): it is `v` and `package.json`'s version, annotated, on the commit being built, signed by a key in `RELEASE_ALLOWED_SIGNERS`, the spec's `%changelog` has the version's entry, and `TESSELLATE_VERSION` isn't set;
2. runs `make ci`, then `make dist`, which builds `tessellate-<version>.tar.gz` (the sources and the built script and panel applet; the same commit always gives the same bytes), `tessellate.kwinscript` and `tessellate-toggle.plasmoid`;
3. creates the GitHub release `v<version>`, titled "Tessellate <version>", with those three files and the changelog entry as its notes, marked a pre-release for a version with a `-`.

Then its job `distros` publishes the tarball and the recipes `make dist` filled in to the AUR, COPR and OBS (steps 5–7). The recipes download the tarball from the GitHub release (`…/releases/download/v<version>/`), which is why they go out after it. Don't change the tarball once it's published: the recipes check its checksum.

The KDE Store step takes the files from the release: `gh release download v<version> -D build/release`. To publish to a distro by hand, run `make dist` *(devcontainer)* with the tag checked out, which writes the recipes to `build/` (`PKGBUILD` and `kwin-tessellate.spec`) with the same tarball, byte for byte, and check that `sha256sum build/tessellate-<version>.tar.gz build/release/tessellate-<version>.tar.gz` agree.

### 4. KDE Store

Two products, created on the first release and updated after that (there is no animation effect product: Tessellate recommends Geometry Change, another author's effect on the store, `README.md`, Animations; if a Tessellate Animations product was ever published, mark it discontinued and point its description there):

- **Tessellate**, in category *KWin Scripts*: upload the release's `tessellate.kwinscript`.
- **Tessellate Tiling**, the panel applet, in category *Plasma 6 Extensions* (Plasma's widgets: the category Add Widgets → Get New Widgets lists, `plasmoids.knsrc`): upload the release's `tessellate-toggle.plasmoid`. Its description should say that it needs Tessellate, installed and enabled, and that the user adds it to a panel (right-click the panel → Add or Manage Widgets…). Never name COSMIC in the store's text.

Both products' logo is `docs/logo.png` (`docs/logo.svg` at 512 px). Both descriptions end with a line linking to <https://github.com/sponsors/AndyEveritt>: the store has no donation field of its own. Its Pling payouts, a share of its supporters' donations by downloads, go to the PayPal address in the OpenDesktop account's settings.

On each release:

1. Upload the new file to each product.
2. Set the version field to `<version>`.
3. Add the changes to the changelog.

Users then get it from System Settings → Window Management → KWin Scripts → Get New, and the applet from a panel's Add or Manage Widgets… → Get New Widgets. Tessellate's store description should say that layout animations come from the Geometry Change effect (Desktop Effects → Get New).

### 5. AUR (automatic)

`tools/release.py aur` clones the AUR's `kwin-tessellate`, puts in `build/PKGBUILD` with its `# Maintainer:` line set to `AUR_MAINTAINER` (or the line the AUR's copy has, if the variable is unset), writes `.SRCINFO` (`makepkg --printsrcinfo`), and commits `Update to <pkgver>-<pkgrel>` and pushes, if anything changed. The AUR's builds download the tarball from the GitHub release, so they fail while the repository is private. Users install with an AUR helper (`yay -S kwin-tessellate`) or `makepkg -si`.

### 6. COPR (Fedora) (automatic)

`tools/release.py copr` builds the source RPM from `build/kwin-tessellate.spec` and the tarball (`rpmbuild -bs`), submits it to the project `tessellate` (`copr-cli build`), and waits for it: a failed build in any chroot fails the job. Users install with:

```sh
sudo dnf copr enable tessellate/tessellate
sudo dnf install kwin-tessellate
```

### 7. OBS (openSUSE) (automatic)

`tools/release.py obs` checks out `home:<user>/kwin-tessellate`, puts in the spec and the tarball in place of the previous one, adds a `kwin-tessellate.changes` entry (which openSUSE requires) made from the version's `%changelog` entry, and commits `Update to <version>-<release>`, if the spec or tarball changed. It doesn't wait for OBS's build: `osc results home:<user> kwin-tessellate` shows it, until the Tumbleweed build says "succeeded". The same spec serves Fedora and openSUSE; on openSUSE it requires `kwin6` instead of `kwin`. Users install with:

```sh
sudo zypper addrepo https://download.opensuse.org/repositories/home:<user>/openSUSE_Tumbleweed/home:<user>.repo
sudo zypper install kwin-tessellate
```

**By hand**, for any of the three: in the devcontainer, with `build/` from `make dist` at the tag (step 3), set the channel's secret and variables in the environment (step 5 of One-time setup) and run `python3 tools/release.py aur` (or `copr`, `obs`). `--dry-run` does everything but the push, build or commit, and says where to look at the result. Read a secret from a file rather than typing it, e.g. `AUR_SSH_KEY="$(cat aur-release)"`.

### 8. After the release

- Install from at least one channel on a real desktop, and check that the journal says `Tessellate started` (`journalctl --user -b -g Tessellate`), and that "Tessellate Tiling" is in Add Widgets and its icon follows Meta+Y once it is in a panel. A copy installed with `kpackagetool6` in `~/.local/share` hides a distro package's, so remove it first (`kpackagetool6 --type=KWin/Script --remove tessellate`).

## If something goes wrong

- **The release workflow fails:** its log, and the test artifacts it uploads, say why. A failure in its last step that the next attempt won't repeat (GitHub's side, the network) needs only Re-run jobs. Otherwise, while there is no GitHub release with files for the tag, fix the cause on `master`, delete the tag on GitHub and locally, and tag again, by hand, as the version and its entry are there already (step 2's last paragraph, from `git tag -s`):
  ```sh
  git push --delete origin v<version>
  git tag -d v<version>
  ```
  If `gh release create` failed after creating the release, delete the release, keeping the tag (`gh release delete v<version> --yes`), and re-run the workflow.

  Never move or re-make a tag once its GitHub release with files is published: anyone may have its tarball, and the recipes its checksum. Make a new version instead.
- **A distro channel fails:** fix the cause (a secret, the project), then Re-run failed jobs on the workflow's run, which runs only the `distros` job again, with the same files. A channel that already has the release does nothing on the AUR and OBS, while COPR builds it again. A channel skipped for want of its secret left the job green: publish it by hand (step 7, By hand).
- **A recipe needs fixing, but the release doesn't:** raise only the recipe's release number, keeping the same tarball. Run `make dist` at the tag (step 3), fix the recipe in `build/` and raise `pkgrel` in `PKGBUILD`, or `Release:` in `kwin-tessellate.spec` with a `%changelog` entry ending in `- <version>-<release>` (the OBS `.changes` entry is made from it), and publish that channel by hand. Make the fix in `packaging/` on `master` too, for the next release.
- **The release itself is broken:** make a new version. Never replace a published tarball: every recipe checks its checksum.
- **Pulling a release:** mark it as a pre-release or delete it on GitHub, and hide the product version on the KDE Store. Distro users keep the version they have until a newer one is built.

## Nightly builds

The workflow `nightly` (`.github/workflows/nightly.yml`) publishes `master` every night at 03:17 UTC, with nothing to do by hand once set up. It skips the night when the tag `nightly` is already at `master`'s latest commit. Otherwise, in the devcontainer image as CI, it runs `make ci`, then `make dist` with a nightly version (`tools/kwinscript.py nightly-version`: after a release `X.Y.Z` in `package.json`, `X.Y.<Z+1>-nightly.<date>.g<commit>`, the next patch's pre-release; after a release candidate `X.Y.Z-rc.N`, `X.Y.Z-rc.N.nightly.<date>.g<commit>`. RPM and Arch sort it after the last release and before the next release or release candidate; its docstring has the order checked), and publishes it:

1. to the COPR project `tessellate-nightly` (`tools/release.py copr`), as the spec version with `~` for `-` (`0.1.1~nightly.<date>.g<commit>`), so `dnf` upgrades from nightly to nightly and on to the release;
2. to the AUR package `kwin-tessellate-git` (`tools/release.py aur`), from `packaging/arch-git/PKGBUILD`, pushed only when that recipe changed: a `-git` package builds whatever `master` is when the user builds it;
3. as the GitHub pre-release `nightly` (`tools/nightly.py publish`): its files (the tarball, `tessellate.kwinscript`, `tessellate-toggle.plasmoid`) replaced, then the tag `nightly` moved to the commit. The tag moves last, so a run that fails before then is retried the next night. `nightly` doesn't match the release workflow's `v*`, and the pre-release is never marked latest.

One-time setup, besides the releases' (above): create the COPR project `tessellate-nightly` with the same chroots as `tessellate`. The AUR package is created by the first push, and the secrets and variables are the releases' (`COPR_CONFIG`, `COPR_OWNER`, `AUR_SSH_KEY`, `AUR_MAINTAINER`); a channel whose secret isn't set is skipped with a warning. The repository is private for now: until it is public, `kwin-tessellate-git` can't clone it and the README's links to the pre-release don't work for anyone else.

To build by hand: `gh workflow run nightly` (on `master` only), or `gh workflow run nightly -f force=true` to build and publish the same commit again. GitHub turns scheduled workflows off after 60 days with no activity in the repository; turn it on again under Actions → nightly.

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

Pushing a signed tag `v<version>` publishes the GitHub release, with those three files, automatically: the workflow `release` (`.github/workflows/release.yml`) checks the tag, runs `make ci`, builds the files and creates the release, with no approval step. The KDE Store, the AUR, COPR and OBS are still updated by hand, from the release's files.

Commands run from the repository root unless a step says otherwise. Steps marked *(devcontainer)* need its tools: Node for the build, `rpm-tools` for the source RPM (`sudo pacman -S rpm-tools`). The others run anywhere with `git`, plus each service's own command-line tool.

## One-time setup

Set up each account once, before the first release:

| Channel | You need | Where |
| --- | --- | --- |
| GitHub releases | push access to the repository, an SSH key to sign tags with, and `gh` logged in (`gh auth login`) | github.com |
| KDE Store | a KDE Store account (the store runs on Pling/OpenDesktop) | store.kde.org |
| AUR | an AUR account with your SSH public key added to it | aur.archlinux.org → My Account |
| COPR | a Fedora account (FAS), `copr-cli`, and its API token in `~/.config/copr` | copr.fedorainfracloud.org → API |
| OBS | an openSUSE account, and `osc` configured (`osc` asks on its first run) | build.opensuse.org |

Then set up the release workflow and create the projects:

1. **GitHub:** sign tags with your SSH key, if git doesn't already: `git config --global gpg.format ssh` and `git config --global user.signingkey ~/.ssh/<key>.pub`. The workflow publishes a tag only if its signature verifies against the repository variable `RELEASE_ALLOWED_SIGNERS`: one line per key allowed to sign releases, in ssh's allowed_signers format. Set it to yours:
   ```sh
   echo "<email> namespaces=\"git\" $(cat ~/.ssh/<key>.pub)" | gh variable set RELEASE_ALLOWED_SIGNERS
   ```

   For several maintainers, put each one's line in a file and `gh variable set RELEASE_ALLOWED_SIGNERS < file`. The list is a variable, not a file in the repository, on purpose: whoever can push a tag could add their key to a file in the tagged commit, while only the repository's admins can change a variable.

   Also restrict who may create `v*` tags: Settings → Rules → Rulesets → New tag ruleset, targeting `v*`, with Restrict creations, Restrict updates and Restrict deletions on, and the maintainers (Repository admin) in its bypass list.
2. **COPR:** create a project, for example `tessellate`, with the chroots `fedora-44-x86_64`, `fedora-45-x86_64` and `fedora-rawhide-x86_64`. The package is noarch, so one architecture per release is enough. Fedora 43 and older have KWin 6.7, which Tessellate doesn't support.
3. **OBS:** in your home project (`home:<user>`), add the repository *openSUSE Tumbleweed* (Repositories → Add from a distribution), then create the package:
   ```sh
   osc checkout home:<user>
   cd home:<user> && osc mkpac kwin-tessellate && osc commit -m "kwin-tessellate"
   ```
4. **AUR:** nothing to create in advance. The first push in step 5 creates the package `kwin-tessellate`.

## Each release

### 1. Check the build

- `make ci` is green.
- The manual checks for what changed have been done on a real desktop: `make hw-check`, and the lists in `docs/manual-testing/`.
- Nothing in `docs/questions.md` blocks the release.

### 2. Set the version and tag it

1. In `package.json`, set `"version"` to the release's version, for example `0.1.0`, or `0.1.0-rc.1` for a pre-release. Nothing else holds the version: `make package` writes it into the three metadata.json files, and `make dist` writes it into the recipes.
2. Add an entry at the top of `%changelog` in `packaging/rpm/kwin-tessellate.spec`, in the format of the entries below it: `* Wed Dec 02 2026 Your Name <you@example.com> - <version>-1`, then one `- ` line per change. The email is optional. A pre-release's version is written there as RPM writes it, with `~` for `-` (`- 0.1.0~rc.1-1`), as the spec's `Version:` has it. The `- ` lines are also the GitHub release's notes (`python3 tools/release.py notes` prints them), so write them for users.
3. Commit both, then make a signed tag of the commit and push them:
   ```sh
   git commit -am "release: <version>"
   git tag -s v<version> -m "Tessellate <version>"
   git push origin master v<version>
   ```
   To check the tag as the workflow will before pushing it: `RELEASE_ALLOWED_SIGNERS="$(gh variable get RELEASE_ALLOWED_SIGNERS)" python3 tools/release.py verify v<version>`.

### 3. The GitHub release (automatic)

The tag starts the workflow `release` (the repository's Actions tab, or `gh run watch`). In the devcontainer image, as CI, it:

1. checks the tag (`tools/release.py verify`): it is `v` and `package.json`'s version, annotated, on the commit being built, signed by a key in `RELEASE_ALLOWED_SIGNERS`, the spec's `%changelog` has the version's entry, and `TESSELLATE_VERSION` isn't set;
2. runs `make ci`, then `make dist`, which builds `tessellate-<version>.tar.gz` (the sources and the built script and panel applet; the same commit always gives the same bytes), `tessellate.kwinscript` and `tessellate-toggle.plasmoid`;
3. creates the GitHub release `v<version>`, titled "Tessellate <version>", with those three files and the changelog entry as its notes, marked a pre-release for a version with a `-`.

The recipes download the tarball from this release (`…/releases/download/v<version>/`), so it must exist before the distro builds in steps 5–7. Don't change the tarball once it's published: the recipes check its checksum.

The steps below take the files from the release: `gh release download v<version> -D build/release`. The distro recipes, with the version and the tarball's checksum filled in, aren't in it: run `make dist` *(devcontainer)* with the tag checked out, which writes them to `build/` (`PKGBUILD` and `kwin-tessellate.spec`) with the same tarball, byte for byte. Check that `sha256sum build/tessellate-<version>.tar.gz build/release/tessellate-<version>.tar.gz` agree before using them.

### 4. KDE Store

Two products, created on the first release and updated after that (there is no animation effect product: Tessellate recommends Geometry Change, another author's effect on the store, `README.md`, Animations; if a Tessellate Animations product was ever published, mark it discontinued and point its description there):

- **Tessellate**, in category *KWin Scripts*: upload the release's `tessellate.kwinscript`.
- **Tessellate Tiling**, the panel applet, in category *Plasma 6 Extensions* (Plasma's widgets: the category Add Widgets → Get New Widgets lists, `plasmoids.knsrc`): upload the release's `tessellate-toggle.plasmoid`. Its description should say that it needs Tessellate, installed and enabled, and that the user adds it to a panel (right-click the panel → Add or Manage Widgets…). Never name COSMIC in the store's text.

On each release:

1. Upload the new file to each product.
2. Set the version field to `<version>`.
3. Add the changes to the changelog.

Users then get it from System Settings → Window Management → KWin Scripts → Get New, and the applet from a panel's Add or Manage Widgets… → Get New Widgets. Tessellate's store description should say that layout animations come from the Geometry Change effect (Desktop Effects → Get New).

### 5. AUR

```sh
git clone ssh://aur@aur.archlinux.org/kwin-tessellate.git aur-kwin-tessellate
cp build/PKGBUILD aur-kwin-tessellate/
cd aur-kwin-tessellate
```

Set the `# Maintainer:` line at the top of `PKGBUILD` to your name and email, written in the AUR's style (`Name <user at example dot com>`). Then check, build, and push:

```sh
makepkg --printsrcinfo > .SRCINFO
makepkg -f && namcap PKGBUILD *.pkg.tar.zst   # optional check; namcap's two known false warnings are in AGENTS.md
git add PKGBUILD .SRCINFO && git commit -m "Update to <version>" && git push
```

`build/PKGBUILD` gets a fresh `# Maintainer:` placeholder each time, so keep your line when you copy it over on later releases. Users install with an AUR helper (`yay -S kwin-tessellate`) or `makepkg -si`.

### 6. COPR (Fedora) *(source RPM in the devcontainer)*

```sh
rpmbuild -bs --define "_sourcedir $PWD/build" --define "_srcrpmdir $PWD/build" build/kwin-tessellate.spec
copr-cli build tessellate build/kwin-tessellate-<version>-1.src.rpm
```

`copr-cli` can run on the host if it isn't in the devcontainer; it only needs the `.src.rpm`. Watch the build at the URL it prints. Users install with:

```sh
sudo dnf copr enable <user>/tessellate
sudo dnf install kwin-tessellate
```

### 7. OBS (openSUSE)

```sh
cd home:<user>/kwin-tessellate
osc up
cp <repo>/build/kwin-tessellate.spec <repo>/build/tessellate-<version>.tar.gz .
osc rm tessellate-<previous version>.tar.gz   # not on the first release
osc vc -m "Update to <version>"               # adds the entry to kwin-tessellate.changes, which openSUSE requires
osc add tessellate-<version>.tar.gz kwin-tessellate.changes
osc commit -m "Update to <version>"
osc results                                   # until the Tumbleweed build shows "succeeded"
```

The same spec serves Fedora and openSUSE. On openSUSE it requires `kwin6` instead of `kwin`. Users install with:

```sh
sudo zypper addrepo https://download.opensuse.org/repositories/home:<user>/openSUSE_Tumbleweed/home:<user>.repo
sudo zypper install kwin-tessellate
```

### 8. After the release

- Install from at least one channel on a real desktop, and check that the journal says `Tessellate started` (`journalctl --user -b -g Tessellate`), and that "Tessellate Tiling" is in Add Widgets and its icon follows Meta+Y once it is in a panel. A copy installed with `kpackagetool6` in `~/.local/share` hides a distro package's, so remove it first (`kpackagetool6 --type=KWin/Script --remove tessellate`).
- Set `package.json`'s version on master to the next one, so development builds can't be mistaken for the release.

## If something goes wrong

- **The release workflow fails:** its log, and the test artifacts it uploads, say why. A failure in its last step that the next attempt won't repeat (GitHub's side, the network) needs only Re-run jobs. Otherwise, while there is no GitHub release with files for the tag, fix the cause on `master`, delete the tag on GitHub and locally, and tag again (step 2.3):
  ```sh
  git push --delete origin v<version>
  git tag -d v<version>
  ```
  If `gh release create` failed after creating the release, delete the release, keeping the tag (`gh release delete v<version> --yes`), and re-run the workflow.

  Never move or re-make a tag once its GitHub release with files is published: anyone may have its tarball, and the recipes its checksum. Make a new version instead.
- **A recipe needs fixing, but the release doesn't:** raise only the recipe's release number. That is `pkgrel` in the PKGBUILD, or `Release:` in the spec, plus a `%changelog` or `.changes` entry. Rebuild on that channel, and keep the same tarball.
- **The release itself is broken:** make a new version. Never replace a published tarball: every recipe checks its checksum.
- **Pulling a release:** mark it as a pre-release or delete it on GitHub, and hide the product version on the KDE Store. Distro users keep the version they have until a newer one is built.

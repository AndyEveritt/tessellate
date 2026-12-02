<!--
SPDX-FileCopyrightText: 2026 Tessellate contributors
SPDX-License-Identifier: GPL-2.0-or-later
-->

# Publishing a release

This is the maintainer's checklist for releasing Tessellate. One release goes
out through four channels:

- the KDE Store, the main channel, where users install from System Settings;
- the AUR (Arch);
- COPR (Fedora);
- OBS (openSUSE).

Every channel ships the same build. The KDE Store takes the two
`.kwinscript` files and the panel applet's `.plasmoid`. The distro packages build from the release tarball on
GitHub. How the tarball and recipes are made is in `AGENTS.md`, "Distro
packages".

Commands run from the repository root unless a step says otherwise. Steps
marked *(devcontainer)* need its tools: Node for the build, `rpm-tools` for
the source RPM (`sudo pacman -S rpm-tools`). The others run anywhere with
`git`, plus each service's own command-line tool.

## One-time setup

Set up each account once, before the first release:

| Channel | You need | Where |
| --- | --- | --- |
| GitHub releases | push access to the repository, and `gh` logged in (`gh auth login`) | github.com |
| KDE Store | a KDE Store account (the store runs on Pling/OpenDesktop) | store.kde.org |
| AUR | an AUR account with your SSH public key added to it | aur.archlinux.org → My Account |
| COPR | a Fedora account (FAS), `copr-cli`, and its API token in `~/.config/copr` | copr.fedorainfracloud.org → API |
| OBS | an openSUSE account, and `osc` configured (`osc` asks on its first run) | build.opensuse.org |

Then create the projects:

1. **COPR:** create a project, for example `tessellate`, with the chroots
   `fedora-44-x86_64`, `fedora-45-x86_64` and `fedora-rawhide-x86_64`.
   The package is noarch, so one architecture per release is enough. Fedora
   43 and older have KWin 6.7, which Tessellate doesn't support.
2. **OBS:** in your home project (`home:<user>`), add the repository
   *openSUSE Tumbleweed* (Repositories → Add from a distribution), then
   create the package:
   ```sh
   osc checkout home:<user>
   cd home:<user> && osc mkpac kwin-tessellate && osc commit -m "kwin-tessellate"
   ```
3. **AUR:** nothing to create in advance. The first push in step 6 creates
   the package `kwin-tessellate`.

## Each release

### 1. Check the build

- `make ci` is green.
- The manual checks for what changed have been done on a real desktop:
  `make hw-check`, and the lists in `docs/manual-testing/`.
- Nothing in `docs/questions.md` blocks the release.

### 2. Set the version

1. In `package.json`, set `"version"` to the release's version, for example
   `0.1.0`, or `0.1.0-rc.1` for a pre-release. Nothing else holds the
   version: `make package` writes it into the three metadata.json files, and
   `make dist` writes it into the recipes.
2. Add an entry at the top of `%changelog` in
   `packaging/rpm/kwin-tessellate.spec`, in the format of the entries below
   it: `* Wed Dec 02 2026 Your Name <you@example.com> - <version>-1`, then
   one `- ` line per change. The email is optional.
3. Commit both, then tag the commit:
   ```sh
   git commit -am "release: <version>"
   git tag -s v<version> -m "Tessellate <version>"
   git push origin master v<version>
   ```

### 3. Build the release files *(devcontainer)*

```sh
make dist
```

This refuses uncommitted changes. It writes the following to `build/`:

- `tessellate-<version>.tar.gz`: the release tarball, with the sources and the built script and panel applet. The same commit always gives the same bytes.
- `tessellate.kwinscript` and `tessellate-toggle.plasmoid`: for the KDE Store.
- `PKGBUILD` and `kwin-tessellate.spec`: the recipes, with this version and
  the tarball's checksum filled in.

Don't change the tarball once it's published: the recipes check its
checksum.

### 4. GitHub release

```sh
gh release create v<version> \
  build/tessellate-<version>.tar.gz build/tessellate.kwinscript build/tessellate-toggle.plasmoid \
  --title "Tessellate <version>" --notes-file <release notes>
```

Add `--prerelease` for an `-rc` version. The recipes download the tarball
from this release (`…/releases/download/v<version>/`), so it must exist
before the distro builds in steps 6–8.

### 5. KDE Store

Two products, created on the first release and updated after that (there is no animation effect product: Tessellate recommends Geometry Change, another author's effect on the store, `README.md`, Animations; if a Tessellate Animations product was ever published, mark it discontinued and point its description there):

- **Tessellate**, in category *KWin Scripts*: upload
  `build/tessellate.kwinscript`.
- **Tessellate Tiling**, the panel applet, in category *Plasma 6
  Extensions* (Plasma's widgets: the category Add Widgets → Get New Widgets
  lists, `plasmoids.knsrc`): upload `build/tessellate-toggle.plasmoid`. Its
  description should say that it needs Tessellate, installed and enabled,
  and that the user adds it to a panel (right-click the panel → Add or
  Manage Widgets…). Never name COSMIC in the store's text.

On each release:

1. Upload the new file to each product.
2. Set the version field to `<version>`.
3. Add the changes to the changelog.

Users then get it from System Settings → Window Management → KWin Scripts → Get New, and the applet from a panel's Add or Manage Widgets… → Get New Widgets. Tessellate's store description should say that layout animations come from the Geometry Change effect (Desktop Effects → Get New).

### 6. AUR

```sh
git clone ssh://aur@aur.archlinux.org/kwin-tessellate.git aur-kwin-tessellate
cp build/PKGBUILD aur-kwin-tessellate/
cd aur-kwin-tessellate
```

Set the `# Maintainer:` line at the top of `PKGBUILD` to your name and
email, written in the AUR's style (`Name <user at example dot com>`). Then
check, build, and push:

```sh
makepkg --printsrcinfo > .SRCINFO
makepkg -f && namcap PKGBUILD *.pkg.tar.zst   # optional check; namcap's two known false warnings are in AGENTS.md
git add PKGBUILD .SRCINFO && git commit -m "Update to <version>" && git push
```

`build/PKGBUILD` gets a fresh `# Maintainer:` placeholder each time, so keep
your line when you copy it over on later releases. Users install with an AUR
helper (`yay -S kwin-tessellate`) or `makepkg -si`.

### 7. COPR (Fedora) *(source RPM in the devcontainer)*

```sh
rpmbuild -bs --define "_sourcedir $PWD/build" --define "_srcrpmdir $PWD/build" build/kwin-tessellate.spec
copr-cli build tessellate build/kwin-tessellate-<version>-1.src.rpm
```

`copr-cli` can run on the host if it isn't in the devcontainer; it only
needs the `.src.rpm`. Watch the build at the URL it prints. Users install
with:

```sh
sudo dnf copr enable <user>/tessellate
sudo dnf install kwin-tessellate
```

### 8. OBS (openSUSE)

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

The same spec serves Fedora and openSUSE. On openSUSE it requires `kwin6`
instead of `kwin`. Users install with:

```sh
sudo zypper addrepo https://download.opensuse.org/repositories/home:<user>/openSUSE_Tumbleweed/home:<user>.repo
sudo zypper install kwin-tessellate
```

### 9. After the release

- Install from at least one channel on a real desktop, and check that the
  journal says `Tessellate started` (`journalctl --user -b -g Tessellate`),
  and that "Tessellate Tiling" is in Add Widgets and its icon follows
  Meta+Y once it is in a panel.
  A copy installed with `kpackagetool6` in `~/.local/share` hides a distro
  package's, so remove it first (`kpackagetool6 --type=KWin/Script --remove
  tessellate`).
- Set `package.json`'s version on master to the next one, so development
  builds can't be mistaken for the release.

## If something goes wrong

- **A recipe needs fixing, but the release doesn't:** raise only the
  recipe's release number. That is `pkgrel` in the PKGBUILD, or `Release:`
  in the spec, plus a `%changelog` or `.changes` entry. Rebuild on that
  channel, and keep the same tarball.
- **The release itself is broken:** make a new version. Never replace a
  published tarball: every recipe checks its checksum.
- **Pulling a release:** mark it as a pre-release or delete it on GitHub,
  and hide the product version on the KDE Store. Distro users keep the
  version they have until a newer one is built.

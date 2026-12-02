# SPDX-FileCopyrightText: 2026 Tessellate contributors
# SPDX-License-Identifier: GPL-2.0-or-later
#
# RPM recipe for Tessellate, its animation effect and its panel applet,
# one package, for Fedora (COPR) and openSUSE (OBS) alike: only the KWin
# package's name and directory ownership differ. It installs them from the
# release tarball, which has them built (`make dist`), so the offline
# builders (mock, OBS) need no Node and no network. `make dist` writes this
# file as build/kwin-tessellate.spec with the version filled in (AGENTS.md,
# Distro packages); add a %%changelog entry for each release.

%global upstream_version 0.0.0

Name:           kwin-tessellate
Version:        0.0.0
Release:        1%{?dist}
Summary:        Auto-tiling for KDE Plasma, on KWin's own tile layout
License:        GPL-2.0-or-later
URL:            https://github.com/AndyEveritt/tessellate
Source0:        %{url}/releases/download/v%{upstream_version}/tessellate-%{upstream_version}.tar.gz
BuildArch:      noarch
BuildRequires:  python3
%if 0%{?suse_version}
Group:          System/GUI/KDE
Requires:       kwin6 >= 6.8
%else
Requires:       kwin >= 6.8
%endif
# The panel applet runs in Plasma's shell (with its D-Bus and task manager
# QML modules and Plasma5Support, which every Plasma session has), writes
# settings with kwriteconfig6 and opens the settings page with kcmshell6:
# by file, as the packages' names differ between the two.
Requires:       /usr/bin/plasmashell
Requires:       /usr/bin/kwriteconfig6
Requires:       /usr/bin/kcmshell6

%description
Tessellate is a KWin script that tiles windows automatically: each new
window splits the focused one, on KWin's own tile layout, with stacks
(tabbed windows), monocle mode, and keyboard and mouse moves. This
package also installs its animation effect, Tessellate Animations, which
Tessellate loads while it runs, and its panel applet, Tessellate Tiling.
Enable Tessellate in System Settings, Window Management, KWin Scripts.

%prep
%autosetup -n tessellate-%{upstream_version}

%build
# Nothing to build: the tarball has the script and its effect built.

%install
python3 tools/dist.py install --destdir %{buildroot} --datadir %{_datadir}

%files
%license LICENSES/GPL-2.0-or-later.txt
%doc README.md
%if 0%{?suse_version}
# Owned by kwin6 too, which isn't in OBS's build root.
%dir %{_datadir}/kwin
%dir %{_datadir}/kwin/scripts
%dir %{_datadir}/kwin/effects
%endif
%{_datadir}/kwin/scripts/tessellate/
%{_datadir}/kwin/effects/tessellate-anim/
%if 0%{?suse_version}
# Owned by Plasma's packages too, which aren't in OBS's build root.
%dir %{_datadir}/plasma
%dir %{_datadir}/plasma/plasmoids
%endif
%{_datadir}/plasma/plasmoids/org.tessellate.toggle/

%changelog
* Wed Dec 02 2026 Tessellate contributors - 0.0.0-1
- First package

# SPDX-FileCopyrightText: 2026 Tessellate contributors
# SPDX-License-Identifier: GPL-2.0-or-later
#
# RPM recipe for Tessellate and its panel applet, one package, for Fedora (COPR) and openSUSE (OBS) alike: only the KWin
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
Requires:       kwin6 >= 6.7
%else
Requires:       kwin >= 6.7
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
package also installs its panel applet, Tessellate Tiling.
Enable Tessellate in System Settings, Window Management, KWin Scripts.

%prep
%autosetup -n tessellate-%{upstream_version}

%build
# Nothing to build: the tarball has the script and the applet built.

%install
python3 tools/dist.py install --destdir %{buildroot} --datadir %{_datadir}

%files
%license LICENSES/GPL-2.0-or-later.txt
%doc README.md
%if 0%{?suse_version}
# Owned by kwin6 too, which isn't in OBS's build root.
%dir %{_datadir}/kwin
%dir %{_datadir}/kwin/scripts
%endif
%{_datadir}/kwin/scripts/tessellate/
%if 0%{?suse_version}
# Owned by Plasma's packages too, which aren't in OBS's build root.
%dir %{_datadir}/plasma
%dir %{_datadir}/plasma/plasmoids
%endif
%{_datadir}/plasma/plasmoids/org.tessellate.toggle/

%changelog
* Fri Dec 18 2026 AndyEveritt <38423143+AndyEveritt@users.noreply.github.com> - 1.1.1-1
- New: Meta+Ctrl+Shift with the keypad's arrow keys swaps the current desktop with the desktop next to it in the desktop grid. You stay on your desktop, which moves to its new place with its windows and layout. Past the edge of the grid it swaps with the desktop at the other end of the row or column. Desktops that have their default names keep them in order, so the pager still reads Desktop 1, 2, 3. Plasma's on-screen display names the desktop it swapped with. Rebind the keys in System Settings → Shortcuts, under "Tessellate: Swap Desktop".

* Fri Dec 18 2026 AndyEveritt <38423143+AndyEveritt@users.noreply.github.com> - 1.1.0-1
- New setting: dynamic desktops. Moving a window past the edge of the desktop grid with Meta+Ctrl+Shift+arrows adds a column or row of desktops on that side, and the window goes to the new desktop. A column or row at the edge of the grid is removed again once its desktops are empty. The other desktops keep their places. It is off by default.
- After a window goes to another desktop or screen with Plasma's own actions, or its monitor is unplugged and plugged back in, Tessellate's keys act on that window again instead of on the window that had focus there before.
- For builds from source: `tools/kwinscript.py load --upgrade` updates the installed script and panel applet and loads the build in one step.

* Thu Dec 10 2026 AndyEveritt <38423143+AndyEveritt@users.noreply.github.com> - 1.0.0-1
- Tessellate needs Plasma 6.7 or later on Wayland. On an older Plasma or on X11 it doesn't start, and says why on screen.
- New setting: hide the title bars of tiled windows. Floating windows keep theirs, and every window gets its title bar back when it leaves the layout or Tessellate stops.
- A window that comes back without the title bar Tessellate hid, such as one Plasma restores at login, gets it back.
- New setting: the pointer follows keyboard focus, to the focused window's centre, also after a desktop switch and when focus goes to another screen.
- New setting: a largest size for tiled windows, per direction, for wide screens. The layout is centred and grows with the number of windows up to the screen's size.
- Window sizes, smallest and largest, can be set in pixels or as a percentage of the screen.
- The focus frame's corners match the windows' own with a checkbox, or take a radius of your own.
- The focus frame no longer misses the window by a pixel at some sizes.
- Tessellate's own windows no longer show in Overview.
- Plasma's panel settings window floats instead of tiling.

* Fri Dec 04 2026 AndyEveritt <38423143+AndyEveritt@users.noreply.github.com> - 0.1.0-1
- Initial plan
- Initial project setup
- Report state after tile actions
- Reset the root tile before each test
- Never write to the session log after stop()
- Clean up when dbus-daemon fails to start
- Remove a snapshot of child tiles in resetRoot
- Fail fast on spawn errors in screenshot and close
- Decode all GVariant escapes and number forms
- Typecheck src/ as well as test/
- Add SPDX headers to every file
- Make install uses npm ci
- Persist claude in devcontainer
- Strip cap_sys_nice from kwin_wayland
- Give KWin a software render device via udmabuf
- Don't advertise a KDE session to Qt
- Expect Wayland dialogs to be transient, not dialog-type
- Add plan and architecture
- CI branch name
- Run engine alongside Phase 0, define the engine interface, run spikes headless
- Phase 0 scaffolding
- Emulated input through KWin's EIS plugin
- Merge branch 'feat/engine-tree', part 1: engine tree model, operations and rectangles
- Merge branch 'feat/engine-tree', part 2: engine invariant checker and property test
- Merge branch 'test/spike-s1-tile-api', part 1: parameterised probe commands
- Merge branch 'test/spike-s1-tile-api', part 2: spike S1 tile API tests and findings
- Cosmic-comp tiling rules as engine test cases
- Spike S2, KWin behaviour during drags
- Align the plan with cosmic-comp's rules
- Merge branch 'feat/engine-placement', part 1: engine command API, window registry and layout
- Merge branch 'feat/engine-placement', part 2: COSMIC placement and removal
- Merge branch 'test/spike-s5-shortcuts', part 1: KGlobalAccel harness and Plasma shortcut clients
- Merge branch 'test/spike-s5-shortcuts', part 2: spike S5, Plasma's shortcut map
- Merge branch 'test/spike-s4-tab-bar', part 1: probe overlays and wheel input
- Merge branch 'test/spike-s4-tab-bar', part 2: spike S4, the stack tab bar
- Drop HJKL focus keys, fix shortcut-map race
- Directional focus as COSMIC's tree walk
- Merge branch 'feat/engine-selection', part 1: selection
- Merge branch 'feat/engine-selection', part 2: flip, and focus from the selection
- Merge branch 'test/spike-s3-hiding', part 1: probe hiding reports and stack hooks
- Merge branch 'test/spike-s3-hiding', part 2: spike S3, hide stack members by minimising
- Toggle stacks and query tab cycling
- Park and unpark maximised, fullscreen and minimised windows
- Keyboard resize and read-back of KWin's tile sizes
- Monocle view and cycling
- Merge branch 'feat/engine-move', part 1: directional move within the tree
- Merge branch 'feat/engine-move', part 2: move to another screen or desktop
- Record the stack minimise decision
- Merge branch 'feat/engine-drop-zones', part 1: COSMIC drop-zone rules
- Merge branch 'feat/engine-drop-zones', part 2: drop command
- Merge branch 'feat/engine-drop-zones', part 3: dropTarget query and property test
- Add python extension
- Merge branch 'test/hw-check', part 1: probe arguments through a QSettings INI file
- Merge branch 'test/hw-check', part 2: Python probe driver and typed-Python tooling
- Merge branch 'test/hw-check', part 3: guided hardware check with S3's steps
- Merge branch 'test/hw-check', part 4: S4's steps and a headless run of the whole check
- Focus history on float toggle, parked windows moving workspace, stack tabs from the active one
- Throwing predicates, cancelled waits, hw-check errors and terminal consent
- Devcontainer scripts in typed Python, one qml lookup
- Merge branch 'test/spike-s7-hiding-switchers', part 1: hw-check survives a removed desktop
- Merge branch 'test/spike-s7-hiding-switchers', part 2: effect fixture and switcher detection
- Merge branch 'test/spike-s7-hiding-switchers', part 3: oversize members, unloading, tab-bar desktop and accessibility
- Merge branch 'test/spike-s7-hiding-switchers', part 4: minimise kept; hw-check for the tab bar
- Gates 0 and 1 signed off
- Correct the Orca result
- Spike S8, the driver mirrors same-direction nesting
- Harness waits since a mark; hw-check bar follows its window
- Merge branch 'test/driver-fake-tiles', part 1: tile-API conformance scenarios against KWin
- Merge branch 'test/driver-fake-tiles', part 2: fake KWin tile tree
- Merge branch 'test/driver-fake-tiles', part 3: conformance for windows, signals, removal and nesting
- Merge branch 'test/driver-fake-tiles', part 4: notes, lint boundary for test helpers, KWin notice
- Merge branch 'build/script-package', part 1: installable KWin script and make dev
- Merge branch 'build/script-package', part 2: load and unload on a desktop without logging out
- Merge branch 'feat/driver-reconcile', part 1: shared arbitraries and the shape of a layout's tiles
- Merge branch 'feat/driver-reconcile', part 2: reconcile a root tile's tree with a layout
- Merge branch 'feat/driver-reconcile', part 3: Driver, fuzz, docs and the use-before-define lint
- Merge branch 'feat/focus-frame', part 1: focus frame component and PNG checks
- Merge branch 'feat/focus-frame', part 2: focus-frame tests in KWin and its hw-check step
- Tessellate tiles windows in KWin
- 8 px gaps, restored on unload
- Tessellate's keyboard actions with Plasma fallbacks
- Move and focus rules from dogfooding (D8-D12)
- Multi-screen moves act where windows are going; harness for real layouts
- Phase 2 manual-testing checklist and the open-questions file
- Drag tiled windows to rearrange them; arrivals last until a window has caught up
- COSMIC-style edge resizing and minimum window sizes
- Phase 3 manual-testing checklist
- Stacks and monocle show one window and minimise the rest
- The stack tab bar
- Slow-client fixes and tests that hold under load
- Drag tabs out of a stack; focus frame stacking; i18n
- Phase 4 manual-testing checklist; questions Q3 and Q4
- OSD messages and swap with a neighbour (D14)
- Tessellate-anim, the layout animation effect
- Highlight modes, border width, theme compliance
- Phase 5 manual-testing checklist; question Q6 on the drop preview
- A regroup at the edge of the layout shares the space 0.5/0.5 (D8)
- The script's settings page, applied live
- Flash where a keyboard move put a window
- Left and Up always shrink a floating window, Right and Down always grow it (D12)
- The desktop or a panel is no active window for the keys
- The opt-in tiling keys, and Meta+F to float
- Floating windows above tiled ones, and Meta+arrows between them (D15)
- The frames' colour and corners, and the focus frame never travelling between windows
- Make dist, AUR, COPR and OBS recipes, and the publishing steps
- Layouts, tiling and monocle remembered across logins, in one shared state file
- The move indicator's test within its flash under load, and the package lock taken over from a holder that is gone
- The opposite arrow goes back where it came from (D16, D17)
- The focus frame round the active floating window where tiling is on
- Add github extensions
- Install linux-modules-extra for udmabuf when the runner's kernel lacks it
- Remove udmabuf from CI
- Every window untiled when tiling stops, and snapped windows snapped again
- The keyboard-focus row the key preset cites is 137, not 152
- The tessellate-toggle panel applet
- The Phase 6 checklist
- Tessellate kept loaded through KWin's reconfigure, and started despite KWin's script numbering
- README, CONTRIBUTING, known issues, and the docs brought in line with the code
- Markdown is never hard-wrapped
- The user's custom-tile layout survives a logout or crash while Tessellate tiles
- Add gh cli
- Configures counted per operation, one per affected window, and a linear tick
- A branch's merge commit carries a full pull-request description
- The environment matrix scripted, and the bugs it found
- A stack's hidden tabs stay in their stack when it is resized
- The docs' images and GIFs, generated by `make media`
- Q2 answered (PhaseN tags), moved to PLAN.md's decisions log
- Geometry Change instead of Tessellate's own animation effect
- Markdown unwrapped and checked by lint; the README as the whole user guide
- A late ack no longer undoes KWin's Window to Next Screen; the accessibility helpers cope with load
- A reliable integration suite: fewer files at once, and four load-sensitive tests fixed
- The Phase 7 checklist, with the app matrix
- Invisible windows are left alone
- Windows fill their tiles again after unlocking
- Meta+O rotates the group, Meta+Shift+O back
- Clips of moves between screens and between desktops
- Brisker clips, and a resize clip that shows the resize
- Clips of n-ary layouts and rotation, and a selection that grows and shrinks
- Clips may be up to about 4 MB, the overview 6 MB
- Stacks moved into and out of, and floating windows moved and resized
- The release tarball leaves docs/images/ out
- Layouts ends with a swap, rotate turns the layout back
- An overview of the core features, the README's first image
- Ways of working, from the agent's memory into AGENTS.md and CONTRIBUTING.md
- Spike S10, KWin during tile writes in a drag
- A highlight resized twice quickly is drawn at its new size
- The engine's half of live reflow during a drag
- Tessellate takes Escape while any drag lasts, so it always cancels
- Spike S11, resizing a window KWin moves
- The other windows make room while a window is dragged, and it takes the shape of where it lands
- A tab dragged out of its bar no longer leaves a trail of copies
- A window no longer jumps between two screens every frame after a resume
- The opposite Meta+arrow goes back only within one screen
- A window in its tile stays on its screen after a resume
- The focus frame goes round the monocle window too
- Recommend turning off Plasma's minimise animation
- Show where to turn the minimise animation off
- Listed apps float by default, and Meta+F tiles one
- Install gh with pacman, not the apt-only feature
- TESSELLATE_VERSION stamps a build's version, and nightly-version makes one
- A signed v* tag verifies, tests, builds and creates the GitHub release
- Reword core features
- A release publishes to the AUR, COPR and OBS
- Only vX.Y.Z and its -alpha.N, -beta.N and -rc.N tags release
- Nightly builds to a rolling GitHub pre-release, COPR and the AUR
- Add a logo
- Add the logo as a 512 px PNG
- Generalise a release command
- A stack's body ends exactly at its column's edge, so applying a layout again writes nothing
- Release.py signers, prepare and next cut a release in a few prompts
- Prepare takes major, minor, patch or a version; releases are vX.Y.Z or vX.Y.Z-rc.N

* Wed Dec 02 2026 Tessellate contributors - 0.0.0-1
- First package

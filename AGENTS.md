<!--
SPDX-FileCopyrightText: 2026 Tessellate contributors
SPDX-License-Identifier: GPL-2.0-or-later
-->

# Working on Tessellate (for AI agents and humans)

Tessellate is a COSMIC-style tiling KWin script for Plasma 6.8+. The design
lives in the implementation plan (`PLAN.md`), the engine's behaviour spec
in `docs/cosmic-tiling-rules.md`; this file covers how to build and test.
Users start at `README.md`, human contributors at `CONTRIBUTING.md`. Open
issues are in `docs/known-issues.md`, questions waiting for the maintainer
in `docs/questions.md` (add one there, with the answer you assume, and carry
on), each phase's checks on real hardware in `docs/manual-testing/`, and
the release checklist in `docs/publishing.md`.

## Environment

Work inside the devcontainer (`.devcontainer/`). It has KWin, Qt 6, Node and
everything the tests need. Outside it, integration tests are skipped; inside
it (`TESSELLATE_REQUIRE_KWIN=1`) a missing KWin is a failure.

The host needs the `udmabuf` kernel module loaded (`sudo modprobe udmabuf`;
to load it at boot, add `udmabuf` to `/etc/modules-load.d/udmabuf.conf`).
Without it KWin finds no render device and quits at startup.

## Commands

| Command | What | Time |
| --- | --- | --- |
| `make install` | `npm ci`: the Node packages `package-lock.json` pins (`npm install` yourself to change them) | seconds |
| `make typecheck` | `tsc` for the Node side and, against the ES2016 library KWin supports, for `src/` | seconds |
| `make lint` | ESLint, including the layer-boundary rules, `reuse lint` (SPDX headers), and mypy, `ruff check` and `ruff format --check` for Python | seconds |
| `make build` | Bundles `src/main.ts` into `build/main.mjs`, the effect `src/effect/main.ts` into `build/effect.js` and the panel applet's `src/applet/main.ts` into `build/applet.mjs`, with esbuild | seconds |
| `make package` | Builds the installable script, `build/tessellate.kwinscript`, its effect, `build/tessellate-anim.kwinscript`, and its panel applet, `build/tessellate-toggle.plasmoid` (below) | seconds |
| `make dist` | The release tarball distro packages build from, `build/tessellate-<version>.tar.gz`, and their recipes (below) | seconds |
| `make test` | Unit tests (`test/unit`, `src/**/*.test.ts`); no KWin | seconds |
| `make itest` | Integration tests (`test/integration`); each file gets its own headless KWin, files in parallel | a few min |
| `make ci` | `typecheck`, `lint`, `package`, `test` and `itest`; what CI runs (`.github/workflows/ci.yml`, in the devcontainer's image) | |
| `make session` | Manual headless KWin with 2 outputs and the probe, for spikes (`ARGS='--animations 1'`: with KWin's effects) | until Ctrl+C |
| `make dev` | Builds and (re)loads Tessellate and its effect into the running `make session` | seconds |
| `make shortcuts-doc` | Regenerates `docs/plasma-shortcuts.md`, Plasma's default shortcuts, from a headless Plasma session (spike S5) | ~1 min |
| `make media` | Films the README's screenshots and GIFs, `docs/images/`, in headless KWin sessions (below); `ONLY=stacks` for one | ~4 min |
| `make hw-check` | Guided checks on a real Plasma desktop, outside the container (below) | ~20 min |
| `make clean` | Removes `build/`, `test-artifacts/` and `node_modules/` | seconds |

Run `make test` and `make lint` after every change and `make itest` before
opening a PR.

## The package

`package/` holds the script's package: `metadata.json` (id `tessellate`;
`make package` adds `KPlugin.Version` from `package.json`) and
`contents/ui/main.qml`, which imports the bundle as an ECMAScript module and
starts the controller (`KWIN-NOTES.md` 71). `make package`
(`tools/kwinscript.py`) adds the bundle as `contents/code/main.mjs` and the
licence, in `build/tessellate/` and zipped as `build/tessellate.kwinscript`.

To try a change, run `make session` in one terminal and `make dev` in
another after each edit: it reloads the script from a fresh copy (KWin would
otherwise keep running the first one it loaded, `KWIN-NOTES.md` 56) and
waits until the controller has logged that it started. Its output is in
`test-artifacts/manual/kwin.log`.

### The animation effect

`tessellate-anim` is a KWin JavaScript effect that animates windows from
their old frame to the new one when a layout changes (`PLAN.md`, Visual
integration). Its code is TypeScript in `src/effect/` (the logic in
`anim.ts`, unit-tested; the KWin glue in `main.ts`), bundled by `make build`
as a plain script (an IIFE: KWin evaluates effects as scripts, not modules)
and checked by the same `make typecheck` and `make lint` as the script.
`package-anim/` holds its package (id `tessellate-anim`), to which
`make package` adds the bundle as `contents/code/main.js`.

Tessellate asks KWin to load it when it starts (`contents/ui/AnimEffect.qml`,
over D-Bus) and unloads it when it stops, if it was the one that loaded it;
without the effect installed, or where KWin runs no effects, nothing
animates and nothing else changes. `kwinrc [Script-tessellate]
animations=false` stops Tessellate from loading it. KWin runs JavaScript
effects only where it animates: in a headless session, start it with
`ARGS='--animations 1'` (`make session`) or `animations: 1` (tests), which
force them on (`KWIN-NOTES.md` 61). `kwinrc [Effect-tessellate-anim]
Debug=true` makes it log every decision as `TESSELLATE_ANIM <json>`.

`make dev`, `load` and `unload` (below) load and unload the build's effect
with Tessellate: as `tessellate-anim-dev`, copied to
`$XDG_DATA_HOME/kwin/effects/` (KWin finds effects by id on its data paths
only, and an installed `tessellate-anim` must not be overwritten), with the
installed one unloaded meanwhile. In a KWin started less than 20 s ago this
waits until KWin's package list is read again (`KWIN-NOTES.md` 61, 127).

### The panel applet

`tessellate-toggle` is a Plasma applet (id `org.tessellate.toggle`, "Tessellate
Tiling"; `PLAN.md`, Panel applet), in QML with its logic in TypeScript: the
package is `applet/`, to which `make package` adds `src/applet/`'s bundle
(`build/applet.mjs`, checked by the same `make typecheck`, `make lint` and
`make test`) as `contents/code/applet.mjs`, in `build/tessellate-toggle/` and
zipped as `build/tessellate-toggle.plasmoid`. Its icon shows whether tiling
is on for the current desktop on its panel's screen (outlined tiles while
Tessellate isn't running or its state can't be read); a click toggles it as
Meta+Y does, on the active window's desktop and screen (with one screen,
the panel's; `docs/questions.md` Q12). Its popup opens from its context
menu (Tiling Options…), or with a key set under its context menu's
Configure Tessellate Tiling… → Keyboard Shortcuts, and shows inline on the
desktop: tile this desktop, the gap, highlight and animations settings,
Configure… (Tessellate's settings page), the tiling keys' Apply and Restore,
and Tessellate's shortcuts with the keys they have now.

It has no IPC of Tessellate's own. It reads the saved state (below) and
kwinrc's `[Script-tessellate]` with QtCore's `Settings`, once a second,
never writing either; asks KWin whether Tessellate runs
(`Scripting.isScriptLoaded`); triggers Tessellate's shortcut actions with
KGlobalAccel's `invokeShortcut` and reads their keys with
`allShortcutInfos`, over Plasma's `org.kde.plasma.workspace.dbus` QML module
(`KWIN-NOTES.md` 155); writes a setting with `kwriteconfig6`, through
Plasma5Support's executable engine, and opens the settings page with
`kcmshell6` (156). Where it is comes from `Screen.name` and the task
manager module's current desktop and activity (157).

To try a build without installing it, on the host after `make package`:
`python3 tools/kwinscript.py applet` shows it in a window of its own
(`plasmawindowed`, its popup), from a fresh copy, until the window is
closed. In a panel it must be added by hand, so `load` doesn't load it:
install it (below), then right-click the panel → Add or Manage Widgets…
and drag "Tessellate Tiling" onto it. Plasma's shell keeps running the
version it loaded first, so after `--upgrade` restart it:
`systemctl --user restart plasma-plasmashell`.

### Trying it on your desktop

To try a build on your own Plasma session, with no logout: run
`make package` in the devcontainer, then in a terminal on the host (Python
3.14 only, no Node), in the repository:

```sh
python3 tools/kwinscript.py load     # load build/tessellate/ and its effect, replacing any running Tessellate
python3 tools/kwinscript.py unload   # stop them; nothing of them stays loaded
```

`load` refuses a package older than the sources. It loads a fresh copy from
`$XDG_RUNTIME_DIR/tessellate-dev-*` each time, under the id `tessellate`
(so an installed copy's settings apply, `KWIN-NOTES.md` 72), and checks in
the journal that it started and wasn't stopped since; run it again after
each `make package`. KWin stops a script under that id whenever it
reconfigures (any Apply in its settings) while an installed copy is
disabled (`KWIN-NOTES.md` 158), so `load` enables a disabled installed copy
(`[Plugins] tessellateEnabled`) while its copy runs, and `unload` puts the
setting back: log out without `unload` and the installed copy starts at
login. Once loaded, every desktop and screen tiles; `unload` puts back the
custom-tile layout each one had and leaves every window untiled on screen,
on every desktop and activity: shown, and snapped or maximised if it was
before. `make dev` uses the same code against `make session`.

### Installing it

For daily use, install it from a `make package` build, with its animation
effect if you want layout changes animated:

```sh
kpackagetool6 --type=KWin/Script --install build/tessellate.kwinscript        # first time
kpackagetool6 --type=KWin/Effect --install build/tessellate-anim.kwinscript   # first time
kpackagetool6 --type=KWin/Script --upgrade build/tessellate.kwinscript        # later builds
kpackagetool6 --type=KWin/Effect --upgrade build/tessellate-anim.kwinscript   # later builds
```

and its panel applet, if you want it (then add it to a panel, above):

```sh
kpackagetool6 --type=Plasma/Applet --install build/tessellate-toggle.plasmoid   # first time
kpackagetool6 --type=Plasma/Applet --upgrade build/tessellate-toggle.plasmoid   # later builds
```

Then enable Tessellate under System Settings → Window Management → KWin
Scripts, or:

```sh
kwriteconfig6 --file kwinrc --group Plugins --key tessellateEnabled true
qdbus6 org.kde.KWin /Scripting org.kde.kwin.Scripting.start
```

The effect needs no enabling: Tessellate loads it while it runs. (Enabled
under System Settings → Window Management → Desktop Effects, "Tessellate
Animations", KWin loads it at login whether Tessellate runs or not.) An
upgraded effect takes effect the next time it is loaded: disable and enable
Tessellate, or log out and in.

An upgraded installed copy takes effect only after you log out and in:
KWin keeps running the version it loaded first from that path
(`KWIN-NOTES.md` 56). `load` and `unload` don't have this problem. The
script logs `Tessellate started` to KWin's output, which a Plasma session
sends to the journal (`journalctl --user -b -g Tessellate`). To remove it,
run "Tessellate: Restore Plasma Shortcuts" first if the tiling keys are
applied (the action goes with the script), disable it the same way
(`false`, then `start` again) and run `kpackagetool6 --type=KWin/Script
--remove tessellate` (and `kpackagetool6 --type=KWin/Effect --remove
tessellate-anim`, `kpackagetool6 --type=Plasma/Applet --remove
org.tessellate.toggle`). `README.md`, Uninstalling, says the same for
users.

### Distro packages

The AUR, COPR (Fedora) and OBS (openSUSE) build Tessellate from a release
tarball, without Node (`PLAN.md`, Distro packages, says why). `make dist`
(`tools/dist.py tarball`) makes it from a commit, refusing uncommitted
changes to tracked files (`--allow-dirty` takes them):
`build/tessellate-<version>.tar.gz` holds the tracked files (dot-files
aside) and `build/tessellate/`, `build/tessellate-anim/` and
`build/tessellate-toggle/`, built. Each
entry has the commit's time (or `SOURCE_DATE_EPOCH`) and owner root, in
sorted order, so the same commit gives the same bytes. Next to it go the
recipes from `packaging/`, with package.json's version and the tarball's
checksum filled in: `build/PKGBUILD` and `build/kwin-tessellate.spec`
(Fedora and openSUSE alike). Both make one package, `kwin-tessellate`,
with the script, its effect and its panel applet, which `tools/dist.py
install --destdir D` (all the recipes run) puts at
`D/usr/share/kwin/scripts/tessellate`,
`D/usr/share/kwin/effects/tessellate-anim` (`KWIN-NOTES.md` 147) and
`D/usr/share/plasma/plasmoids/org.tessellate.toggle`, where Plasma finds
system-wide applets; it runs on Python 3.11 or later. The recipes also
ship `README.md` as documentation (`%doc`; on Arch in
`/usr/share/doc/kwin-tessellate/`). One package: the
applet is released with the script and does nothing without it, and what
it needs (Plasma's shell, `kwriteconfig6`, `kcmshell6`) every Plasma
session has; a user who doesn't want it doesn't add it to a panel. A copy
installed with kpackagetool6 in `~/.local/share` hides the distro's:
remove it (`kpackagetool6 --remove`, above). `test/integration/dist.itest.ts`
checks the tarball, that what it installs runs in KWin, and that Plasma's
package loader finds the applet.

To check the recipes in the devcontainer (an Arch image) after `make dist`
(the packages they build land in a scratch folder; `sudo pacman -S
rpm-tools namcap` first):

```sh
cd "$(mktemp -d)" && cp ~-/build/{PKGBUILD,tessellate-*.tar.gz} . && makepkg -f && namcap PKGBUILD *.pkg.tar.zst
rpmbuild -bb --define "_topdir $PWD" --define "_sourcedir $PWD" ~-/build/kwin-tessellate.spec   # add --define 'suse_version 1699' for openSUSE's
```

namcap's warnings that `org.kde.kwin` isn't installed and that `kwin` and
`kconfig` may not be needed are wrong: KWin provides that module itself, to
its scripts, and the applet runs `kwriteconfig6`, from `kconfig`.
rpmlint isn't packaged for Arch (`pip install rpmlint` in a venv made with
`--system-site-packages`, for rpm's bindings); expected from it: no
signature or packager (COPR and OBS add them), no group (Fedora has none),
the FSF's old address in the GPL's text (SPDX's copy), and the licence file
in each package's `LICENSES/` as well as in `%license`.

To publish a release (the KDE Store, a GitHub release, the AUR, COPR and
OBS), follow `docs/publishing.md`.

### Settings

Tessellate's settings page is System Settings → Window Management → KWin
Scripts → Tessellate → Configure (an installed copy only: the page is the
installed package's). It is KWin's generic page for scripts, which loads
`package/contents/config/main.xml` (each setting's type, default and range)
and `package/contents/ui/config.ui` (the form; its `kcfg_<key>` widgets are
tied to the settings, `KWIN-NOTES.md` 131), and keeps them in kwinrc's
`[Script-tessellate]` group:

| Key | Values | Default |
| --- | --- | --- |
| `gap` | logical px between windows and at the screen's edges, 0 to 64; at least `borderWidth` + 2 | 8 |
| `highlight` | `Border` (the focus frame), `DimInactive` (KWin's Dim Inactive effect), `Both`, `Off`; the selection highlight and the move indicator (the flash around where a keyboard move put a window) show in every mode | `Border` |
| `borderWidth` | the focus frame's width, 1 to 16 logical px (the selection's band is twice it) | 3 |
| `useAccentColor` | the focus frame and the selection highlight are in the colour scheme's accent colour (following it), else in `borderColor` | `true` |
| `borderColor` | their colour otherwise, `#rrggbb` (a String, not a KConfigXT Color: KConfig writes a Color as `r,g,b`, and its page widget would be KDE's KColorButton) | `#3daee9` |
| `borderRadius` | their corner radius, 0 to 32 logical px, or -1, "Match the windows": as round as the windows' own corners as Breeze draws them, square for another decoration and for windows that draw their own title bar (`src/controller/corners.ts`, `KWIN-NOTES.md` 145, 146) | -1 |
| `animations` | load the tessellate-anim effect (below) | `true` |
| `joinActiveStack` | new windows join the active stack (`PLAN.md` D4) | `true` |
| `moveCrossesScreens` | Meta+Shift+arrow at the edge of the layout moves on to the next screen (D8) | `false` |
| `floatingClasses` | window classes (Wayland app ids) or resource names that always float, one per line or comma-separated, any case | empty |
| `keyboardResizeStep` | logical px per Meta+Alt+Shift+arrow, and per nudge of a floating window, 8 to 400 | 48 |
| `minimumWindowWidth`, `minimumWindowHeight` | the smallest a tiled window is resized to, 100 to 2000 logical px | 360, 240 |
| `debug` | log every engine command as `Tessellate debug: <json>`, and each tick's time as `Tessellate debug: tick <ms> ms` | `false` |

Apply tells KWin nothing (`KWIN-NOTES.md` 132), so Tessellate reads the
group itself (`package/contents/ui/Config.qml`, QtCore `Settings`) when it
starts and again whenever the file changes (it looks once a second), checks
each value (`src/controller/settings.ts`, which must agree with main.xml:
a unit test compares them) and applies every change at once, with no
restart: `Controller.configure`. `kwriteconfig6 --file kwinrc --group
Script-tessellate --key gap 12` (or `--delete`) does the same from a
terminal. To add a setting: an entry in main.xml, a `kcfg_` widget in
config.ui, `SETTINGS` and `readSettings` in settings.ts, and what
`configure` does with a change.

`test/integration/settings.itest.ts` opens the page with KWin's own module
in a `KCMultiDialog`, as System Settings does, with no screen
(`test/fixtures/kcm-check`, compiled on first use by
`test/harness/kcm.ts`): it checks the page loads with every setting, and
presses Apply on changes while Tessellate runs.

`DimInactive` and `Both` load KWin's own Dim Inactive effect over D-Bus
while Tessellate runs, if it isn't loaded already. It is global: it dims
inactive windows on every desktop, tiled or not, and its strength is set in
System Settings → Desktop Effects → Dim Inactive (its checkbox stays off,
as Tessellate's loading isn't saved). Tessellate unloads it when it stops,
or the setting changes, only if Tessellate loaded it and you haven't turned
it on there meanwhile (`KWIN-NOTES.md` 128, 129).

### The key preset (tiling keys)

Focus, move and move to desktop have no keys of their own: their COSMIC
keys (Meta+arrows, Meta+Shift+arrows, Meta+Ctrl+Shift+arrows) are
Plasma's. (Float has Meta+F, which Plasma leaves free.) The opt-in preset
(`PLAN.md`, Keyboard shortcuts), which users see as "tiling keys", gives
them to Tessellate. Nothing changes until the user presses Apply in its
consent dialog (`package/contents/ui/KeyPresetDialog.qml`, "Tessellate:
Tiling Keys"), which lists each key, what it does now and what it will do.
Tessellate opens it once, when it first starts (Not Now asks again at the
next start; Apply or Don't Ask Again never), and whenever its shortcut
action "Tessellate: Apply Tiling Keys…" is triggered. "Tessellate: Restore
Plasma Shortcuts" puts back what it changed, at once. Both actions have no
key: KRunner runs them by name (type "Restore Plasma", `KWIN-NOTES.md`
138), System Settings → Shortcuts can bind them, and the panel applet
triggers them with `invokeShortcut`. The settings page can't (it is a form
of settings only, 131). Both say how it went on Plasma's OSD. The dialog is
used with the pointer: a script's window never has keyboard focus (137).
User-facing text never names COSMIC.

Applying takes each preset key from exactly the actions that have it (each
keeps its other keys) and gives it to Tessellate's action, through
KGlobalAccel's D-Bus interface as System Settings saves a shortcut
(`KWIN-NOTES.md` 135; `src/controller/keypreset.ts` plans it,
`keypreset-dbus.ts` does it). First it writes a record of every action it
will change, with its keys before and after, to Tessellate's own state
file, `~/.config/tessellaterc` group `[KeyPreset]` key `record` (JSON,
written atomically by QtCore's `Settings`, `StateFile.qml`, 136), and checks
it is saved (while a lock file a crash left there can't be taken over yet,
the write is refused and nothing changes, 148); it marks it complete at the
end. Restore gives the keys back from the record, keeping changes the user
made since, then removes it, so an interrupted apply is restored exactly.
`answered=true` there records that the dialog was answered (a script can't
write its kwinrc group, and QSettings mustn't write KConfig's files, so this
isn't a setting). To see the dialog again, delete that key. The preset is
never applied while a record exists that Tessellate can't read.

### Saved state

What Tessellate remembers across logouts and restarts (`PLAN.md`, Saved
state) is in `$XDG_STATE_HOME/tessellate/state.ini` (usually
`~/.local/state/tessellate/state.ini`): per desktop and screen (and
activity), tiling off (Meta+Y), monocle on (Meta+M), and the tree's shape
(weights, stacks) with each window as its app id. It is written by
`package/contents/ui/StateFile.qml` (as the key preset's file is) within a
second of one of them changing, and when Tessellate stops. A tree comes
back when the same apps' windows are back on its desktop and screen, in any
order; with any other mix, windows are placed as usual. To forget it all,
stop Tessellate, delete `~/.local/state/tessellate/`, and start it again (a
running Tessellate writes the file again on its next change). A damaged or
unknown file is logged (`Tessellate: saved state: …`) and read as nothing
saved. What is saved and restored when is `src/controller/memory.ts`.

The same file keeps, under the key `layouts`, the custom-tile layout (KWin's Meta+T editor's) each desktop and screen had before Tessellate took it over, with the last trees Tessellate built there (`src/driver/held.ts`). KWin saves Tessellate's tiles to kwinrc as it saves the user's (`KWIN-NOTES.md` 160), so after a logout, a KWin restart or a crash while Tessellate tiles, KWin starts with Tessellate's tiles; when Tessellate stops tiling there (Meta+Y, `unload`, disabled), or as it starts with tiling off there, it puts back the user's layout from this file. A layout the user makes while Tessellate isn't running is kept instead, unless it has the very tiles and padding of one of those trees. The key is Tessellate's own: readers shouldn't rely on it. If Tessellate never runs again after a logout or crash while it tiled, KWin keeps Tessellate's tiles (`docs/questions.md` Q17): before you stop using it, `unload` it (or disable it) and wait a few seconds, until KWin has saved your layouts, before logging out.

The format (`src/controller/saved.ts`; change `STATE_VERSION` with it),
for readers such as the panel applet. The file is QSettings' INI format:
read it with QtCore's `Settings`, `location:
StandardPaths.writableLocation(StandardPaths.GenericStateLocation) +
"/tessellate/state.ini"`, no `category` (group `[General]`), key `state`,
whose value is a string holding one JSON document:

```
{ "version": 1,
  "workspaces": [
    { "activity": "<activity id>", "output": "<output name>", "desktop": "<virtual desktop id>",
      "tiling": false,     // only when tiling is off there
      "monocle": true,     // only when monocle is on there
      "layout": <node> }   // only when the tree has a group or a stack
  ] }
<node> = { "axis": "row" | "column", "weights": [<number>, ...], "children": [<node>, ...] }   // weights sum to 1
       | { "app": "<app id>" }                                                          // a window
       | { "stack": ["<app id>", ...], "active": <index of the tab shown> }
```

A workspace with no entry has the defaults (tiling on, monocle off). The
activity is KWin's `workspace.currentActivity` id (`""` in a session without
kactivitymanagerd), the output the connector name (`Output.name`, as QML's
`Screen.name`), the desktop KWin's virtual desktop id (`KWIN-NOTES.md`
151); an app id is the window's `resourceClass` (133). A reader must
expect anything: a missing file or key, a value that isn't a string or
isn't JSON, another `version` (read as nothing), and must never write the
file: a write takes its lock, which blocks KWin while held (148). To follow
changes, call `sync()` about once a second and read again: it rereads the
file only when it changed (150).

## How integration tests work

- `KWinSession.start({ outputs, width, height, scale, xwayland })` starts a
  private D-Bus bus and `kwin_wayland --virtual` with fresh config folders.
  No GPU, root or DRM needed. `layout: [{ x, y, width, height, scale }, ...]`
  gives each output its own position, logical size and scale instead, as a
  real multi-monitor desk has them (for a manual session:
  `npm run session -- --probe --layout "x,y,WxH@scale ..."`).
  `animations: factor` sets the animation speed and makes KWin run its
  effects (off by default, so geometry settles at once); `kwinrc: [lines]`
  adds to the session's kwinrc, e.g. an effect's settings.
  `extraArgs: ["-reverse"]` lays KWin's own QML out right to left, as an
  RTL language does, and `kdeglobals` adds groups to the session's
  kdeglobals, such as a colour scheme's (`test/fixtures/high-contrast.colors`;
  read them in the session through a `QtObject`'s `Kirigami.Theme`, as
  `theme.itest.ts` does). The session's kwinrc starts with the
  `[Xwayland] Scale` KWin writes, so KWin doesn't reconfigure itself as it
  starts, which would unload a Tessellate loaded meanwhile from a disabled
  package on `XDG_DATA_DIRS` (`KWIN-NOTES.md` 158); `firstStart: true`
  leaves it out.
- `Probe.load(session)` loads `test/fixtures/probe-script`, which reports
  KWin's state (outputs, desktops, windows, tile trees) as JSON lines on
  stderr. **Assert on what the probe reports, never on what our code thinks.**
- `openTestWindow(session, { title, ... }, probe)` opens a real Wayland window
  (Qt `qml` runtime + `test/fixtures/test-window.qml`). Captions must be unique.
  `csd: true` makes it draw its own decorations, as GTK and Chromium apps do.
  To act like a slow app, stop its process (`SIGSTOP`) while keys are
  pressed: KWin keeps it where it was until it redraws. `app: "a.test"`
  gives it an app id (KWin's `resourceClass`) of its own, `test.a.qml`,
  as windows of different apps have.
- `session.restart()` stops KWin and starts it again on the same bus and
  folders, as a logout and login leave them (`{ crash: true }`: killed,
  as a crash). Clients go with it; load the probe and scripts again
  (`persistence.itest.ts`).
- `session.invokeShortcut(name)` triggers any global shortcut over D-Bus,
  exactly as a key press would. This is how tests drive Tessellate's actions.
- `probe.waitFor(predicate)` waits for a matching state; on timeout the error
  shows the last state. Never use fixed sleeps. To catch something brief,
  such as the move indicator's flash, take `probe.mark()` before the action
  and pass it as `since`: every state from then on is checked.
- `screenshot(session, name)` saves a PNG under `test-artifacts/<session>/`.
  Attach screenshots of any visual change to the PR.
- `inputFor(session)` gives the session's emulated input client: `move`,
  `button`, `click`, `scroll`, `key`, `keyPress(key, modifiers)` and `drag`
  (`pointerDrag(session, from, to, { modifiers, steps })` is a shortcut).
  Coordinates are global logical compositor coordinates, as the probe reports
  them. Each call resolves once KWin has processed the input; then
  `probe.waitFor` the result. It goes through KWin's EIS plugin via a small C
  helper (`test/fixtures/ei-client`), compiled on first use into
  `test-artifacts/.build/`.
- `session.bus.monitor(dest, path)` collects the signals of one D-Bus object
  (`gdbus monitor`) and waits for them. `osd.itest.ts` starts plasmashell
  in the session (`spawnClient`, after `startActivityManager`) and checks
  Tessellate's OSD messages through the `osdText` signals its OSD service
  emits.
- `startPlasmaShell(session, args)` (`harness/plasma.ts`) starts
  plasmashell with its default panel (`["-reverse"]`: right to left), and
  `addToPanel(session, id, key)` adds an applet installed in the session
  (`installApplet`), with a key that opens its popup, through
  plasmashell's `evaluateScript` (`KWIN-NOTES.md` 157). With `A11Y_ENV`,
  `a11yApp(bus, "plasmashell")` and `findA11y(bus, node, match)` find a
  control as a screen reader does, a level at a time: walk only the window
  that holds it, as a whole application takes seconds (`applet.itest.ts`,
  `applet-look.itest.ts`). An applet's context menu isn't on the bus: use
  the keyboard in it.
- Sessions start with `[KeyPreset] answered=true` in their tessellaterc,
  so no test sees the key preset's first-start dialog; `keyPresetDialog:
  true` leaves it out. `tessellateState(probe, group, key)` and
  `setTessellateState` read and write that file as Tessellate does.
- With `extraEnv: A11Y_ENV` KWin is on the accessibility bus:
  `waitForKWinWindow(a11yBus(session), title)` gives a script's internal
  window as a screen reader sees it, and `centreOf` a control's centre on
  screen, to click it with `inputFor` (`key-preset-dialog.itest.ts`).
- `lockscreen: true, logind: true` runs KWin's screen locker with a stand-in logind on the session's bus, which KWin takes as its system bus: `Logind.start(session)` then locks and unlocks the session (`lock()`, `unlock()`, as `loginctl` does) and suspends and resumes it (`sleep()`, `wake()`, logind's PrepareForSleep). Unlocking any other way would need a password PAM refuses in a container (`KWIN-NOTES.md` 164).
- The environment matrix (`test/harness/matrix.ts`): `kscreen(session, ...args)` changes outputs at runtime with kscreen-doctor (`disable` and `enable` stand for unplugging and plugging in, `KWIN-NOTES.md` 163; `scale.2`, `rotation.left`), and `settled(probe, captions, { trees })` waits until each window is tiled, on screen, in a tile of its own output, exactly once, filling it; `tessellateErrors(session)` is what Tessellate logged going wrong.
- `TestEffect.load(session)` loads a KWin JavaScript effect
  (`test/fixtures/s7-effect`) and collects what it logs; start the session
  with `extraEnv: TestEffect.env()` so KWin can find and run it
  (`KWIN-NOTES.md` 61).

Logs: `test-artifacts/<session>/kwin.log` (KWin and client output).
Keep a session's temp folders for debugging with `TESSELLATE_KEEP_SESSION=1`.

## Performance

The target (`PLAN.md`, Testing strategy, Performance): one configure per window an operation changes, none for the others, and ticks that stay cheap with 20 tiled windows. How it is measured:

- **Configures.** `openTestWindow(session, { ..., trace: true }, probe)` runs the client with `WAYLAND_DEBUG=client` and keeps every `xdg_toplevel.configure` its window gets in `TestWindow.configures` (size and arrival time; the rest of the trace stays out of kwin.log). `ConfigureMeter` (`test/harness/configures.ts`) runs an action once all is quiet and returns each traced window's count once all is quiet again (no configure and no probe report for 500 ms) and the action's result shows; a configure that comes later fails the next action's exact counts, so the quiet time can't make a test pass wrongly. A configure is what KWin asks the client for, so it counts KWin's own too: one for focus, for being hidden or shown, and two as a window maps (`KWIN-NOTES.md` 161). `performance.itest.ts` measures KWin's own first, without Tessellate, then every operation, every window on the workspace included: exact counts where Tessellate alone acts (a keyboard action's writes go out in one tick), ranges where KWin's own configure for the same event can go out with Tessellate's or before it. Its table goes to `test-artifacts/performance/configures.md`.
- **20 windows.** `performance-load.itest.ts` tiles 10 windows on each of two screens and checks that each operation configures only the windows whose size, tile, focus or minimised state it changes, once each. With the `debug` setting on, Tessellate logs each tick's time (`Tessellate debug: tick <ms> ms`); the test collects them per operation, with the time from the shortcut to the last configure, into `test-artifacts/performance-load/load.md`. Its time bounds are generous (the session renders in software on a shared CPU): they catch a tick gone quadratic or a layout that never settles.
- **Calls into KWin.** In KWin a tick costs mostly calls into KWin, each read of a window's property one. The fake KWin counts them (`kwinAccesses`), and `src/controller/tickcost.test.ts` checks that twice the windows cost at most a little over twice the calls, so nothing in a tick goes over pairs of windows.
- **By hand.** With `make session` and `make dev`, turn `debug` on (`kwriteconfig6 --file kwinrc --group Script-tessellate --key debug true`) and read the tick times in `test-artifacts/manual/kwin.log`; run a client with `WAYLAND_DEBUG=client` to see its configures. Frame times on a GPU, and how a layout change looks, need a real desktop (`PLAN.md`, Performance).

## The docs' media

The README's screenshots and GIFs, in `docs/images/`, are made by `make media`. After any visual change (the focus frame, the tab bar, animations, the applet, the settings page, the tiling keys' dialog, or how a feature looks on screen), run it, check what changed, and commit it with the change. `make media ONLY=stacks,move` remakes the scenarios or takes named; `FORCE=1` rewrites clips whose settled frames haven't changed; `EFFECT=id` (or `EFFECT=id=path/to/package` for one not installed) animates layout changes with another KWin effect than Tessellate's own, which then doesn't load (`none`: no animation effect). Like `make itest`, it runs under `flock` on `KWIN_LOCK` (default `test-artifacts/.build/kwin-sessions.lock`), so the two never share the machine: filming wants the CPU to itself. ffmpeg, in the devcontainer's image, encodes the files.

`test/media/scenarios.ts` has a scenario per feature. Each starts its own headless KWin (`test/media/stage.ts`), 832x520 at scale 1 (about as wide as GitHub shows a README image, so it shows 1:1), with Plasma's defaults (Breeze Light, Noto Sans and Hack, Breeze icons) and a plain wallpaper (`demo.ts`, `wallpaper.qml`), Tessellate and its animation effect installed and running, and the tiling keys applied. Its windows look like apps (`demo-window.qml`: an editor, a terminal, notes, a file manager, with fixed text and each an app id whose `.desktop` file gives it a Breeze icon). Scenarios press real keys and drag and click with emulated input (`inputFor`), the pointer gliding as a hand would. Before each input a cue at the bottom of the screen shows the keys as keycaps, or "Click", "Drag", "Drop", "New window", so every clip shows the cause before the effect: a scenario marks where each cue starts (and a click's glide ends the one before), `cue.qml` draws it once offscreen into a PNG, and `make.ts` lays it over the frames, fading it in and out by playback time. The panel applet's scenario runs plasmashell (its clock taken off the panel, as it changes every minute), the settings page's runs `kcmshell6` as the applet does.

Frames come from KWin's ScreenShot2 interface (`test/harness/recorder.ts`, `KWIN-NOTES.md` 169), 50 to 70 a second, while KWin animates `SLOWDOWN` (3) times slower than normal, so each animation is caught in many frames. A step counts as done once the screen has stayed the same for a while, past the move indicator's flash. `test/media/timeline.ts` plays the recordings back at normal speed from their real times, with the holds a scenario asks for between steps, and `test/media/make.ts` encodes stills as PNGs and clips as GIFs: a steady 25 frames a second (each frame 40 ms, so no viewer clamps a short GIF delay), the cues laid over it, runs of the same frame merged into one, one 128-colour palette with no dithering, and only changed rectangles per frame, aiming at 1-2 MB each.

A rerun changes a file only when the UI did. The same scene filmed twice isn't always the same to the bit (a few dozen pixels a level or three apart, whatever the text renderer), so `test/media/likeness.ts` compares with a tolerance: a still is written only when it differs from the one in `docs/images/` by more than that noise, and a clip only when its shape (holds, cues, the sources that decide how things move or how a cue looks: `package/contents/ui`, `src/effect`, `test/media/cue.qml`; the animation effect) or its settled frames' signatures (each 16x16 block's mean) change, both kept in `docs/images/fingerprints.json`. What a recording catches between two settled frames depends on timing and doesn't count. Each take's frames and the encoder's input stay in `test-artifacts/media/<take>/`; `npm run media -- --reuse --force` encodes the last takes again without KWin, to try encoder settings. Look at a changed GIF frame by frame before committing it: `ffmpeg -i docs/images/move.gif -fps_mode passthrough /tmp/f%03d.png`.

To compare two animation effects side by side, `npm run media:compare -- --right ID=PACKAGE` (Tessellate's own on the left by default; `--build DIR` films another build's `tessellate.kwinscript` and `tessellate-anim.kwinscript`, `--only`, `--out DIR`, `--reuse` to encode again without KWin) films each comparison in `test/media/comparisons.ts` once per effect, 8 times slower than normal, and makes an MP4 of the two in step, labelled, with the area to watch boxed and a caption saying what to look at, at normal speed and then 4 times slower, a GIF of each, and `all.mp4` with title cards, in `test-artifacts/anim-comparison/`. Run it under `flock $KWIN_LOCK` too. Its output isn't committed.

## Real-hardware checks

Some spike results only a person on a real Plasma Wayland desktop with a GPU
can judge (the "Human checks" of S3, S4 and S7 in `PLAN.md`, and how
Tessellate's UI looks). `make hw-check`, or
`python3 test/hw-check/run.py` (`--list`, `--only ID,...`), runs them in a
terminal on that desktop, outside the devcontainer. It needs only Python 3.14,
`gdbus` and Qt 6's `qml` (Fedora: `sudo dnf install glib2
qt6-qtdeclarative-devel`), and says what is missing. It loads the probe into
the live KWin, works on a desktop it creates and removes (and makes again if
something else removes it), opens its own test windows, sets up each
scenario, asks OK / problem / skip, and writes the answers with the KWin,
Plasma, GPU and output details to `test-artifacts/hw-check/<date>.md` to
share. It cleans up on any exit, Ctrl+C included. Its `ui-drag`,
`ui-stacks`, `ui-tab-bar`, `ui-osd`, `ui-animations` and `ui-floating` steps
run Tessellate itself: each loads the `make package` build from `build/`,
with its effect (as `tools/kwinscript.py load` does), unless Tessellate
already runs, and unloads it again after the step. `ui-highlight-modes`
loads it in place of any running copy with each `highlight` setting in turn,
and puts the setting (and an installed copy that was running) back
afterwards.
`ui-border-style` loads it the same way with a Breeze-decorated window and
one drawing its own title bar, for the frames' colour and corners and the
focus frame never travelling between windows. A step that loads Tessellate
puts its saved state (Saved state, above) back as it was before, so nothing
one step's Tessellate remembers reaches the next step or stays.
`ui-settings` needs Tessellate installed from the same build (the page is
the installed copy's; it is skipped otherwise): the person applies each
setting on the page and watches it take effect, and every setting is put
back afterwards. `ui-key-preset` opens the key preset's dialog for the
person to read and apply, has them try the keys and look in System
Settings, then restores Plasma's shortcuts (also if the step is cut
short); it is skipped where the preset is applied already. `ui-applet`
needs the panel applet installed from the same build (Add Widgets lists
installed applets only; it is skipped otherwise): the person adds it to a
panel and checks its icon, a click, its popup with the keyboard and its
look, then removes it; the popup's settings are put back afterwards.

`env-matrix` is the environment matrix's part on real hardware (`docs/manual-testing/environment-matrix.md` has the rest): with Tessellate running (loaded as the `ui-` steps load it) and four test windows tiled, the person unplugs and plugs in a monitor, then locks, unlocks, suspends and resumes; after each the step checks that every window is still tiled before it asks.

`test/hw-check/probe.py` drives the probe from Python as `test/harness` does
from TypeScript (command arguments go through an INI file, `KWIN-NOTES.md`
56); change both together. Its `load_declarative_script` loads
`tools/kwinscript.py`'s copies too, and starts a script KWin numbered as one
still running (`KWIN-NOTES.md` 159). `hw-check.itest.ts` runs the whole
script against a headless KWin, answering on stdin.

## Rules

- A branch's merge commit carries a full pull-request description (CONTRIBUTING.md, Merging): why the change was needed, what changed, why this implementation was chosen, how it was tested, and what is left open.
- Markdown is never hard-wrapped: each paragraph, list item and table cell is one line, and editors and viewers wrap it. Only real structure (blank lines, list items, headings, code blocks) gets line breaks. Code comments keep their normal wrapping.
- Every KWin behaviour the code relies on needs an entry in `KWIN-NOTES.md`
  with evidence: a KWin source link or a passing spike test.
- The engine (`src/engine`) imports nothing outside `src/engine`: no KWin, no
  packages. Only `src/driver`, `src/controller` and `src/ui` import `kwin-api`.
- Only the driver writes to KWin tiles.
- Test helpers (`*.testing.ts`) are imported only by tests and other test
  helpers, so they never reach the shipped bundle.
- `make lint` enforces the import, tile-write and test-helper rules above
  (`eslint.config.js`; `test/unit/lint-boundaries.test.ts` proves each
  fires). Engine invariants are listed in `INVARIANTS.md`.
- Shipped code never assigns in a `return` or an arrow's expression body:
  KWin's QML engine can drop the store (`KWIN-NOTES.md` 77; lint). Nor
  does it use a module-level `const`, `let` or class before its
  declaration: KWin's QML compiler warns, and `package.itest.ts` rejects
  any warning (lint).
- Controller signal handlers run under its `Guard` and connect through
  `Connections`, so nothing throws into KWin and everything is disconnected
  when its window goes and on `dispose`.
- PRs stay under ~400 changed lines and include their tests.
- Scripts (tools outside the TypeScript code and harness) are strictly typed
  Python: clean under `mypy --strict` and ruff (`pyproject.toml`, run by
  `make lint`). Anything that runs on the host uses the standard library
  only, and external tools through `subprocess`.
- Every file starts with an SPDX header (`GPL-2.0-or-later`). Formats with no
  comments (strict JSON) are listed in `REUSE.toml` instead.
- Code ported or copied from another project keeps that project's
  `SPDX-FileCopyrightText` lines next to ours (e.g. KWin's in
  `src/driver/fake-kwin.testing.ts`).

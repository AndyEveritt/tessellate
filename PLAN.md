<!--
SPDX-FileCopyrightText: 2026 Tessellate contributors
SPDX-License-Identifier: GPL-2.0-or-later
-->

# COSMIC-style tiling for KDE Plasma — implementation plan

Dec 1, 2026 · @Andy

## Summary

Build a COSMIC-style auto-tiler (named **Tessellate**) as a KWin script. It drives KWin's own custom-tile tree instead of placing windows itself. It ships with window stacks, monocle mode and multi-window selection in v1, targets Plasma 6.8+ on Wayland only, and is a new TypeScript codebase that borrows Polonium's proven KWin-integration patterns. **Nothing in the plan depends on changes to KWin.** Every feature works on stock Plasma 6.8, and upstream contributions are optional extras.

Decisions already made:

| Decision | Choice | Why |
| --- | --- | --- |
| Delivery | KWin script + companion JS effect + optional applet; no dependency on upstream | Installs from the KDE Store, survives Plasma upgrades, and ships without waiting on KWin reviews |
| Stacks (tabbed windows) | Must-have in v1 | Core COSMIC workflow. The hardest feature, so it gets its own design section and early spikes |
| Platform | Plasma 6.8+, Wayland only | 6.8 dropped the X11 session, so there's nothing to lose |
| Codebase | Fresh, borrowing from Polonium | Its engine/driver/controller split and tile-tree reconciliation are sound; its layout engines are not what we want |
| Licence | GPL-2.0-or-later | Matches KWin. Polonium-derived files keep their MIT notice, which is compatible |
| Default | Tiling on for every desktop and screen | Toggle off per desktop from the applet or Meta+Y |
| Title bars | Always kept, including in stacks | Familiar to Plasma users; Breeze's active/inactive colours also help show focus |
| Team | AI agents implement; humans review | Review and real-hardware testing set the pace (see Delivery with AI agents) |

The central design rule: **KWin's tile tree is the source of truth for geometry, and our engine tree is the source of truth for structure.** The driver keeps the two in sync. That's what makes the result feel native: KWin's own tile editor (Meta+T), resize handles, snapping outline, padding and square corners all keep working on our layout.

Rough estimate: 3–4 months to 1.0 with one human reviewer giving about 10 hours a week. Coding speed is not the constraint; review and testing on real hardware are.

## Goals, non-goals and UX principles

The goal is COSMIC's tiling model and feel inside unmodified Plasma, with no visible seam between our tiling and KWin's.

**Goals**

- COSMIC behaviour parity for auto-placement, keyboard navigation, drag-and-drop rearranging, stacks, and per-desktop tiling on/off.
- Beyond COSMIC: a monocle mode (one window fills the screen; cycle through the rest, like Krohnkite's monocle layout) and a visible active-window highlight.
- Multi-window selection: grow or shrink a selection up and down the tree, then move it as a unit within a screen, to another screen, or to another desktop.
- Reuse Plasma's own visuals wherever they exist (snap outline, tile editor, Breeze decorations, accent colour, OSD, Dim Inactive effect). Draw custom UI only where Plasma has none.
- Robust under real use: multi-monitor hotplug, virtual desktops, Activities, fullscreen games, dialogs, apps that resize themselves, KWin restarts.
- Zero setup: install, enable, and windows tile.
- No dependency on KWin changes: every feature works on stock Plasma 6.8.

**Non-goals (v1)**

- X11 support. Plasma 6.8 no longer ships an X11 session.
- dwm/master-stack or other alternative layouts. One model, done well. The engine interface leaves room for more later.
- Exact replication of COSMIC's look (header bars, libcosmic styling). We match Plasma, not COSMIC.
- Replacing KWin's floating-mode quick tiling on desktops where auto-tiling is off.

**UX principles**

1. **Tiling is on by default.** Every desktop and screen tiles as soon as the script is enabled. Floating stays available per desktop (applet or Meta+Y) and per window (Meta+F), and dialogs and other floating-type windows always float.
2. **The mouse is first-class.** Dragging a tiled window rearranges the layout without holding a modifier, with a live preview of where it will land.
3. **No modes to learn.** Like COSMIC (which dropped Pop!\_OS's adjustment mode), every action is a direct shortcut. Monocle is a per-screen view toggled with one key, not a mode you have to leave to do anything else.
4. **Never lose a window.** Turning tiling off, leaving monocle, unloading the script or crashing it leaves every window visible and usable at a sensible size.
5. **Respect the user's manual tiling.** When the script takes over a desktop, it snapshots that desktop's custom-tile layout and restores it when tiling is turned off there.

## Feature spec

Every v1 feature maps onto an existing KWin mechanism except three: stacks, drag-to-rearrange without a modifier, and layout animations. Those need our own UI layer and are the main sources of risk. The COSMIC behaviour column comes from reading the cosmic-comp tiling source (`src/shell/layout/tiling/mod.rs`) and System76's shortcut docs.

| Feature | COSMIC behaviour | KDE implementation | Phase |
| --- | --- | --- | --- |
| Auto-placement | New window always nests: it wraps the most recently focused tiled window in a new two-child group along that window's longer side; with none, it wraps the root along the output's longer side | Engine places the window; the driver builds the shape and assigns windows | 2 |
| n-ary groups | A group holds any number of children in one orientation; groups of three or more come from moves and group-edge drops, and same-orientation nesting is kept, never merged | Engine keeps COSMIC's tree exactly. KWin layout tiles hold N children, but `split()` along the parent's direction adds a sibling rather than nesting, so the driver needs a way to express nested same-direction groups (open item for the first driver ticket, below) | 1–2 |
| Removal / collapse | Closing a window removes its node; a group left with one child collapses into its parent | Engine normalises; driver diffs and calls `CustomTile.remove()` | 2 |
| Focus navigation | Super+arrows / HJKL moves focus by direction across tiles and monitors | COSMIC's tree walk in the engine; onto another screen it focuses that screen's last-focused window; `workspace.activeWindow = w` | 2 |
| Multi-window selection | Super+U selects more of the tree, Super+I selects less | Meta+U grows the selection to the parent group; Meta+Shift+U shrinks it back toward the focused window. Move, stack, float, flip and resize act on the whole selection | 2 |
| Move within / across screens | Super+Shift+arrows moves the window or group, then on to the next display | Engine moves the selected node within its screen; at the edge of the layout the other windows regroup, and the move never leaves the screen (D8). Meta+Ctrl+Alt+arrows moves it to the screen in that direction from any position, keeping its internal layout | 2 |
| Move between desktops | Super+Ctrl+Shift+arrows | Meta+Ctrl+Shift+arrows moves the selection to the adjacent desktop (Plasma's desktop grid), keeping its layout | 2 |
| Toggle orientation | Flip the parent group of the focused window (or of the selected node) between horizontal and vertical, keeping its sizes | Engine flips; the driver sets the direction, then rewrites each child's geometry (`KWIN-NOTES.md` 4) | 2 |
| Float a window | Super+G toggles one window between tiled and floating | `Tile.unmanage()`, restore previous geometry, keep it raised | 2 |
| Per-desktop tiling toggle | Tiling on/off per workspace, panel toggle | On by default everywhere; per (output, virtual desktop) toggle with Meta+Y or the applet | 2, 6 |
| Floating exceptions | List of apps that always float | Rules by window class/role/type; transients, dialogs and fixed-size windows float automatically | 2 |
| Drag to rearrange | Drag a tiled window over another: centre third = stack, edge = split; group edges = insert into group | Hook `interactiveMoveResize*`, compute target zone, preview with KWin's outline, apply on drop | 3 |
| Resize | Drag the gap between windows, or Super+R resize mode | KWin's native tile-edge resize, read back into weights; keyboard Meta+Shift+Alt+arrows (no mode) computed in the engine with COSMIC's rule, written by the driver | 3 |
| Window stacks | Super+S makes a stack; drag windows in; tabs on top; Super+/ cycles; new windows from the launcher join the active stack | Our stack model plus a QML tab bar (see Window stacks) | 4 |
| Monocle (not in COSMIC; Krohnkite-style) | — | Meta+M: the focused window fills its screen; Meta+/ or Meta+arrows cycle through every tiled window on that screen; the tree is untouched | 4 |
| Active window highlight | Accent-coloured border on the focused tile | Accent frame in the gap, KWin's built-in Dim Inactive effect, or both (see Visual integration) | 2 (border), 5 (options) |
| Swap mode | Hold Super+X, use arrows to choose a window to swap with; swaps on release | Swap with the neighbour: Meta+Ctrl+Alt+Shift+arrows trade the focused window, its stack or the selection with the window the focus walk finds that way, each tile keeping its size. Scripts see no key release, so no hold-and-pick mode (D14) | 5 |
| Gaps | Inner and outer gaps | KWin tile padding: one value, equal inner and outer gaps | 2 |
| Smooth animations | Layout changes animate | Companion JS effect that animates geometry changes | 5 |
| Maximize / fullscreen | Temporarily lifts the window out; restores into the tree | Watch `maximizedChanged` / `fullScreenChanged`; keep the node as a placeholder | 2 |
| Multi-monitor | Independent tree per output per workspace | KWin has a root tile per (output, desktop); engine mirrors that | 2 |

## Architecture

The tiler is three deliverables built from one TypeScript monorepo. Only the first is required; the rest add polish and degrade gracefully when missing.

**Tessellate only writes KWin's tile tree; KWin still draws, resizes and snaps.**

```mermaid
flowchart TB
    applet["<b>Panel applet</b><br/>tessellate-toggle, QML, nothing compiled"]
    settings["<b>Script settings</b><br/>KWin Scripts page, KConfigXT"]
    saved["<b>Saved state</b><br/>~/.local/state/tessellate/state.ini"]

    subgraph script["tessellate · declarative KWin script"]
        direction LR
        controller["<b>Controller</b><br/>signals to commands,<br/>one batch per tick"]
        engine["<b>Engine</b><br/>pure TypeScript,<br/>n-ary tree, zones"]
        driver["<b>Driver</b><br/>the only writer<br/>of KWin tiles"]
        ui["<b>UI (QML)</b><br/>tab bars, focus frame,<br/>drop preview"]
        controller --> engine --> driver
        engine -- state --> ui
    end

    subgraph kwin["KWin, unmodified (Plasma 6.8 or later)"]
        direction LR
        signals["<b>Signals</b><br/>window, drag events"]
        editor["<b>Meta+T editor</b><br/>edits the same tree"]
        tiletree["<b>Custom tile tree</b><br/>per output, desktop"]
        internal["<b>Internal windows</b><br/>and snap outline"]
        anim["<b>tessellate-anim</b><br/>JS effect: animates<br/>layout changes"]
        editor --> tiletree
    end

    applet -- invokeShortcut --> script
    settings -- readConfig --> script
    script -- "writes on change" --> saved
    applet -. reads .-> saved
    signals -- signals --> controller
    driver -- "split, manage, remove" --> tiletree
    ui -- creates --> internal

    classDef truth stroke-width:3px
    class tiletree truth
```

The accent box is the shared source of truth. The driver writes it, while KWin's own editor and resize handles edit it too, and the controller reads those edits back into the engine.

| Package | Type | Installs from | Role |
| --- | --- | --- | --- |
| `tessellate` | Declarative KWin script (QML + bundled JS) | KDE Store, distro packages | Engine, driver, controller, shortcuts, stack tab bars, drop and focus overlays |
| `tessellate-anim` | KWin JavaScript effect (TypeScript in `src/effect`, bundled) | KDE Store, distro packages | Animates window geometry changes during layout changes; Tessellate loads it while it runs |
| `tessellate-toggle` | Plasmoid `org.tessellate.toggle` (QML, its logic TypeScript in `src/applet`, bundled; nothing compiled) | KDE Store, distro packages (in `kwin-tessellate`) | Panel toggle and menu, like COSMIC's tiling applet |

No companion service (`tessellated`) in v1 (spike S9, Q10): the script keeps what it remembers across logouts in a file of its own, which the applet reads (Settings, panel toggle and saved state).

**Distro packages** (*built, Phase 6*; how to build and check them: `AGENTS.md`, Distro packages): the AUR, COPR and OBS build from a release tarball, `make dist`'s `tessellate-<version>.tar.gz`, which holds the sources and both packages already built, made reproducibly (two runs give the same bytes). OBS and COPR's mock build with no network, so they couldn't run `npm ci` and esbuild; the recipes only install files, with the tarball's own `tools/dist.py install`. The sources travel in the same tarball, so it is also the GPL's corresponding source. One binary package, `kwin-tessellate`, holds the script and its effect: they are released and loaded together (Tessellate loads the effect by id), the effect does nothing without the script, and the `animations` setting already turns it off, so a split would add a package to keep in step and no choice. They go where KWin looks for system-wide packages, `/usr/share/kwin/scripts/tessellate` and `/usr/share/kwin/effects/tessellate-anim`, metadata.json as `make package` writes it (`KWIN-NOTES.md` 147). Recipes: `packaging/arch/PKGBUILD` (AUR; `kwin>=6.8` and the QML modules the script imports) and one RPM spec, `packaging/rpm/kwin-tessellate.spec`, for Fedora and openSUSE, which differ only in KWin's package name (`kwin`, `kwin6`) and in openSUSE owning KWin's folders too; KWin 6.8 means Fedora 44 or later and openSUSE Tumbleweed. No AppStream metainfo: KWin ships none for its own scripts, kpackagetool6's generator and KDE's CMake macro make one only for reverse-DNS ids (`appstreamcli` rejects `tessellate`), and Discover finds KWin scripts in the KDE Store through KNewStuff (`kwinscripts.knsrc`), not AppStream.

**Layers inside the script** (same split as Polonium, rewritten):

1. **Engine** (`src/engine`): pure TypeScript with no KWin imports. Holds the n-ary tree of groups, windows and stacks per (output, desktop). All placement, removal, moves and drop-zone maths live here, so it can be unit-tested in Node.
2. **Driver** (`src/driver`): reconciles the engine tree into KWin's tile tree. It diffs the shape (create, split, remove tiles; set relative sizes), then assigns windows to tiles with `Tile.manage()`. Reordering is done by reassigning windows to tile slots, not by moving tiles. The driver is the only code that writes to KWin tiles. KWin's tile API constrains the diff (spike S1, `KWIN-NOTES.md` 2, 4, 21–24): lower the root's `minimumSize` before building a layout (and every tile's before changing it: between writes each tile holds COSMIC's minimum window size, so KWin stops edge drags there, Sizes); `split()` only inserts right after the split tile, so build the shape, then assign windows; add tiles before removing others, because KWin collapses a group left with one leaf; flip a group's direction by setting it and then rewriting each child's geometry. The driver mirrors the engine's tree exactly, same-direction nesting (`row[a, row[b, c]]`) included, so every engine node has one KWin tile (spike S8, `KWIN-NOTES.md` 66–68). `split()` along a parent's direction adds a sibling instead of nesting, so the driver splits across, sets the new group's direction to its parent's and rewrites its children; KWin keeps such a group through splits, removes, writes, its own save and restore, and output and desktop changes. Flattening was rejected: KWin resizes both shapes identically, while a mirrored tree keeps KWin's saved layout and the Meta+T editor's split and delete in step with the engine (deleting `b` collapses the group into `c`'s place, as in COSMIC; in a flat row `a` would take half of `b`'s space).
3. **Controller** (`src/controller`): subscribes to KWin signals (`windowAdded`, `windowRemoved` and `closed`, `windowActivated`, `currentDesktopChanged`, `currentActivityChanged`, `desktopsChanged`, `activitiesChanged`, `screensChanged`, `virtualScreenGeometryChanged`, each output's `geometryChanged`, per-window `outputChanged`, `desktopsChanged`, `activitiesChanged`, `interactiveMoveResize*`, `tileChanged`, `frameGeometryChanged`, `maximizedAboutToChange`, `fullScreenChanged`, `minimizedChanged`, and each applied root tile's `layoutModified`). It turns them into engine commands. All mutations go through one queue and are applied in a single batch per event-loop tick, which avoids configure storms and flicker. The tick is `Qt.callLater`, which `main.qml` passes in (`new Controller(workspace, ui, { callLater })`, `KWIN-NOTES.md` 76): work areas first (`setArea` with each output's MaximizeArea, what tiles fill), then the queued commands and read-backs, then `Driver.apply` for each changed workspace on screen; one off screen waits until its desktop or activity becomes current, when every workspace on screen is applied again. Windows are classified by one rules module (`rules.ts`): normal resizable windows on one desktop tile; dialogs, transients, utility, splash, popup, special, fixed-size, KWin-internal and multi-desktop windows float; the desktop, panels, outlines, input methods and the session's own surfaces (the lock screen, layer-shell surfaces such as the logout screen: `KWIN-NOTES.md` 164) are ignored. KWin activates a new window before `windowAdded` (78). Echoes: tile signals while `driver.applying` are the driver's; a root's `layoutModified` outside them is the user's (read back as `resized` once an edge drag ends, or a rebuild if the shape changed; a resize's start tells the driver where the pointer is, `Driver.resizing`, and no workspace is applied while one of its windows is resized); a later `tileChanged`/`frameGeometryChanged` is compared with `driver.assignedTile`, and a window KWin or the user took out of its tile (a quick tile, the Meta+T editor) is put back by applying again, but not while it is being moved: the driver leaves a moving window out of its tiles, and a drag of a tiled window ends in a drop (`drag.ts`, Mouse interaction). A tiled window KWin leaves at another frame than its tile's (a slow client acking a size its tile has since given up, `KWIN-NOTES.md` 113) gets its tile's frame written again once its workspace is applied (`Driver.fit`), once per frame it is left at. A window KWin still has in the tile the driver gave it is on that tile's output, whatever output KWin reports for it (`Driver.tiledOutput`): KWin reports the output nearest the frame's centre, and a frame can overrun its tile with no move by the user, as a hidden stack member's does when its tile's left or top edge moves (`KWIN-NOTES.md` 168); every way the user or KWin sends a window to another screen untiles it first. Maximising parks on `maximizedAboutToChange`, before KWin untiles the window (80); fullscreen and minimise park on their change signals; a fullscreen window the driver lets go of gets the fullscreen area back in the same turn (80). A new window unmaximises its workspace's maximised windows (COSMIC). The focus frame (`src/ui`) goes around the active window, tiled or floating where tiling is on (Visual integration). Every handler runs under a guard (errors are caught and logged once per context) and every connection is undone when its window goes and on `dispose`, which then calls `Driver.restore`. Expected arrivals: `expectArrival(win, ws)` makes reports of win on ws skip placement (the keyboard moves to another screen or desktop, and drops), and reports elsewhere on that desktop count as KWin catching up, until the window has caught up: it is in the tile the driver gave it and its acked frame lies in that tile (a slow client acks configures from before the move later, `KWIN-NOTES.md` 100). Dragging it or another desktop ends the arrival. Keyboard actions (`trigger(name)`, from the shortcuts `main.qml` registers) go through the same queue and run in the tick after the commands before them (`actions.ts`, Keyboard shortcuts). After an action's own desktop switch the window that had focus has it again, and KWin's activations during the switch don't reach the engine (`keepingFocus`): KWin can pick another window of that desktop (`KWIN-NOTES.md` 114), which would end a selection moved there (D9). With tiling off on a workspace (Meta+Y) the controller gives its root back to the user (`Driver.release`, which puts back the snapshot of that root) and stops watching it.
4. **UI** (`contents/ui`): QML for the tab bars, drop preview and focus frame, created as KWin internal windows. KWin treats internal windows with `Qt.WindowTransparentForInput` as click-through (verified in `src/internalwindow.cpp`), which is what the focus frame and drop preview need. The QML objects own their windows; `main.qml` passes them to the controller's constructor as a `Ui` (`src/ui`: `ui.focus.show(rect, desktops, above)`, `hide()`, and the same for `ui.selection`; `ui.tabBars.show(stackId, view)`, `hide(stackId)`, `remove(stackId)`, and `bind(handlers)` for the user's input on the bars), so `src/` never touches QML.

**KWin API surface used** (verified against KWin master, 1 Dec 2026): `workspace.rootTile(output, desktop)`, `Tile.manage/unmanage/resizeByPixels`, `CustomTile.split/remove/layoutDirection`, `Tile.relativeGeometry/padding/minimumSize/windows/tiles`, `RootTile.pick(x, y)`, `Window.tile/opacity/frameGeometry/minimized/keepAbove/noBorder`, `workspace.showOutline/hideOutline/raiseWindow`, `ShortcutHandler` (global shortcuts, `KWIN-NOTES.md` 83), the workspace's `slotWindowQuickTile…`, `slotWindowTo…Screen`, `slotWindowToDesktop…` and `slotSwitchTo…Screen` actions and `sendClientToScreen` (84), `Options.rollOverDesktops` (85), `DBusCall` (plasmashell's OSD, 121; KGlobalAccel for the key preset, 135). The official API page doesn't document `split()` or `manage()`, but both are scriptable (`Q_INVOKABLE`) in the headers.

**Build:** TypeScript → esbuild single bundle, typed with the `kwin-api` npm package (6.8.x, which Polonium also uses), packaged with `kpackagetool6`. A `make dev` target reloads the script in a nested KWin.

## Tiling engine design

The engine copies COSMIC's tree semantics exactly. It never touches KWin, so every rule below is unit-testable with fake windows.

```typescript
type Axis = "row" | "column";            // row = children side by side (KWin Horizontal)

interface Group  { kind: "group";  id: NodeId; axis: Axis; children: Node[]; weights: number[]; }
interface Leaf   { kind: "leaf";   id: NodeId; window: WinRef; }
interface Stack  { kind: "stack";  id: NodeId; windows: WinRef[]; active: number; }
type Node = Group | Leaf | Stack;

interface Workspace {                 // one per (activity, output, virtual desktop)
  tiling: boolean;                    // default true
  monocle: boolean;                   // view mode; the tree below is untouched
  root: Node | null;
  floating: Set<WinRef>;
  parked: Map<WinRef, RestoreHint>;    // maximised / fullscreen / minimised windows
}

interface Selection {                 // at most one, on the active workspace
  ws: string;                         // wsKey of that workspace
  focus: NodeId;                      // the focused leaf or stack it grew from
  path: NodeId[];                     // focus → … → selected node; Meta+U pushes, Meta+Shift+U pops
}

interface RestoreHint { parent: NodeId; index: number; axis: Axis; weights: number[]; sibling?: NodeId; }  // sibling: when the parent would collapse
```

**Activities:** the engine keys workspaces by activity as well as output and desktop, so a window that belongs only to another activity never takes up a tile on this one. KWin's root tiles are shared across activities (spike S1), so the driver rebuilds the root from the current activity's engine tree on `currentActivityChanged`. The weights are stored in the engine, so sizes survive the switch. A window on several activities sits in each activity's tree.

Naming note: COSMIC calls a side-by-side split `Orientation::Vertical` (the divider is vertical), while KWin calls the same thing `LayoutDirection::Horizontal`. The engine uses `row` / `column` so neither convention leaks through.

**COSMIC parity is specified by test cases.** [docs/cosmic-tiling-rules.md](docs/cosmic-tiling-rules.md) records cosmic-comp's actual rules (placement, removal, move, focus, flip, resize, selection, stacks, parking) at a pinned commit, with source links and test cases (P1, M4c-2, …). Engine tests are translated from those cases and named after them. Where Tessellate deviates on purpose, the deviation is listed under "Deliberate deviations from COSMIC" below and gets its own test. The paragraphs here summarise; the doc is the spec.

**Placement (new window)**, matching `map_to_tree` in cosmic-comp:

1. If the user dropped or moved it in a direction, wrap the root in that direction, the window on the side it came from.
2. Else, if the most recently focused tiled node on this workspace is a stack and the setting "new windows join the active stack" is on (default), append the window as the last tab and make it active. COSMIC's exclusions apply: dialogs, windows that open minimised or maximised, and floating exceptions never join.
3. Else, if a tiled window on this workspace was focused before, wrap the most recently focused one (floating windows are skipped) in a new two-child group: `row` if it is strictly wider than tall, otherwise `column`. The new window goes second, at 0.5/0.5.
4. Else, wrap the root the same way, using the output's full size (not the work area). An empty workspace just gets the window as its root.

A new tiled window also unmaximises every maximised window on its workspace, as in COSMIC. Placement always nests; groups with more than two children come from moves and group-edge drops. We keep this nesting exactly (decided), so moves, flips and selection steps behave as in COSMIC.

**Removal and normalisation:** remove the leaf; its siblings take its share in proportion to their sizes (each `w / (1 − w_removed)`); a group left with one child is replaced by that child, inheriting the group's weight; an empty stack disappears. Closing a stack member keeps the active *index*, as COSMIC does (case X7). Run normalisation after every command, and assert its invariants in debug builds: no empty groups, no single-child groups, weights sum to 1.

**Parking:** when a tiled window is maximised, made fullscreen or minimised, store a `RestoreHint` (parent, index, axis, weights, and the sibling if the parent would collapse) and take it out of the tree. Restoring follows COSMIC's `RestoreTilingState` order: the same place if that parent still exists, else next to the recorded sibling, else normal placement. Reasons add up: a window maximised and then minimised comes back only when both have ended. A stack member parks out of its stack (which keeps its other members, as on close) and goes back into it as the active member, since the driver shows only the active one; a stack's lone member comes back as a one-window stack. The fallback placement doesn't join the focused stack (that is the shell's rule in COSMIC, not the tiling layer's). A parked window keeps its place in focus history, so while it is focused, commands act on nothing behind it. Moved to another desktop or screen, it stays parked there with its reasons, and is restored like a new window, since its parent and sibling are in the other tree.

**Sizes:** each group keeps per-child weights. The driver converts them to `relativeGeometry`. When the user resizes through KWin (dragging a tile edge or using the Meta+T editor), the controller reads the new relative geometry back into the weights. The driver sets an `applying` flag so it ignores echoes of its own writes. That covers tile signals, which KWin emits during the write; `Window.tileChanged` and window geometry changes arrive later, so the controller compares them with the assignment the driver last made instead.

The read-back command (`resized`) carries what the driver can observe: each KWin tile's `relativeGeometry`, keyed by the `LayoutNode` id the driver wrote that tile for; a group missing from the report is the bounding box of its children, so slots alone are enough. The driver mirrors the tree, so it reports every tile, groups included; KWin keeps each group covered by its children (spike S8, `KWIN-NOTES.md` 67). A KWin drag moves one boundary, but a group whose outer edge moves gives the change to its first or last child only: in `row[a, row[b, c]]`, dragging the `a`/`b` edge (from either window) moves the outer split and `b` absorbs it, where COSMIC rescales `b` and `c` (`update_geometry`). So the read-back compares each group's extent along its axis with what the engine's weights gave it: a group whose extent changed had an outer edge moved and keeps its weights (only its share in its parent changes), and the driver's next apply rewrites its children, so `c` moves into place on release, as in COSMIC; every other group takes its children's extents, renormalised (the split the user moved). This holds even when `b` reached its minimum and KWin pushed the `b`/`c` split too (103), since a user drag never moves a split inside a group without its outer edge. Flattening would give the same tiles and the same weights. A group changes only if every child has a usable (finite, positive) extent and the result differs from its weights by more than 1e-6; unknown ids, missing children and garbage leave groups as they were, and the driver's own writes read back as no change.

**Minimum size during drags:** COSMIC's 360×240 (the engine option `minWindowSize`) holds for drags as for keyboard resize, and mostly KWin itself stops the edge. Between its writes the driver gives each tile it built a `minimumSize`: a slot or stack the minimum (relative to the work area), a group the sum of its children's along its axis and the largest across, each capped at the tile's own size so a window already smaller keeps its size; a stack's header and body get 0 and its column holds the minimum. Before its first change to a root in an apply it sets every tile's minimum to 0 (KWin refuses writes below a minimum and copies a parent's into new tiles, `KWIN-NOTES.md` 22, 24, so S1's rule of building with a 0 minimum stands), and sets them again afterwards; an apply that changes nothing writes nothing. KWin then refuses any drag step that would take the neighbour, or the dragged window by its right or bottom edge, to its minimum (102). A window shrunk by its own left or top edge is the exception: KWin would widen it back from that edge and push its far edge out (102), so when a resize starts the driver drops that window's own minimum along each axis where the pointer is nearer its left or top edge (`Driver.resizing`). Such a window can go below the minimum while dragged; on release the read-back gives a child the drag shrank below its floor (the minimum, or its size before if that was less) its floor back, from the siblings that grew (or, in a rescaled group, from any sibling with room), and the next apply puts the tile minimums back. No layout is applied to a workspace while one of its windows is being resized. `restore()` sets every minimum to 0 before rebuilding the user's layout, then puts back the user's own minimum sizes from the snapshot.

**Directional focus** is COSMIC's tree walk, not a rectangle search: climb to the nearest ancestor that runs in the direction and has a neighbour that way; entering a same-direction group takes its first or last child, entering a cross-direction group takes the child nearest a fixed reference point, and ties go to the first child in tree order (rules F1–F19). Past the edge of the tree, focus goes to the most recently focused window on the screen in that direction; from a selection it narrows the selection instead (D11). A stack is one node: the arrows never step between its tabs (Meta+/ and Meta+? do), and entering a stack focuses its active member (D10). Floating windows are reached and left by geometry (D15): from a floating window, the nearest window that way, tiled or floating; from a tiled one, a floating window that way at least as near as the tree's target, or any at the edge of the tree (`src/engine/floating.ts`; the controller passes the floating windows' frames, topmost first). It is a query, `focusTarget`, not a command: the controller activates the window it names (or, at the edge, the other screen's last-focused window), and KWin's activation comes back as a plain `focus` command, so focus state changes in one way only. Rectangles from `rects()` are still used to find that screen, for drop zones and for the UI. Right after a press, the opposite one goes back to the window that press came from instead of walking on (D17): a controller layer over the query (`src/controller/trail.ts`), which leaves the walk as it is.

**Selection:** the selection is always one node: the focused window or one of its ancestors. Meta+U moves it one level up (focused stack member → the whole stack → its group → that group's parent … → root), and Meta+Shift+U moves it one level back down the recorded path, falling back to the first child; on a plain window it does nothing (rules U1–U11). With no selection, commands act on the focused window, so single-window behaviour is unchanged. Focusing another window or Meta+Shift+U back down to a window clears it, and so does Meta+arrow: to the window beyond the selection in that direction, or, when the selection is at the edge of the tree that way, to the selected window at its edge, so the arrows narrow a selection instead of leaving the screen (D11). Narrowing always ends on one window, which is focused, with no selection left (a lone window is never a selection, INVARIANTS.md item 7). The window at the edge: a group along the direction gives its last (Right, Down) or first (Left, Up) child; a group across it gives the child nearest the focused window across the direction (none nearer than one holding its centre), the first in tree order on a tie; a stack gives its active member; moves keep it, to another screen or desktop too (D9). Esc doesn't: a script can bind Esc only globally, which would take it from every application while a selection exists (`KWIN-NOTES.md` 86). Every command that takes a node accepts the selected one:

- **Move within the screen** (Meta+Shift+arrows): purely tree-based, with separate branches for moving across the parent's direction (wrap the parent), along it into a stack, into a neighbouring group or past a window (swap), out of a group of three or more (new subgroup with the neighbour), and at a group's edge (climb one level, into the parent's parent). The branches are rules M0–M7 and S1–S3 in the COSMIC rules doc. The climb goes at most one level: the next ancestor always takes the node (wrapped across, or beside the group it left), so a move reaches the edge of the tree only when the node is the root, or its parent is the root, runs in the move's direction, and the node is at its edge. There, if the root has three or more children, the others regroup into a new group along the root's axis, the node staying at its edge (`row[a, b, c*]` + Right gives `row[row[a, b], c*]`, nothing moving on screen); otherwise the move does nothing (D8). It never leaves the screen. The opposite key right after a move undoes it exactly, as it does a move to another screen or desktop, a swap and a resize (D16).
- **Move to another screen** (Meta+Ctrl+Alt+arrows, from any position): the subtree wraps the target screen's root in a new 0.5/0.5 group, on the side facing the source, keeping its internal axes and weights. The selection (or focus) moves with it.
- **Move to another desktop** (Meta+Ctrl+Shift+arrows): same, into the adjacent desktop's tree for this screen; the selection (or focus) moves with it, and its highlight shows there (D9). Adjacent follows Plasma's desktop grid, as KWin's own "Window to Desktop Left/Right/Up/Down" does.
- **Stack** (Meta+S) puts every selected window into one stack, with the first window active, as in COSMIC; **float** (Meta+F), **flip** (Meta+O, which flips the selected node's parent) and **resize** (Meta+Shift+Alt+arrows) also apply to the selection.

After a move within the screen, to another screen, or a swap (D14), the move indicator briefly highlights where the node went: the selection highlight's look around its new parent (Visual integration), beside the selection's own highlight, which stays on the moved node. A move to another desktop shows its result by the switch, and a drag was previewed by KWin's outline, so neither flashes it.

`moveTarget` says whether Meta+Shift+arrow changes the tree (send `move`) or is at the edge, where nothing happens (D8). The engine can't see other screens or desktops, so the controller picks the screen or desktop for the cross-workspace moves, and both are one `moveTo` command. The `moveCrossesScreens` setting (off by default) sends Meta+Shift+arrow at the edge on to the screen in that direction, as COSMIC does.

Moving several windows to another screen or desktop must not trigger auto-placement for each window as it arrives. The controller records them as *expected arrivals*: the engine inserts the subtree first, then the driver sets each window's output (`workspace.sendClientToScreen`) or `desktops`, and the arrival handler skips placement for windows it was expecting.

**Monocle:** a per-workspace flag, not a tree change. While it's on, the driver puts every tiled window on that screen into one full-area tile and shows only the active one, using the same hiding mechanism as stacks (minimise, see Window stacks). Cycling (Meta+/, Meta+Shift+/, Meta+arrows) walks windows in tree order, entering stacks member by member. Any activation (click on the taskbar, Alt+Tab) shows that window. New windows are placed in the tree as normal and become the visible one. Turning monocle off rebuilds the layout from the untouched tree, so sizes come back exactly.

In the engine (decided): "per screen" means per workspace, so each (activity, output, desktop) has its own flag, and Meta+M on an empty one keeps the flag for the windows that come. `layout()` is then one slot (id `monocle`, no header) holding every tiled window in tree order, showing the most recently focused tiled window, else the first in tree order: focusing a floating window doesn't change it, and when the shown window closes or parks, the one focused before it shows, which the controller then activates (as for a stack, rule 4 below). A window placed or restored while monocle is on goes to the front of the focus history and shows at once, as a new stack member does, so the driver never minimises it before KWin can activate it. Meta+/ and Meta+Right/Down step to the next window, Meta+? and Meta+Left/Up to the previous one, wrapping around; with fewer than two tiled windows the arrows go to the screen in that direction as usual. `rects()` gives every tiled window the whole work area, where the driver puts it; placement and the tree walk still use the tree's rectangles.

**Engine interface:** the controller and driver talk to the engine only through commands in and layouts out. The engine never knows about tiles, and the driver never knows about stacks or monocle.

```typescript
interface WorkspaceKey { activity: string; output: string; desktop: string; }

type Command =                        // one variant per user action or KWin event
  | { kind: "add"; ws: WorkspaceKey; win: WinRef; floating?: boolean; side?: Direction;
      dialog?: boolean; minimised?: boolean; maximised?: boolean; floatingException?: boolean }  // flags: stack-join exclusions
  | { kind: "remove"; win: WinRef }
  | { kind: "focus"; win: WinRef }
  | { kind: "move"; ws: WorkspaceKey; dir: Direction }  // within ws's tree: the selection, else the focused window
  | { kind: "moveTo"; from: WorkspaceKey; to: WorkspaceKey; side: Direction }  // that node, whole, wraps to's root on side
  | { kind: "swap"; ws: WorkspaceKey; dir: Direction }  // the selection, else the focused window, trades places with the window that way (D14)
  | { kind: "resize"; ws: WorkspaceKey; dir: Direction; step?: number }    // Meta+Shift+Alt+arrow, px (default 48)
  | { kind: "resized"; ws: WorkspaceKey; geometry: Map<NodeId, Rect> }      // tiles' relative geometry read back from KWin
  | { kind: "setArea"; ws: WorkspaceKey; area: Rect; output: Rect }        // work area; output's full geometry
  | { kind: "reorderTab"; win: WinRef; index: number }   // a tab dragged in its bar: win goes to index, the tab shown kept
  | /* park, unpark, float, flip, stack, grow, shrink, monocle, toTab, … */;

type LayoutNode =                     // what the driver reconciles into one root tile
  | { kind: "split"; id: NodeId; axis: Axis; weights: number[]; children: LayoutNode[] }
  | { kind: "slot"; id: NodeId; windows: WinRef[]; visible: WinRef; header: boolean };  // header = stack tab bar

interface Engine {
  apply(batch: Command[]): Set<string>;                  // wsKeys of the workspaces whose layout changed
  layout(ws: WorkspaceKey | string): LayoutNode | null;  // monocle and stacks are already resolved here
  rects(ws: WorkspaceKey | string): Map<WinRef, Rect>;   // for directional queries and the UI
  focusTarget(ws: WorkspaceKey | string, dir: Direction, floating?: Map<WinRef, Rect>): FocusTarget;  // Meta+arrow, from ws's focused window; floating: frames, topmost first (D15)
  moveTarget(ws: WorkspaceKey | string, dir: Direction): MoveTarget;    // Meta+Shift+arrow: move, or at the edge (nothing)
}

type FocusTarget =                    // the controller activates win; at the edge, the screen in dir (D3)
  | { kind: "window"; win: WinRef }
  | { kind: "edge"; dir: Direction };

type MoveTarget =                     // tree: send move; edge: nothing to do (D8)
  | { kind: "tree" }
  | { kind: "edge"; dir: Direction };
```

The controller supplies each output's work area (`workspace.clientArea`) through `setArea`, so the engine can compute the rectangles that directional queries and the UI need. The exact command list grows ticket by ticket. The shape is fixed: all state is inside the engine, `apply` is the only way to change it, and `layout` output is a pure function of that state.

**Driver interface** (`src/driver/index.ts`): the controller hands it layouts and gets back what it needs to tell echoes from user actions.

```typescript
interface DriverOptions {
  window(ref: WinRef): Window | null;   // the controller decides what a WinRef is
  headerHeight?: number;                // stack tab bar, px (default 32, spike S4)
  ref?(window: Window): WinRef | null;  // the reverse, for the user's windows in restore()
}

class Driver {
  constructor(workspace: Workspace, options: DriverOptions);
  apply(ws: WorkspaceKey, layout: LayoutNode | null): void;  // ws.output: Output.name, ws.desktop: VirtualDesktop.id
  readonly applying: boolean;                                 // true inside apply: tile signals then are echoes
  assignedTile(win: WinRef): Tile | null;                     // compare later tileChanged / frameGeometryChanged with it
  tiledOutput(win: WinRef): string | null;                   // the output of that tile while KWin still has the window in it
  readBack(ws: WorkspaceKey): ResizedCommand | null;          // after the user resized tiles; null if they changed shape
  restore(): void;                                            // on dispose: every root it wrote back to the user's layout
}
```

`apply` makes the root tile of ws's output and desktop match the layout and puts every slot's windows in its tile, unmanaging any other window in that root's tiles; applying the same layout again writes nothing. Each engine node gets one tile: a split is a layout tile, a plain slot a leaf, a stack a column tile with a header leaf (kept at `headerHeight` px by rewriting its relative height, at most half the stack) and a body leaf that manages every member; the root stands for the top node, and a layout of one plain slot is the root's only child. The driver keeps, per root, the tiles it built and the shape each was built for, and diffs a group's children by edit distance on `LayoutNode` ids: same ids keep their tiles, reordered or renamed leaves are relabelled (their windows are reassigned, as above), a leaf becomes a group in place by splitting across its parent (then turning it, for same-direction nesting) and a group becomes a leaf by removing its children so KWin collapses it; only a change in count inserts tiles (by splitting a neighbouring leaf, or flattening and rebuilding a neighbour when there is none) or removes them (after taking their windows out, `KWIN-NOTES.md` 70). All splits and removals happen before any size is written, while KWin's tiling is still consistent; then sizes go top-down. The driver rebuilds a root from scratch the first time, when it holds another activity's layout (roots are shared by activities, `KWIN-NOTES.md` 27), and when its tiles changed behind it. Which member of a stack shows is the stack ticket's (`Driver.showMembers`). Before its first write to a root the driver snapshots the user's custom-tile layout there (directions, sizes as weights, minimum sizes, and the windows the user had in its tiles), because KWin saves every change to kwinrc (`KWIN-NOTES.md` 28); `restore()` builds it again through the same reconciler, puts the user's windows back (unless now minimised, maximised or fullscreen), snaps a window that was in one of KWin's quick tiles (an edge or corner snap) when the driver first tiled it back into that tile, with the split between the snaps where it was (`KWIN-NOTES.md` 154), and untiles every other window (UX principles 4 and 5). Each unmanaging loop goes over a copy of `Tile.windows`, which is live (153). A floating layout can't be rebuilt; its windows are only untiled. KWin saves Tessellate's tiles too, 2 s after each change, and builds them again when it next starts (`KWIN-NOTES.md` 160), so after a logout, a KWin restart or a crash while Tessellate tiled, a root holds Tessellate's tiles and the user's layout is gone from KWin. So the driver keeps each snapshot, without windows, with the last few trees it built in that root as KWin saves them, in the state file (`src/driver/held.ts`, key `layouts`): when Tessellate starts again, a root holding one of those trees gets that snapshot back when Tessellate stops tiling it (or at once if tiling is off there), and a root holding anything else holds the user's own layout, which is snapshotted afresh. KWin's QML engine drops the store in strict `return a.b = f()` and `=> a.b = f()` (77), so shipped code never assigns in a return or an arrow's expression body (lint).

**Deliberate deviations from COSMIC** (each has its own engine test; everything else follows the COSMIC rules doc exactly):

| # | COSMIC | Tessellate | Why |
| --- | --- | --- | --- |
| D1 | Focus Down measures to the candidate's top-right corner, so in `column[row[x, a*], row[b, c]]` it picks b | Measures to the candidate's top centre, as for the other three directions, so it picks c (case F7) | Picks the window below; COSMIC's choice looks accidental |
| D2 | Moving out of a subgroup to the right or down gives the fresh share to the group being left | The moved window gets the fresh share in every direction | Same tree shape; the evident intent |
| D3 | Past the edge of the tree, focus and move Up/Down go to the next or previous workspace; Left/Right go to the next output | All four directions go to the screen in that direction; desktops have their own keys (Meta+Ctrl+Shift+arrows) | Plasma's desktop grid has its own move shortcut |
| D4 | New windows always join a focused stack; no setting | Setting "new windows join the active stack", default on, with COSMIC's exclusions | The plan's setting; on by default keeps parity |
| D5 | Maximising doesn't take a window out of the tree (unconfirmed) | Maximise, fullscreen and minimise all park the window | Lets KWin's maximise work on a tiled window without the tile fighting it |
| D6 | Keyboard resize is a mode (Super+R), 12–20 px steps | Direct Meta+Shift+Alt+arrows, 48 px steps; same choice of split | UX principle 3: no modes |
| D7 | Sizes are whole pixels, rounding error on the last child | Weights; tests compare with a tolerance | KWin tiles take relative geometry |
| D8 | Meta+Shift+arrow at the edge of the layout (MoveFurther: the node's parent is the root, runs that way, and the node is at its edge) moves the node to another output or workspace | It stays on the screen: if the root has three or more children the others regroup into a new same-direction group with the node at its edge, the pair sharing the space 0.5/0.5 like any new group, so the node visibly grows and the regroup shows (`row[a, b, c*]` + Right gives `row[row[a, b], c*]`); otherwise nothing. Crossing screens is Meta+Ctrl+Alt+arrows, or Meta+Shift+arrows with the `moveCrossesScreens` setting on (off by default) | Dogfooding: holding Meta+Shift+arrow threw windows onto the next screen; the regroup gives the moved window half the screen next to everything else |
| D9 | Moving a selected group to another output keeps keyboard focus on it (rules doc §3, Arriving on the other side); a move to another workspace was not traced (rules doc, Not covered) | A selection moved to another screen or desktop stays selected there, focus follows and the highlight shows there, so the next command takes the same node | Dogfooding: moving a group on and then rearranging it there needed Meta+U again |
| D10 | Focus Left/Right inside a stack first steps through its tabs, then leaves from the tab active when Super was pressed (F16–F18) | A stack is one node: Meta+arrows leave it whole from any tab, and entering it focuses its active member; Meta+/ and Meta+? step through tabs | Dogfooding: arrows that sometimes switch tabs and sometimes windows were confusing; tabs have their own keys |
| D11 | Focus from a selected group walks from the group; at the edge of the tree it goes on to another output or workspace (F15, rule 5) | At the edge of the tree it narrows instead: focus goes to the selected window at the selection's edge that way (`row[a, b]*` + Right gives b), nearest the focused window across a cross-direction group, and the selection ends | Dogfooding: Meta+arrow from a selection is how to get back into it; jumping screens lost the place |
| D12 | Not traced for floating windows: the rules doc covers the tiling layer (§3, §6), where move and resize act on tiled nodes | Meta+Shift+arrows nudge the active floating window 48 px, clamped to its screen's work area; Meta+Alt+Shift+arrows resize it by 48 px: Right and Down always grow it (the right or bottom edge out, or the left or top edge once that one is at the screen's edge), Left and Up always shrink it from the right or bottom edge, never below its minimum size or 360×240 (changed after dogfooding: the tiles' edge rule made Left grow a window with room on its left). The controller writes `frameGeometry`; no tiles | Dogfooding: floating dialogs had no keyboard move or resize, and the keys did nothing (or threw the window to another screen) |
| D13 | An edge drag rescales a nested group's children live, and clamps at 360×240 px as the pointer moves, checking only the two children at the split | During the drag KWin gives an outer edge's move to the group's first or last child and stops most edges at the minimum; on release the group is rescaled (`c` moves into place) and a window dragged smaller by its own left or top edge gets its minimum back. Every window nested in the shrinking child keeps the minimum, as with the keyboard (Rd1–Rd3, `resize.test.ts`) | KWin runs the drag; Tessellate sees only the tiles and corrects them once it ends (Sizes) |
| D14 | Swap mode: hold Super+X and move focus with the arrows (across outputs too; the source can be a stack's focused tab alone or a selected group); on release the source swaps with the node focused then, each slot keeping its size (rules doc §11) | Swap Left/Right/Up/Down (Meta+Ctrl+Alt+Shift+arrows) swap the selected node (a stack whole, D10) at once with the window the focus walk finds that way, each slot keeping its size, within the screen's tree; at its edge, nothing. Pressing again moves the node on: `row[a*, b, c]` + Right, Right gives `row[b, c, a*]` where COSMIC gives `row[c, b, a*]`. No overlay; Meta+X stays free | A script never sees a key's release (`KWIN-NOTES.md` 120), so it can't tell when Super+X is let go, and a key that started a mode would need another key or a timeout to end it, which UX principle 3 rules out. The plan's fallback, swap with the neighbour, with COSMIC's swap rule (docs/questions.md Q5) |
| D15 | Floating windows are drawn over the tiling layer; Super+arrows never cross between the layers: from a tiled window they walk the tree, from a floating one they look only at the other floating windows, by their top-left corners along the axis (rules doc §12) | Floating windows are kept above their desktop's tiled windows (`workspace.constrain`, Visual integration). Meta+arrows cross by geometry, with KWin's own score for Switch to Window to the Right (centres strictly that way; distance plus offset plus offset²/distance): from a floating window, the nearest window that way, tiled (a stack by its active member, monocle by its shown window) or floating; from a tiled window, the tree walk, unless a floating window that way scores no worse than its target, or the walk is at the edge; ties to the topmost floating window, then tree order. Past them, the screen that way (D3). A selection ignores floating windows (D11). Open question Q9 | Dogfooding: floating windows fell behind tiles when one was clicked, and the keys couldn't reach them |
| D16 | Every move, swap and resize goes on from where the node is now: Super+Shift+Right then Left can leave it elsewhere (`column[a*, b]` + Right gives `row[b, a*]` by M1, then + Left `row[a*, b]` by M5; `row[a, b, c*]`'s regroup, D8, stays) | The same key the opposite way, pressed next with nothing else changed on the workspaces the last step changed, undoes that step exactly: a move (Meta+Shift+arrows, D8's regroup, moves into and out of stacks), a move to another screen or desktop (Meta+Ctrl+Alt, Meta+Ctrl+Shift, or Meta+Shift past the edge with `moveCrossesScreens`), back from the workspace it went to the one it came from, a swap (D14) and a tiled resize give back the tree (ids and weights), the focus history, the windows' memberships and the selection; a floating window's nudge or resize (D12) gives back its frame. So `column[a*, b]` + Right, Left gives `column[a*, b]`, and a resize clamped at the minimum, or a floating one that grew the other edge, comes back exactly. Steps chain: the opposite keys undo them newest first, back to where the first began; the key just undone, pressed again, does its step afresh. Anything else that changes those workspaces (a window opened, closed, focused, floated, parked or dragged; the selection; any other command) ends the chain, and then the keys do what they always do. The engine keeps the trail (`retrace.ts`, INVARIANTS.md 14); the controller keeps the floating one | The user: the opposite arrow should go back where it came from. COSMIC's rules aren't symmetric (M1 wraps, M5 swaps, D8 regroups, focus finds the nearest window, a resize stops at a minimum), so a quick correction landed somewhere else (docs/questions.md Q11) |
| D17 | Each Super+arrow walks the tree afresh: in `row[a, column[b, c*]]` Left gives a, then Right gives b (§4 rule 4: the nearest reference point, ties to the first) | Right after a Meta+arrow, the opposite one goes back to the window it came from, if that is still shown (tiled or floating, on screen in the engine and in KWin, not minimised, not closed): Left a, Right c. Between tiled and floating windows (D15) too: from c onto a dialog and back to c, where the dialog's nearest that way is another window. Across screens too (Meta+Right onto the next screen's last-focused window, Meta+Left back to the window it left, not that window's neighbour), and onto a screen with no window, where KWin activates its desktop (`KWIN-NOTES.md` 139), and back. Jumps chain and the opposite arrows retrace them newest first. Any other action, any other activation (a click, Alt+Tab, a new window) and any layout change on a workspace the jumps went through end the chain; a press that goes nowhere keeps it. A jump from a selection (D11's narrowing or out of the group) or in monocle (where the arrows cycle, and cycle back) isn't remembered. A controller layer over `focusTarget`, which is unchanged | The user's example: Left then Right should return to c (docs/questions.md Q11) |

## Window stacks

Stacks are feasible as a script because a KWin tile can manage several windows at once, each sized to the tile (`Tile.manage()`, `Tile.windows`). Phase 0 spikes how to hide the inactive members (S3, revisited in S7 after the human check) and how to keep a tab bar above them (S4) before any stack code is written; all three are done.

**Model:** a `Stack` node in the engine maps to a KWin layout tile with `column` axis and two children:

- a **header tile** whose relative height is recalculated on every geometry change, so it stays one tab-bar height in pixels;
- a **body tile** that `manage()`s every member window, so KWin keeps them all the same size and resizing the stack's edges works natively.

Spike S4 chose the header tile (`KWIN-NOTES.md` 43–45). A 32 px header works once the root's `minimumSize` is below it (22). Its pixel height drifts whenever the output's area changes (scale, resolution, panels) or the stack's top edge moves (the header absorbs the move, the body doesn't), so the driver writes the header's relative height back (tab-bar height / area height) after every output change and every `layoutModified` that touches a stack. The Meta+T editor lets users drag the header/body edge, split or delete either tile, or load a preset; the driver treats any such change as external: a moved edge is rewritten on the next apply, and before each apply the driver checks that its tiles are still where it put them, rebuilding the root if not (rebuilding just the changed subtree is a possible refinement).

The single-tile fallback (members not KWin-managed, `frameGeometry` set to the tile minus the header, window-edge resizes forwarded to `Tile.resizeByPixels()`) stays a fallback only. Setting `frameGeometry` on a window that a tile still manages is no shortcut: KWin applies it but resets the window to the tile on the tile's next layout (44), so the two would fight on every resize.

**Showing one member at a time:**

| Approach | How | What spikes S3 and S7 found (KWIN-NOTES 47–55, 58–63) |
| --- | --- | --- |
| A. Opacity | Active member raised with `workspace.raiseWindow`; others set to `opacity = 0` and kept underneath | Invisible on screen, and KWin never resets it. But Overview and Alt+Tab show hidden members as empty thumbnails, an opacity-0 window still takes clicks whenever it ends up on top, and if the script stops, the windows stay invisible |
| **B. Minimise (chosen)** | Inactive members minimised | Overview, Alt+Tab and the task manager show real content and list every member; minimised windows never take input or focus; if the script stops, members are just minimised windows. Costs: the task manager shows members as minimised, KWin's minimise animation plays on tab switches (the human check found it strange; the user accepted it after S7), and a member hidden during a tile change keeps its old size until the driver re-fits it |
| C. Opacity + skip flags | A, plus `skipSwitcher`, `skipTaskbar` and `skipPager` on hidden members | Overview and Alt+Tab show one entry per stack, but members can no longer be picked there or in the task manager, so they stop being normal windows. A's input and recovery risks remain |
| A′. Opacity lifted during switchers (S7, not chosen) | A, but hidden members go to opacity 1 while the task switcher, Overview or Grid View is open | Works, with no empty frame (58, 59), but it needs the companion effect and a bridge through KWin internals to see the switcher open, invisible windows still take clicks, hidden apps keep running as if visible, and a crash leaves windows invisible |
| E. Hidden by an effect (S7, not chosen) | Members stay stacked under the visible one, unminimised; the companion effect paints the hidden ones at opacity 0 | Real thumbnails everywhere and nothing to restore (60), but it needs the companion effect and the bridge (59), invisible windows still take clicks (48, 62), and hidden apps keep running as if visible |

**Decision (spike S3): minimise.** It is the only approach where Overview, Alt+Tab and the task manager treat hidden members correctly, and a failure can't lose a window. The driver and controller follow these rules, backed by S3 and the stack ticket:

1. **Show before hide.** Unminimise and raise the new member, then minimise the old one. The old member then hides (and animates) underneath the new one, and KWin never has to pick another window to focus: if KWin's active window is a member about to be hidden (stacking or entering monocle from another member), the driver activates the shown one first.
2. **Mark its own writes.** `minimizedChanged` fires inside the write, so the `applying` flag tells the driver's minimises apart from the user's (which park the window). The driver also remembers the members it hid (`Driver.hidden`): KWin unminimising one of those (an activation) is never a park either, and the controller applies its workspace again, which keeps it hidden unless it became the active tab. A hidden member re-added elsewhere isn't sent to the engine as minimised.
3. **Re-fit on show.** If the shown member's frame doesn't match its tile's window geometry (computed as KWin's `Tile::windowGeometry`, which scripts can't read), `unmanage()` then `manage()` it, in the same turn as the unminimise. Re-managing into the same tile does nothing, and doing it while minimised doesn't stick. A member hidden while its tile changes keeps its size at the tile's new top-left (`KWIN-NOTES.md` 168), so a stack narrowed from its left edge beside another screen has KWin report its hidden members on that screen; the controller keeps them on the stack's (Architecture, Controller). A member hidden in the same turn it was managed into a new tile keeps its old frame too (`KWIN-NOTES.md` 107).
4. **Pick the next tab.** When the visible member closes, KWin activates nothing in the stack (minimised windows are never focus candidates), so the engine's next member shows, and if the closed one had focus (KWin's active window when the controller's last tick ended, since KWin moves activation before the controller hears of it, 106) the controller activates the next one once the driver has shown it. The same holds for monocle's window.
5. **The user minimises the visible member (decided): the next member shows.** The controller tells it apart from the driver's own minimises by the `applying` flag (rule 2) and sends `park` for that window alone. The engine takes it out of the stack, and the stack's next member becomes active, as when a member closes, so the driver shows it, with focus as in rule 4. Restoring the window puts it back in the stack as the active tab.

Hidden members never stay minimised because of Tessellate: a member that leaves the layout (floated, parked, moved, its workspace's tiling turned off with Meta+Y) is unminimised, and so is every member the driver hid when the script unloads.

The S3 human check found the minimise animation on tab switches strange (stack, monocle, task manager) and opacity hiding fine. Spike S7 evaluated two opacity-based alternatives (A′ and E above); both work, but neither is as simple or as safe as B, and the user chose to keep minimising and accept the animation. Ideas not spiked, should it come up again: B′, minimise plus `skipTaskbar`, since KWin's Squash animation runs only for windows with a task-manager icon (55), at the cost of members leaving the task manager; and parking hidden members off-screen.

Either way, the controller treats **activation as tab selection**. If anything activates a hidden member (taskbar click, Alt+Tab, a notification, `xdg-activation`), that member becomes the active tab. That single rule makes stacks feel native.

**Tab bar:** a QML internal window per stack, positioned over the header tile. It uses Plasma components and Kirigami, so it follows the colour scheme and accent colour automatically. Each tab shows the app icon and title; the active tab gets an accent underline (as COSMIC uses the accent for the selected tab). It supports click to select, middle-click to close, scroll to cycle, dragging to reorder, and a close button on hover. Dragging a tab out uses the same drop-zone logic as window drags (see Mouse interaction), but drawn as a ghost from the tab bar, so we never need to start a real KWin move from a script.

*Built (Phase 4):* `TabBar.qml` (one per stack, made by `TabBars.qml`, drawn by `TabStrip.qml`) with Kirigami units and the colour scheme's Header colours only, Plasma's label and tool button, and mirrored in right-to-left languages. Tabs share the bar's width evenly, down to six grid units each; past that the strip scrolls to keep the selected tab in view, and titles elide. Each tick the controller (`src/controller/tabbars.ts`) sends every stack on a workspace on screen (tiling on, not in monocle) its view, only when it changed: the rectangle, the stack's desktop, the member to stay above (the engine's active member), the tabs (window and caption) and the selected index. A bar is hidden while its stack is off screen, in monocle, with tiling off and while one of its members is dragged by its title bar, and destroyed when the stack goes. Its input comes back through `TabBarHandlers` and runs on the controller's next tick, along the keys' paths: a click activates the member (KWin's activation makes it the tab shown; for the window that already has focus the controller sends the `focus` itself, `KWIN-NOTES.md` 89), a middle click or the close button calls `closeWindow()`, the wheel (a notch per tab, down for the next) asks `cycleTarget` for the stack under the pointer rather than the focused one, and a tab dropped further along the bar sends `reorderTab`, which moves it in the stack and keeps the tab shown. The bar covers the header tile's window area (the tile less its padding, as KWin pads windows) and reaches down to the members' frames (`Driver.tabBarRect`), so bar and member read as one block; the focus frame and the selection highlight go round both. Members' captions are watched, so a title change reaches its tab (a new title doesn't rebuild the tabs, so a drag on one goes on).

*Dragging a tab out (built):* a tab dragged more than a grid unit out of its bar is dragged out. The bar keeps the pointer while the button is held (KWin moves no pointer focus then, `KWIN-NOTES.md` 115), so it reports each motion's global position, and whether the pointer is back over the bar, through `TabBarHandlers.dragOut`, and the release through `dragEnd`. The controller feeds these to the same `Drag` as a window moved by its title bar (`drag.ts`, a `DragSource` of kind `tab` instead of `move`): the zone query once per tick, KWin's outline of the predicted frame (which, with no KWin move, nothing else hides, 119), Toggle Float, and on release the same drop, cancel or float outcome. The member stays in its tile, shown or hidden, until the release, and the bar stays up; a drop takes it out of its stack into the zone (another window's edge, its middle, a group's band, another output: §10 Z19, Z20), and it gets focus. Dropped floating (Toggle Float, or over a workspace with tiling off) it floats under the pointer at its own size. Back over its own bar no outline shows, and a release there cancels and reorders the tab as a drag along the bar does. Escape cancels: the bar registers a global shortcut on Escape only while the drag lasts (a session shortcut, unregistered after, 117), since a bar never has keyboard focus and a lasting binding would take Escape from every application (86). A ghost (`TabGhost.qml`), an input-transparent internal window in the overlay layer with the tab's icon and title, follows the pointer while the tab is away from the bar and goes on release. A window drag can't be started from a script, and needn't be.

**Tab-bar window (spike S4, `KWIN-NOTES.md` 38–42, 46):** a QML `Window` created by the script with `Qt.FramelessWindowHint | Qt.BypassWindowManagerHint` (no title bar, and KWin doesn't place it), positioned over the header tile in global logical coordinates. Like every internal window it is never activated, never takes keyboard focus, and isn't in Alt+Tab, Overview's window grid or the task manager. Internal windows sit in KWin's overlay layer, above every window, so the bar declares `property bool __kwin_outline: true` (the private marker KWin's own outline uses), which puts it in the normal layer. The bar (it owns its window, as `FocusFrame.qml` does) then calls `workspace.constrain(visibleMember, bar)` and moves the constraint (`unconstrain` the old member) when the visible tab changes; a bar shown again starts on top of the layer, so it raises the windows stacked between the member and itself over it (`KWIN-NOTES.md` 112): KWin keeps the bar directly above that member within the same restack, under any floating window raised over the stack and over the stack again when it is raised. There is no re-raise on stacking changes. Clicks, middle clicks and scrolling reach the bar without restacking it or activating anything, so a tab click activates its member, which raises the stack. The bar is recreated after an output scale change, because an internal window keeps the device pixel ratio it was created with. Internal windows start on every desktop, so Overview's desktop bar would draw a stack's bar on every desktop's thumbnail (S4 human check); the driver sets the bar's `desktops` to its stack's desktop, which also keeps it from being drawn or clicked elsewhere (spike S7, `KWIN-NOTES.md` 65), and updates it when the stack moves desktop. If a future KWin drops the marker (the driver can check `window.layer`), the fallback is the overlay layer with the bar hidden while a floating window overlaps it. The controller moves and resizes the bar on every tick where its rectangle changed, and a tick follows every change of a member's geometry (`frameGeometryChanged`), of the tiles and of the outputs (after which the driver writes the header's height back), not only when the bar is created: the human check found a bar left behind when its window moved after it was placed. Over the bar the pointer keeps the normal arrow, as over Plasma's title bars (human check).

**Tab-bar accessibility (spike S7, `KWIN-NOTES.md` 64):** internal windows are on the AT-SPI bus, and the bar's window (a frame there) is captioned "Tabs" (translated, `i18nd("tessellate", …)`: KWin's QML engine has KDE's i18n functions, 116); it is shown under a caption unique to its stack until KWin has it, which is how the bar finds its KWin window (118). The bar declares `Accessible.role: Accessible.PageTabList` with each tab an `Accessible.PageTab` named after its window's title and `Accessible.selected` on the visible one. The bar never takes focus, so Orca reads it only by mouse or flat review; tab switches are announced through activation of the member, which Orca already speaks (S3 human check). On real hardware (Plasma 6.8.3) Orca read neither the tabs nor clicks on the bar; the user accepted that for v1. Tab switches are still spoken through the member's activation, and the roles stay, since they cost nothing and other assistive tools may use them.

**Title bars:** every member keeps its title bar, as every window does (decided: title bars are always kept, including in stacks; Decisions log), and the tab bar sits above the shown member's. A "Hide title bars in stacks" setting (`noBorder` on members, so the tab bar acts as the header, as in COSMIC) is not built.

**Keyboard:** Meta+S toggles the focused window between leaf and single-window stack. On a stack it unstacks, as COSMIC does: the members nest as a chain whose first split follows the stack's shape and later splits are columns, and the result is left selected (rules T1–T7). Meta+/ and Meta+Shift+/ cycle tabs; Meta+arrows leave the stack whole (D10). Meta+Shift+arrow moves a plain window into a neighbouring stack only when the window's parent group has exactly two children (first tab when moving right, last otherwise). Inside a stack, Meta+Shift+Left/Right reorder tabs, and moving past the end, or up or down, takes the window out and splits the stack's slot (rules S1–S3).

**Out of scope for v1:** stacks of floating windows (COSMIC supports these; planned for v1.1), and stacks spanning outputs.

**Long-term (optional):** native window groups in KWin core, with the decoration drawing the tabs, would let us retire the internal tab-bar window. Nothing in v1 waits for it (see Optional upstream contributions).

## Mouse interaction

Dragging a tiled window rearranges the layout with no modifier held, previewed by KWin's own snap outline. KWin already resizes a tile (and its neighbours) when you drag the edge of a window inside it (`m_tile->resizeFromGravity` in `window.cpp`); Tessellate reads the result back once the drag ends, as COSMIC would have resized, and keeps COSMIC's minimum window size (see Sizes).

**Drag-and-drop flow:**

1. `interactiveMoveResizeStarted` fires on a tiled window with `window.move === true` (not `resize`). The engine marks the node as *dragging*. Its slot stays in place, so the layout doesn't jump under the cursor. In the same motion, before the first step, KWin untiles the window: it leaves `tile.windows` and gets its pre-tile size back, while the tile stays (`KWIN-NOTES.md` 30, 31). The controller treats that untile as part of the drag, not as the user floating the window.
2. On each `interactiveMoveResizeStepped`, read `workspace.cursorPos` and ask the engine for a target with `Engine.dropTarget(ws, point, window)`, a pure query that returns the zone and the predicted rectangle (or null to cancel). The zones are cosmic-comp's `TargetZone`, applied to the real tiles (rules doc §10, cases Z1–Z22):
   - inside the middle third of a window or stack (both axes) → **join or create a stack**;
   - otherwise, towards the nearest edge of that window (as a fraction of its size) → **split** it in that direction;
   - in a band just inside a group's edge → along the group's axis, **insert** as its first or last child; across it, **wrap** the whole group;
   - in the gap between two children → **insert** between them (this is how users build groups of three or more);
   - an empty workspace → **initial placement**. Other outputs use the same zones as this one.

   The dragged window keeps its slot during the drag (unlike COSMIC, which closes it), and the drop is applied as if the slot had closed first, so the final tree is COSMIC's (Z18). COSMIC's 150/500 ms delay before a new zone takes effect is left to the controller, if wanted.
3. Show the predicted rectangle with `workspace.showOutline(rect)`, the same outline KWin draws for Shift-drag and edge snapping. KWin hides the outline after each step handler returns, so call `showOutline` on the next tick (`Qt.callLater`) after every step; only the zone lookup is skipped while the cursor stays in the same zone (`KWIN-NOTES.md` 34).
4. On `interactiveMoveResizeFinished`: `hideOutline()`, apply the drop in the engine, run the driver. Pressing the float shortcut (Meta+F) during the drag drops the window as floating, and hides the outline; a second press undoes it. Scripts can't read modifiers, so "Ctrl held at release" isn't possible, but global shortcuts do fire mid-drag (`KWIN-NOTES.md` 36). Releasing over its own slot cancels, and so does Escape: KWin then puts the window back in its slot before the finish signal (`KWIN-NOTES.md` 35).

**As built (`src/controller/drag.ts`):** a stack's tab dragged out of its tab bar runs the same drag, fed by the bar instead of KWin's move (Window stacks, Dragging a tab out). Steps only mark the drag moved; the controller's next tick reads `workspace.cursorPos`, takes the workspace on screen under it (the output containing the point, its current desktop), asks `dropTarget` once however many steps came in that turn, and passes the previous answer so that moving within a zone runs no new prediction. The outline is the predicted frame inside the root's padding (full at the work area's edges, half between tiles), the frame the window then gets. Over its own slot nothing is shown and KWin's edge or Shift outline is hidden too, since the drop undoes those. While a tiled window is dragged the driver leaves it out of its tiles, so a workspace that changes mid-drag (a window opens) is applied as usual with the dragged slot left empty, and the zones match the screen. On release: Escape is recognised by the window being back in the tile it started in (Shift snapping it back into that tile, which only the pointer over its own slot can do, counts the same and also cancels); a cancel or a drop on another output or desktop sends the window there with `sendClientToScreen` (or its desktops) as an expected arrival, as the keyboard moves do. KWin's top-edge maximise on release is undone by the drop like its quick tiles (`KWIN-NOTES.md` 97). A floating window's drag is KWin's own, as in COSMIC (it never gets tiling zones). Over a workspace with tiling off the window goes as KWin left it (COSMIC drops it floating there, Z-7); if KWin still counts it on the tiled output, it floats there. A window closed mid-drag ends the drag. COSMIC's 150/500 ms delay and 80 px hysteresis are not built; `make hw-check ARGS='--only ui-drag'` asks whether the outline tracks smoothly without them.

**Conflicts with KWin's built-in drag behaviour:** KWin untiles a window when its move starts, may trigger edge or corner quick tiling, and tiles to a custom zone if Shift is held (that modifier is hard-coded; [bug 513081](https://bugs.kde.org/show_bug.cgi?id=513081)). The design doesn't need any of this changed. Whatever KWin did during the drag, the driver's `Tile.manage()` call on drop puts the window where the engine says, and the engine's zone (not KWin's) decides the outcome. Spike S2 confirmed this: KWin's edge, Shift and Escape tiling all happen before `interactiveMoveResizeFinished`, so `Tile.manage()` there wins, and the next-tick `showOutline()` replaces KWin's quick-tile and Shift outlines (`KWIN-NOTES.md` 8, 32, 34).

**Richer preview (phase 5, optional):** if the plain outline doesn't feel COSMIC enough, swap it for an input-transparent QML overlay that draws an accent-tinted target, plus a tab ghost for stack targets. The engine API stays the same.

**Keyboard resize (Meta+Shift+Alt+arrows):** the arrow pushes an edge of the focused window, or of the selection, in that direction, with no resize mode (UX principle 3; COSMIC uses a Super+R mode). Meta+Shift+Alt+Right moves the right edge right if there's a neighbour on the right (grow), otherwise it moves the left edge right (shrink). The other arrows work the same way. Which split moves follows COSMIC's rule (R1–R8): the nearest ancestor running in that direction with a neighbour on that side, changing only the two children either side of that split, and never below COSMIC's minimum window size (360×240 logical px, the engine option `minWindowSize`; unlike COSMIC, which checks only the two children, the engine also keeps every window nested inside the shrinking child at the minimum). The engine computes the new weights and the driver writes them, so keyboard and edge resizes give the same tree. The step defaults to 48 px, and holding the keys repeats. KWin's own edge drag is read back into the weights; it moves one boundary, and a nested group whose outer edge moved is rescaled as in COSMIC (spike S8, `KWIN-NOTES.md` 67; see Sizes above). COSMIC uses Super+Shift+Alt+arrows to move windows between displays; here, Meta+Ctrl+Alt+arrows covers that instead (as does Meta+Shift+arrows past a screen edge).

## Keyboard shortcuts

COSMIC's bindings collide with several Plasma defaults. The plan is an opt-in "COSMIC key preset" that takes over those keys and falls back to the original Plasma action whenever tiling is off or there's nowhere to go. All actions are registered as global shortcuts (a `ShortcutHandler` per entry of `src/controller/shortcuts.ts`, made by `main.qml`; `KWIN-NOTES.md` 83), named `Tessellate …` (for example `Tessellate Focus Left`), so they appear in System Settings → Shortcuts → KWin as "Tessellate: …" and can be rebound like any Plasma shortcut. KGlobalAccel records them with no declared default, so "Defaults" there unbinds them.

**Fallback rule:** a shortcut taken from Plasma calls the original action when ours has nothing to do. For example, Meta+Left on a desktop with tiling off calls `workspace.slotWindowQuickTileLeft()`, and Meta+Shift+Right on a maximised window calls `slotWindowToNextScreen()`. Users lose nothing by applying the preset.

| Action | Binding | Plasma 6.8 conflict ([tested](docs/plasma-shortcuts.md)) | Fallback when not applicable |
| --- | --- | --- | --- |
| Toggle tiling on this desktop | Meta+Y | None | — |
| Focus left/down/up/right | Meta+arrows | Meta+arrows = quick tile | Quick tile |
| Move window or selection within its screen (never to another screen, D8) | Meta+Shift+arrows | Meta+Shift+Left/Right = move to previous/next screen | Floating windows: nudged 48 px (D12). Tiling off, maximised or unmanaged windows: move to previous/next screen. Tiled ones at the edge of the layout stay put |
| Move window or selection to the screen in that direction, from anywhere | Meta+Ctrl+Alt+arrows | None | Floating windows move to that screen too, keeping their relative position; no screen that way = no-op |
| Move window or selection to adjacent desktop | Meta+Ctrl+Shift+arrows | Same keys = KWin's "Window to Desktop Left/Right/Up/Down" | KWin's own action (floating windows, tiling off) |
| Resize window or selection (floating windows too, D12) | Meta+Shift+Alt+arrows | None | — |
| Grow / shrink selection | Meta+U / Meta+Shift+U | None (Meta+Ctrl+U belongs to the Invert effect, off by default) | — |
| Monocle on/off for this screen | Meta+M | None | — |
| Next / previous (stack tab, or window in monocle) | Meta+/ and Meta+? (registered as Meta+?: KWin reports Shift+/ as ?, so a Meta+Shift+/ binding never fires on US layouts) | None | — |
| Float / tile window or selection | Meta+F | None (COSMIC's Super+G would take Overview's grid, Meta+G) | — |
| Toggle stack | Meta+S | None (Meta+Shift+S is Spectacle) | — |
| Toggle orientation | Meta+O | None (Meta+Shift+O belongs to the Minimize All script, off by default) | — |
| Swap window or selection with the window in that direction (D14) | Meta+Ctrl+Alt+Shift+arrows | None | — |

The conflict column was checked in spike S5 against a fresh Plasma 6.8.3 session: KWin, plasmashell and its default panel, the kded modules, PowerDevil, KRunner, Spectacle and the apps that declare launch keys, plus every KWin effect and script that is off by default. [docs/plasma-shortcuts.md](docs/plasma-shortcuts.md) has the full map, and `test/integration/spike-s5-shortcuts.itest.ts` fails if a Plasma update changes any entry in the column.

**No HJKL keys (decided):** COSMIC also focuses with Super+HJKL, but Meta+L is Plasma's Lock Session key, with no usable fallback (its only other key is the rare ScreenSaver key; spike S5). Tessellate focuses with the arrow keys only, and users who want vim-style keys can bind them in System Settings.

**Behaviour of each action** (`src/controller/actions.ts`). They act on the workspace of the active window (else the active screen's current desktop), on the selection there if any, else on the active window. The desktop or a panel is no active window: focus onto a screen with no window activates plasmashell's desktop there (`KWIN-NOTES.md` 139), and the keys go on from that screen. Tessellate "has nothing to do" when tiling is off there or the active window isn't one it tiles (floating, parked, or not managed), except that move and resize act on a floating window it manages (D12); then:

- Focus: the tree walk (`focusTarget`), or a floating window nearer that way, and from a floating window the nearest window that way (D15), ending any selection; from a selection at the edge, its edge window (D11); otherwise past the edge, the most recently focused window on the screen in that direction (KWin's own rule for "the screen to the left", `Workspace::findOutput`, without wrapping), or KWin's Switch to Screen if it has none; no screen that way, nothing. Fallback: Quick Tile in that direction, for a window Tessellate neither tiles nor floats on a desktop with tiling on. In monocle the arrows cycle, unless a floating window is that way.
- Move: within the tree (`move`, which regroups at the edge of the layout); at the edge, nothing: it never leaves the screen (D8). The active floating window (one Tessellate manages, floating on a desktop with tiling on) is nudged 48 px that way instead, clamped to its screen's work area; holding the keys repeats (D12). Fallback: Window to Previous/Next Screen for Left/Right; Up and Down have no Plasma action.
- Move to screen (Meta+Ctrl+Alt+arrows): `moveTo` the screen in that direction, from anywhere, then `sendClientToScreen` for each moved window as an expected arrival; a floating window, or any window with tiling off, goes there through `sendClientToScreen`, keeping its relative position. No screen that way: nothing.
- Move to desktop: `moveTo` the desktop in that direction in Plasma's grid (wrapping only with KWin's "navigation wraps around", as KWin's own action does), each window's desktops set as an expected arrival, then that desktop is shown. Fallback: KWin's Window One Desktop in that direction.
- Resize (48 px), grow and shrink the selection, flip, stack: the engine command, when there is something tiled to act on; no fallback. Resize on the active floating window pushes its frame's edge that way by 48 px, as for tiles: it grows towards free space up to the work area's edge, and with none left shrinks from the opposite edge, never below the larger of its minimum size and 360×240 (D12). The selection highlight goes around the bounding box of the selected windows' frames, and the focus frame is hidden while it shows.
- Next and previous: `cycleTarget`, then activate. Monocle: per workspace, also on an empty one.
- Swap (Meta+Ctrl+Alt+Shift+arrows): the engine's `swap`: the selected node (the selection, else the focused window or its whole stack) and the window the focus walk finds that way trade places, each tile keeping its size; focus and the selection stay with what moved, so pressing again moves it on. At the edge of the tree, in monocle, on a floating window or with tiling off: nothing, and no fallback (D14).
- Toggle tiling, monocle (also each step it cycles) and growing or shrinking the selection say their result on Plasma's OSD (Visual integration).
- Float: floats the selection's windows, or the active tiled window, and raises them; KWin gives each its pre-tile frame back when the driver lets go of it, and where that frame has a tile's size (a window moved to another screen while tiled, or a slow client's late acks, `KWIN-NOTES.md` 81, 101) the controller puts back the window's own size: its last frame while it floated. On a window the user floated it tiles it again, placed as a new window. A window the rules float (dialogs, fixed size) stays floating.
- Toggle tiling: a per-workspace flag in the engine. Off: the layout is null, the tree is kept (windows that arrive meanwhile are placed in it, untiled), and the driver puts back that root's user layout. On: the root is snapshotted again and the tree tiled as it is.

Stacks and monocle change the engine's layout and KWin's tiles (a header and a body tile, one tile for monocle), but every member stays visible until the stack ticket hides the inactive ones.

**Applying the preset:** the keys with no conflict are bound as soon as the script is enabled: Meta+Y, Meta+Shift+Alt+arrows, Meta+Ctrl+Alt+arrows, Meta+U, Meta+Shift+U, Meta+M, Meta+/, Meta+?, Meta+S, Meta+O, Meta+F (float) and Meta+Ctrl+Alt+Shift+arrows (swap). The three groups of arrow keys that collide with Plasma (focus, move, move to desktop) are registered with no key and need the preset (Phase 6) or a binding of the user's own. Because tiling is on by default, a first-run dialog recommends applying it. With the user's consent, it rebinds the conflicting KWin actions through KGlobalAccel's D-Bus interface and records the originals so "Restore Plasma shortcuts" can undo it.

*Built (Phase 6):* the preset gives Focus Meta+arrows, Move Meta+Shift+arrows and Move to Desktop Meta+Ctrl+Shift+arrows (`Shortcut.preset` in `shortcuts.ts`; no HJKL). Float has its own default key, Meta+F, which Plasma doesn't use, rather than COSMIC's Super+G: Overview's grid keeps Meta+G. The user sees the preset as "tiling keys": no user-facing text names COSMIC. The consent dialog (`KeyPresetDialog.qml`, an internal window in Plasma's theme) lists each key, what it does now and what it will do, and offers Apply, Not Now (asked again at the next start) and Don't Ask Again; Tessellate opens it once on its first start, unless already answered or applied, and on the "Tessellate: Apply Tiling Keys…" action; "Tessellate: Restore Plasma Shortcuts" undoes it. Both actions have no key: KRunner's Shortcuts runner runs them by name (`KWIN-NOTES.md` 138), which the dialog tells the user for Restore, and the applet can trigger them; KWin's generic settings page for scripts is a Qt Designer form whose widgets are only tied to settings (`KWIN-NOTES.md` 131): it can't run an action, so the settings page has no buttons for them. Apply works out from KGlobalAccel's live bindings which actions have each preset key (any component, so a user's own binding of one of them is found too) and takes only that key from each (`keypreset.ts`); it first writes the record of every change (keys before and after) to Tessellate's state file, `tessellaterc` `[KeyPreset]`, and checks it is saved, then sets the keys as System Settings does (`setForeignShortcut`, removals first; `KWIN-NOTES.md` 135), checks KGlobalAccel has them, and marks the record complete. Restore gives each taken key back and takes Tessellate's off, from the record and the bindings now: a half-made apply restores exactly, a change made since is kept, and a key another action has meanwhile stays with it. An action with a multi-key sequence is never changed (the D-Bus calls a script can make set single keys), nor one in a non-default KGlobalAccel context. An internal window takes no keyboard focus (137), so the dialog is used with the pointer (docs/questions.md Q8). Tests: `keypreset.test.ts`, `keypreset-dbus.test.ts`, `key-preset.itest.ts` (Plasma's real bindings, real key presses), `key-preset-dialog.itest.ts`; hw-check `ui-key-preset`.

**Discoverability:** COSMIC's applet lists the tiling shortcuts; ours does too (*built, Phase 6*): the panel applet's popup lists every Tessellate action with the keys it has now, read from KGlobalAccel while the popup is open, so a key rebound in System Settings shows (the four directions of an action as one row, "Meta+Alt+Shift+arrows", when their keys agree), and has the tiling keys' Apply and Restore. A full-screen "Show shortcuts" overlay (an input-transparent QML window) is not built.

## Visual integration

Most of the native look comes for free once windows are genuinely KWin-tiled. Plasma 6.8 gives tiled windows square corners where their tiles meet the screen's edges with no gap ([Phoronix](https://www.phoronix.com/news/KDE-Plasma-6.8-Tiled-Windows)); with Tessellate's gaps they keep the decoration's rounded corners, which the focus frame follows (`KWIN-NOTES.md` 146; Colour and corners, below). KWin's padding provides the gaps, and the snap outline is KWin's own. We only draw what Plasma lacks, and always in Plasma's theme colours.

| Element | Source | Notes |
| --- | --- | --- |
| Gaps | KWin tile `padding` | One value; KWin applies it in full at screen edges and halves it between tiles, so inner and outer gaps are equal. Default 8 px |
| Corners, shadows, title bars | Breeze / user's decoration, unchanged | Title bars always kept |
| Drop preview | `workspace.showOutline()` | Native look; optional QML upgrade in phase 5 |
| Active-window highlight | Accent frame, KWin's Dim Inactive effect, or both | See below |
| Selection highlight | Same frame, drawn around the selected subtree | Thicker frame plus a translucent accent fill, so it can't be mistaken for focus |
| Move indicator | The selection's look, flashed around where a keyboard move put a node | After Move, Move to Screen and Swap: the stack or group the window or selection went into, else its new parent, the whole tiled area at the root; for a moment, then faded out (see below) |
| Stack tab bar | QML internal window with Plasma components | Follows colour scheme, accent and font settings |
| On-screen messages | Plasma's OSD service over D-Bus (plasmashell's `org.kde.osdService.showText`, `KWIN-NOTES.md` 121), called by `Osd.qml` with KWin's `DBusCall` | "Tiling on" and "Tiling off" (Meta+Y), "Monocle 2 of 5" (Meta+M, and each step while it cycles) and "Monocle off", "3 windows selected" (Meta+U, Meta+Shift+U, down to "1 window selected"); the same OSD as volume and brightness. Nothing for actions whose result is plain to see (moves, swaps, stacks, float, focus outside monocle). Texts are translated in the QML (`i18nd`; the bundle's module has no i18n, 122). Without plasmashell the call fails quietly |
| Floating above tiled | `workspace.constrain` of each floating window over each tiled one of its desktop | See below |
| Layout animations | `tessellate-anim` JS effect | See below |

**Active-window highlight** (setting: Border / Dim inactive / Both / Off; default Border):

- **Border:** an input-transparent QML frame (`Qt.WindowTransparentForInput`, tested in spike S4, `KWIN-NOTES.md` 9) in the Kirigami highlight (accent) colour, default 3 px. It is drawn inside the gap, so it never covers window content; the gap setting enforces a minimum of the border width plus 2 px. It follows the window during moves and is hidden for fullscreen windows and, round tiled windows, in monocle. It is `FocusFrame.qml`, an internal window made like the tab bar (normal layer, `workspace.constrain` directly above the highlighted windows, on their desktops, recreated after a scale change; `KWIN-NOTES.md` 74, 75), so a window raised over the focused one covers the frame too. KWin adds it on top of the layer each time it is shown (after monocle, a selection, a scale change, or a fade out on a focus change), so, like the tab bar, it raises the windows stacked between the highlighted windows and itself over it (`Stacking.qml`, shared with the bar; `KWIN-NOTES.md` 112). It never travels: around the same window it moves at once, in one geometry change, and on a focus change (a click or a key) it is shown afresh at the new window, fading in there; it fades in and out (`Kirigami.Units.shortDuration`, so it follows the animation speed) and starts on a window only once the window is in its tile (`KWIN-NOTES.md` 144). The selection highlight is the same component: a band twice as thick, the outer half in the gap and the inner half over the selection's edge, with a 20% accent fill over the selected windows.
- **Round floating windows:** the active window also gets the frame when it floats on a desktop with tiling on, if it is in the floating layer (a normal window or a dialog, never an OSD, a notification or a popup: `inFloatingLayer`, `src/controller/layers.ts`) and Tessellate manages it, whatever floats it (Meta+F, a dialog, a floating class, a fixed size, several desktops). It goes round the window's frame, so outside it over whatever is under it, and follows it at once, in one geometry change, whatever moves or resizes it: the app, Meta+Shift+arrows' nudges and Meta+Alt+Shift+arrows' resizes (D12), the end of a drag; with the effect on, it is already where the window glides to. It needs no tile: a new floating window gets it where it opens, which is where KWin placed it before announcing it, so there is nothing to wait for; but a window Tessellate is about to move gets it only once there (one floated by Meta+F, while KWin puts back its frame from before it tiled and Tessellate its own size; a tab dropped floating, while it goes under the pointer), unless the frame is round it already and so moves with it. It is hidden while the window is dragged or resized by the pointer (its edges then change on every motion, a frame behind the client), while it is fullscreen, and while it is maximised: the band would fall outside the work area, under the panels, off the screen's edges or onto the next screen, and a window filling the area needs no frame to be told apart (a maximised tiled window is parked, and has none either). In monocle it still goes round a floating window: monocle hides the frame round the one tiled window filling the screen, but a floating window is over that window, at its own size, and the keys go between them (D15), so which one has focus needs showing (open question Q13). It is kept right above its window like any frame (`Stacking.qml`), and the floating window above the tiled ones (Floating above tiled, below), so it is above the tiled windows and the floating windows under its own, and under the floating windows over it; round a tiled window it is right above that one and so under every floating window. Its corners are the window's (Colour and corners), Breeze's or square for a window drawing its own title bar, as for tiled windows (`KWIN-NOTES.md` 152).
- **Dim inactive:** loads KWin's built-in Dim Inactive effect through its D-Bus interface (`org.kde.kwin.Effects.loadEffect("diminactive")`), so users tune its strength in System Settings → Desktop Effects. It's global, so it also dims windows on floating desktops; the setting says so.
- Breeze's active and inactive title-bar colours add a third cue for free, since title bars stay on.

*Built (Phase 5):* kwinrc `[Script-tessellate]` `highlight` (`Border`, `DimInactive`, `Both` or `Off`, any case; anything else is `Border`) and `borderWidth` (whole logical px, 1 to 16, default 3; the gap stays at least the border plus 2 px, `gapFor`), read once at start (`src/controller/highlight.ts`; AGENTS.md, Settings, says how to set them before the settings page exists). `Border` and `Both` draw the focus frame; `DimInactive` and `Off` don't. The selection highlight shows in every mode, since it is how a selection is shown. `DimInactive` and `Both` load the effect through `Effects.qml` (`DBusCall` to `org.kde.kwin.Effects`) and never touch the user's own choice: at start Tessellate asks `isEffectLoaded("diminactive")`; loaded already, the effect is the user's and is left alone; not loaded, Tessellate loads it and owns it. On dispose it unloads it only if it owns it (or asked KWin to load it and the reply hasn't come) and kwinrc `[Plugins] diminactiveEnabled` isn't true by then, which is what System Settings writes when the user turns it on meanwhile (`KWIN-NOTES.md` 128, 129). Loading over D-Bus isn't saved, so nothing is left after a crash. The effect dims every inactive normal window, internal ones included, but not popups, so the focus frame and the selection highlight are tooltip windows (`Qt.ToolTip`, still in the normal layer) and keep their accent colour in `Both`; the tab bars take input, so instead each is kept above (which the effect also skips, still in the normal layer) while its stack's window is the active one: the active stack's bar isn't dimmed, an inactive stack's is, with its window (`KWIN-NOTES.md` 130).

**Move indicator:** after a keyboard move of a tiled window or selection (Move, including D8's regroup; Move to Screen; Swap, D14), the node it went into flashes: the stack it joined or whose tabs it moved in, or the group it was merged into; else its new parent group; at the root, the whole tiled area (`Engine.moving` before the command, `Engine.destination` after it). It is a third `FocusFrame.qml`, in the selection's look (a band twice the border, a 20% accent tint), titled "Tessellate destination", so it is input-transparent, a tooltip Dim Inactive leaves alone, and kept directly above the destination's windows on their desktop like the other frames; it never replaces the focus frame or the selection highlight, which stay as they are (the selection may be on the moved node itself, D9). The controller (`src/controller/indicator.ts`) computes its rectangle from the engine's (the windows' frames once KWin has applied the layout: the node's rectangle less the gap, in full at the work area's edges and half between tiles), so it shows at once where the windows are going, tab bars included, while they glide there. `FocusFrame.flash()` shows it for `Kirigami.Units.veryLongDuration` (400 ms at normal speed), then fades it out over `longDuration` (200 ms), fading in over `shortDuration`, so it follows the animation speed; with animations off (Instant, `shortDuration` 0, `KWIN-NOTES.md` 134) it shows for 400 ms and goes at once rather than not at all, since it is a report, not an animation. A second move meanwhile moves it at once and starts its time again; two in one tick flash once, where the last went. It shows whatever the `highlight` setting, as it reports an action, not focus; not in monocle, nor for a workspace off screen. Moves to another desktop and drags don't flash it (above). Open question Q7 (`docs/questions.md`) asks about the duration and the setting.

**Floating above tiled:** as COSMIC draws its floating layer over its tiling layer, every window Tessellate floats on a desktop with tiling on (floated with Meta+F, dialogs and other transients, floating classes, fixed-size windows, windows on several desktops) stays above that desktop's tiled windows on its screen, however they are clicked or activated (`src/controller/layers.ts`). The controller keeps one `workspace.constrain(tiled, floating)` per pair, made and removed each tick as windows tile, float, open, close and move: KWin applies them in the restack that raises a tiled window, so nothing flickers, and the floating windows keep their own order (`KWIN-NOTES.md` 140). Keep Above would do it too, but is the user's own state, shown in the window menu and the task manager, moves windows above panels and every screen, and turns off Dim Inactive for them (143). Left out: a tiled window the user keeps above and a floating one kept below (constraints cross layers, 142), a floating window maximised or fullscreen (it would hide the tiles for good; it stacks as KWin stacks it), a tiled window while it is dragged, and a dialog over its own parent, which KWin keeps above itself with the same pair (unconstraining it would remove KWin's, 141). The focus frame, selection highlight and tab bars stay directly above their windows and so below floating windows (`Stacking.qml` raises those over them); the focus frame round a floating window is right above it, so over the tiled windows (`KWIN-NOTES.md` 152). With tiling off on a desktop, and when Tessellate stops, the constraints go, and the floating windows are raised bottom to top so they stay where they were on screen (KWin's own order would drop them under windows activated since, 140).

**Animations:** KWin animates maximising (the built-in `maximize` effect), but not other geometry changes (`KWIN-NOTES.md` 14), so without it tile layout changes snap at once. `tessellate-anim` is a small JavaScript effect (no C++, so no rebuild per release), written in TypeScript (`src/effect`: the decisions in `anim.ts`, unit-tested with a fake KWin; the KWin glue in `main.ts`) and bundled by esbuild as a plain ES2016 script, so it shares the script's type checking, lint and tests. On `windowFrameGeometryChanged` it animates the window from the old rectangle to the new one, the same technique as the maximise effect: KWin's `Size` (scaling about the centre) and `Position` (the centre as an absolute point) with an OutCubic curve, for `animationTime(250)` ms, so it follows the global animation speed and Instant turns it off. Both values are absolute, so a change mid-animation retargets them from what is shown now and nothing jumps (`KWIN-NOTES.md` 124). It skips: every window while the user moves or resizes any window (neighbours follow a resize edge) and for 300 ms after a resize (the client's late acks); fullscreen windows and fullscreen changes; maximise changes (left to the built-in effect, marked by `windowMaximizedStateAboutToChange`, 123); minimised windows and unminimising (Squash's); a window's first tile placement after it opens (the opening effect's); windows not visible; dialogs and other non-normal windows, internal windows (the focus frame and tab bars move at once) and outlines; and changes under 3 px. A window closed mid-animation just goes. A drop is animated: once the move ends, the dropped window and its new neighbours glide into their tiles. Effects can't see script state, except through the S7 bridge (one of the script's internal windows, `KWIN-NOTES.md` 59), which tessellate-anim doesn't use: it animates any non-interactive geometry change of a normal window, Tessellate's or not, as community geometry-change effects do. That is good enough for v1 and needs nothing from KWin (upstream contribution 5 would narrow it). Tessellate asks KWin to load the effect when it starts (`AnimEffect.qml`, D-Bus `loadEffect`, unless `animations` is off) and unloads it when it stops if it loaded it; it never depends on it (`AGENTS.md`, The animation effect). The focus frame moves at once to the final frame, so during a glide it already shows where the window lands.

**Colour and corners** (settings `useAccentColor`, `borderColor`, `borderRadius`; AGENTS.md, Settings): the focus frame, the selection highlight and the move indicator (all `FocusFrame.qml`) are in the accent colour unless a custom colour is set. By default their corners match the windows'. Plasma 6.8 squares a tiled window's corners only where its tile touches the screen's edges, and Tessellate's tiles always have padding, so Breeze keeps rounding the windows Tessellate tiles (`KWIN-NOTES.md` 146). A script can't read a window's corner radius (145), so `src/controller/corners.ts` works it out as Breeze draws it (2.5 × the decoration's small spacing, from the title font: 5 px by default; the bottom corners square only without borders and with RoundedCorners off), from kwinrc, breezerc and the title font, which `Config.qml` reads live; another decoration, and windows that draw their own title bar, get square corners, which never cover a window. Each corner of a frame takes the radius of the window whose corner it is: the band goes round it concentrically (its radius plus the band's width), and a stack's tab bar, which is square, and an empty corner of a selection stay square. The tab bar keeps square corners: rounding it would need its hover and tab highlights clipped to the curve, for little gain.

**Theme compliance checklist** for every QML surface: Kirigami units for spacing and sizes, `Kirigami.Theme` colours only (no hard-coded hex), respects "Animation speed" (`Kirigami.Units.longDuration` scales with the global setting), RTL layout, scale factors 1.0 to 3.0, high-contrast colour schemes.

*Checked (Phase 5):* the focus frame, selection highlight and move indicator, the tab bar and the dragged tab's ghost use Kirigami units, `Kirigami.Theme` colours (the Header set for the bar and ghost, the highlight colour for the frames, unless the `borderColor` setting replaces it, and the selected tab) and `Kirigami.Units.shortDuration` for every fade (the move indicator: `veryLongDuration` shown and a `longDuration` fade out, with the same fallback for Instant; the frame component's theme checks cover it); the only fixed pixel widths are the focus border (the `borderWidth` setting, drawn in whole device pixels) and the ghost's one-pixel hairline, as Kirigami's separators are. In right-to-left languages the tabs run from the right, each with its icon on the right, and the ghost is held by its right end. `test/integration/theme.itest.ts` renders the bar, the frame and the ghost right to left (Qt's `-reverse`), with a high-contrast colour scheme (a test fixture: Plasma 6.8 ships none) and at scales 1, 1.5, 2 and 3, and checks their layout and colours against `Kirigami.Theme`; screenshots in `test-artifacts/theme-*/`.

## Settings, panel toggle and saved state

Settings live where Plasma users expect them: the script's Configure button under System Settings → Window Management → KWin Scripts, plus a panel applet for the everyday toggle. Scripts can't write their configuration (KWin's `readConfig` only reads), so what changes at runtime (which desktops are tiled, monocle, the trees) is kept in a state file of the script's own (Saved state, below).

**Script settings** (KConfigXT `main.xml` + `config.ui`, shown by KWin's generic page for scripts, `kcm_kwin4_genericscripted`; done in Phase 6, keys in `AGENTS.md`, Settings):

- Gap size (default 8 px; at least the border width plus 2, which the page says)
- Active-window highlight: Border (default) / Dim inactive / Both / Off; border width (the page says Dim inactive is global and tuned under Desktop Effects)
- The frames' colour: the accent colour (default, following the colour scheme) or a custom `#rrggbb`; their corner radius: "Match the windows" (default) or 0 to 32 px
- New windows join the active stack (on by default, D4)
- Meta+Shift+arrows past the edge of the layout move on to the next screen (off by default, D8)
- Animate layout changes (on)
- Keyboard resize step (default 48 px) and the smallest tiled window (360×240, COSMIC's)
- Floating exceptions: a list of window classes (app ids) or resource names, on top of the automatic rules (dialogs, transients, utility and splash windows, fixed-size windows, Plasma's own popups)
- Debug logging (every engine command to KWin's output)

Not on the page yet: tiling on chosen desktops and outputs only (per-desktop tiling is a runtime toggle, kept across logouts in the saved state), and "follow windows moved to another desktop".

Applying them: the page's Apply writes kwinrc and tells KWin nothing (KWIN-NOTES.md 132), and a script's `readConfig` reads KWin's cached copy, so Tessellate reads kwinrc itself (`Config.qml`, QtCore `Settings`, checked once a second) and applies each change at once through `Controller.configure`: no restart, the layouts kept.

**Panel applet (`tessellate-toggle`)**, modelled on COSMIC's tiling applet: a tile icon whose state shows whether the current desktop is tiled; a click toggles it; the popup has "Tile this desktop", "Tile all desktops" (not built, below), gap and hint quick settings, and the shortcut list. The applet talks to the script with no custom IPC: it calls KGlobalAccel's `invokeShortcut` over D-Bus for the script's registered actions. To *show* state, it reads the saved state (below; the file, key and JSON shape are in `AGENTS.md`, Saved state) with QtCore's `Settings`, as `Config.qml` reads kwinrc: `sync()` every second or so while it is shown re-reads the file only when it changed (a `stat`, `KWIN-NOTES.md` 150), and the entry for its screen's output, the current desktop and activity says whether tiling is off there. Tessellate writes within a second of a flag changing, so the icon follows Meta+Y within that and the poll interval. There is no change signal: scripts can't emit D-Bus signals and QtCore has no file watcher type (`FolderListModel` watches a folder, but reloads its whole listing on every change in it, 150).

*Built (Phase 6;* `AGENTS.md`*, The panel applet):* `applet/`, id `org.tessellate.toggle`, "Tessellate Tiling", with its logic in `src/applet` (unit-tested, bundled by `make build`). The icon is the applet's own symbolic SVG, drawn in the theme's text colour: tiles while tiling is on, overlapping windows while it is off, outlined tiles while Tessellate isn't running (`Scripting.isScriptLoaded`, polled with the file) or its file can't be read. A click (Space or Enter with keyboard focus) triggers "Tessellate Toggle Tiling" with `invokeShortcut` through plasma-workspace's `org.kde.plasma.workspace.dbus` QML module, which Plasma's and KDE Store applets use (`KWIN-NOTES.md` 155); the action acts on the active window's workspace, which with several screens may not be the panel's (`docs/questions.md` Q12). Until the file shows the toggle (Tessellate writes within a second; the applet polls faster for 3 s after a click), the icon shows what it should give, so a click answers at once. The popup opens from the context menu (Tiling Options…; a click toggles, as COSMIC's panel button doesn't: Q12), from the applet's own shortcut, or inline on the desktop: "Tile this desktop"; gap, highlight and animations, written to kwinrc with `kwriteconfig6` through Plasma5Support's executable engine (`KWIN-NOTES.md` 156; QSettings never writes KConfig's files), which Tessellate applies within a second; Configure… (Tessellate's settings page, `kcmshell6` through KCMUtils' `KCMLauncher`); the tiling keys' Apply and Restore; and the shortcut list (Keyboard shortcuts, Discoverability). "Tile all desktops" isn't built: Tessellate has no action for it. Keyboard: every control in order with Tab, the shortcut list one stop walked with the arrows; screen readers get the state in the icon's name and a name for every control; layouts mirror right to left; colours are the theme's. Tests: `src/applet/*.test.ts`; `applet.itest.ts` (plasmashell in the session, the applet added to its panel, read on the accessibility bus: the icon follows Meta+Y and Tessellate stopping, a click and the popup's switch toggle tiling, the settings reach kwinrc and Tessellate applies them, the list shows a rebinding, Configure opens the page); `applet-look.itest.ts` (light, dark, high contrast, right to left, with screenshots); hw-check `ui-applet`.

**Saved state** (`src/controller/memory.ts`, `saved.ts`; `contents/ui/StateFile.qml`, which also keeps the key preset's record): what Tessellate remembers across logouts and restarts, in `$XDG_STATE_HOME/tessellate/state.ini` (`~/.local/state`), key `state`, one JSON document with a `version` (1). Per workspace, keyed by activity id, output name and desktop id, which are stable across logins (`KWIN-NOTES.md` 151): tiling off (Meta+Y), monocle on (Meta+M), and the tree's shape (axes, weights, stacks with their active tab) with each window as its app id (`resourceClass`, the Wayland app id or X11 class, `KWIN-NOTES.md` 133). Defaults (tiling on, monocle off, a lone window) aren't written. Next to it, key `layouts`, the driver keeps the user's custom-tile layout of each root it has taken over (Driver, above).

- *Writing*: the controller hands the document to `StateFile.qml` (`save`) on the tick something kept changes (if its text changed), which writes the latest at most once a second (a write takes a few ms on KWin's thread, tens with the disk busy, 136) and on unload, with QtCore's `Settings` (a temporary file renamed over the old one: a crash leaves one whole file, 136). A tree is saved on any change except windows only leaving it (closed, maximised, fullscreen, minimised): at a logout windows close one by one, and the tree from before is the one to keep. A lock file left by a crash before Tessellate started makes the first write wait 31 s, when `Settings` can take it over, instead of blocking KWin on it (148); the key preset's writes, which must be on disk before it changes any shortcut, are refused meanwhile.
- *Reading*: once, at start. A missing, damaged, unknown-version or malformed file (or entry) is read as nothing saved, logged, and replaced on the next write; reading never throws (149).
- *Flags* go back on each workspace when it first exists (its first `setArea`), as toggles.
- *Trees* are matched by app id, conservatively: a saved tree comes back once its workspace's tree holds exactly its apps, as many windows of each, whatever order they opened in; then the engine's `restoreLayout` rebuilds it, the k-th window of an app in the current tree order taking the k-th place of that app in the saved one. A window the saved tree has no room for (another app, one more of an app, no app id), or the user arranging that workspace first (a move, resize, stack, flip, swap or drop), gives up on it, and the tree as it is is saved instead. Windows still to come leave it waiting, with nothing saved over it. So a login (or a script reload) with the same windows gets the same layout; any other mix gets the usual placement.
- *Resetting*: delete `~/.local/state/tessellate/` (with Tessellate stopped, or it writes again on the next change).

**No companion service in v1** (spike S9, `KWIN-NOTES.md` 136, 148–151; Q10): the plan had a small C++ D-Bus service, `tessellated`, to store this state and publish a `StateChanged` signal for the applet. A declarative script can keep the state itself, durably and atomically, under the XDG state folder, with no hard-coded path, and survive script reloads, KWin restarts and crashes; the applet can read the same file. That leaves the service only the change signal (replaced by polling a `stat`) and the key preset's undo record, which the script already keeps in `tessellaterc` through the same `StateFile.qml` (Keyboard shortcuts). Dropping it removes a distro-only, compiled package from v1; it can come back if the applet's polling proves not good enough.

## Testing strategy

Robustness comes from testing the engine exhaustively in isolation and the KWin integration headlessly in CI. Manual testing is kept for app quirks that can't be automated.

| Level | What | How | Runs |
| --- | --- | --- | --- |
| Engine unit | Placement, removal, moves, drop zones, stacks, parking, selection grow/shrink, monocle cycling order | Vitest on Node; fake windows | Every commit |
| Engine property | Random sequences of 200 operations (including selection moves across screens and desktops) keep the invariants: leaf rectangles cover the work area exactly with no overlap, no empty or single-child groups, weights sum to 1, every window appears exactly once, a selection is always an ancestor-or-self of focus, toggling monocle twice leaves the tree unchanged | fast-check | Every commit |
| Driver | Engine → KWin tile reconciliation, idempotence, own-echo suppression, expected-arrival handling | A fake tile tree that reproduces KWin's real `split`/`remove`/`manage` semantics as recorded in Phase 0 | Every commit |
| Integration | Real KWin with the script loaded; scripted windows open, close, move, drop, stack, select, and move to other screens and desktops | Headless `kwin_wayland --virtual` with two virtual outputs in a KDE CI container; a small Qt test client opens windows with given sizes, minimum sizes and transients; the script dumps tree + geometries as JSON over D-Bus in test builds | Every PR |
| Screenshots | Tab bar, focus and selection frames, drop preview, OSD | Screenshots from the headless session (KWin's screenshot D-Bus interface, with permission granted for the test session) attached to each UI PR for human review; image diffs against approved baselines | Every UI PR |
| App matrix | Firefox, Chromium/Electron, GTK4/libadwaita, LibreOffice, Steam + a fullscreen game, a Java app, XWayland apps, Dolphin/Kate | Manual checklist by a human per release candidate | Each RC |
| Environment matrix | Monitor hotplug, mixed scale factors (1.0/1.5/2.0), vertical monitor, 1–20 virtual desktops, Activities, lock/unlock, suspend/resume, KWin crash recovery | Scripted headless where the virtual backend allows (outputs disabled and enabled, scale and rotation at runtime, a stand-in logind for lock, unlock and PrepareForSleep, SIGKILL for a crash: `hotplug`, `screens-mixed`, `desktops-activities`, `lock-suspend`, `crash` itests); the rest by a human, `docs/manual-testing/environment-matrix.md` and hw-check's `env-matrix` | Every PR (scripted); each RC (human) |
| Performance | Window configures per operation (target: one per affected window), frame times with 20 tiled windows | `WAYLAND_DEBUG` counts per test window (`performance.itest.ts`); tick times from the debug log and configures with 20 tiled windows (`performance-load.itest.ts`); calls into the fake KWin as windows double (`tickcost.test.ts`); frame times on a GPU by a human | Every PR; frame times each RC |

Two regression sources get dedicated tests. First, anything that changes a tile's `layoutDirection` while it has children (Polonium's driver notes this breaks KWin's tiling, so it removes the children first). Second, every Polonium bug about vertical monitors and screen changes. Both are in: `layout-direction.itest.ts`, and Polonium #3, #54, #56, #79, #154, #177 (`screens-mixed`), #190 (`hotplug`) and #172, #182, #222 (`desktops-activities`); #235 (layouts keyed by connector name) is a human check.

**Performance pass** (Phase 7, 2 Dec 2026; how to measure: `AGENTS.md`, Performance). The configure target is met: each operation gives one configure to each window whose size, tile, focus or visibility it changes, and none to the others. KWin sends some of its own for the same events, which count: two as a window maps (the first, then focus, before a script sees the window), one for a change of focus, one for being hidden or shown (minimised, or its desktop switched away or back), and one for any change of tile, even between tiles of the same size (`KWIN-NOTES.md` 161). Where KWin's own goes out in the same turn as Tessellate's, they are one configure; where KWin sends it a turn earlier (focus as a window opens or closes), two.

Configures per window on two 1600×900 screens, the first holding `row[a, column[b, c]]` and the second `e` (as `performance.itest.ts` runs them; windows not named got none):

| Operation | Before | After |
| --- | --- | --- |
| KWin alone: a window opens / gets focus / its desktop is switched away and back | new 2, the one losing focus 1 / 1 each / 1 each | (KWin's own) |
| Open a window (it splits c) | c 2, new 3 | same: KWin's 1 and 2, plus the tile |
| Close it | c 2 | same: KWin's focus, plus the size |
| Meta+O, and again | b 1, c 1 | same |
| Meta+Alt+Shift+Right, Left (resize, D16 back) | a 1, b 1, c 1 | same |
| Meta+Shift+arrows within the tree, back (D16), out of the column | b 1, c 1 | same |
| Meta+Shift+Right regrouping (D8), Left back (D16) | a 1, b 1, c 1 | same |
| Meta+F (float, tile) | b 1, c 1 | same |
| Meta+S (stack, unstack) | b 1 | same |
| A window joins the stack | b 2, new 3 | same |
| Meta+/, Meta+? (tab switch) | the two members 1 each | same |
| The shown member closes | b 1, **c 2** | b 1, c none |
| Meta+M (monocle on, off) | a 1, b 1, c 1 | same |
| Meta+/ in monocle | the two shown and hidden 1 each | same |
| The shown monocle window closes | the next 1 | same |
| Meta+Ctrl+Alt+Right, Left (other screen) | b 1, c 1, e 1 | same |
| Move to Desktop Right, Left (c; the desktop switch hides a, b, e) | a 1, b 1, c 1, e 1 | same |
| Meta+Y off, on | a 1, b 1, c 1 | same |
| Meta+U, Meta+Shift+U (selection) | none | same |
| Meta+Shift+Left, Right with b and c selected | a 1, b 1, c 1 | same |
| gap 12 | a 1, b 1, c 1, e 1 | same |
| borderWidth, highlight, minimumWindowWidth, joinActiveStack | none | same |
| Drag b (KWin: focus, its pre-tile size) | b 2, c 1 | same |
| Drop it on a's left half | a 1, b 1, c 1 | same |

With 20 tiled windows (10 on each of two 1920×1080 screens) and 2 floating over each, every operation configured only the windows it changed, once each. Tessellate's tick times there (`performance-load.itest.ts`, software rendering on a shared CPU, one run):

| Operation | Windows changed | Ticks | Longest tick (ms) | Shortcut to last configure (ms) |
| --- | --- | --- | --- | --- |
| Focus Left, Right | 2 | 2 | 6–12 | 79–99 |
| Focus Left, Right, highlight Off | 2 | 2 | 2–8 | 52–80 |
| Meta+O, and back | 2 | 3 | 2–4 | 14–21 |
| Meta+Alt+Shift+Right, Left | 10 | 3 | 3–4 | 26–34 |
| Meta+Shift+Left, Right | 2 | 4 | 14–27 | 50–61 |
| Meta+M on, Meta+/, Meta+M off | 10, 2, 10 | 3–6 | 4–17 | 51–242 |
| Meta+Y off, on | 10 | 3–6 | 4 | 43–46 |
| Meta+Ctrl+Alt+Right, Left | 12 | 6 | 20–47 | 95–180 |

What the script itself does in a tick (engine, driver, controller) took 1–3 ms; most of the longer ticks is KWin making an internal window: the focus frame and the move indicator are shown afresh, as a new window, each time they go round other windows (`KWIN-NOTES.md` 144), and a tab bar's first showing took about 220 ms (in `performance.itest.ts`). Fixes: the floating layer read every window's properties once per floating × tiled pair each tick, now once per window (with 20 tiled and 4 floating windows per screen a focus change made 555 calls into the fake KWin, now 171; `tickcost.test.ts` fails if twice the windows cost more than 2.3 times the calls); an apply read every window's fullscreen state, now only its root's; a stack's shown member closing with focus made KWin focus a window beside the stack for a moment (two configures and the focus frame there and back), now the next member gets focus in `closed` (`KWIN-NOTES.md` 162). Not measurable headlessly, for the environment matrix: frame times on a GPU during each operation with 20 windows (KWin's FPS overlay or `perf`), whether the focus frame's and the move indicator's new windows cost a frame on real hardware (compare highlight Border and Off; `docs/questions.md` Q14), the tab bar's first showing, and how a layout change looks with the animation effect on.

## Development environment

Everyone, agents and humans alike, works in one devcontainer, and CI runs the same image. Inside it, a real KWin runs headless, so integration tests exercise actual KWin behaviour with no GPU, display or root access. The container and test harness are done and pass in the devcontainer (spike S6).

**The container** (`.devcontainer/`): an Arch Linux image, pinned by digest, because it ships each Plasma release within days. It contains KWin 6.8+, Breeze, Qt 6 (Wayland plugin, `qml` runtime, `qdbus6`), Xwayland, Mesa software rendering, D-Bus, `kpackagetool6`, Spectacle and libei, plus Node, npm, git and make. It runs as a non-root `dev` user with no extra privileges; `/dev/dri` can be passed in for GPU speed. A second image built from KWin master, for early warning of API changes, was planned for Phase 0 but is not built: CI runs the one image (`.github/workflows/ci.yml`); it is a Phase 7+ item.

**How KWin runs in tests:** each test file gets its own session: a private D-Bus bus, fresh config folders (animations off, focus-stealing prevention off), and `kwin_wayland --virtual` with the outputs, size and scale the test asks for. Isolated sessions mean test files run in parallel and never inherit anyone's desktop settings.

**The test harness** (`test/harness/`, TypeScript):

| Piece | What it does |
| --- | --- |
| `KWinSession` | Starts and stops the session; loads scripts over D-Bus (`/Scripting`); triggers any global shortcut over D-Bus, exactly as a key press would |
| Probe script | A tiny KWin script that reports KWin's own state (outputs, desktops, windows, tile trees) as JSON on every change. Tests assert on what KWin did, not on what our code believes |
| `probe.waitFor(predicate)` | Waits for a matching state instead of sleeping; on timeout the error shows the last state |
| `openTestWindow` | Opens a real Wayland window via Qt's `qml` runtime: size, minimum size, fixed size, or with a transient dialog |
| `screenshot` | Saves a PNG of all outputs through Spectacle, for PR review and image diffs |
| `inputFor(session)`, `pointerDrag` | Real emulated pointer and keyboard input through KWin's EIS plugin (libei), via a small C helper: move, click, drag with modifiers, key presses. Each call returns once KWin has processed it |
| `npm run session` | Starts a long-running headless session for manual spikes and prints the environment to attach clients and `gdbus` |

**Commands:** `make test` runs unit tests (quick, no KWin), `make itest` runs integration tests (slower), `make lint` runs ESLint (with the layer-boundary rules), `reuse lint`, and mypy and ruff for the Python tools, and `make ci` runs all of these plus the type check and the bundle build, which is exactly what CI runs. Logs and screenshots land in `test-artifacts/<session>/` and are uploaded from every CI run for reviewers.

**Limits of a container,** covered by humans on real hardware: timing and smoothness on a real GPU, monitors plugged in and out at runtime (the virtual setup fixes the outputs at start), Overview, Alt+Tab and screencasts with hidden stack windows, and overall feel.

## Roadmap

Eight phases, each ending in a gate a human signs off. Stacks and monocle come after the core is daily-drivable. Phase 1 (the engine) runs in parallel with Phase 0, because the engine imports nothing from KWin and its `Stack` node doesn't depend on how members are hidden. Phase 0 is a hard gate for everything that touches KWin: no driver code until S1 is complete, and no stack or monocle driver or UI code until spikes S3, S4 and S7 have chosen the hide/show and tab-bar approach. Rough total: 3–4 months, set by review capacity rather than coding.

**Stacks and monocle follow a daily-drivable core; humans sign off every gate.** AI agents implement and a human reviews every PR. Sizes are relative; about 3–4 months in total.

```mermaid
flowchart TB
    p0["<b>Phase 0 · Spikes and setup</b> (size S)<br/>Spikes run headless by agents, real-hardware checks by a human: tile API, drag,<br/>stack and monocle hiding, tab-bar stacking, shortcuts, headless CI"]
    g0{{"Gate: stack approach chosen, API notes recorded (signed off 1 Dec 2026)"}}
    p1["<b>Phase 1 · Engine</b> (size M)<br/>n-ary tree, placement, removal, parking, selection, directional queries,<br/>drop zones; unit and property tests"]
    g1{{"Gate: property tests green (signed off 1 Dec 2026)"}}
    p2["<b>Phase 2 · Core tiling</b> (size L)<br/>Driver and controller, on-by-default tiling, focus, move, float, flip,<br/>selection moves across screens and desktops, border highlight, parking"]
    g2{{"Gate: alpha, daily-drivable; dogfooding starts"}}
    p3["<b>Phase 3 · Mouse</b> (size M)<br/>Drag-and-drop with target zones and KWin's outline,<br/>keyboard and edge resizing with weight read-back"]
    p4["<b>Phase 4 · Stacks and monocle</b> (size L)<br/>Shared hide/show mechanism, stack model, QML tab bar, tab drag-out,<br/>monocle mode and cycling, activation selects the visible window"]
    g4{{"Gate: feature-complete"}}
    p5["<b>Phase 5 · Visual polish</b> (size M)<br/>Highlight options, animation effect, OSD messages, swap mode,<br/>optional QML drop preview, theme compliance pass"]
    p6["<b>Phase 6 · Settings and packaging</b> (size M)<br/>Config dialog, panel applet, saved state, key preset,<br/>KDE Store plus AUR, COPR and OBS packages"]
    g6{{"Gate: public beta on the KDE Store"}}
    p7["<b>Phase 7 · Hardening</b> (size M)<br/>App and environment matrices by humans, performance pass,<br/>bug triage, contributor and agent docs,<br/>CI image built from KWin master"]
    g7{{"Gate: 1.0 release"}}
    up["<b>Optional upstream contributions</b> · never on the critical path<br/>Offered to KWin when review time allows; the script feature-detects<br/>anything that lands and works the same either way"]

    p0 --> g0 --> p2
    p1 --> g1 --> p2
    p2 --> g2 --> p3 --> p4 --> g4 --> p5 --> p6 --> g6 --> p7 --> g7
    p2 -.-> up

    classDef focus stroke-width:3px
    classDef optional stroke-dasharray:5 5
    class p4 focus
    class up optional
```

**Phase 0 set-up:** one scaffolding PR before the first engine PR:
- `src/` with `engine/`, `driver/` and `controller/`
- `fast-check` for the property tests
- `esbuild` and `kwin-api` (6.8.x) for the bundle
- ESLint, with an import rule that enforces "the engine imports nothing from KWin"
- `reuse lint` in `make ci`
- `INVARIANTS.md`

**Phase 0 spikes** (each a spike test in `test/integration/` plus written findings in `KWIN-NOTES.md`). Agents run them in the devcontainer, using real input through libei and plasmashell, KRunner and Spectacle running inside the headless session. A human then checks on real hardware what a container can't show: screencasting apps, Orca, multi-monitor hotplug and how it feels:

1. **S1 Tile API** (done; findings in `KWIN-NOTES.md` 1–6 and 21–29): splitting a child along its parent's direction (where the new sibling lands, and whether it can go at any index), removing a middle child, setting `relativeGeometry` on N siblings, changing direction with children, several windows in one tile, root tiles per desktop and per activity, padding maths.
2. **S2 Drag:** `interactiveMoveResize*` timing, `showOutline` during a move, what KWin does to a tiled window on drag start, edge snap and Shift.
3. **S3 Stack and monocle hiding** (done; findings in `KWIN-NOTES.md` 47–55, decision under Window stacks): opacity vs minimise, checked in Overview, Alt+Tab, task manager, screencast and screen reader. The task manager was checked through what KWin sends it (the protocol mirrors the window properties the probe reports) rather than by running plasmashell. *Human checks* (not visible headlessly): the minimise and unminimise animation on tab switches with Plasma's task manager running, in a half-screen stack and in monocle; how hidden members look in the task manager, its hover thumbnails, and clicking the visible member's task (which minimises it); sharing a hidden member's window and the whole screen in a screencast; Orca announcing a tab switch; KRunner's window search and Show Desktop with a stack; whether real apps (Firefox, GTK4, Electron, Xwayland) also keep a stale size after unminimise, and whether the re-fit flickers. `make hw-check` walks through these on a real desktop and writes a report (`AGENTS.md`, Real-hardware checks). Result (Plasma 6.8.3, Intel, three outputs): the minimise animation on tab switches looks strange in a stack, in monocle and from the task manager, while opacity hiding looked fine; everything else passed. Spike S7 followed up.
4. **S4 Tab bar** (done; findings in `KWIN-NOTES.md` 9 and 38–46): internal QML window stacking relative to its stack and to floating windows; input handling; scale factors; header tile vs single-tile fallback. Human checks on real hardware: no visible blink of the bar when a stack and an overlapping floating window are raised in turn; the bar is crisp on mixed-scale outputs (it renders at the largest scale) and after a runtime scale change; whether the bar shows up on every desktop in Overview's desktop bar; how screencasts and screenshots of a single window treat the bar; hover, cursor shape and tab dragging on the bar; Orca on the bar. Also covered by `make hw-check`. Result: the bar showed on every desktop's thumbnail in Overview's desktop bar, and Orca said nothing for it (both handled in S7); the test bar gave no visible feedback, so the pointer check is repeated with one that does. Re-run after S7: the bar shows on its own desktop only in Overview's desktop bar; Orca reads neither the bar's tabs nor clicks on it (accepted for v1), and clicks, middle clicks and scrolling reach it without raising or moving anything. The check's bar didn't follow its window when the window moved after placement (a check bug, now a driver rule under Tab-bar window): the check placed it as soon as the window had its tile, while the window still had its floating frame (`KWIN-NOTES.md` 69); it now waits for the window to fill its tile, on one output per step, and its bar follows the window; no pointing-hand cursor, matching title bars.
5. **S5 Shortcuts** (done): full Plasma 6.8 default map, including plasmashell, KRunner and Spectacle ([docs/plasma-shortcuts.md](docs/plasma-shortcuts.md)). Every conflict the table claims holds; the free keys are free. Findings: Meta+Shift+/ must be registered as Meta+?, and Meta+L is Lock Session with no fallback, so Tessellate has no HJKL focus keys.
6. **S6 CI harness** (done): headless `kwin_wayland --virtual` with the script loaded and a test client.
7. **S7 Hiding around switchers** (done; findings in `KWIN-NOTES.md` 57–65): after S3's human check, can hidden members use opacity yet show real content in Alt+Tab and Overview? Found: only a KWin effect sees the switcher, Overview and Grid View open, and it can share state with the script through one of the script's internal windows; opacity lifted while they are open (A′) works with no empty frame, and so does hiding members at paint level from the effect (E), which leaves thumbnails real. Both need the companion effect and that bridge, and invisible windows still take clicks, so the user kept minimising (B) and accepted its animation. Also found: the tab bar can be put on its stack's desktop only, and it is on the accessibility bus with page-tab roles. `make hw-check` now makes a new desktop if something outside the check removes its own (the cause on the test machine is unknown; `KWIN-NOTES.md` 57 lists what can remove one). *Human checks* (`make hw-check ARGS='--only s4-overview,s4-pointer,s4-orca'`): the bar only on its own desktop in Overview's desktop bar; the pointer check with a bar that shows its input; Orca reading the bar's tabs by mouse review.
8. **S8 Same-direction nesting** (done; findings in `KWIN-NOTES.md` 66–68, decision under Architecture, Driver): can KWin hold `row[a, row[b, c]]` as a nested tile, and how do drags, read-back and the Meta+T editor compare with a flattened `row[a, b, c]`? Found: KWin holds it, drags and read-back are the same in both shapes, and only the mirrored tree keeps KWin's saved layout and the editor's structure edits in step with the engine. The driver mirrors.
9. **S9 State without a service** (Phase 6, done; findings in `KWIN-NOTES.md` 136 and 148–151, decision under Settings, panel toggle and saved state): can a declarative script keep state across logouts by itself? Found: QtCore's `Settings` writes an INI file under `$XDG_STATE_HOME` (resolved by `StandardPaths`), replacing it whole through a renamed temporary file, so a KWin killed mid-write leaves the old or the new file; it outlives script reloads and KWin restarts; reads never lock, and a stale lock that can't be read blocks a write for up to 30 s, which Tessellate avoids; other processes see changes by polling `sync()`; output names, desktop ids and activity ids are stable across restarts. So no companion service.

Each later phase ends with its integration tests in CI, a short screen recording from real hardware, and a human sign-off.

## Delivery with AI agents

AI agents write the code; humans review every change and own anything that needs eyes on a real desktop. The process is built so an agent can't merge something that breaks an invariant, and a reviewer spends their time on feel and design rather than syntax.

**Repository set-up for agents** (written in Phase 0, kept current):

- `AGENTS.md`: the architecture rules as hard constraints. The engine imports nothing from KWin; the driver is the only code that writes KWin tiles; every mutation goes through the per-tick queue; every signal connection is disconnected when its window goes away.
- `KWIN-NOTES.md`: every KWin behaviour the code relies on, each with a link to the KWin source line or a Phase 0 spike note. Agents must add an entry, with evidence, before relying on new KWin behaviour.
- `INVARIANTS.md`: the engine invariants that the property tests enforce.

**Unit of work:** one ticket per row of the Feature spec (split further where needed); one PR per ticket, under about 400 changed lines, with the acceptance tests in the same PR. Merging needs green CI (typecheck, lint, unit, property and headless integration tests, screenshot diffs) **and** a human approval.

**What humans do:**

| Responsibility | When |
| --- | --- |
| Check the parts of the Phase 0 spikes that need a real Plasma 6.8 machine (screencast, screen reader, hotplug, feel), using the checklists agents write; agents run everything else headless | Phase 0 |
| Review every PR, focusing on boundary violations, tests that only mirror the implementation, swallowed errors in signal handlers, and unproven KWin assumptions | Continuous |
| Try every UX-affecting PR on real hardware: latency, flicker, animation feel, highlight visibility | Each UI PR |
| Approve anything that changes user configuration (shortcut preset, loading Dim Inactive) | When touched |
| Run the app and environment matrices; sign off each roadmap gate | Each gate / RC |

**Licensing hygiene:** every file carries an SPDX `GPL-2.0-or-later` header; files derived from Polonium also keep its MIT notice. Code ported from KWin (such as the driver's fake tile tree, from `src/tiles/`) keeps KWin's `SPDX-FileCopyrightText` lines. Reviewers reject code that looks copied from a source with an incompatible licence.

## Optional upstream contributions

Nothing on the roadmap waits for KWin. Every row below already has a script-side solution in v1; an upstream change would only make that part simpler or nicer, and the script switches to it by feature detection if it ever lands. KWin developers have said they don't currently want window-manager-style auto-tiling in core ([bug 489095](https://bugs.kde.org/show_bug.cgi?id=489095)), while the auto-tiling wishlist bug citing COSMIC is still open ([bug 467583](https://bugs.kde.org/show_bug.cgi?id=467583)). These are offered when there's spare review time, never as a release dependency.

| # | Possible merge request | v1 solution without it | What it would improve |
| --- | --- | --- | --- |
| 1 | Configurable or disableable custom-tile drag modifier ([bug 513081](https://bugs.kde.org/show_bug.cgi?id=513081)) | Re-assert the engine's placement on drop | No stray Shift behaviour |
| 2 | Script API to insert or move child tiles and batch tile changes | Reorder by reassigning windows to tile slots; batch per tick | Simpler driver, fewer configure events |
| 3 | Separate outer and inner gaps | Equal gaps | COSMIC-style gap options |
| 4 | Let a script claim an interactive move | Override KWin's result on drop; hide its outline | No brief quick-tile outline at screen edges |
| 5 | Mark geometry changes as layout changes for effects | Heuristic animation effect | Animations only where intended |
| 6 | Native window groups with tabs drawn by the decoration | QML tab-bar window | Retire the internal tab bar |
| 7 | Auto-tiling mode in core | The script itself | Full native integration |

**If pursued:** introduce the project in `#kwin:kde.org` on Matrix with a demo video, start with #1, and use feature detection (`typeof tile.insertChild === "function"`) so the script runs identically whether or not a change has landed.

## Risks and mitigations

The biggest risk is the hide/show mechanism: stacks and monocle both depend on it, and on keeping the tab bar above its stack; spikes S3, S4 and S7 settled both (see Window stacks). Phase 0 settles this before anything is built on it. Every mitigation below is script-side; none waits on KWin.

| Risk | Early signal | Mitigation |
| --- | --- | --- |
| Hidden stack or monocle windows misbehave in Overview, Alt+Tab or screencasts | Phase 0 spikes S3 and S7 (done: minimise kept) | The minimise animation on tab switches, which scripts can't turn off, is accepted. If it has to go: B′ or the S7 alternatives (see Window stacks) |
| Tab bar internal window can't be kept above its stack but below other windows | Settled by spike S4; the remaining signal is a KWin release that changes the private `__kwin_outline` layer rule | Normal layer through `__kwin_outline` plus `workspace.constrain` (KWIN-NOTES 40, 41); fallback: overlay layer, hiding the tab bar while a floating window overlaps it |
| KWin tile tree misbehaves under rapid changes (direction changes, deep nesting, multi-window moves) | Driver fuzz tests in Phase 2 | Rebuild affected subtrees instead of mutating; batch per tick; expected-arrival bookkeeping |
| KWin's own drag behaviour fights ours (untile, edge snap, Shift) | Phase 3 integration tests | Re-assert on drop; hide KWin's outline while our zone is active |
| Scripting API changes in a Plasma release | Plasma beta each cycle (\~4 months) | CI against the KWin beta and master (not built yet: CI runs the devcontainer's image only; Phase 7+); `kwin-api` typings pinned per release |
| Agents build on wrong assumptions about KWin | Reviewer can't find the evidence in `KWIN-NOTES.md` | Evidence-or-reject rule; spikes run against real KWin in CI, plus human checks on real hardware |
| Tests pass but the feel is wrong (flicker, lag, ugly overlays) | Real-hardware review of UI PRs | Screenshots and short screen recordings in every UI PR; a human gate per phase |
| Shortcut preset annoys users or clashes with distro defaults | Beta feedback | Opt-in, with a one-click restore |
| Review capacity becomes the bottleneck | PR queue older than a week | Smaller PRs, agents pre-review each other's PRs against `AGENTS.md`, reviewers focus on UX and boundaries |

## Decisions log

No open questions remain. Each design question raised in this plan is settled below; new ones go here as they come up.

| Question | Decision |
| --- | --- |
| Name | Tessellate |
| Licence | GPL-2.0-or-later (Polonium-derived files keep their MIT notice) |
| Same-axis nesting | Keep COSMIC's nesting; no flattening |
| Same-axis nesting in KWin's tiles (spike S8) | Mirrored: one KWin tile per engine node, nested same-direction groups built by splitting across and setting the direction. A drag of a nested group's outer edge reads back as COSMIC's rescale (the group keeps its weights; the driver moves its children on release) |
| Default state | Tiling on for every desktop and screen |
| Title bars | Always kept, including in stacks |
| Monocle scope | Per screen |
| Desktop moves | Meta+Ctrl+Shift+arrows switches to the target desktop with the moved windows (setting to stay put) |
| Selection after a move to another desktop (dogfooding) | Kept, as on another screen: still selected there, focused and highlighted (D9) |
| Floating stacks | v1.1 |
| Upstream dependency | None; upstream work is optional |
| Team | AI agents implement, humans review |
| Phase 0 and Phase 1 order | In parallel; Phase 0 gates the driver (Phase 2) and stack/monocle code, not the engine |
| Activities | Engine trees are per (activity, output, desktop); the driver rebuilds the KWin root on activity switch if KWin's roots are shared |
| New window with a stack focused | Joining the active stack (when enabled) takes precedence over wrapping the focused node |
| COSMIC parity | `docs/cosmic-tiling-rules.md` is the engine's behaviour spec; deviations D1–D7 and D13 are deliberate and tested, D8–D12 come from dogfooding Phase 2 and D15 from later dogfooding, and D14 (swap with the neighbour) is what a script can do |
| Meta+Shift+arrows at the edge of the layout (dogfooding) | Never leaves the screen: regroups the other windows when there are three or more side by side, else does nothing (D8). Meta+Ctrl+Alt+arrows crosses screens; the `moveCrossesScreens` setting lets Meta+Shift+arrows cross again |
| HJKL focus keys | None: Meta+L is Plasma's Lock Session, so focus uses the arrow keys only (users can bind HJKL themselves) |
| Directional focus | COSMIC's tree walk, not a rectangle search with a most-recently-focused tie-break; to and from floating windows by geometry (D15) |
| Meta+arrows in a stack (dogfooding) | Leave the stack whole; tabs only with Meta+/ and Meta+? (D10) |
| Meta+arrows from a selection at the edge of the tree (dogfooding) | Narrow to the selected window at that edge, focus only, no selection left (D11) |
| Floating windows and tiles (dogfooding) | Floating windows stay above their desktop's tiled windows (`workspace.constrain`, not Keep Above); Meta+arrows go between them by geometry (D15, Q9) |
| Move and resize keys on a floating window (dogfooding) | Nudge it or resize it by 48 px within its screen (D12); with tiling off the keys keep Plasma's fallbacks |
| The focus frame and floating windows | Round the active floating window too where tiling is on (the floating layer only), in monocle as well; hidden while it is dragged or resized by the pointer, fullscreen or maximised (Visual integration, Q13) |
| Stack geometry (spike S4) | Header tile plus body tile; the driver rewrites the header's relative height on output and stack changes. Single-tile fallback only if the header proves fragile in use |
| Tab-bar stacking (spike S4) | Frameless + bypass-WM internal window in the normal layer (`__kwin_outline`), kept over the visible member with `workspace.constrain`; no re-raising |
| Hiding inactive stack and monocle members | Minimise them (spike S3: Overview, Alt+Tab and the task manager stay correct; opacity 0 gives empty thumbnails and click-through). Kept after spike S7 by the user's choice, its animation accepted; opacity lifted during switchers and effect hiding were evaluated and not chosen |
| Gate 0 and Gate 1 | Signed off on 1 Dec 2026 after the S3, S4 and S7 hardware checks; Phase 2 (driver) starts |
| Tab bar pointer | Normal arrow cursor, as over Plasma's title bars; the bar follows its window's geometry at all times |
| Tab bar desktops (spike S7) | Each bar is on its stack's desktop only (`window.desktops`), so Overview's desktop bar shows it once |
| Tab bar accessibility (spike S7) | Page-tab roles and names; tab switches are announced through activation. Orca doesn't read the bar itself on Plasma 6.8.3, accepted for v1 |
| Tab bar geometry (Phase 4) | Over the header tile's window area, down to the members' frames: one block with the member shown, the focus frame round both. At the output's top edge the bar is 28 px high (the full gap above it), elsewhere 32 |
| Dragging a tab within its bar (Phase 4) | Reorders the stack (`reorderTab`); the tab shown stays the same. Dragging it out of the bar is the tab drag-out ticket |
| User minimises a stack's visible member | That member parks on its own and the next member shows; the stack stays in the layout |
| Layout animations (Phase 5) | `tessellate-anim` animates every non-interactive frame change of a normal window (no S7 bridge to tell Tessellate's changes from others), in TypeScript bundled like the script; Tessellate loads it at start if installed and never depends on it |

## Sources

- [KWin source](https://github.com/KDE/kwin) at commit a5b76bc (1 Dec 2026): `src/tiles/`, `src/window.cpp`, `src/internalwindow.cpp`, `src/useractions.cpp`, `src/plugins/maximize`
- [KWin scripting API](https://develop.kde.org/docs/plasma/kwin/api/)
- [Polonium](https://github.com/zeroxoneafour/polonium) v1.2.2: `src/driver/buildlayout.ts`, `src/engine/`
- [cosmic-comp](https://github.com/pop-os/cosmic-comp): `src/shell/layout/tiling/mod.rs`
- [System76: COSMIC keyboard shortcuts](https://system76.com/support/pop-cosmic-keyboard-shortcuts)
- [Phoronix: Plasma 6.8 released](https://phoronix.com/news/KDE-Plasma-6.8-Released); [Plasma 6.8 tiled-window corners](https://www.phoronix.com/news/KDE-Plasma-6.8-Tiled-Windows)
- KDE bugs [467583](https://bugs.kde.org/show_bug.cgi?id=467583), [489095](https://bugs.kde.org/show_bug.cgi?id=489095), [513081](https://bugs.kde.org/show_bug.cgi?id=513081)

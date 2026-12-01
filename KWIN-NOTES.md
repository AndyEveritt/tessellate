<!--
SPDX-FileCopyrightText: 2026 Tessellate contributors
SPDX-License-Identifier: GPL-2.0-or-later
-->

# KWin behaviour Tessellate relies on

Every KWin behaviour the code depends on is listed here with evidence: a link
to KWin source, or a passing spike test. Source references are to KWin master
at commit `a5b76bc` (1 Dec 2026) unless noted. Agents: add an entry, with
evidence, before relying on anything new.

Status: **source** = read in KWin's code, not yet exercised by a test;
**tested** = covered by a passing integration test.

| # | Behaviour | Evidence | Status |
| --- | --- | --- | --- |
| 1 | `Tile.manage(window)` and `Tile.unmanage(window)` are callable from scripts; a tile can hold several windows, each resized to the tile | `src/tiles/tile.h` (`Q_INVOKABLE manage/unmanage`), `src/tiles/tile.cpp` `Tile::manage` | source; spike S1 |
| 2 | `CustomTile.split(direction)` and `CustomTile.remove()` are callable from scripts; split creates two children or a sibling | `src/tiles/customtile.h` | source; spike S1 |
| 3 | Layout direction values: Floating 0, Horizontal 1, Vertical 2 | `src/tiles/tile.h` `enum class LayoutDirection` | source |
| 4 | Changing `layoutDirection` on a tile that has children misbehaves; remove children first | Polonium `src/driver/buildlayout.ts` comment | needs a spike S1 test |
| 5 | `Workspace.rootTile(output, desktop)` returns the root tile per output and virtual desktop | `src/scripting/workspace_wrapper.h` | source |
| 6 | Window padding is full at screen edges and halved between tiles | `src/tiles/tile.cpp` `Tile::windowGeometry` | source; spike S1 |
| 7 | Dragging the edge of a tiled window resizes its tile (`resizeFromGravity`) | `src/window.cpp` | source |
| 8 | Shift while dragging snaps to custom tiles; the modifier is hard-coded | `src/window.cpp` (`Qt::ShiftModifier` in move handling); bug 513081 | source |
| 9 | Internal QML windows with `Qt.WindowTransparentForInput` don't receive input | `src/internalwindow.cpp` `InternalWindow::hitTest` | source |
| 10 | Scripts load over D-Bus: `org.kde.KWin /Scripting org.kde.kwin.Scripting.loadDeclarativeScript(path, name)`, then `/Scripting/Script<id> org.kde.kwin.Script.run` | `src/scripting/scripting.cpp`, `org.kde.kwin.Script.xml` | source; harness smoke test |
| 11 | Global shortcuts (kglobalacceld) run inside KWin on Wayland, so `invokeShortcut` works in a headless session | `src/globalshortcuts.cpp` (`KGlobalAccelD`) | source; harness smoke test |
| 12 | `kwin_wayland --virtual` with `--output-count`, `--width`, `--height`, `--scale`, `--socket`, `--no-lockscreen` runs without GPU, KMS or logind, but needs a render device (see 16) | `src/main_wayland.cpp` | source; harness smoke test |
| 13 | KWin's Dim Inactive effect can be loaded at runtime: `org.kde.kwin.Effects.loadEffect("diminactive")` | `src/org.kde.kwin.Effects.xml`, `src/plugins/diminactive` | source |
| 14 | KWin animates maximise changes only; other geometry changes are not animated | `src/plugins/maximize/package/contents/code/main.js` | source |
| 15 | Default shortcuts that Tessellate's bindings collide with: Meta+arrows (quick tile), Meta+Shift+Left/Right (window to screen), Meta+Ctrl+Shift+arrows (window to desktop), Meta+Ctrl+Up/Down (switch desktop), Meta+Alt+arrows (switch window), Meta+G (Overview grid) | `src/useractions.cpp`, `src/virtualdesktops.cpp`, `src/kcms/taskswitching/kcm.cpp` | source |
| 16 | The virtual backend supports OpenGL compositing only (no QPainter). With no usable `/dev/dri/renderD*`, it needs KWin's software render device (llvmpipe), which exists only if `/dev/udmabuf` opens; otherwise KWin logs "Found no render device!" and quits | `src/backends/virtual/virtual_backend.cpp` `supportedCompositors`, `src/core/gpumanager.cpp` `GpuManager::GpuManager`, `src/compositor.cpp` `selectRenderDevice` | source; harness smoke test |
| 17 | `kwin_wayland` is installed with file capability `cap_sys_nice=ep`; exec fails with EPERM where `CAP_SYS_NICE` is outside the bounding set (Docker's default). Without it KWin only warns "Failed to gain real time thread priority" | `src/CMakeLists.txt` (`CAP_SYS_NICE=+ep` set at install), `src/utils/realtime.cpp` (warning only) | source; harness smoke test |
| 18 | Wayland (xdg-shell) windows are never `dialog`: their type comes only from the Plasma shell surface role, which has no Dialog value. A Qt `Qt.Dialog` window with a transient parent reports `dialog: false`, `transient: true`. Only X11 and layer-shell windows can be dialog-type | `src/xdgshellwindow.cpp` (`m_windowType` set from `PlasmaShellSurfaceInterface::Role`), `src/window.h` `Window::isDialog` | source; harness smoke test |
| 19 | `kwin_wayland --virtual --scale` only sets the mode size (`--width` × scale pixels); the output configuration store then picks the scale from DPI (1 for virtual outputs) unless `kwinoutputconfig.json` has an entry for the output, matched by `connectorName` (`Virtual-0`, ...) | [`backends/virtual/virtual_backend.cpp`](https://invent.kde.org/plasma/kwin/-/blob/v6.8.3/src/backends/virtual/virtual_backend.cpp) (`init(info.size * info.scale, ...)`), [`outputconfigurationstore.cpp`](https://invent.kde.org/plasma/kwin/-/blob/v6.8.3/src/outputconfigurationstore.cpp) (`generateConfig`, `chooseScale`, `findOutputIndex`) | tested: `test/integration/input.itest.ts` (scale 2) |
| 20 | Emulated input: `org.kde.KWin /org/kde/KWin/EIS/RemoteDesktop org.kde.KWin.EIS.RemoteDesktop.connectToEIS(i capabilities) -> (h fd, i cookie)` returns a libei socket with no permission prompt. Capabilities: keyboard 1, pointer 2, touch 4. The context lives as long as the caller's D-Bus connection. The absolute pointer has one region per output at its logical geometry, so positions are global logical coordinates; libei drops positions outside every region. KWin handles each event as it reads it and answers an ei ping only after the events before it | [`plugins/eis/eisbackend.cpp`](https://invent.kde.org/plasma/kwin/-/blob/v6.8.3/src/plugins/eis/eisbackend.cpp) (`connectToEIS`, `createAbsoluteDevice`), [`plugins/eis/eiscontext.cpp`](https://invent.kde.org/plasma/kwin/-/blob/v6.8.3/src/plugins/eis/eiscontext.cpp) (`handleEvents`; `EIS_EVENT_SYNC` is replied to on unref, per `libeis.h`); KWin 6.8.3 | tested: `test/integration/input.itest.ts` |

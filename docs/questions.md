<!--
SPDX-FileCopyrightText: 2026 Tessellate contributors
SPDX-License-Identifier: GPL-2.0-or-later
-->

# Open questions

Decisions waiting for you. Work carries on with the assumption shown; answer here (or in chat) and it gets changed if needed. Answered questions move to PLAN.md's decisions log.

## Q1. Which monitor is "left of" your portrait screen?

**Context:** with your layout (DP-6 3440×1440 at the top left, the laptop eDP-1 below it and offset right, DP-5 portrait to the right of DP-6 and offset down), Meta+Ctrl+Alt+Left and focus Left from DP-5 go to the laptop, not DP-6, even from DP-5's top part. That is KWin's own rule for "the screen in that direction" (its `findOutput`: the nearest screen by centre among screens that share a horizontal band), which Tessellate copies so it agrees with Plasma's own actions.

**Options:**
- A. Keep KWin's rule (consistent with Plasma's built-in actions).
- B. Prefer the screen that overlaps most with the window's position (from DP-5's top part, Left goes to DP-6).

**Assumed for now:** A.

## Q3. Activate a tab when it is dropped?

**Context:** a window you drag by its title bar keeps whatever focus it had. A tab dragged out of a stack's bar never got focus when pressed (clicking a tab only switches it once released), so after a drop-out nothing would have focus on it.

**Options:**
- A. The dropped tab gets focus (it's the window you went for).
- B. Leave focus where it was, like window drags.

**Assumed for now:** A.

## Q4. Escape during a tab drag-out

**Context:** to cancel a tab drag-out with Escape, Tessellate binds Escape globally only while the drag lasts (a few seconds), so apps don't see Escape during that time. Window drags don't need this (KWin handles Escape itself).

**Options:**
- A. Keep it (Escape cancels, as for window drags).
- B. No Escape: cancel only by dropping back over the bar.

**Assumed for now:** A.

**Update:** window drags now take Escape the same way, for as long as they last, and share the one shortcut. KWin's own Escape can't be told from a release once the tiles change under a drag, as the planned live reflow will change them (`KWIN-NOTES.md` 174), and at a screen edge KWin quick-tiled the window after cancelling (177), so Escape there dropped it at the edge. During a window's move KWin gives applications no keys anyway (178), so they lose nothing more then; B for tabs would leave window drags taking Escape all the same.

## Q5. Swap mode without holding a key

**Context:** COSMIC's swap mode is: hold Super+X, pick a window with the arrows, let go to swap. A KWin script is told when a shortcut is pressed but never when its keys are let go, so Tessellate can't tell when Super+X is released. Instead it swaps at once with the window an arrow points to: Meta+Ctrl+Alt+Shift+arrows (free in Plasma, but four keys), each tile keeping its size; pressing again moves the window on (PLAN.md D14). Meta+X is left unused.

**Options:**
- A. Keep it: swap with the neighbour on Meta+Ctrl+Alt+Shift+arrows.
- B. The same, with no keys bound by default (bind your own in System Settings, or take keys in the Phase 6 preset).
- C. Also make Meta+X "swap with the window focused before": focus the window to move, then the one to swap with (arrows or mouse), then Meta+X. No mode, and any two windows on a screen; one more thing to learn.
- D. A Meta+X mode anyway: Meta+X, the arrows pick, Meta+X again swaps. Escape can't cancel it (apps would lose Escape) and apps lose the arrows while it lasts.

**Assumed for now:** A.

## Q6. A richer drop preview?

**Context:** dragging a window or a tab shows KWin's own snap outline as the preview of where it will land (Phase 3). The plan lists an optional Phase 5 upgrade: Tessellate's own input-transparent overlay drawing an accent-tinted target, with a tab-shaped ghost for stack drops. It isn't built, because the plain outline may be enough and it keeps the native look.

**Options:**
- A. Keep KWin's outline.
- B. Build the accent-tinted overlay.

**Assumed for now:** A, unless the Phase 3 or 5 checks say the outline feels wrong.

## Q7. How long the move indicator shows, and with the highlight off

**Context:** after a keyboard move (Meta+Shift+arrows, Meta+Ctrl+Alt+arrows, swap), the group or stack the window went into flashes in the selection's tint (no band), then fades out. It follows Plasma's animation speed: shown for 400 ms at normal speed, then a 200 ms fade (slower or faster with the speed slider). With animations off (Instant) it can't fade. It reports an action rather than focus, so the `highlight` setting (Border, Dim inactive, Both, Off) doesn't turn it off. Moves to another desktop and drags don't flash it.

**Options:**
- A. As built: 400 ms + 200 ms fade, following the animation speed; with Instant, shown for 400 ms with no fade; in every highlight mode.
- B. Longer (about a second before the fade), if 400 ms is gone before you look.
- C. Nothing with Instant: no animations means no flash either.
- D. Off with `highlight` Off too, or a setting of its own on the settings page.
- E. Also flash after a move to another desktop, on the desktop shown.

**Assumed for now:** A.

## Q8. The key preset's dialog without a pointer

**Context:** a KWin script's own windows never get keyboard focus (`KWIN-NOTES.md` 137), so the tiling keys' consent dialog's buttons can only be clicked or tapped, not reached with Tab and Enter. Restore needs no dialog: KRunner runs "Tessellate: Restore Plasma Shortcuts" by name (138).

**Options:**
- A. Keep it pointer-only.
- B. While the dialog is open, take Return (Apply) and Escape (Not Now) as global shortcuts; every application loses those keys meanwhile.
- C. Add a third action, "Apply Tiling Keys Now", which applies without the dialog: running it by name from KRunner is itself the consent.

**Assumed for now:** A.

## Q9. Meta+arrows between floating and tiled windows

**Context:** COSMIC's Super+arrows never cross between its floating and tiled windows: from a tiled window they walk the layout, from a floating one they look only at other floating windows (and only at their top-left corners). You asked for the arrows to reach floating windows and come back, so Tessellate decides by position, with Plasma's own measure (its "Switch to Window to the Right": the distance that way plus the offset across, plus offset² / distance, between window centres): from a floating window, the nearest window that way, tiled or floating; from a tiled window, the layout's next window as before, unless a floating window that way is at least as near, or the layout has nothing that way. Past all of them, the screen that way, as before. A selection (Meta+U) ignores floating windows. In monocle, a floating window that way comes before the next monocle window. A window whose centre is the focused window's (a dialog centred on its parent) is in no direction: reach it from a window beside it, or with Alt+Tab.

**Options:**
- A. As built: by position both ways, a floating window winning over the layout's next window when at least as near.
- B. From a tiled window, floating windows only once the layout has nothing that way (the layout always first; floating windows over the middle of the screen are then reached only from its edges).
- C. COSMIC's rule: the arrows never cross; a separate key toggles focus between the floating and the tiled windows.
- D. As A, but a floating window over the focused window (its centre inside it) comes first whatever the direction, so a dialog centred on its parent is reachable.

**Assumed for now:** A.

## Q10. Drop the companion service (`tessellated`) from v1?

**Context:** the plan had a small C++ D-Bus service, installed from distro packages only, to keep per-desktop tiling, layout weights and stacks across logouts, signal the panel applet when they change, and hold the key preset's undo record. Spike S9 (`KWIN-NOTES.md` 136, 148-151) found the script can keep that state itself: QtCore's `Settings` writes `~/.local/state/tessellate/state.ini` whole (a crash leaves the old or the new file), it survives script reloads and KWin restarts, and the applet can read the same file. Tessellate now does this (`PLAN.md`, Saved state). What the service would still add: a change signal for the applet, which instead re-reads the file about once a second while shown (a `stat` when nothing changed), so its icon can lag Meta+Y by up to about two seconds (Tessellate writes within a second of a change). The key preset's undo record needs no service either: it is already kept in `~/.config/tessellaterc`, through the same `StateFile.qml`.

**Options:**
- A. No service in v1: the state file, an applet that polls it, the key preset's record in tessellaterc. Nothing compiled; everything installs from the KDE Store.
- B. Keep the service for the applet's change signal only (and the undo record), as a distro package; the state stays in the file.
- C. Move the state into the service as planned (the script calls it, and keeps working without it), for one owner of the state.

**Assumed for now:** A; the service can come back if the applet's polling is noticeably slow or costly.

## Q11. The opposite arrow goes back: how far, and for which keys?

**Context:** you asked that pressing the opposite arrow right after one return to where it came from (`row[a, column[b, c*]]`: Meta+Left gives a, Meta+Right gives c again, not b). Tessellate does this for every arrow key: focus (PLAN.md D17), and move, move to another screen or desktop, swap and resize, tiled or floating (D16), where the opposite key undoes the last step exactly (tree, sizes, focus, selection; a floating window's frame). How it behaves at the edges:
- **Chains.** The opposite keys retrace several steps, newest first: Move Right, Right, then Left, Left puts the window back where it started; Focus Up, Left, then Right, Down comes back too. Past the first step, the key does its usual thing again: in `row[x, a*, y]`, a held Resize Right then a held Resize Left brings a back to its size, then grows its left edge.
- **Undone, then the same key again** does that step again, afresh.
- **Anything else in between ends it:** a click or Alt+Tab to another window (even back again), a window opening or closing, a selection, a rotation (Meta+O), monocle, any other Tessellate key, a drag. For moves, also any change of focus. A key that does nothing (focus with no window that way, a move at the edge) doesn't end it.
- **Across screens:** focus goes back within one screen only (your decision, 4 Dec 2026; PLAN.md decisions log): Meta+Right onto the next screen isn't remembered and ends the chain, so Meta+Left there walks that screen's layout; from its edge (or from an empty screen) it goes on to the screen that way's last-focused window, the one you left if that is the screen you came from. Meta+arrows within one screen are unchanged. Move to Screen Right then Left puts the window back in its place, but only if Left from there leads back to that same screen (with your portrait screen, Left goes to the laptop, so that is a plain move).
- **Floating windows (Q9):** from a tiled window onto a dialog and back returns to that window too, and the other way round.
- **Not remembered:** focus from a selection (Meta+arrows narrow it, D11) and focus in monocle (the arrows cycle, so the opposite one cycles back anyway).

**Options:**
- A. As built: every arrow key, chained.
- B. One step only: the second opposite press is a plain one.
- C. Focus only (your example); moves, swaps and resizes stay COSMIC's, which go on from where the window is.
- D. Also undo after a click elsewhere and back, as long as the layout hasn't changed.

**Assumed for now:** A.

## Q12. The panel applet: what a click does, and on which screen

**Context:** the plan says a click on the applet's icon toggles tiling, so it does; its popup opens from the context menu (right-click → Tiling Options…), from a key the user can give it (its Configure → Keyboard Shortcuts), and inline when it is on the desktop. Plasma's own applets mostly do the opposite (a click opens the popup, a middle click toggles: Volume, Notifications, Night Light), and COSMIC's opens its popup. The toggle is Tessellate's Meta+Y action, triggered over D-Bus, so it acts where Meta+Y would: the active window's desktop and screen (else the active screen's). With one screen that is the panel's; with several, a click on one screen's panel while a window on another is active toggles that other screen, and the icon, which shows the panel's screen, flicks to the expected state and back within 3 s. The applet's id is `org.tessellate.toggle` (users' panels keep it, so it can't change once released; `io.github.andyeveritt.tessellate.toggle` would follow AppStream's convention for a project hosted on GitHub).

**Options:**
- A. As built: a click toggles; the popup from the context menu, its key or the desktop; the active window's screen.
- B. Plasma's convention: a click opens the popup (with the toggle first), a middle click toggles.
- C. As A or B, plus a Tessellate action with no key, "Toggle Tiling on the Pointer's Screen", for the applet to trigger: the pointer is on the panel's screen when it is clicked, so the toggle always acts where the icon shows.

**Assumed for now:** A, with the id `org.tessellate.toggle`; C would be a small change to the controller and the applet.

## Q13. The focus frame round floating windows: monocle, maximised, resizing

**Context:** the focus frame now goes round the active floating window too, where tiling is on. Three cases needed a choice:

- **Monocle.** A floating window over the monocle window (a dialog, a window floated with Meta+F) sits over it at its own size, and Meta+arrows go between the two, so it gets the frame, and the frame goes back round the monocle window when focus does. (The monocle window itself was first left without one; since 4 Dec 2026 it has one, by the maintainer's request, as with several screens nothing else showed which had focus.)
- **Maximised.** A maximised floating window gets no frame: the band would fall outside the work area (under a panel, off the screen's edge or onto the next screen), and a window filling the screen needs no frame to be told apart. A maximised tiled window has none either.
- **Resizing with the pointer.** The frame hides while a floating window is dragged or resized by its edges, and comes back where it ends; round a tiled window it stays during an edge resize, since the tiles move with it.

**Options:**
- A. As built: framed in monocle, not when maximised, hidden during an edge resize.
- B. As A, but no frame on any window in monocle, floating ones included (ruled out: the monocle window is framed now).
- C. As A, but a maximised floating window framed inside its edges (the band over the window's own border).
- D. As A, but the frame follows a floating window during an edge resize (a frame behind the window as it grows).

**Assumed for now:** A.

## Q14. The focus frame and move indicator: a new window each time they go elsewhere

**Context:** the performance pass (PLAN.md, Testing strategy, Performance) found that most of a focus change's tick is KWin making a new internal window for the focus frame: it is shown afresh round each window it goes to, so that it never travels across the screen between them (KWIN-NOTES.md 144); the move indicator does the same after every keyboard move. In the headless session (software rendering) that is 3–12 ms of a focus change's tick and 6–27 ms of a move's; with highlight Off a focus change's tick is 2–8 ms. Whether it costs a frame on a GPU can only be measured on real hardware (the environment matrix).

**Options:**
- A. Keep a new window each time: no travel, as now; measure on real hardware first.
- B. Keep one window: fade it out, move and resize it while it is invisible, fade it in. No window made per focus change, but KWin applies a new size only with a frame drawn at that size (144), so with animations off (no fade) it could show a frame at the old size.
- C. As A, but reuse the window when the frame goes to a window of the same size (a tab switch, monocle's next window), where moving it shows nothing in between.

**Assumed for now:** A, until the real-hardware frame times are in.

## Q15. A new window's first tile: in the same turn as KWin's focus change?

**Context:** a new window gets three configures and the window it takes focus from two: KWin sends each its focus change in the turn the window maps, and Tessellate tiles them in its next tick, a turn later (KWIN-NOTES.md 161). Placing the new window inside `windowAdded`, synchronously, would let KWin send each one configure fewer (focus and size together). It would mean applying a layout outside the tick, which batches all of a turn's changes (PLAN.md, Architecture), for this one signal. The same holds for KWin's focus change when a tiled window closes.

**Options:**
- A. Keep one batch per tick: one configure more for the new window and the one losing focus, as now.
- B. Apply a new window's workspace at once in `windowAdded`, and the rest in the tick as now.

**Assumed for now:** A: the configure is a state change the client handles cheaply, and the tick's batching is what keeps every other operation at one configure.

## Q17. The user's tile layout when Tessellate never runs again

**Context:** KWin saves every custom-tile root to kwinrc 2 s after it changes, Tessellate's tiles too, and nothing else saves them (`KWIN-NOTES.md` 160). So after a logout, a KWin restart or a crash while Tessellate tiles, KWin starts with Tessellate's tiles, and the user's layout is only in Tessellate's state file (`layouts`, `src/driver/held.ts`), which Tessellate puts back the next time it stops tiling that desktop, or as it starts with tiling off there. If Tessellate never runs again (disabled or removed while KWin isn't running, or a logout within 2 s of `unload`), Meta+T shows Tessellate's tiles (often none, as the windows close first at a logout). A script can't write kwinrc, and KWin has no call to save tiles at once.

**Options:**
- A. As built: put back when Tessellate next runs; nothing more.
- B. As A, plus a `tools/kwinscript.py` command (host, no KWin needed) that writes the kept layouts to kwinrc with `kwriteconfig6` while KWin isn't running, or loads a tiny script that writes them back.
- C. Tell the user in the docs to `unload` (or disable) and wait a few seconds before logging out when they want KWin's own layouts back for good.

**Assumed for now:** A, with C's advice in `AGENTS.md`.

## Q18. The docs' media: their look

**Context:** `make media` films the README's screenshots and GIFs in a headless KWin. GIFs of windows sliding over Plasma's default wallpaper (Next) came out at 2.5-4 MB each, as its gradients and detail change in every frame once windows move or fade over it; over a plain colour they are 1-2 MB. The screen is 832x520, about as wide as GitHub shows a README image, so they show 1:1 (a larger screen is shrunk by the browser, and a 2x one is four times the size). The windows are stand-ins that look like apps (an editor, a terminal, notes, a file manager), not real KDE apps, so every run draws the same pixels; Konsole and Dolphin are in the image but show the time, free space and the like. Keyboard steps show the keys as keycaps at the bottom of the screen just before they are pressed, pointer steps "Click", "Drag" and "Drop".

**Options:**
- A. As built: plain blue-grey wallpaper, 832x520 at scale 1, stand-in windows, key cues.
- B. As A, but Plasma's Next wallpaper, with GIFs of 2.5-4 MB.
- C. As A, but a 2x screen (1664x1040) for HiDPI displays, as WebP or MP4 rather than GIF to stay small.
- D. As A, without the key cues (captions in the README instead).

## Q20. A monitor unplugged and plugged in again

**Context:** the plan doesn't say what happens to a screen's windows and layout when its monitor goes and comes back (a laptop leaving its dock, a monitor switched off, a resume that wakes it late). KWin moves the windows of an output that goes to another output, and back when it returns, but only windows whose state it finds as it left it (its placement tracker, `KWIN-NOTES.md` 163): tiled windows Tessellate laid out on the other screen meanwhile often stay there. While the output is gone its windows are tiled on the screens left, each next to the window focused there, like any window moved to a screen.

**Options:**
- A. As COSMIC and KWin's own tracker intend: when the output comes back, its windows go back to it, and its layout comes back as it was (the same tree and sizes, matched by app as at a login), unless the user arranged that screen's windows meanwhile or opened another window there.
- B. Windows stay where they are when the output comes back; the user moves them back.
- C. As A, but without the layout: the windows go back and are placed afresh.

**Assumed for now:** A. Tessellate notes the windows of each output that goes and keeps its saved trees (`Memory.outputsGone`); when it comes back it sends back those KWin hasn't (also one the user moved to a third screen meanwhile), and the trees come back once their apps' windows are all there (`src/controller/index.ts`, `outputsChanged`; `hotplug.itest.ts`).

## Q21. A tile's direction changed by another script

**Context:** PLAN.md asks for tests of anything that changes a tile's `layoutDirection` while it has children. Tessellate's own flips (Meta+O) set the direction and rewrite every child's geometry, and lay out soundly after any resize (`layout-direction.itest.ts`). Another script (or a future KWin editor) setting the direction of a tile Tessellate built is a different case: KWin tells nobody but that tile (`layoutDirectionChanged`, not the root's `layoutModified`, `KWIN-NOTES.md` 166), and moves no child, so the tiles overlap until Tessellate next writes that root (a window opening, a resize, a move), which turns it back and rewrites the children. KWin's own Meta+T editor can't change a direction, only split and remove, which Tessellate hears of.

**Options:**
- A. As built: put right on Tessellate's next write there.
- B. Watch every group tile's `layoutDirectionChanged` too, and lay the root out again at once (one connection per group tile, made and undone as the driver builds and removes them).

**Assumed for now:** A: only another script can do it, and Tessellate owns the tiles it built.

## Q22. Layouts keyed by connector name, which some machines swap

**Context:** saved state (layouts, tiling off, monocle) is keyed by each output's connector name (`DP-1`, `eDP-1`; `KWIN-NOTES.md` 151), as KWin's own outputs are named to scripts. Some firmware and docks give two monitors each other's connector name between boots (Polonium #235), and then each screen gets the other's layout. A script can't read an output's uuid (`Output` has no such property, `KWIN-NOTES.md` 160); whether KWin 6.8 gives scripts its manufacturer, model or serial number is not yet checked.

**Options:**
- A. As built: key by connector name; a swap gives each screen the other's layout until the user rearranges it.
- B. Key by manufacturer, model and serial number, if KWin gives scripts them (to check), falling back to the connector name; two identical monitors without serial numbers would still be told apart by connector only.
- C. B, and also check each saved layout's screen size and orientation, and ignore a layout saved for a screen of another shape.

**Assumed for now:** A, until someone reports it on Plasma 6.8; B is the likely fix.

## Q23. Focus after unlocking the screen

**Context:** after the screen is unlocked, KWin can give focus to a window on another screen than the one that had it before the lock, with or without Tessellate (`KWIN-NOTES.md` 164). Tessellate leaves focus where KWin puts it.

**Options:**
- A. As built: leave it to KWin.
- B. Tessellate remembers the window active when the screen locked and gives it focus back after unlocking, if it still exists and is shown.

## Q24. A stack's hidden members over the next screen

**Context:** a stack narrowed from its left edge (or made shorter from its top) leaves its hidden members at their old size from the stack's new top-left on: KWin gives a minimised window the tile's position but not its size (`KWIN-NOTES.md` 168). Tessellate no longer moves them to the screen their frame's centre is now over; they stay in the stack and fill it when shown. But KWin still counts them as on that screen while they are hidden, so the wide screen's Overview leaves them out and the portrait screen's shows them, and a task manager set to show only the current screen's tasks lists them on the portrait screen. A minimised client takes no new size, so Tessellate can't fix their frames while they stay hidden.

**Options:**
- A. Accept it: they are minimised, and back in place the moment they are shown.
- B. Re-fit a hidden member after each resize by unminimising it for a moment (a flash of the window and KWin's minimise animation on every resize).
- C. Hide members another way while their stack is resized (PLAN.md, Window stacks: opacity, approach A), with its costs.

**Assumed for now:** A.

## Q31. Which keyboard actions move the pointer (pointerFollowsFocus)

**Context:** with the setting on, the pointer follows a Tessellate keyboard action that focuses another window or moves the focused one (`src/controller/actions.ts` calls `follow()`), and, whatever caused them, every desktop switch and focus going to a window on another screen than the pointer's (PLAN.md, decisions log, 4 Dec 2026; this question is only about the keys). Some actions only change the focused window's shape or state: resize (Meta+Alt+Shift+arrows), Meta+F, Meta+S, monocle (Meta+M) and growing or shrinking the selection. After those the window may end up away from the pointer (a window floated with Meta+F gets its own size back elsewhere; monocle off shrinks it).

**Options:**
- A. Follow only focus changes and moves: focus (Meta+arrows, and onto another screen: its window, or with none its centre), the next or previous tab or monocle window, move within the layout, to another screen or desktop, swap, rotate, and a floating window's nudge. Not resize, float, stack, monocle or the selection, and never Plasma's own action that a key falls back to, unless that switches the desktop or sends focus to another screen, which the pointer follows whatever caused it.
- B. As A, and also after Meta+F and monocle, whenever the focused window no longer holds the pointer.

**Assumed for now:** A.

## Q32. A window that comes back without its title bar

**Context:** with `hideTitleBars` on, KWin saves a tiled window's hidden title bar in session data: for X11 apps at logout, while Tessellate still runs, and for Wayland apps that use the session-management protocol as the window closes (`KWIN-NOTES.md` 195). Such a window can open again without its title bar, and Tessellate, which never touched a window whose title bar someone else hid, left it so, floating too (`docs/known-issues.md`).

**Options:**
- A. Accept it, with the window menu's No Titlebar and Frame as the workaround. Difficulty: none. Fragility: none, but the problem stays.
- B. Remember in the state file the app ids whose title bars Tessellate hid, and give a title bar back to a new window of such an app that opens without one (but that would also undo a title bar the user hid on purpose for that app). Difficulty: low. Fragility: low, but it undoes the user's own hides.
- C. Adopt per app: remember for each app id who hid its title bars last, Tessellate or the user (the window menu, a rule, a title bar Tessellate hid given back by someone else while tiled), and treat a window of an app Tessellate hid last that turns up without a title bar as one Tessellate hid itself, so it gets it back wherever Tessellate gives title bars back (floated, parked, Meta+Y, the setting off, Tessellate stopping). Difficulty: low (a record of the 64 apps noted most recently, under its own key in the state file, and the driver's existing tracking). Fragility: low: it relies on `noBorder` and `decorationPolicyChanged` only (`KWIN-NOTES.md` 193, 196); an app with windows of both kinds, or whose windows draw their own title bars after Tessellate hid one, can have a title bar the user hid given back.

**Answered:** C, the maintainer's choice on 4 Dec 2026 (built: `src/driver/hiders.ts`, `Driver.adopt`; `PLAN.md`, Visual integration, Title bars).

## Q33. When the pointer gives up following a moved window

**Context:** with `pointerFollowsFocus` on, the pointer follows a window a key moved only once the window has arrived (`src/controller/index.ts`, `placed`): with its tile's frame, or with a frame of its own inside its tile that differs from the one it had before. A window that ends up elsewhere (one that grows past its tile in a resize of its own, `KWIN-NOTES.md` 197) or with exactly its old frame never arrives, so the follow waits, and could move the pointer much later. A follow already lapses when focus changes or the pointer moves.

**Options:**
- A. A waiting follow also lapses at the next Tessellate key, whatever it does; the pointer then stays where it was (`docs/known-issues.md`). Difficulty: low (built). Fragility: low.
- B. As A, and also follow after a time limit (say half a second) to wherever the window is then. Difficulty: medium (a timer in the controller, under its Guard). Fragility: medium: a slow client past the limit gets the pointer at the frame it is about to leave.
- C. Never lapse at a key: only focus or the pointer moving end it. Difficulty: low. Fragility: medium: a later tick where the window happens to arrive (another key's relayout) moves the pointer with no key of its own.

**Answered:** A, the maintainer's choice on 4 Dec 2026 (built: `PointerFollow.lapse`, `src/controller/pointer.ts`; `PLAN.md`, decisions log).

## Q34. The pointer after a switch to an empty desktop

**Context:** with `pointerFollowsFocus` on, after a desktop switch the pointer goes to the window focused on the new desktop, unless it is over it already; on a desktop with nothing to focus, to the centre of the screen focus was on (KWin's "Center Pointer in Screen", `KWIN-NOTES.md` 199). Usually the pointer is on that screen already (KWin's active screen follows the pointer), so it jumps to the centre of the screen it is on: after a click on the pager, from the panel to the middle of the screen.

**Options:**
- A. Always to the screen's centre, as the maintainer's rule says ("the pointer goes to the centre of that screen"). Difficulty: none (built). Fragility: low.
- B. Only when the pointer is on another screen, as "unless it is over it already" for a window: the empty desktop's desktop window covers the screen. Difficulty: low (one check in `src/controller/pointer.ts`, `update`). Fragility: low.

**Answered:** B, the maintainer's choice on 4 Dec 2026 (built: `stay` in `src/controller/pointer.ts`).

## Q35. Which screen counts as "another screen" for focus

**Context:** with `pointerFollowsFocus` on, the pointer follows focus to a window on another screen than the pointer's, whatever moved focus there (Alt+Tab, Switch to Screen, a new window). That includes focus moving within a screen the pointer had already left: the pointer resting on the left screen while you type on the right one, closing the focused window there (KWin focuses the next one on the right screen) or Alt+Tab to another window on the right screen brings the pointer over.

**Options:**
- A. Compare with the pointer's screen only, as the rule says ("a window on a different screen from the one the pointer is on"). Difficulty: none (built). Fragility: low.
- B. Follow only when focus also changed screens: the newly focused window's screen differs from both the pointer's and the previously focused window's. Difficulty: low (the controller keeps the previous active window, `activeAtTick`). Fragility: medium: a window just moved to another screen, by a slow client still reported on the one it left (`KWIN-NOTES.md` 93), makes "the previous screen" unreliable.

**Answered:** A, the maintainer's choice on 4 Dec 2026 (as built).

## Q36. Dynamic desktops and Navigation wraps around

**Context:** with `dynamicDesktops` on, Move to Desktop past the edge of Plasma's desktop grid adds a column or row of desktops there (PLAN.md, Keyboard shortcuts). Plasma's "Navigation wraps around" (`rollOverDesktops`) instead sends a move past the edge to the other end of the row or column. Both can't happen.

**Options:**
- A. Adding wins at every edge: with the setting on, a move never wraps. Difficulty: none (built: `desktopTo` in `src/controller/actions.ts`). Fragility: low.
- B. Wrapping wins: with Navigation wraps around on, the setting adds nothing. Difficulty: low. Fragility: low, but the setting then does nothing for users who have both on, with no sign why.

**Assumed for now:** A.

## Q37. Dynamic desktops in a grid that isn't full

**Context:** Plasma's grid can have a short last row, such as 5 desktops in 2 rows (3 and 2). A new column there would either leave the short row shorter still or move desktops between rows, which the maintainer ruled out ("I never want desktops to rearrange their position in a layout").

**Options:**
- A. The setting does nothing in such a grid: the move behaves as without it (wraps or stops at the edge). Difficulty: none (built: `gridGrowth` in `src/controller/directions.ts`). Fragility: low.
- B. Fill the short row first (a move right from its last desktop adds a desktop after it), then add columns once the grid is full. Difficulty: medium. Fragility: medium: moving right from the last desktop of the short row is the only edge where that works without moving any other desktop.

**Assumed for now:** A.

## Q38. Dynamic desktops at KWin's most desktops

**Context:** KWin has at most 25 desktops (`KWIN-NOTES.md` 211). A new column adds one desktop per row and a new row one per column, so the grid can be too big to grow long before 25 (4 rows of 6 can't take another column).

**Options:**
- A. Add nothing if the whole column or row doesn't fit; the move behaves as without the setting. Difficulty: none (built). Fragility: low.
- B. As A, and say so on Plasma's OSD. Difficulty: low (a new OSD message). Fragility: low.

**Assumed for now:** A.

## Q39. Dynamic desktops for a window Tessellate doesn't tile

**Context:** Move to Desktop falls back to Plasma's own Window One Desktop action for a window Tessellate doesn't tile (a floating window, or any window on a desktop with tiling off). That action moves the active window from the desktop its screen shows and shows the desktop it goes to (`KWIN-NOTES.md` 84).

**Options:**
- A. At the edge, add the column or row first, then run Plasma's action, which then finds the new desktop and takes the window there, showing it. Difficulty: low (built). Fragility: low: it relies on Plasma's action finding its desktop from the screen's, as Tessellate's check does.
- B. Add desktops only for windows Tessellate tiles. Difficulty: none. Fragility: low, but the same key then behaves differently for a floating window.

**Assumed for now:** A.

## Q40. Which new desktop the window goes to

**Context:** a new column has a desktop in every row, a new row one in every column. The window has to go to one of them.

**Options:**
- A. The one in the window's own row (left, right) or column (up, down), as a move to an existing desktop would. Difficulty: none (built). Fragility: low.
- B. Always the first new desktop (the top of a new column, the left of a new row). Difficulty: none. Fragility: low, but the window then jumps rows.

**Assumed for now:** A.

## Q41. The names of the desktops dynamic desktops adds

**Context:** given an empty name, KWin names a new desktop "Desktop N" after the place it is added at (`KWIN-NOTES.md` 209). Added anywhere but the end (a column on the left, or in a grid of two rows or more), that repeats the name of a desktop that has its default name: [Desktop 1, Desktop 2] with a column on the left would be [Desktop 1, Desktop 1, Desktop 2]. KWin's own ways of adding a desktop (Overview's add button, Move to New Desktop) always add it at the end, as "Desktop <count + 1>".

**Options:**
- A. Add each desktop at the end, named by KWin as its own add button names it, then move it into place. The names stay unique as long as the user hasn't named desktops "Desktop N" themselves, but they are no longer in grid order: a column on the left of [Desktop 1, Desktop 2] gives [Desktop 3, Desktop 1, Desktop 2]. Difficulty: low. Fragility: high: Plasma's pager, task manager and the panel applet see a desktop created and moved in the same turn at the place it was created, so they draw the desktops after it one place off until the next desktop switch (`KWIN-NOTES.md` 209). Built first, then replaced by C.
- B. Add each desktop in its place with an empty name, so KWin names it after that place. Difficulty: none. Fragility: low, but names repeat.
- C. Add each desktop in its place, named by Tessellate as KWin's add button would name it: "Desktop <count + 1>" in the user's language, through `i18nd("kwin", "Desktop %1", n)` in `main.qml` (`KWIN-NOTES.md` 218), or, if a desktop has that name already, the next number up that no desktop has as its name. Names are unique and Plasma's order is right at once. Like A, a column on the left of [Desktop 1, Desktop 2] gives [Desktop 3, Desktop 1, Desktop 2]. The number isn't the lowest free one: with [Desktop 1, Desktop 3] a new desktop is "Desktop 4", where KWin's own add button would give a second "Desktop 3". Taking the lowest free number would also be simple, but would give names out of the order desktops were added. Difficulty: low (built: `src/controller/desktopgrid.ts`). Fragility: low: it relies on KWin's default name staying `i18n("Desktop %1", n)` in the `kwin` domain; if that changes, new desktops get Tessellate's old wording until it is updated, still unique.

**Assumed for now:** C (the maintainer chose it over A once A's effect on Plasma's pager was found).

## Q42. Which desktops count as shown, for dynamic desktops' removal

**Context:** dynamic desktops never remove a desktop that is shown. KWin remembers, for each activity and screen, the desktop that screen last showed in that activity, and shows it again when you switch back to the activity (`KWIN-NOTES.md` 214). A script can read each screen's current desktop (`currentDesktopForScreen`), but only in the current activity.

**Options:**
- A. Shown means current on a screen in the current activity. A desktop that only another activity remembers can be removed once it is empty; switching back to that activity then keeps the screen on the desktop it shows. Difficulty: none (built: `DesktopGrid.update` in `src/controller/desktopgrid.ts`). Fragility: low.
- B. Also keep the desktops other activities remember. Difficulty: high: a script can't ask KWin for them, and reading them from kwinrc (`[Activities][PerOutputLastVirtualDesktop]`) needs each screen's uuid, which scripts don't get. Fragility: high: it depends on KWin's private config format.

**Assumed for now:** A.

## Q43. Since when Tessellate watches which desktops held a window

**Context:** a desktop that was never added by Tessellate is removed only if it held a window "since this Tessellate started", so desktops that wait for session restore stay. Tessellate could note which desktops hold a window all the time, or only while the setting is on.

**Options:**
- A. All the time, from the moment Tessellate starts, setting on or off: turning the setting on later can remove an empty edge column that held a window earlier in the session. Difficulty: none (built). Fragility: low.
- B. Only while the setting is on: turning it on removes only desktops added or used from then on. Difficulty: low. Fragility: low, but turning the setting on then seems to do nothing until windows move.

**Assumed for now:** A, as the rule says "since this Tessellate started".

## Q44. What Tessellate keeps for a desktop that is gone

**Context:** Tessellate keeps state per desktop: each workspace's tree in the engine, the saved trees and tiling and monocle flags in `state.ini`, and the custom-tile layouts it took over (`layouts`). KWin gives a new desktop a new id, so a removed desktop's id never comes back.

**Options:**
- A. Forget all of it as soon as the desktop is gone, whoever removed it (dynamic desktops, the pager, System Settings): the engine's workspaces once they hold no window, the saved entries and the held layouts at once. Difficulty: low (built: `Controller.updateDesktops`, `Memory.forgetDesktops`, `Driver.forgetDesktops`). Fragility: low.
- B. Forget only what dynamic desktops removed, keeping the rest until the next login. Difficulty: low. Fragility: low, but `state.ini` keeps entries that can never match again.

**Assumed for now:** A.

## Q45. Which key string Swap Desktop's default keys use

**Context:** The maintainer chose Meta+Ctrl+Shift with the keypad's arrow keys (4, 6, 8, 2) for Swap Desktop. A script's shortcut has one key sequence, and KWin's report of that press depends on NumLock (`KWIN-NOTES.md` 220). With xkeyboard-config's default keymap it is `Meta+Ctrl+Shift+Num+Right` with NumLock off and `Meta+Ctrl+Shift+Num+6` with NumLock on. A Plasma session starts with NumLock off unless the user sets "NumLock on startup" in System Settings, and System Settings recorded the maintainer's own key as `Meta+Ctrl+Shift+Num+Right`.

**Options:**
- A. The arrows, `Meta+Ctrl+Shift+Num+Left` and so on: they fire with NumLock off (Plasma's default) and, with the numpad:microsoft option, with NumLock on too. With NumLock on they don't fire, and System Settings' recorder can't record the shifted digit (it drops Shift), so those users bind Meta+Ctrl+keypad digits instead. Difficulty: low (built). Fragility: low.
- B. The digits, `Meta+Ctrl+Shift+Num+6` and so on: they fire with NumLock on and the default keymap, never with NumLock off, and a user who rebinds them in System Settings with NumLock on gets a key without Shift. Difficulty: low. Fragility: medium.
- C. Both, as two keys of each action, which a script's ShortcutHandler can't register: Tessellate would have to set the second key through KGlobalAccel's D-Bus interface itself. Difficulty: medium. Fragility: medium.

**Assumed for now:** A.

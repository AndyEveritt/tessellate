<!--
SPDX-FileCopyrightText: 2026 Tessellate contributors
SPDX-License-Identifier: GPL-2.0-or-later
-->

# Known issues

Open problems and limits documented across the repository, for users and for triage. Each says what you see, any workaround, and its status:

- **open**: a bug or report not yet understood; a log helps (README, Reporting bugs);
- **KWin**: comes from KWin or what a KWin script may do; fixing it needs a change in KWin (`KWIN-NOTES.md` has the evidence);
- **accepted**: a known cost of a design choice, kept for v1;
- **question**: waits on a decision in `docs/questions.md`;
- **not built**: planned or possible, not in this version.

When you fix one, or find a new one, update this file in the same change.

## Bugs being looked into

- **A window left behind by Move to Screen.** A selected column of two Konsole windows moved to another screen with Meta+Ctrl+Alt+arrows: one went, the other stayed. *Workaround:* move the one left behind on its own. *Status:* open, not reproduced: real Konsole windows on the reporter's screen layout move whole every time (`test/integration/plasma-screens.itest.ts` keeps it as a test).
- **A selection ending after a move to another desktop.** Seen once, under heavy test load: after Meta+Ctrl+Shift+arrow moved a selection, focus was right but the selection had ended. *Workaround:* Meta+U again. *Status:* open, not reproduced (`docs/manual-testing/phase-4.md`).
- **A window keeps its tile's size after it is untiled.** A window on a desktop you aren't looking at when Tessellate stops (disabled or unloaded) goes back to its old place but keeps its tile's size, also once you look at that desktop. A window KWin sent to another screen while it was tiled does the same. It stays on screen and usable. *Workaround:* resize it. Meta+F on a window you floated puts back its own size. *Status:* KWin, cause not isolated (`KWIN-NOTES.md` 81, 101).
- **The pointer not following focus to some windows, or to another screen.** With "Move the pointer to the focused window" (then "Move the pointer to the window focused with the keyboard") on, on a desktop with fractional scaling, Meta+arrows were reported to leave the pointer behind for the same windows each time, and always when focus went to another screen. A window held at a minimum size taller or wider than its tile never counted as arrived (`KWIN-NOTES.md` 197), and neither did one keeping a size of its own smaller than its tile; both now do. Fractional scaling itself didn't stop it in headless tests at scales 1.25 and 1.5 (198), nor did focus going to another screen. *Status:* open until checked again on the desktop where it was seen; a log with the debug setting on helps.

## Stacks and monocle

- **Hidden tabs are minimised.** A stack's other tabs and monocle's other windows are minimised windows: the task manager shows them as minimised, and Plasma's minimise animation plays on every tab switch. Clicking the shown tab's task-manager entry minimises it, and the stack shows its next tab. Overview, Alt+Tab and the task manager do list every window with its content. *Workaround:* turn off the minimise animation (System Settings → Desktop Effects, Squash or Magic Lamp). *Status:* accepted (`PLAN.md`, Window stacks; `KWIN-NOTES.md` 55).
- **Orca doesn't read the tab bar.** Tab switches are spoken, as the window that becomes active. *Status:* accepted for v1 (`PLAN.md`, Tab-bar accessibility).
- **Title bars stay in stacks by default.** Each tab's window keeps its own title bar under the tab bar. *Workaround:* turn on "Hide the title bars of tiled windows" in Tessellate's settings: tiled windows, every tab included, lose theirs, and the tab bar is the stack's only header. *Status:* accepted: title bars are kept by default (`PLAN.md`, Decisions log).
- **No floating stacks, no stacks across screens.** Only tiled windows stack, and a stack is on one screen. *Status:* not built; floating stacks are planned for v1.1.

## Keyboard

- **The arrow keys need the tiling keys.** Focus, move, move to desktop and switch desktop have no keys until you apply the tiling keys: Plasma uses Meta+arrows, Meta+Shift+arrows, Meta+Ctrl+Shift+arrows and Meta+Ctrl+arrows. *Workaround:* apply them (README, The tiling keys), or give these actions keys of your own under System Settings → Shortcuts → KWin. *Status:* accepted: Tessellate never takes Plasma's keys unasked.
- **The tiling keys' dialog works with the mouse only.** A KWin script's windows never get keyboard focus, so Tab and Enter don't reach its buttons. The settings page has no button for it either. *Workaround:* the applet's Apply Tiling Keys… and Restore Plasma Shortcuts, or KRunner ("Restore Plasma"). *Status:* KWin (`KWIN-NOTES.md` 131, 137), question Q8.
- **Uninstalling with the tiling keys applied.** Restore Plasma Shortcuts is Tessellate's own action: once Tessellate is removed, Plasma's quick tile, move and switch desktop actions are left without those keys. *Workaround:* restore before uninstalling (README, Uninstalling); afterwards, install it again and restore, or give the keys back in System Settings → Shortcuts. *Status:* accepted.
- **Escape doesn't end a selection.** A script can bind Escape only for every application at once. *Workaround:* click a window, or press Meta+arrow. *Status:* KWin (`KWIN-NOTES.md` 86).
- **Escape is taken during a drag.** For the few seconds a window is dragged by its title bar or a tab out of its bar, Escape cancels the drag and applications don't get it (during a window's move KWin gives them no keys anyway, `KWIN-NOTES.md` 178). An Escape pressed in the same instant as the release can come too late: the window then drops where it was released (181). *Status:* accepted, question Q4.
- **No hold-to-swap mode.** A script never sees a key being released, so there is no "hold a key and pick a window" swap: Meta+Ctrl+Alt+Shift+arrow swaps at once with the window that way, within one screen, and moves a whole stack rather than one tab. *Status:* KWin (`KWIN-NOTES.md` 120), question Q5.
- **No Meta+H/J/K/L.** Focus uses the arrow keys only: Meta+L locks the session. *Workaround:* bind them yourself in System Settings → Shortcuts. *Status:* accepted.
- **"The screen to the left" is KWin's.** With screens offset from each other, Meta+Left can go to a screen you didn't expect: Tessellate picks the screen in that direction as Plasma's own actions do (nearest by centre among screens sharing a band). *Status:* question Q1.
- **The pointer doesn't follow KWin's Switch to Screen onto a screen with no window and no desktop.** With "Move the pointer to the focused window" on, KWin's own Switch to Screen onto a screen that has neither a window nor plasmashell's desktop window there activates nothing, and KWin tells scripts nothing else (`KWIN-NOTES.md` 199), so the pointer stays. Every Plasma session has a desktop window on each screen, so this happens only without plasmashell, as in the headless tests; Tessellate's own Meta+arrow onto such a screen does move it. *Status:* accepted.
- **The pointer can stay behind after a move.** After a keyboard move, the pointer follows a window only once it has arrived: a window that then grows past its tile in a resize of its own (about its centre, `KWIN-NOTES.md` 197), or one that ends up with the very frame it had before the move, leaves the pointer where it was, until the next key. *Status:* accepted: the pointer never goes to a frame the window is about to leave.
- **Dynamic desktops renumber desktops.** A column added on the left, or a row at the top, moves every desktop one place on, and removing one moves every desktop one place back, so "Switch to Desktop 1" and the other numbered keys then reach different desktops, and new desktops' names ("Desktop 5") no longer follow their places. *Status:* accepted (`PLAN.md`, decisions log; `docs/questions.md` Q41).
- **Only Tessellate's keys add dynamic desktops.** A touchpad swipe, Meta+Alt+scroll and the pager still stop at the last desktop, and so do Meta+Ctrl+arrows while they are Plasma's: KWin handles all of these itself, and tells scripts nothing when a switch goes nowhere (`KWIN-NOTES.md` 221). *Workaround:* apply the tiling keys (again, if you applied them in 1.1.1 or earlier), then use Meta+Ctrl+arrows. *Status:* open for swipes (`PLAN.md`, decisions log, Switch Desktop), KWin for the rest.
- **Dynamic desktops and other scripts that add desktops.** Another KWin script that adds or removes desktops by itself (such as the KDE Store's dynamic workspaces scripts) can change the grid between Tessellate's moves, and may remove the desktops Tessellate just added. *Workaround:* use one of them. *Status:* accepted.

## Mouse

- **KWin's outline can flash at a screen edge.** Dragging a window near a screen edge or corner can show KWin's own quick-tile outline for a moment before Tessellate hides it; the drop always goes where the dragged window showed. *Status:* KWin (`PLAN.md`, Optional upstream contributions, 4).
- **No modifier to drop a window floating.** A script can't read the keys held during a drag. *Workaround:* press Meta+F while dragging. *Status:* KWin (`KWIN-NOTES.md` 36).

## Windows and layouts

- **A window bigger than its tile sticks out.** An app that won't shrink below its own minimum size (some toolkits) is centred on its tile and overlaps its neighbours. *Workaround:* float it (Meta+F, or list its class under "Windows that default to floating"). *Status:* KWin and the app (`KWIN-NOTES.md` 62).
- **Saved layouts need the same windows.** An arrangement comes back only once exactly the same apps' windows (as many of each) are on that desktop and screen; any other mix is placed as usual, and a window with no app id can't be matched. *Status:* accepted (`PLAN.md`, Saved state).
- **A window can come back without its title bar.** With "Hide the title bars of tiled windows" on, a window can open later still without the title bar Tessellate hid: an X11 app that Plasma restores at login, as KWin saves its title bar's state for the session at logout, and a Wayland app that uses Wayland's session-management protocol to remember its windows, as KWin saves it when the window closes. Tessellate remembers, for each app, whether it or you hid the app's title bars last, and gives such a window its title bar back as it floats, as tiling goes off, as the setting goes off and as Tessellate stops, if Tessellate hid them last. Two cases are left: an app with windows of both kinds (some with a title bar KWin draws, some drawing their own), where a title bar you hid on one of them can be given back, and a window that comes back after Tessellate has stopped being used, or after 64 other apps had their title bars hidden since, which stays without one. *Workaround:* Alt+F3 (the window menu) → More Actions → No Titlebar and Frame gives it its title bar back, or hides it again. *Status:* KWin (`KWIN-NOTES.md` 195, 196), question Q32.
- **The pager and Overview show an old layout for a desktop you aren't looking at.** After a window moves to another desktop (Meta+Ctrl+Shift+arrow, or any other way), Plasma's pager and Overview show the desktop it left with its old layout, a gap where the window was, until you switch to that desktop. The same happens to a desktop whose layout changes for any other reason while it is hidden, such as a window closing there. Tessellate changes the layout as soon as you look at the desktop. It can't do it earlier: KWin resizes the windows of a desktop's tiles only while that desktop is shown, and most apps don't take a new size while they are hidden. *Status:* KWin (`KWIN-NOTES.md` 215; `PLAN.md`, Controller).
- **Tiling is chosen per desktop at runtime only.** There is no setting to tile only some desktops or screens, and the applet has no "tile all desktops". *Workaround:* Meta+Y (or the applet) on each; it is remembered across logins. *Status:* not built.

## Highlight and animations

- **Dim Inactive is global.** The highlight's "Dim the other windows" uses KWin's Dim Inactive effect, which dims inactive windows on every desktop, tiled or not. With its own "dim keep-above windows" option on, the active stack's tab bar dims too. *Status:* KWin (`KWIN-NOTES.md` 130).
- **No animations without Geometry Change.** Tessellate doesn't animate layout changes itself: windows jump to their new places unless the Geometry Change effect is installed and enabled (`README.md`, Animations). *Status:* accepted (`PLAN.md`, Animations).
- **The border thins or thickens while it glides.** Geometry Change glides the focus frame with its window, scaling it as it scales the window, so while a window grows or shrinks the border's width changes for a moment. *Status:* accepted (`PLAN.md`, Animations).
- **The border can drift from its window on a stack swap.** Swapping a stack with its neighbour (Meta+Ctrl+Alt+Shift+arrow), Geometry Change glides the focus frame from a place KWin gave it on the way, apart from the window, until both land. *Status:* accepted (`PLAN.md`, Animations).
- **A new window glides in apart from its border.** Geometry Change glides a new window from where it opened to its tile, while the focus border and, in a stack, the tab bar are already round the tile. *Status:* accepted (`PLAN.md`, Animations).
- **The move indicator doesn't glide.** It appears where the moved windows land while Geometry Change still glides them there: it is a new window each time, which the effect doesn't animate. *Status:* accepted (`PLAN.md`, Animations).
- **Nothing glides during a drag.** While a window is dragged, the other windows making room and the dragged window taking the size of where it will land jump to their new places: Geometry Change animates nothing while any window is moved by the pointer (`KWIN-NOTES.md` 187). The drop's last changes glide. *Status:* Geometry Change (`PLAN.md`, Animations).
- **The tab bar glides on its own.** Geometry Change glides a stack's tab bar as a window of its own, beside the stack's window rather than with it. *Status:* accepted (`PLAN.md`, Animations).
- **Animations aren't only Tessellate's.** Geometry Change animates any change of a normal window's frame that isn't a drag, whoever made it: also a new window's first placement, maximising (over KWin's own maximise animation, in version 1.5), fullscreen changes and a stack member shown again; and a second change mid-glide starts a new glide instead of carrying on. *Workaround:* exclude a window class in Geometry Change's settings, or turn it off. *Status:* KWin: an effect can't tell Tessellate's changes from others (`PLAN.md`, Optional upstream contributions, 5).

## Panel applet

- **A click toggles the active window's screen.** With several screens, a click on the applet toggles tiling where the active window is, which may be another screen than the panel's; the icon, which shows the panel's screen, flicks and comes back within a few seconds. *Workaround:* click a window on the panel's screen first. *Status:* question Q12.
- **The icon can lag.** It follows Meta+Y within about two seconds: the applet reads Tessellate's state file once a second. *Status:* accepted, question Q10.

## Installing and upgrading

- **An upgrade needs a new login.** KWin keeps running the copy of a script it loaded first, so an upgraded Tessellate runs only after you log out and in. An upgraded applet runs once Plasma's shell restarts (`systemctl --user restart plasma-plasmashell`). *Status:* KWin (`KWIN-NOTES.md` 56).
- **An old Tessellate Animations stays installed.** Earlier versions of Tessellate came with an animation effect of their own; an upgrade doesn't remove it, and Tessellate no longer loads it. Enabled under Desktop Effects, it would move windows alongside Geometry Change. *Workaround:* `kpackagetool6 --type=KWin/Effect --remove tessellate-anim`. *Status:* accepted.
- **A KDE Store copy hides a distro package.** A copy installed in your home folder (KDE Store, `kpackagetool6`) is used instead of the distribution's. *Workaround:* remove one of them. *Status:* accepted.
- **Meta+F does nothing after a development build.** Builds from before Meta+F was its default saved the float action with no key. *Workaround:* set it under System Settings → Shortcuts → KWin → "Tessellate: Float or Tile Window or Selection". *Status:* affects development builds only.
- **No translations.** Texts use the `tessellate` translation domain, but there are no translations yet. *Status:* not built.

- **Plasma 6.7.0 and 6.7.1: the pointer follows focus only with the Zoom effect.** "Move the pointer to the focused window" uses KWin's "Center Pointer" actions, which these two releases have only while the Zoom effect is enabled. *Workaround:* keep Desktop Effects → Zoom enabled (the default), or update to 6.7.2. *Status:* accepted ([docs/kde-versions.md](kde-versions.md)).
- **Plasma before 6.7 and X11 sessions aren't supported.** Tessellate doesn't start there, and says why on screen. *Status:* by design ([docs/kde-versions.md](kde-versions.md)).

## Not yet checked

- **Plasma 6.7 on a real desktop.** The automated tests pass on 6.7, but its headless KWin can't take screenshots or run effects, so the frames' colours, Overview and animations there are unchecked. *Status:* to be checked on real hardware ([docs/kde-versions.md](kde-versions.md)); please report anything odd.
- **Screens plugged in or out while running.** The automated tests run KWin with a fixed set of virtual screens. *Status:* to be checked on real hardware (Phase 7); please report anything odd, with a debug log.

# Phase 4: Software Center, Memory, Adaptive Modes (design)

## Intent
Phases 0 to 3 gave the desktop, the ask, review, approve, undo loop, and the session around it. Phase 4 adds the three areas that show MOSAIC remembers how you work while you stay in control: what is installed, what it may read, and what it changes when you switch tasks. Done when (docs/09) their 24 scenes match the screenshots, undo and confirm paths are tested, keyboard use and both Reduce settings pass, in both themes.

## Goals
- Software Center: discover, details, permission review, simulated install, update and uninstall, per-app permissions with who enforces them, sources, Spine and launcher pins.
- Memory: allowed folders, exclusions, indexing states, search with reasons, ask with numbered sources, related items, collections, activity, privacy, confirmed index deletion, empty state.
- Adaptive Modes: four built-in and custom modes, change preview with each item switchable, apply, stop, undo, builder, switcher, suggestions, meeting presentation state.

## Non-goals
- Real installs, packages, file reads, indexing or display control. Everything is simulated and labelled.
- Agents (Phase 5). Modes carry no default agent, the agent note and "Open Agent Hub" are left out until then.
- Clipboard history, the window switcher.

Failure even if it works: a file from a folder that is not allowed appears anywhere (Memory, Search, a mode's documents); a mode changes anything before Apply; an app is installed or removed without its review step; an index is deleted without confirmation; a suggestion applies itself.

## Constraints
CLAUDE.md, docs/02, docs/03, docs/06 (Memory, Modes, Software Center, Permissions), docs/07. Behaviour follows `design/source/Desktop.dc.html` (`catalog`, `sw*`, `mem*`, `mode*`) and `AppStore`, `Soft*`, `AppMemory`, `Mem*`, `AppModes`, `Mode*`. No new dependency. Source hex colours become tokens.

## Approaches
1. **Three plans: Software, Memory, Modes (chosen).** Each is reviewable and ships working. Modes comes last because its change list asks the other two what is installed and readable. Cost: three review and merge rounds.
2. One plan for all three. One PR, but too large to review well.
3. Modes first, with stand-ins for the other two. Shows the most visible idea sooner, then needs rework.

## Decided: three plans
One branch and PR each, each plan written just before it is built.

| Plan | Contents | Scenes |
|---|---|---|
| 4a Software Center | `features/software`, Software Center window, app placeholder windows, permission toggles with Undo, Spine and launcher pins, notifications, Settings "Software" | `store storeDetail storeInstall storeInstalled storeUpdates storePerms storeSources` |
| 4b Memory | `features/memory`, Memory window, file viewer window, global Search follows Memory, Settings "Memory and index" | `memory memorySources memorySearch memoryAsk memoryContext memoryCollections memoryActivity memoryPrivacy memoryDelete memoryEmpty` |
| 4c Adaptive Modes | `features/modes`, Modes window, review and switcher layers, Git and Logs windows, suggestion card, Spine entry, Ctrl Alt M, Quick Settings "Switch mode", the real offer card, Settings "Modes" | `modes modeReview modeBuilder modeSwitcher modeSuggest modeSuggestions modeMeeting` |

Each plan removes its own "Not built yet (Phase 4)" placeholders and notification dead ends.

## Behaviour to hold (from the source)
**Software.** Install, uninstall, restart and data reset open a review sheet first. Updates start from their button. Jobs show download then install and can be cancelled. Offline fails with a message; GIMP's first update fails its checksum; a disabled source blocks its apps and cancels their jobs. At most four Spine pins. Permission changes are reversible; install, update, uninstall and source changes are final entries that say why.

**Memory.** Nothing is indexed until a folder is allowed. The whole home folder, the disk and credential locations are refused. Default exclusions cannot be removed. Revoking or excluding removes results at once. Ask answers only from permitted files, cites them, and says when it does not know. Deleting the index needs confirmation, keeps original files and says it cannot be restored. History entries are final and say why. The simulated failures (search service, damaged index, full storage) each name the problem and offer a fix.

**Modes.** The change list is computed from the state at that moment. Missing apps, folders, drives and displays are listed as blocked with a way to fix each; no substitute app, no added access. Apply runs item by item, can be stopped, resumed or left, and is interrupted by lock or sign-out. Nothing is closed, only minimised. Undo restores settings and window positions; opened apps stay open. "Switch" from a suggestion changes settings only.

## My calls (correct any)
- **One source of folder permission:** the Memory store. Finishing first-time setup replaces Memory's allowed folders with the ones chosen there, so choosing none means an empty Memory. The default desktop keeps the sample folders.
- **Search:** files Memory may not read, or that are excluded, drop out of global Search. Apps and workspaces are unaffected. MOSAIC AI keeps its existing rule (open windows you have not hidden).
- **Installed catalogue apps** open a labelled placeholder window (`SoftApp`), not a working app. The window id type gains these apps.
- **Persistence:** `mosaic.software.v1`, `mosaic.memory.v1`, `mosaic.modes.v1`, versioned and validated. Scenes, guest and safe startup write nothing. Reset demo data clears all three. Action History stays session only.
- **Interrupted work:** reload, sign-out or restart cancels software jobs and marks a mode run interrupted. Nothing resumes by itself.
- **Logic:** engines are pure functions; timers go through `sim/scheduler`.

## Testing
Unit tests on each engine: install and permission rules; allow, exclude, search and ask; plan, apply, undo. One end-to-end spec per plan covering its scenes, the confirm and undo paths, one keyboard-only run, axe in both themes. Screenshots compared by eye at 1440 by 900.

## Left to the builder
Component and file boundaries within docs/07, fixture porting, copy not given by the source, token names.

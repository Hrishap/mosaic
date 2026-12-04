# Phase 2: core flows (design)

## Intent
Phase 1 gave a working desktop. Phase 2 makes the product idea visible: ask, review, approve, result, undo. Done when the six-step demo script in docs/01 passes end to end (at least one run keyboard only) and both Reduce settings pass (docs/09).

## Goals
Launcher, MOSAIC AI, Universal Search, Spaces, Action History, Safe Space, Settings, and the effects in docs/03.

## Not goals
- Memory, Modes, Software Center, quick settings, notifications, session screens, agents (Phases 3 to 6). Their entry points keep the "Not built yet (Phase N)" toast, including "Search in Memory with filters".
- Any real model, file access, command execution or isolation. Everything is simulated and labelled.

Failure even if it works: an AI step that changes something above the approval line or without approval, an answer without named sources, an Undo offered for something final, or meaning carried by glow or colour alone.

## Constraints
CLAUDE.md, docs/02, docs/03, docs/06, docs/07. Behaviour follows `design/source/` (`Desktop.dc.html` and the `Layer*` / `App*` files). No new dependency without asking.

## Approaches

**AI and Search layout** (docs/10 question 1)
- Inset full layer: keeps the designed content; blur barely shows.
- **880 px panel (chosen):** matches the blur exploration; Search needs rearranging.

**Search inside 880 px**
- **Filters on top (chosen):** kind filters in a row, results and preview side by side. Source and "why it matched" stay visible while moving through results (demo step 4).
- Inline preview: wider rows, but the list jumps and fewer results show.

## Decided
- AI and Search panel: stage x 330, y 44, 880 wide, solid `--win`, 14 px cut corner, 16 px hard shadow. Desktop behind it blurred 24 px with the docs/03 veil; the Spine stays sharp.
- Search: filter row on top; results about 460 px, preview about 340 px.

## Builder's calls (correct any of these)
- Panel height follows content up to 812 px (44 px margin below), then the body scrolls. The input and the AI action row stay reachable.
- AI keeps its single column and content order, narrowed to the panel.
- One shared layer component owns blur, focus trap and return, Esc, one-layer-at-a-time and both Reduce settings. Launcher and Spaces keep their full-stage designs, without blur.
- History, Safe Space and Settings are windows, as in the source.
- Files contents move from the Files app into a shared store, so the AI plan, Search and History act on the same data.
- History entries, snapshots and file moves last for the session and reset on reload; only preferences are saved, as today. Persisting undoable history is left for later.
- Reduce transparency is a toggle row beside the animation setting in Settings (docs/10 question 2).
- Scene `settings` opens the Settings window only; the quick settings panel beside it arrives in Phase 3.
- The AI follows the source's scripted plans. Anything else gets an answer saying what it cannot do.
- Shortcuts Ctrl Space and Ctrl K work only while the desktop has focus; the Spine button always works.

## Delivery: three plans, one branch and PR each
| Plan | Contents | Done when |
|---|---|---|
| 2a Foundations | Layer component, launcher, History ledger and undo, Spaces with snapshots and restore, shared files store; Phase 1 leftovers: drop targets and move-to-workspace, restore with its own Undo, Spine labels that advertise dead shortcuts (Ctrl Alt M stays Phase 4: drop it from the label) | Scenes `launcher`, `spaces`, `history`; demo steps 1, 2 and 6 (undoing a manual move) |
| 2b AI and Search | Panel layout, blur and AI glow, plan states and approval gate, scripted plans, search with sources and reasons, window drop on MOSAIC AI as read-only context | Scenes `command`, `search`; demo steps 3, 4, 5, 6 |
| 2c Safety and settings | Safe Space, Settings, light theme and Reduce sweep, full demo run | Scenes `safe`, `settings`; whole demo script, keyboard only once |

Each plan is written just before it is built, so it can use what the previous one learned.

## Testing
docs/07: unit tests for pure engines (plan states, gate, undo, search ranking, restore); Playwright per scene in both themes with axe; both Reduce settings plus OS emulation; scenes compared by eye at 1440×900. AI and Search have no 880 px screenshot for their full content, so compare them with `LookBlur` and ask for a by-eye check.

## Left to the builder
Component and store boundaries within docs/07, test layout, exact search ranking, copy not given by the source.

# MOSAIC OS design handoff

Design snapshot: canvas version `1795962615-d0c7`, packaged 29 November 2026.

MOSAIC OS is a context-aware, AI-native Linux desktop. This folder gives Claude Code what it needs to build the Next.js web prototype now and the real Linux desktop later.

## What is here

| Path | Contents |
|---|---|
| `CLAUDE.md` | Standing rules. Keep it at the repository root. |
| `docs/01-product.md` | Users, problem, features, principles, scope |
| `docs/02-design-system.md` | Colour, type, geometry, motion, accessibility |
| `docs/03-effects.md` | Adopted Look v3 effects (these override the 00b "no glass or glow" rule) |
| `docs/04-screens.md` | Every current screen with screenshot and source file (generated) |
| `docs/05-components.md` | Building blocks, their inputs and nesting (generated) |
| `docs/06-behaviour.md` | Windows, layers, keyboard, approvals, state flows |
| `docs/07-web-architecture.md` | Next.js structure, state, data, testing |
| `docs/08-os-architecture.md` | Proposed architecture on Linux |
| `docs/09-build-plan.md` | Phases, acceptance checks, prompts to paste |
| `docs/10-open-questions.md` | Gaps and decisions still needed |
| `design/tokens.css`, `design/tokens.json` | Design tokens |
| `design/screens/` | Screenshots |
| `design/source/` | Exported design source. `_archive-v1/` is history only. |

## Start

1. Unzip into a new, empty project folder and run `git init`.
2. Open the folder in Claude Code.
3. Paste:

> Read CLAUDE.md, then docs/01 to docs/07 and docs/09. Do not write code yet. Summarise what you will build in Phase 0, list anything unclear or contradictory, and wait for my go-ahead.

## Order of authority when sources disagree

1. `docs/03-effects.md` (only for the effects it covers)
2. `docs/02-design-system.md` and `design/tokens.*`
3. The current source files in `design/source/`
4. The screenshots
5. Anything in `_archive-v1/` (never build from it)

## Versions

Installed 30 November 2026 (Node 26, npm). Scripts: `lint`, `typecheck`, `test`, `e2e`, `build` (static export to `out/`).

| Package | Version |
|---|---|
| next | 16.4.6 |
| react, react-dom | 19.3.0 |
| typescript | 5.9.3 |
| zustand | 5.1.0 |
| vitest | 5.1.2 |
| @playwright/test | 1.65.1 |
| @axe-core/playwright | 4.14.1 |
| @types/node | 24.19.4 (vitest 5 needs 22 or newer) |

## Simulated prototype

Everything in the web prototype is simulated: no backend, no real shell commands, no real Git, no agent processes, no software installs. No real credentials are collected.

## Open issues

- Handoff token proposal: add `--on-mint` (#151A20 in both themes) to design/tokens.css. Light-theme `--hit` on `--mint` is about 1.5:1, so primary buttons need a text token that stays dark. It is currently added only in `src/styles/tokens.css`.
- Handoff token proposal: add `--focus` to design/tokens.css (#70D6C2 dark, #0B5E51 light, i.e. `--mint` dark and `--mintx` light). A mint ring on mint, amber or light fills measured 1.0 to 1.7:1; the ring now meets 3:1 (WCAG 1.4.11). docs/02 says "mint outline": the deviation is colour only (still 2 px, inside the control). Primary and amber buttons and the active Tab use the label colour (`--on-mint`, `--on-amb`, `--win`) for the ring, and hovered filled buttons use `--hit`.
- Handoff token proposal: add `--app-web` (#9CC3D4), `--app-term` (#C5D0D6), `--app-files` (#D9C39A) and `--app-notes` (#EFE9DC) to design/tokens.css. `apps()` in Desktop.dc.html uses these as raw hex for the window tab glyph tiles; they are currently added only in `src/styles/tokens.css`.
- Handoff token proposal: add `--app-ledger` (#B4C4CD) to design/tokens.css. It is the History window's glyph tile colour in `apps()`; currently added only in `src/styles/tokens.css`.

## Run (web prototype)

- `npm run dev`: dev server; open `/design` for the design gallery.
- `npm run lint`, `npm run typecheck`, `npm test`: static checks and unit tests.
- `npm run build`: production build.
- `npm run e2e`: Playwright tests (starts `npm run dev -- -p 3100` if nothing is running there). First time: `npx playwright install chromium`.

## Phase 2b: MOSAIC AI and Search (simulated)

- Scenes: `/?scene=command` (a DevPulse plan waiting at the approval line) and `/?scene=search`.
- `Ctrl Space` opens and closes MOSAIC AI, `Ctrl K` Search, `Esc` closes either. They work while the desktop has focus; text fields in windows keep both. The Spine and the desktop menu open them too.
- In Search, the results are one Tab stop: arrows, `Home` and `End` move between them; Tab goes on to the preview and its buttons.
- To send one window to MOSAIC AI as read-only context, drag its tab to the MOSAIC AI target, or use the window menu (`Shift F10`).
- Answers are scripted: no model runs, and nothing leaves the computer.

## Phase 2c: Safe Space, Settings, light theme (simulated)

- Scenes: `/?scene=safe` (Safe Space, idle, all four permissions blocked), `/?scene=settings` and `/?scene=light`. The other scenes (`launcher`, `command`, `search`, `spaces`, `history`) work in both themes.
- Settings (Spine, bottom): theme, wallpaper, window scale, Reduce motion, Reduce transparency, higher contrast, snapping and the AI mode. Choices are saved in this browser (`mosaic.system.v1`); Reset clears them. Memory and Modes only say which phase builds them.
- AI modes: Local (default), Cloud (a box lists the data before anything is sent, and nothing really is) and Disabled (the panel says so and links to Settings).
- Safe Space is simulated: no script runs, nothing is really isolated, nothing is sent. Run, Stop and Discard only change what the window shows and record Action History entries.
- Reduce motion and Reduce transparency follow the operating system settings too.
- Token proposals for docs/03, not yet adopted there: `--amb2` (`#DB9C55`, the amber second tone for Safe Space) and `--app-settings` (`#8EA1AD`, the Settings app colour).

## Phase 3a: Session (simulated)

- Screens: boot, first-time setup (welcome, profile, look, AI, permissions, review), sign-in, lock, guest, power menu, recovery (startup, session, profile), sleep and off. Scenes: `/?scene=startup` (full boot, fresh, saved), `boot`, `welcome`, `profile`, `look`, `ai`, `perms`, `setupreview`, `login`, `lock`, `recovery`. Other scenes still open on the desktop.
- Sign-in is a demonstration, not security: a password of 4 or more characters or a 6-digit PIN unlocks, `wrong` always fails, and three failures pause entry for 8 seconds. Only whether a secret was set is saved (`mosaic.setup.v1`), never the secret.
- Ctrl Alt L locks. Nothing on the desktop can be approved while locked or signed out. Guest and safe startup stash your windows and History and restore them on sign-out.
- Settings, Session rows (Lock now, Sign out, Restart, Recovery) and Reset demo setup use the same session. The lock screen lists the same notifications as the desktop.

## Phase 3b: Notifications and Quick Settings (simulated)

- Notification Center (clock in the Spine, Ctrl Alt N), banners, notification settings, Focus, and Quick Settings (status button, Ctrl Alt Q) with Wi-Fi, Bluetooth, sound, display, power and Focus flyouts. Scenes: `notify`, `banner`, `noteprefs`, `noteempty`, `noteexpanded`, `quick`, `wifi`, `focus`, `bluetooth`, `sound`, `display`, `modeoffer`, `locknotes`.
- Nothing touches real hardware or a live feed. Saved in this browser: `mosaic.notify.v1` and `mosaic.quick.v1`. `Cafe Guest`, `Office VPN` and `Old keyboard` fail on purpose.
- Focus and quiet hours never hold an approval, an error or a critical note. Approvals are never answered from the lock screen.
- Not built: Adaptive Modes (the offer card uses a fixed Developer profile), clipboard history, Wi-Fi passwords, and the Memory and Agent Hub destinations.

## Phase 4a: Software Center (simulated)

- Scenes: `/?scene=store`, `storeDetail`, `storeInstall`, `storeInstalled`, `storeUpdates`, `storePerms`, `storeSources`. Scenes save nothing.
- Open it from the launcher or Settings, Software. Install, uninstall, restart and data reset ask first; permission switches can be undone from History. Installed apps can be pinned to the launcher and to the Spine (four at most).
- Saved in this browser: `mosaic.software.v1` (installed apps, pins, permissions, sources, update state). Jobs in progress are not saved: a reload, sign-out or restart cancels them. Guest and safe startup save nothing.
- Not real: the catalog is sample data, nothing is downloaded or installed, no permission is enforced, and an installed app that can be opened opens a labelled placeholder window. GIMP's first update fails on purpose, and turning Wi-Fi off makes downloads fail.

## Phase 4b: Memory (simulated)

- Scenes: `/?scene=memory`, `memorySources`, `memorySearch`, `memoryAsk`, `memoryContext`, `memoryCollections`, `memoryActivity`, `memoryPrivacy`, `memoryDelete`, `memoryEmpty`. Scenes save nothing.
- Open it from the Spine, the launcher (by typing its name) or Settings, Memory and index. Only allowed, non-excluded files appear, here and in Search. Deleting the index asks first, keeps your files and cannot be undone.
- Saved in this browser: `mosaic.memory.v1` (folders, permissions, exclusions, collections, link corrections, activity). Guest and safe startup start with no folders and save nothing. Reset demo data clears it.
- Not real: the files, counts, storage figures and scan progress are sample data, no file system is read, Ask is a rule-based sample and not a language model, export writes no file, and the three problem states are demo controls.

## Phase 4c: Adaptive Modes (simulated)

- Scenes: `/?scene=modes`, `modeReview`, `modeBuilder`, `modeSwitcher`, `modeSuggest`, `modeSuggestions`, `modeMeeting`. Scenes save nothing.
- Open it from the Spine, the launcher, Settings, Modes, Quick Settings (Switch mode) or Ctrl Alt M. A mode never applies by itself: every switch shows a review first, and Undo sits in History and next to the result.
- Saved in this browser: `mosaic.modes.v1` (your modes, suggestions on or off, the "never suggest" list, remembered layouts). Guest and safe startup start with no active mode and save nothing. Reset modes in Settings clears it.
- Not real: windows, apps, drives and calendar events are sample data, nothing is opened on a device, the meeting suggestion is a demo control, and the Git and Logs windows are labelled samples.

## Phase 5a: Agent Hub (simulated)

- Scenes: `/?scene=hub`, `agentadd`, `agentconnect`, `agentprefs`, `agentrooms`. Scenes save nothing.
- Open it from the Spine. Add, install, locate, connect and set limits for Claude Code, Codex, Gemini CLI, Antigravity or your own program, and choose a default. Granting workspace access, installing and locating ask first.
- Saved in this browser: `mosaic.agents.v1` (agent status, limits, sharing, preferences). Reset demo setup clears it.
- Not real: no provider is contacted, nothing is installed or run, no permission is enforced and no password, key or token is asked for.
- Not built yet: Agent Rooms (Phase 6).

## Phase 5b: Agent sessions (simulated)

- Scenes: `/?scene=agentlaunch`, `agentsessions`. Scenes save nothing.
- Start a session from Agent Hub, watch it in the agent terminal, answer its requests on the Spine sheet (Deny, Allow once, Allow in this session, Decide later), stop it, and manage it under Sessions. At most three are open at once.
- Sessions are saved in `mosaic.agents.v1`. Sign out, restart and reload stop live ones.
- Not real: no process, command, network, file or Git change. Output follows a prepared script.
- Not built yet: the agent workspace, including session summary and changes (Phase 5c).

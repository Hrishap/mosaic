# Build plan

Do one phase at a time. A phase is done only when its checks pass.

## Track A: web prototype

| Phase | Build | Done when |
|---|---|---|
| 0 Foundations | Scaffold, tokens, fonts, UI primitives, `/design` | Gallery matches SystemV2; both themes; lint, type check and tests run |
| 1 Desktop | Stage, Spine, wallpaper, windows, drag, resize, snap, workspaces, menus, toasts; Code, Browser, Terminal, Files, Notes | Matches Desktop, SceneArrange, SceneLight; keyboard works |
| 2 Core flows | Launcher, MOSAIC AI, Search, Spaces, History, Safe Space, Settings, effects from docs/03 | Demo script passes end to end; both Reduce settings pass |
| 3 Session and notifications | Boot, setup, login, lock, recovery, notifications, quick settings | Startup and Notifications scenes |
| 4 Memory, Modes, Software | Three feature areas | Their scenes; undo and confirm paths tested |
| 5 Agents | Agent Hub, sessions, approvals | Agent scenes; no credential input anywhere |
| 6 Rooms | Agent Rooms | Rooms scenes; conflict, failing test and merge paths tested |
| 7 Release | Accessibility and performance pass, `/guide`, deploy | Public link opens cleanly in a fresh browser; guide has current images |

A smaller first release is Phases 0 to 2 plus 7: it already shows the whole idea.

## Track B: operating system
| Phase | Build | Done when |
|---|---|---|
| B0 | Spikes in docs/08 | Written result for each: works, works with limits, or rejected |
| B1 | Theme, Spine, decoration, launcher in a VM | Daily-usable session; stock fallback |
| B2 | Workspaces, broker, ledger, search | "Prepare my workspace" and "organise this folder" work on real files in a test account. Slice order: 1 trust core (done: broker, ledger, `files.move`, `git.worktree`, CLI, [core/](../core/README.md)), 2 workspace engine (done), 3 AI planner and local model (done), 4 indexer and search, 5 project bootstrap |
| B3 | Local model, privacy controls | AI-off and offline modes verified |
| B4 | Image build, install guide | Someone else can boot it from your download and instructions |

## Prompts to paste

Phase start:
> Start Phase N from docs/09-build-plan.md. Read the related rows in docs/04 with their screenshots and source files. Propose a task list and file plan, then wait for approval.

Screen check:
> Compare scene `<id>` with design/screens/<name>.jpg at 1440×900, motion off. List differences by severity, then fix them.

Phase end:
> Run all checks. List what is done, what is not, and anything you could not verify.

## Showing the work
Describe the web build as a design prototype with simulated data. Publish a disk image link only after someone has booted that exact file successfully, and say what it contains.

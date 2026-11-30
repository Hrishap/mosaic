# OS architecture (proposal)

Status: a plan to test, not a verified design. Nothing here has been built or measured. Each choice has a spike that should confirm or reject it.

## Approach
Build on an existing Linux kernel and a mature desktop: KDE Plasma on Wayland. KDE released Plasma 6.8 in October 2026 and removed the X11 session, so target Wayland only. Add MOSAIC as a shell layer, a few services and a few apps. No custom kernel, drivers or compositor.

## Layers
```
Experience     Spine, window decoration, layers, approval sheet        Qt Quick / QML, C++ where needed
Window control layouts, snapping, restore, effects                     KWin scripts and effects
Services       broker, executor, workspaces, ledger, indexer, sessions Rust daemons on D-Bus (user session)
Intelligence   planner, tool selection, model adapters                 Python process, unprivileged
Storage        settings, snapshots, ledger, full-text index            SQLite with FTS5
Apps           native and Flatpak, access through portals
Base           atomic Linux image with rollback                        Fedora Kinoite (candidate)
```

## The trust boundary
The planner proposes; it cannot act.

1. Planner sends typed tool requests to the permission broker.
2. Broker validates arguments, checks grants and classifies the action (docs/06).
3. If approval is needed, the broker (not the planner or an agent) draws the sheet.
4. Executor performs exactly the approved call with a single-use token.
5. Ledger records before and after metadata and whether undo is valid.

No tool runs a free-form shell string. Content read from files, pages or agents is data and can never grant permission.

Example contract:
```json
{ "tool": "files.move", "version": 1,
  "args": { "from": "~/Downloads/a.pdf", "to": "~/Documents/Finance/a.pdf" },
  "class": "modify", "reversible": true,
  "undo": { "tool": "files.move", "precondition": "destination unchanged" } }
```

## Components
| Component | Responsibility | Spike to run first |
|---|---|---|
| Spine | Left panel on every output | QML panel in Plasma, or a layer-shell surface with `layer-shell-qt`; check reserved screen space, scaling, keyboard focus |
| Window decoration | Slanted 62% tab, cut corners, hard shadow | Non-rectangular input regions: clicks beside the tab must reach what is behind |
| Layouts and snapping | Frames from presets | KWin scripting on real windows |
| Layer blur | Blur and dim behind AI and Search | KWin's blur support for the layer surface; solid fallback |
| AI glow | Four states | Pre-rendered shadow texture, opacity animation; avoid a live blur pass; software rendering gets the 2 px edge |
| Approval sheet | Cannot be imitated by apps | Which surface and visual cue an app cannot reproduce; this is a real security question on any desktop |
| Workspace engine | Snapshot and restore | Per-app adapters; report what cannot return (unsaved state, processes) |
| Indexer | Allowed folders only | FTS5 over text and PDF; exclusions enforced before read |
| Ledger | History and undo | Undo only when the current state still matches "after" |
| Safe Space | Disposable environment | Container versus VM by threat model; state which one on screen |
| Agent sessions | Third-party CLIs | Git worktree per agent; filesystem limits with bubblewrap and Landlock; separate network control |
| Model adapter | Local or cloud | Ollama or llama.cpp's server behind one interface; AI-off mode works |
| Software Center | Install and permissions | Flatpak and PackageKit or the distribution's own tooling; show who enforces each permission |

A worktree separates changes; it is not a security boundary. A container is not equivalent to a virtual machine.

## Data
SQLite in the user's data directory: `grants`, `snapshots`, `ledger`, `index_sources`, `documents` (FTS5), `settings`. Secrets go in the desktop keyring, never in SQLite or logs. Provider sign-in stays with each provider's tool.

## Failure rules
Desktop works with every MOSAIC service stopped. A crashed shell part falls back to stock Plasma. System updates are atomic with rollback. Recovery screen offers safe start.

## Image and distribution
1. Define the image as code (a bootable-container build on an atomic Fedora KDE base is the first option to try; mkosi is an alternative).
2. Produce a virtual-machine disk image and later an installer ISO in CI.
3. Publish checksums and signatures; check the file-size limit of the download host.
4. State minimum hardware and what was actually tested.
5. Review licences of the base distribution and trademarks before publishing under a new name.

## Suggested repository layout
```
mosaic-os/
  apps/prototype/          Next.js (docs/07)
  shell/                   QML, decoration, KWin scripts and effects
  services/                broker, executor, workspaces, ledger, indexer, sessions
  ai/                      planner and model adapters
  contracts/               tool schemas shared by all
  design/                  tokens and this handoff
  image/                   image definition and CI
  docs/
```

## Order
VM with Plasma → theme and Spine → one layout through KWin → snapshot and restore → broker with two tools and the ledger → indexed search → local model → image build → Safe Space and agent sessions.

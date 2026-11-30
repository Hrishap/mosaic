# Product

## One line
MOSAIC OS is a context-aware, AI-native desktop that remembers how you work, helps you act across your digital environment, and keeps you in control of every meaningful action.

"MOSAIC OS" is a working name. Name, trademark and domain checks have not been done.

## Problem
Work is spread across editors, browsers, terminals, documents and chat. People repeatedly rebuild their context. Automation is either too limited or too opaque.

## Primary audience
Developers first, then students, creators and productivity-focused power users.

## North-star moment
"Continue my DevPulse work and show me the failing tests." MOSAIC restores the workspace, opens the tools, finds the context and prepares a reviewable plan, without silently changing files or sending data anywhere.

## Features in the design

| Feature | What it does | Design page |
|---|---|---|
| Spatial desktop | Windows with slanted tabs, snapping, layouts, one Spine | Redesign · Desktop |
| Living Workspaces | Save and restore task environments; report what is missing | Redesign · Desktop |
| MOSAIC AI | Plan, permissions, approval, result, undo | Redesign · Desktop |
| Universal Search | Results with source paths and why they matched | Redesign · Desktop |
| Action History | Ledger separating reversible from final | Redesign · Desktop |
| Safe Space | Disposable, isolated environment with a visible boundary | Redesign · Desktop |
| Startup and sign-in | Boot, setup, privacy choices, lock, recovery | Startup and sign-in |
| Software Center | Discover, review permissions, install, update | Software Center |
| Notifications and Quick Settings | Banners, centre, flyouts, Focus | Notifications and Quick Settings |
| Personal Memory | Opt-in local index, sources, search, exclusions | Personal Memory |
| Adaptive Modes | Preview a change list, apply, undo | Adaptive Modes |
| Agent Hub and sessions | Third-party coding agents as guests with limited access | Agent Hub and sessions |
| Agent Rooms | Parallel agents in separate Git worktrees, unified review, merge | Agent Rooms |

Proposals only, not interactive: two displays, touchpad gestures. Designed in the blueprint but without a screen: Device Bridge.

## Principles
Context over clutter. AI is a capability behind a permission system. Local-first. Human authority over destructive, external, privileged and private actions. Useful with AI off or offline. Reversible where possible, and honest where not. Built on proven Linux foundations.

## Non-goals for the first release
A custom kernel, drivers or compositor; Windows or macOS app compatibility; cloud sync, phone ecosystem or public app store; letting a model run arbitrary shell commands; indexing the whole home folder or capturing the screen continuously.

## Direction
1. Web prototype that demonstrates the workflows (simulated).
2. Linux shell foundation on KDE Plasma.
3. Real workspace restore, search, action ledger and a permission-gated AI loop.
4. Hardening and an installable image.
5. Ecosystem features.

## Demo script
1. Start at the desktop. 2. Open the DevPulse workspace and a saved snapshot. 3. Ask MOSAIC AI to prepare it and find failing tests. 4. Search for a project file and show why it matched. 5. Ask it to organise Downloads; review the moves; approve. 6. Undo a move from Action History.

## Success measures
Workspace restore success, time to resume a task, search results opened, approved tasks completed without correction, risky actions always gated, undo success, usefulness with AI off.

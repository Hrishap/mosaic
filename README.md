# MOSAIC OS

A context-aware, AI-native Linux desktop that remembers how you work, helps you act across your files and apps, and keeps you in control of every meaningful action.

**Status:** a web prototype with simulated data. It shows how the desktop would look and behave. It is not an operating system yet: no model runs, no commands execute, nothing is installed and no files are touched. "MOSAIC OS" is a working name.

**Live demo: https://mosaic-rosy-ten.vercel.app** · [Guide](https://mosaic-rosy-ten.vercel.app/guide) (what to try, with screenshots)

![The MOSAIC desktop with a code editor, browser and terminal open](docs/images/desktop.jpg)

## The idea

Work is spread across editors, browsers, terminals and notes, and you keep rebuilding your context by hand. MOSAIC restores a workspace, finds what is related and prepares a plan you can review.

- The AI reads only what you let it see, and names its sources.
- It changes nothing until you approve. Change steps sit below the "Your approval" line.
- Results that can be undone have Undo next to them; the rest say so beforehand.
- The desktop stays useful with AI turned off.

![MOSAIC AI showing a plan that waits for approval](docs/images/command.jpg)

## What you can try

| Area | What it shows |
|---|---|
| Desktop | Windows, snapping, workspaces and one side bar (the Spine) |
| MOSAIC AI and Search | Plan, approve, run, undo; search with source paths |
| Safe Space and History | An isolated area and a ledger of actions |
| Session | Boot, setup, sign-in, lock and recovery |
| Notifications and Quick Settings | Banners, Focus, system controls |
| Software Center | Install and permission review |
| Memory and Modes | Opt-in file index; previewed, undoable mode switches |
| Agent Hub | Coding agents as guests with limited access |
| Agent workspace | A session beside its project files, changes, editor and browser |
| Agent Rooms | Several agents in separate Git worktrees, one unified review before merge |

![The agent workspace, a session paused for approval](docs/images/agentwork.jpg)

![Agent sessions, one waiting for approval](docs/images/agentsessions.jpg)

![Memory overview showing what is indexed and what is never indexed](docs/images/memory.jpg)

![Study Mode listing every change before it is applied](docs/images/modeReview.jpg)

## Run it

Needs Node.js 22 or newer.

```bash
npm install
npm run dev
```

Open http://localhost:3000. `Ctrl Space` opens MOSAIC AI and `Ctrl K` opens Search. You can jump to a screen with a scene link such as `/?scene=command`, `/?scene=memory` or `/?scene=agentwork`.

The AI follows a few scripted requests: "Prepare my DevPulse workspace", "Organize my Downloads folder" and "Fix the failing test".

## Built with

Next.js (static export), React, TypeScript, Zustand, Vitest and Playwright.

Quality: every scene passes axe in both themes with Reduce motion and Reduce transparency, app windows load on first open, and Reduce settings work everywhere. Everything is simulated; no backend, no real commands, no real installs.

Checks: `npm run lint`, `npm run typecheck`, `npm test`, `npm run e2e` (first time: `npx playwright install chromium`).

## Roadmap

1. **Web prototype (done).** Every screen in docs/04 is built, checked with axe in dark and light with both Reduce settings, and deployed as a static site with a guide.
2. **Real desktop (later).** A shell on KDE Plasma and Wayland with a permission broker between the AI and the system. This is a proposal in [docs/08](docs/08-os-architecture.md); the shell is not yet built or tested. Its first piece, a command-line [trust core](core/README.md) that moves real files only after approval, with undo, is built (not yet a security boundary).

## Documentation

| File | Contents |
|---|---|
| [Product](docs/01-product.md) | Users, problem, features, scope |
| [Design system](docs/02-design-system.md) | Colour, type, geometry, motion, accessibility |
| [Behaviour](docs/06-behaviour.md) | Windows, keyboard, approvals, state flows |
| [Web architecture](docs/07-web-architecture.md) | Code structure and testing |
| [Build plan](docs/09-build-plan.md) | Phases and acceptance checks |
| [Prototype notes](docs/prototype-notes.md) | Per-phase details, versions, open issues |

## Deploy

The site is a static export (`npm run build` writes `out/`); it needs no server and no secrets. On Vercel: import the repository, keep the Next.js preset and defaults, deploy. Then check the public URL from a fresh browser profile:

```
npm run smoke -- https://mosaic-rosy-ten.vercel.app
```

It opens the desktop and `/guide`, and fails on any console error, failed request or missing guide image. Run `npm run smoke` with no URL to test the local `out/` build. Refresh the guide screenshots with `npm run guide:shots` and commit `public/guide/`.

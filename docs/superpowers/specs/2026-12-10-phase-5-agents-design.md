# Phase 5: Agents (design)

## Intent
Phase 5 shows third-party coding agents working inside MOSAIC while the person decides what each one may touch. Done when (docs/09) the agent scenes match their screenshots, approval and stop paths are tested, there is no credential input anywhere, and keyboard use and both Reduce settings pass in both themes.

## Goals
- Agent Hub: overview, add agent, connect (simulated), per-agent access limits, preferences, rooms list.
- Sessions: new session form, session manager, scripted runs, stop, resume from blocked, history, notifications.
- Workspace: agent terminal, project tree, changes, session and file views, approval sheet on the Spine, Spine agent tiles.
- Finish what Modes left out: default agent per mode, the agent note, "Open Agent Hub".

## Non-goals
- Real processes, commands, network, sign-in, installs, Git or file changes. All scripted and labelled simulated.
- Agent Rooms (Phase 6), including the `bench` scene: it shows several agents in separate working copies.

Failure even if it works: any field that asks for a password, API key or token; a step above the permission gate running without an answer; an approval granted by a gesture, a timer, a background event or the lock screen; a mode starting an agent or sending it anything; anything that reads as a real provider connection.

## Constraints
CLAUDE.md, docs/02, docs/03, docs/06 (Agent sessions, Permissions), docs/07. Behaviour follows `design/source/Desktop.dc.html` (`ag*`) and `AppHub`, `Hub*`, `AppAgent`, `Agent*`, `LayerApproval`. No new dependency. Source hex colours become tokens.

## Approaches
1. **Three parts: Hub, Sessions, Workspace and approvals (chosen).** Each is reviewable and ships working. Cost: three review and merge rounds.
2. One plan for all of Phase 5. One PR, too large to review well.
3. Workspace and approvals first. Shows the most striking screen sooner, but needs a stand-in Hub that is then rewritten.

## Decided: three parts
One branch, plan and PR each; each plan is written just before it is built.

| Part | Contents | Scenes |
|---|---|---|
| 5a Agent Hub | `features/agents` data and rules, store, Hub window (Overview, Add agent, Agent detail and connect, Preferences, Agent Rooms list), install, locate and workspace-access sheets, persistence, Spine and launcher entries | `hub agentadd agentconnect agentprefs agentrooms` |
| 5b Sessions | Session engine and scripts, New session, Session manager, a plain agent terminal window, session approvals on the sheet, History entries, notifications | `agentlaunch agentsessions` |
| 5c Workspace and approvals | Full terminal, Project, Changes, Session windows, file view and their layout, Spine tiles, Modes integration | `agentwork agentapproval` |

## Behaviour to hold (from the source)
**Agents.** Claude Code, Gemini CLI, Codex, one custom program, and Antigravity CLI (listed, not simulated). States: not installed, installing, not authenticated, connecting, connected, failed. Connecting offers "Simulate: approved", "Simulate: connection fails" and Cancel. Install is simulated and says nothing is downloaded. Disconnecting stops that agent's sessions and turns its sharing off.

**Connecting grants.** After "Simulate: approved", an agent that may not yet share with its provider gets the workspace-access sheet (DevPulse: read, edit, share). Declining leaves sharing off.

**Permissions.** Read, edit, commands, internet, sharing with the provider. Profiles: Read-only, Developer, Restricted, Custom. An agent's own limits can narrow a session's permissions, never widen them. Starting needs a connected agent, a folder inside the project, sharing on, and a task. At most three open sessions.

**Sessions.** Queued is not used (the source never enters it). States: working, waiting, blocked, done, stopped. One script step every 2.4 s through `sim/scheduler`. Plan-only mode describes changes and writes nothing. Sign out, restart and shut down stop live sessions; nothing resumes by itself.

**Approvals.** Deny, Allow once, Allow in this session, Decide later. Closing the sheet is "Decide later". The sheet attaches to the Spine and never takes focus by itself. Answerable only on the desktop. Each answer is a History entry that says it cannot be taken back; no Undo is offered. A waiting session notifies once; answering or stopping resolves that notification.

## My calls (correct any)
- **Limits are checked every time**, not only at start: each step, unblock and run again. Where an agent's limit forbids it, "Allow" is not offered on a blocked session. The source applies limits once; copying that would let a limit be bypassed.
- **Reload** stops live sessions and resolves their approval notifications. The source restarts their timers.
- **No session focused:** the terminal shows an empty state with the session list. The source's `AppAgent` view belongs to the room engine and is not ported. "Open beside editor" is left out until 5c, where it opens the workspace layout.
- **docs/06 "project read-only plus one worktree per agent"** is read as a Rooms default (Phase 6). Single sessions follow the source's Developer profile: edit allowed, commands and internet ask, in the project folder.
- **Free text that is saved** (custom name and command, session name, task, note, added instruction) is refused if it looks like a secret (`key=`, `token=`, `password=`, `secret=`, long key-like strings). One shared check.
- **Rooms in this phase:** the Hub tab lists sample rooms; opening one, and the `room` commands in MOSAIC AI, say Rooms arrive in Phase 6.
- **Persistence:** `mosaic.agents.v1`, versioned and validated. Scenes, guest and safe startup write nothing. Reset demo data clears it. Action History stays session only.
- **Logic:** the engine is pure functions; the store holds timers.
- **Placeholders:** each part removes the "Not built yet" text and notification dead ends it replaces.

## Testing
Unit tests on the engine: permission capping, form validation, each script path (allow, deny, plan only, blocked, stop), persistence validation. One end-to-end spec per part covering its scenes, one keyboard-only run, axe in both themes, and a check that no password input exists. Screenshots compared by eye at 1440 by 900.

## Left to the builder
Component and file boundaries within docs/07, fixture porting, copy not given by the source, token names.

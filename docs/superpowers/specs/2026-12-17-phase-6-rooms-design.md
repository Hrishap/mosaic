# Phase 6: Agent Rooms (design)

## Intent
Phase 6 shows several coding agents working in one room, each on its own task in its own working copy, while the person answers each permission request, reviews the combined changes and confirms the merge. Done when (docs/09) the room scenes match their screenshots, the conflict, failing-test and merge paths are tested, there is no credential input anywhere, and keyboard use and both Reduce settings pass in both themes.

## Goals
- Room list, room setup (project, name, agents, tasks and dependencies, isolation, review and start), empty room.
- Live room: overview (simple and detailed), tracks, tasks, working copies, session view, per-agent approvals.
- Finishing a room: unified review, conflict resolution, tests, merge preview and confirmation, summary, undo of the merge.
- Replace every "Not built yet (Phase 6)" message (Hub Rooms tab, MOSAIC AI).

## Non-goals
- Real processes, commands, network, Git, worktrees, tests or file changes. All scripted and labelled simulated.
- The `bench` scene (docs/04 row 12). It is drawn by the source's older single-room engine (`ag.run`), which `rm*` replaced; porting it means a second room engine for one screenshot.

Failure even if it works: any field that asks for a password, API key or token; a step above the permission gate running without an answer; one agent's permission applying to another; a merge without the person's explicit confirmation; a merge while a conflict is unresolved; an approval granted by a gesture, timer, background event or the lock screen.

## Constraints
CLAUDE.md, docs/02, docs/03, docs/06 (Agent sessions, Agent Rooms), docs/07. Behaviour follows `design/source/Desktop.dc.html` (`rm*`) and `AppRoom`, `Room*`, `LayerApproval`. No new dependency. Source hex colours become tokens.

## Approaches
1. **Three parts: setup, live room, review and merge (chosen).** Each is reviewable and works on its own; the engine is tested before live screens depend on it. The merge screens arrive last.
2. One sample room from overview to merge first, then setup and other views. Shows the story sooner; the first part is the largest and riskiest.
3. One plan and PR. Fewer merge rounds; too large to review.

## Parts
One branch, plan and PR each; each plan is written just before it is built.

| Part | Contents | Scenes |
|---|---|---|
| 6a Rooms and setup | `features/rooms` (data, scripts, pure engine, file and test derivation, store, persistence, samples), `room` window with list, setup and empty room, room header and Stop, entry points | `rooms roomsetup roomempty` |
| 6b Live room | Overview, tracks, tasks, working copies, session view, timers, pause, resume, stop, retry, reassign, add task, shared instructions, approval sheet, notifications, History | `room roomtracks roomtasks roomcopies approval` |
| 6c Review and merge | Unified review and its pop-out window, conflict resolution and manual edit, tests, merge, summary, undo merge, save and close room, desktop layout (room, review, editor, terminal) | `review roomconflict roomtests roommerge roomsummary roomdesk` |

Until the part that builds a tab lands, that tab says which part brings it. In 6a a started room holds queued tasks and nothing runs.

## Behaviour to hold (from the source)
**Projects.** DevPulse, MoodMenu, Parallel, plus a new sample project by name (nothing created on disk). Up to five agents or tasks; an agent may appear twice.

**Start requires:** a room name; every agent connected and allowed to share with its provider; every task with a title and instructions; distinct working-copy names; no dependency cycle. A room may be created empty.

**Task states:** queued, working, waiting, paused, done, stopped, failed. A task starts when its prerequisites are done. A step every 2.3 to 3 s.

**Permissions** are per agent task. Read the project and write its own working copy; commands, internet and folders outside the project ask. Answers: Deny, Allow once, Allow in this room, Decide later. A denial lets the agent carry on without that step.

**Review.** Files are rebuilt from how far each task has got. Two different proposals for one file are a conflict, resolved by picking a version or a manual edit with no conflict markers. Each file is accepted, rejected, needs changes or not reviewed. Changing a decision discards a merge preview.

**Tests** are worked out from the selected file text; nothing is executed.

**Merge gate,** in order: still working, nothing to merge, conflict, unreviewed, nothing accepted, failing test (allowed only with an explicit "accept the risk"). Then preview, a confirmation checkbox, Confirm. A "merge fails" demo control changes nothing and keeps decisions.

## My calls (correct any)
- **Undo merge.** docs/06 says the final merge offers undo and the source offers none. I follow docs/06: "Undo merge" on the summary, with a confirmation, returns the room to review with decisions kept. It says it is simulated. Deliberately not offered from History: the History entry for a merge is information only.
- **Reload** stops live rooms' unfinished tasks and resolves their approval notifications, as sign out, restart and shut down do, and as Phase 5 sessions do. The source resumes timers.
- **Limits and sharing are checked at every step and answer,** not only at start or retry. Where an agent's limit forbids a step, "Allow" is not offered. Disconnecting an agent stops its room tasks. So does turning off its read, edit or sharing: the task stops with the reason shown and can be retried. Commands or internet off skips that step, as in the source.
- **Stopped rooms can still merge** the files their tasks reached, after full review, and the preview names the unfinished tasks. A closed room is read-only; "Undo merge" on a closed, merged room reopens it.
- **Secret check** (the Phase 5 one) applies to every saved free text: names, descriptions, objective, task title, instructions, expected result, messages, shared instructions and manual edits.
- **Separate engine.** `features/rooms` reuses the agents' permissions, secret check, approval sheet and scheduler, but not the session engine: rooms have dependencies, proposals and a merge.
- **Persistence:** `mosaic.rooms.v1`, versioned and validated. Scenes, guest and safe startup write nothing. "Reset room demo data" restores the samples. Action History stays session only.

## Testing
Unit tests on the engine: start validation, dependency cycles, each script path (allow, deny, allow in room), permission isolation between agents, conflict detection and resolution, each merge gate reason, failing test with and without accepted risk, merge, merge failure, undo, persistence validation. One end-to-end spec per part covering its scenes, one keyboard-only run from setup to merge, axe in both themes, and a check that no password input exists. Screenshots compared by eye at 1440 by 900.

## Left to the builder
Component and file boundaries within docs/07, fixture porting, copy not given by the source, token names.

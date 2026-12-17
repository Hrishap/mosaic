# Phase 6b: Live room Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** A started room runs on a timer, asks before commands, network and outside folders, and can be watched and steered from Overview, Agent tracks, Tasks, Working copies and a session view.

**Architecture:** New pure task actions in `features/rooms/actions.ts`, beside the step rules in `engine.ts`. The store gains a scheduler, one timer per due task, approvals, notifications and History, following `features/agents/store.ts`. The existing approval sheet also serves room requests. Screens are one file each under `apps/room/`.

**Tech Stack:** Next.js 16, React 19, TypeScript strict, Zustand 5, CSS modules, Vitest, Playwright with axe. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-17-phase-6-rooms-design.md`

**Source:** `design/source/Desktop.dc.html` (`rmScene`, `rmKick`, `rmStep`, `rmDecide`, `rmAct`, `rmView`), `AppRoom`, `RoomLive`, `RoomTracks`, `RoomTasks`, `RoomCopies`, `RoomDiff`, `RoomSession`, `LayerApproval`. Copy, limits and view values are verbatim from these.

## Global Constraints

- Everything simulated, labelled so. No field asks for a password, API key or token.
- Every saved free text (task edit, new task, shared instruction, message) passes `looksSecret`; a refused text is never stored, logged or notified.
- No approval by timer, gesture, background event or lock screen: answers are accepted only from the desktop.
- One task's "Allow in this room" never applies to another task.
- Timers: 700 ms to start a queued task, `2300 + 350 * (taskNumber % 3)` ms per step. Only rooms marked live run.
- Limits: 5 tasks per room; shared instruction 140 characters; message 160.
- Tokens only through CSS variables, both themes; radius 0; state never by colour alone; real buttons and inputs; Reduce motion and transparency work.
- Scenes, guest and safe startup write nothing, notify nothing and start no timer.
- Gate per task: `npx eslint --ignore-pattern ".claude/**" && npm run typecheck && npm test`. One commit per task.

## Review Focus

- An answer from a stale sheet or notification (task paused, stopped, failed, room removed): nothing runs, the notification is resolved.
- Sharing, read or edit turned off, or agent disconnected, while a task waits: the task stops with the reason shown and the sheet closes.
- Sign out, restart, shut down or a guest visit during a run: no timer fires afterwards, into either data set.
- Retry or reassign of a task whose files were already reviewed: decisions for those files are dropped, others kept, merge preview discarded.
- A stale timer for a task that was paused and resumed: one step per interval, never two.

---

### Task 1: Task actions

**Files:** create `src/features/rooms/actions.ts`, `actions.test.ts`; modify `engine.ts` (`Room.live?: boolean`, checked in `isRoom`; export what actions need).

**Produces:** `type Out = Room | { error: string }`, each taking `(projects, room, …, gate)` only where used:
`pause(room, tid)`, `resume(room, tid)`, `stopTask(room, tid)`, `failTask(room, tid)`, `retry(projects, room, tid, gate): Out`, `resumeRoom(room)`, `editTask(room, tid, {title, text, expect, priority}): Out`, `reassign(projects, room, tid, agent, gate): Out`, `toggleTaskDep(room, tid, dep): Out`, `addTask(room, {agent, title, text, priority, deps}, gate): Out`, `shareNote(room, text): Out`, `message(room, tid, text): Out`, `stopUnfinished(room, why): Room`.

- [ ] Write failing tests:
  - "pause then resume keeps progress" (`st` paused then working, `i` unchanged; a task never started resumes to queued).
  - "retry drops only its own review decisions" (other paths kept, `merge.stage` `'none'`, `i` 0, `log` empty).
  - "retry and reassign refuse an agent that is not connected or sharing".
  - "reassign refuses a working or waiting task" (error "Pause or stop the task before giving it to another agent."), and gives a new branch and empty grants.
  - "a prerequisite cannot be added to a started task or make a cycle".
  - "a sixth task is refused" (error "Five tasks is the limit in this prototype.").
  - "secrets are refused" for `editTask`, `addTask`, `shareNote`, `message`.
  - "a closed or merged room refuses every action".
  - "stopUnfinished stops queued, working, waiting and paused tasks only".
- [ ] Run `npx vitest run src/features/rooms/actions.test.ts`: fails, module missing.
- [ ] Port the `rmAct` cases of the same names into these functions; error texts verbatim.
- [ ] Gate passes. Commit `feat: room task actions`.

### Task 2: The room runs

**Files:** modify `store.ts`, `store.test.ts`, `engine.ts` (`parseRooms`), `features/session/store.ts`, `features/notify/engine.ts`, `features/notify/store.ts` (only `Dest` here).

**Consumes:** Task 1 actions; `advance`, `answer`, `stopRoom`.

**Produces:** `createRoomStore(scheduler, storage?, deps = { visiting, onDesktop })`; state `asking: { rid: string; tid: string } | null`, `ses: { tid: string; view: 'output' | 'changes' | 'tests' } | null`, `err: string`, `msg: string`; actions `play()`, `ask(rid, tid)`, `decide('deny'|'once'|'room'|'later')`, `act(name, …args)` wrapping Task 1 (sets `err` on refusal), `openSession(tid, view?)`, `closeSession()`, `idle()`. `open(rid, {tab?, task?, file?})`. `Dest` gains `app: 'room'`, `room?`, `task?`, `tab?`, `file?`, kept by `parseNotify` as strings.

- [ ] Write failing tests with `createManualScheduler()`:
  - "a started room steps on the timer and stops at the first request" with one approval notification.
  - "an answer for a task that is not waiting does nothing and resolves the notification".
  - "allow in this room covers this task only".
  - "turning sharing off stops the waiting task and closes the sheet" (store subscribes to `useAgents`).
  - "pause and resume leave one timer".
  - "idle and visit cancel every timer" (`scheduler.step(60_000)` changes nothing).
  - "answers are ignored when not on the desktop".
  - "reload stops the unfinished tasks of a live room, not of a sample that never ran" (in `parseRooms`, reason "Stopped when the desktop session ended").
- [ ] Run `npx vitest run src/features/rooms/store.test.ts`: fails.
- [ ] Implement as `rmKick`, `rmStep`, `rmDecide` with the `settle`, `tell`, `halt` pattern of `features/agents/store.ts`. Notifications and History texts from `rmStep`, `rmDecide`, `rmStopRoom`. `open`, `start` and `play` set `live`; `remove` and `reset` halt timers and resolve approvals; `stopWork` in the session store calls `idle()`.
- [ ] Gate passes. Commit `feat: agent rooms run with approvals`.

### Task 3: Approval sheet and notification links

**Files:** modify `panels/AgentSheet.tsx`, `features/notify/store.ts` (`go`), `store.test.ts` of notify.

**Produces:** `AgentSheet` shows the agent question first, else the room's `asking` while that task is still waiting.

- [ ] Failing test "a room notification opens its room, and asks only while unresolved".
- [ ] Add `roomCopy` beside `sessionCopy` from `rmReqInfo` and `LayerApproval`: buttons Deny, Decide later (holds focus first), Allow in this room, Allow once. Both Allow buttons are hidden when the agent's limit forbids the step. Escape is "Decide later".
- [ ] Gate passes. Commit `feat: approve a room request`.

### Task 4: Overview and Agent tracks

**Files:** create `apps/room/view.ts` (per task display values from `rmView`: state word, tone, stage, stages, files, waits), `Overview.tsx` (Simple and Detailed; Detailed is `RoomLive`), `Tracks.tsx`; modify `Room.tsx` (alert bar, tab badges, Simple/Detailed), `Room.module.css`.

- [ ] Failing test `view.test.ts`: a queued task with an unfinished prerequisite reads "Waiting for <agent>"; a waiting task reads "Approval required".
- [ ] Port markup and copy from `AppRoom`, `RoomLive`, `RoomTracks`. Logs are scrollable, focusable regions. Below 1060 px hide the context column, below 740 px the activity column, as in the source.
- [ ] Gate passes. Commit `feat: room overview and agent tracks`.

### Task 5: Tasks, Working copies, session view

**Files:** create `apps/room/Tasks.tsx`, `Copies.tsx`, `Session.tsx`, `Diff.tsx` (from `RoomDiff`; 6c reuses it); modify `Room.tsx`.

- [ ] Port markup and copy from `RoomTasks`, `RoomCopies`, `RoomSession`. Added and removed lines carry `+` and `-` marks, not colour alone. "Compare versions" opens the Review tab, which still says it arrives in 6c. "Simulate an agent failure (demo)" calls `failTask`.
- [ ] Gate passes. Commit `feat: room tasks, working copies and session view`.

### Task 6: Scenes, end-to-end and notes

**Files:** modify `features/rooms/store.ts` (`sceneState`), `shell/scenes.ts`, `docs/prototype-notes.md`; create `e2e/phase6b.spec.ts`; update `e2e/phase6a.spec.ts` where a started room no longer stays queued.

- [ ] Scenes `room`, `roomtracks`, `roomtasks`, `roomcopies`, `approval` as `rmScene` builds them (room `r6`, its caps, answers and shared note), not live.
- [ ] End-to-end: each scene shows its screen; keyboard-only start, wait, approve once, deny, pause, resume; focus never drops to the page; axe on the five scenes in both themes; no `input[type=password]`.
- [ ] Compare the five scenes with `design/screens/` by eye at 1440 by 900.
- [ ] `npm run build && npm run e2e` pass. Commit `test: phase 6b scenes`.
- [ ] One fresh reviewer checks the whole branch.

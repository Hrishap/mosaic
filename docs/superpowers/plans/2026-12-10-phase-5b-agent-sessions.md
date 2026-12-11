# Phase 5b: Agent Sessions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A person can start a simulated agent session, watch it run in a plain agent terminal, answer its permission requests on the Spine sheet, stop it, and manage it in the Agent Hub.

**Architecture:** A pure session engine (`features/agents/sessions.ts`) advances one scripted step at a time; the existing agents store owns timers, History and notifications; the UI renders and dispatches. Behaviour is ported from `design/source/Desktop.dc.html` (`agScript`, `agNew`, `agAdvance`, `agApply`, `agAnswer`, `agStart`, `agStep`, `agDecide`, `agStopSession`, `agAct`).

**Tech Stack:** Next.js, TypeScript strict, zustand, `sim/scheduler`, vitest, Playwright, axe. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-10-phase-5-agents-design.md`

## Global Constraints

- Everything is simulated: no process, command, network, file or Git change. Keep a visible "simulated" label wherever a user could think an action is real.
- No field asks for a password, API key or token. Saved free text (session name, task, note, added instruction) is refused if `looksSecret` matches.
- No step above the permission gate runs without an answer. No approval by a gesture, timer, background event or lock screen; answers only when session phase is `desktop`.
- Limits are checked every time: each step, unblock and run again use `cap(limits[agent], session.perms)`. Where a limit forbids it, "Allow" is not offered.
- At most three open sessions (`working`, `waiting`, or `blocked` and not a sample). One step every 2400 ms through the scheduler. States: working, waiting, blocked, done, stopped.
- Sign out, restart, shut down and reload stop live sessions; nothing resumes by itself. Persistence `mosaic.agents.v1`, validated; scenes, guest and safe startup write nothing.
- Every approval answer is a History entry (`cat: 'Agent'`, `can: false`) with no Undo.
- Radius 0, one cut corner per element, tokens only through CSS variables, contrast 4.5:1 in dark and light, state never by colour alone. Mint = active/safe/done, amber = approval/caution, red = destructive only. Where the source shows "Blocked" in red, use amber.
- Real buttons and inputs with a visible focus ring. TypeScript strict; no `any` without a comment.
- Gate per task: `npx eslint --ignore-pattern ".claude/**" && npm run typecheck && npm test`, plus that task's e2e. Full suite and build run once at the end.
- Leave `.claude/` and `HANDOFF-*.md` untracked. End commit messages with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.

## Held for 5c

Session, Project, Changes and file windows, the workspace layout, Spine agent tiles, per-Mode preferred agent. "View summary" and "View changes" show the toast `Not built yet (Phase 5c)` / `The agent workspace arrives in the next part. This prototype is simulated.`

## Review Focus

- Sign out, lock, reload, reset or disconnect while a session is working or waiting: no late timer revives it, no request stays answerable, its notification is resolved (Task 2).
- The sheet or a notification for a request that was already answered, stopped or removed: nothing is applied twice, no crash (Tasks 2, 3).
- A limit tightened or sharing turned off while a session runs or waits: the next step and "Allow" respect it (Tasks 1, 2).
- Tampered stored sessions (unknown project or agent, step index past the script, `waiting` with no request): dropped or stopped, never run (Task 1).
- Excluded or deleted Memory items must not be offered or kept as session context (Task 4).

---

### Task 1: Session data and engine

**Files:**
- Create: `src/features/agents/sessions.ts`, `src/features/agents/scripts.ts` (projects and the three scripts, ported verbatim from `agProjects` and `agScript`), `src/features/agents/sessions.test.ts`
- Modify: `src/features/agents/engine.ts` (`SampleSession` → `Session`; `AgentData` gains `focus: string | null`, `seq: number`; `serializeAgents`/`parseAgents` include and validate sessions), `fixtures.ts` (`SESSIONS` from `agSamples`), call sites of `SampleSession` and `SampleSession.last`

**Interfaces — Produces:**

```ts
type ProjectId = 'devpulse' | 'moodmenu' | 'parallel'
type Phase = 'working' | 'waiting' | 'blocked' | 'done' | 'stopped'
type Cat = 'folder' | 'run' | 'edit' | 'net'
type Session = { id: string; agent: AgentId; project: ProjectId; dir: string; name: string; task: string; profile: ProfileId; perms: Perms; context: string[]; grants: Partial<Record<Cat, boolean>>; flags: { tested?: boolean; covered?: boolean }; phase: Phase; block?: 'read' | 'edit' | 'share' | 'auth'; i: number; req: { cat: Cat; setting: string } | null; ro: boolean; changes: Change[]; read: string[]; log: [string, '' | 'dim' | 'task' | 'ok' | 'warn' | 'err' | 'ask' | 'done'][]; activity: [string, string][]; started: string; mins: number; last: string; op: string; sample: boolean }
type Form = { agent: AgentId; why: string; project: ProjectId; dir: string; name: string; task: string; profile: ProfileId; perms: Perms; context: string[]; note: string; share: boolean }
isLive(s): boolean            // working | waiting | blocked
isOpen(s): boolean            // working | waiting | (blocked && !sample)
newForm(d: AgentData, space: string, agent?: AgentId, project?: ProjectId): Form   // why: 'preferred in this space' | 'your default agent' | 'chosen by you'
validate(d: AgentData, f: Form): string | null     // exact messages from agStart, plus the secret refusal 'Leave keys and passwords out of the name, task and note.'
createSession(d: AgentData, f: Form, context: string[]): { data: AgentData; id: string }   // caller has validated
advance(d: AgentData, s: Session): Session
answer(d: AgentData, s: Session, v: 'deny' | 'once' | 'always'): Session
unblock(d: AgentData, s: Session, how: 'allow' | 'ro' | 'continue'): Session | null       // null when not allowed
canAllow(d: AgentData, s: Session): boolean
stopped(s: Session, op: string, line: string): Session
```

- [ ] **Step 1: Write the failing tests** in `sessions.test.ts`: allow path (answer `once` at every ask reaches `done`, `Done. N files changed.`); deny `npm test` gives `Not tested.`; Read-only profile blocks at the first write, and `unblock 'ro'` ends with `Plan only: nothing was written.` and an empty `changes`; `perms.read: 'off'` blocks at once; `always` answers a later ask of the same category by itself; a limit `run: 'off'` set after start skips the command with no ask, and `canAllow` is false for a block that limit causes; `share` off blocks with `block: 'share'`; each `validate` message (not connected, folder outside project, `..` in the folder, unknown folder, sharing off, empty task, three open, secret); effective perms never wider than limits.
- [ ] **Step 2:** Persistence tests: round trip keeps sessions; stored `working`/`waiting` load as `stopped` with `req: null` and op `Stopped when the desktop session ended`; unknown agent or project dropped; `i` clamped to the script length; non-array `sessions` falls back to samples.
- [ ] **Step 3:** FAIL. - [ ] **Step 4:** Implement. - [ ] **Step 5:** PASS, gate. - [ ] **Step 6:** Commit `feat: agent session engine and scripts`.

### Task 2: Store, timers, History and notifications

**Files:**
- Modify: `src/features/agents/store.ts`, `store.test.ts`, `src/features/notify/engine.ts` (`Dest.app` gains `'agent'`, `Dest.session?: string`, kept by `cleanNote`)

**Interfaces — Consumes:** Task 1. **Produces** (added to `useAgents`):

```ts
form: Form | null; formError: string; filter: 'all' | Phase; picked: string | null
newSession(agent?: AgentId, project?: ProjectId): void   // opens Hub page 'launch'
setForm(patch: Partial<Form>): void                      // project change resets dir, task (if untouched), context; profile change copies its perms
start(context: string[]): void
decide(v: 'deny' | 'once' | 'always' | 'later'): void    // acts on sheet.sid
stopSession(id: string): void
unblockSession(id: string, how: 'allow' | 'ro' | 'continue'): void
instruct(id: string, text: string): void
removeSession(id: string): void
review(id: string): void                                 // sets sheet only if waiting
focusSession(id: string): void
setFilter(f): void; pick(id: string): void
```

`Page` gains `'sessions' | 'launch'`. `AgentSheet` gains `{ kind: 'session'; agent: AgentId; sid: string }`. Scenes: `agentlaunch` = page `launch`, form claude/devpulse; `agentsessions` = page `sessions`, built as `agScene` does (s4 claude "Score trend" to its first ask, s5 codex "Scoring review" two steps, codex ready and sharing, `picked: 's4'`). Scenes schedule no timer on load; any session action restarts timers for `working` sessions.

History titles and notification text: copy from `agStart`, `agStep`, `agDecide`, `agStopSession`. A waiting session notifies once (only if `opts.ask`); answering, stopping or removing resolves it with `Allowed once` / `Allowed for this session` / `Denied` / `Stopped`. Finish notifies if `opts.done`; stop if `opts.stop`; blocked always.

- [ ] **Step 1: Write the failing tests** with the manual scheduler: `start` adds a working session that advances one step per 2400 ms and records History; a waiting session does not advance with time and has one unresolved notification; `decide('once')` resolves it, records History and continues; `decide` while not `onDesktop` or on a no-longer-waiting session changes nothing; `stopSession`, `disconnect`, `forget`, `removeCustom`, `idle`, `visit`, `reset` each leave no pending timer and no unresolved session notification; a visit's sessions are never saved and `leave` restores the person's; `clearFinished` keeps live sessions; `opts.keep` trims the oldest finished ones but never a live one.
- [ ] **Step 2:** FAIL. - [ ] **Step 3:** Implement. `reset` also drops notifications with `dest.session`. - [ ] **Step 4:** PASS, gate. - [ ] **Step 5:** Commit `feat: agent session store, approvals and notifications`.

### Task 3: Agent terminal and the session approval sheet

**Files:**
- Create: `src/apps/agent/App.tsx`, `src/apps/agent/App.module.css`, `e2e/phase5b.spec.ts`
- Modify: `src/shell/types.ts`, `apps.ts` (`agent`: name `Agent Terminal`, 632×522, in `AI_BLIND`), `appBody.tsx`, `src/panels/AgentSheet.tsx`, `src/features/notify/store.ts` (`dest.app === 'agent'` opens the terminal on that session; opens the sheet only for an unanswered approval), `src/layers/Spaces.tsx` and `launcherApps.test.ts` as `AppId` requires

**Interfaces — Consumes:** Task 2. **Produces:** `openSession(id: string, sheet?: boolean)` on the store (opens window `agent` in the project's space, minimizes the Hub, sets `focus`); `data-testid="win-agent"`.

Window, from `AppAgent`: one tab per session (name and a state word, not colour alone), the log (`opts.text` size, `role="log"`), a "Paused for your approval" bar with "Review request", a blocked bar with the actions from `AgentOverview` (`Allow` only when `canAllow`, `Continue read-only`, `Open Agent Hub`, `Continue`), an "Add an instruction" input and "Stop". No focused session: empty state listing sessions (spec "My calls"). The line `Sample session drawn by MOSAIC. Not the provider’s interface.` is always visible.

Sheet, from `LayerApproval` `kind: 'sess'`: Deny, Decide later (focused), Allow in this session, Allow once; Esc = Decide later; "Current access" and "Potential impact" rows verbatim. If the request ends while the sheet is open, the sheet closes.

- [ ] **Step 1: Write the failing e2e:** a seeded waiting session → Review request → focus on "Decide later" → "Allow once" → log shows `allowed once by you`; Deny path shows `denied by you`; Esc leaves it waiting with its notification unanswered; locked screen shows no sheet; Stop shows `Stopped by you. Changes made so far are kept.`; a secret typed as an instruction is refused and absent from `localStorage`; opening the notification of a stopped session opens the terminal and no sheet.
- [ ] **Step 2:** FAIL. - [ ] **Step 3:** Implement. - [ ] **Step 4:** PASS, gate. - [ ] **Step 5:** Commit `feat: agent terminal and session approvals`.

### Task 4: New session form

**Files:**
- Create: `src/apps/hub/Launch.tsx`
- Modify: `src/apps/hub/App.tsx` (nav shows "New session" while on it), `Hub.module.css`, `src/shell/scenes.ts` (+`agentlaunch`), `scenes.test.ts`, `Home.tsx` and `Detail.tsx` (`sessionsLater` on New session / Launch → `newSession`)
- Test: `e2e/phase5b.spec.ts`

From `HubLaunch`, all its fields and copy. Context items: up to 4 `file` items of Memory collection `c1`, DevPulse only, through the existing Memory engine so excluded and deleted items never appear; none ticked by default.

- [ ] **Step 1: Write the failing e2e:** `?scene=agentlaunch` → "Start Session" → `win-agent` shows the task; choosing Codex shows "needs authentication" with Connect; Custom profile category buttons change the "This session will be able to" list; a Claude limit `net: off` shows the "Narrowed by" line; a folder outside the project shows its message; a fourth open session is refused; an excluded Memory item is not listed; keyboard only: reach and press "Start Session".
- [ ] **Step 2:** FAIL. - [ ] **Step 3:** Implement. - [ ] **Step 4:** PASS, compare with `SceneAgentLaunch.jpg`, gate. - [ ] **Step 5:** Commit `feat: new agent session form`.

### Task 5: Session manager and Overview

**Files:**
- Create: `src/apps/hub/Sessions.tsx`
- Modify: `App.tsx` (Sessions nav with waiting count), `Home.tsx` (running count, waiting banner, recent sessions open, active sessions per agent; delete `sessionsLater`), `Detail.tsx`, `Prefs.tsx` (drop the "used once simulated sessions arrive" note from everything 5b now uses; layout and Spine keep it, worded `Saved now, used by the agent workspace in a later part.`), `scenes.ts` (+`agentsessions`), `README.md`
- Test: `e2e/phase5b.spec.ts`, update 5a specs that expect the 5b toast

From `HubSessions`: filter tabs with counts, rows, detail panel with facts, actions (Review request, Open session, View summary, View changes, Stop session or Remove from recent), 6 activity lines, the six empty states. Tabs use the roving-tabindex pattern the workspace tabs use.

- [ ] **Step 1: Write the failing e2e:** `?scene=agentsessions` shows 5 sessions with counts and the s4 detail; filter "Waiting for approval" shows one; Stop moves it to Stopped; Remove from recent; "Remove finished" keeps live ones; an empty filter shows its text; View changes shows the 5c toast; Overview shows the waiting banner and its Review opens the sheet.
- [ ] **Step 2:** FAIL. - [ ] **Step 3:** Implement. - [ ] **Step 4:** PASS, compare with `SceneAgentSessions.jpg`, gate. - [ ] **Step 5:** Commit `feat: agent session manager`.

### Task 6: Acceptance

- [ ] **Step 1:** In `e2e/phase5b.spec.ts`, following `phase5a.spec.ts`: axe on `agentlaunch`, `agentsessions`, the terminal and the session sheet in dark and light; both Reduce settings; one keyboard-only run from the Spine to an answered request; no `input[type=password]` on any 5b view.
- [ ] **Step 2:** `npx eslint --ignore-pattern ".claude/**" && npm run typecheck && npm test && npm run build && npm run e2e -- --workers=2` (about 35 minutes, in the background).
- [ ] **Step 3:** Commit `test: phase 5b acceptance`.

Then the final whole-branch review (base `main`) and one fix wave. Ask the user: push, PR or keep (`gh` is not installed).

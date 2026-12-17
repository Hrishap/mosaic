# Phase 6a: Rooms and setup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** An Agent Rooms window with the room list, the six-step setup, the empty room, rename, remove and stop, on top of the full room rules.

**Architecture:** `features/rooms` holds pure rules over one data object (`engine.ts`, scripts in `scripts.ts`) and a Zustand store that adds persistence and History. One `room` window switches between list, setup and room. The room list is one component, used by the window and by Agent Hub's Agent Rooms tab.

**Tech Stack:** Next.js 16, React 19, TypeScript strict, Zustand 5, CSS modules, Vitest, Playwright with axe. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-17-phase-6-rooms-design.md`

**Source:** `design/source/Desktop.dc.html` `rm*` (lines 2014 to 2520), `AppRoom`, `RoomList`, `RoomSetup`. Copy, sample data and scripts are verbatim from these.

## Global Constraints

- Everything simulated, labelled so. No field asks for a password, API key or token.
- Every saved free text passes `looksSecret`; a refused text is never stored.
- Tokens only through CSS variables, dark and light; radius 0; one cut corner; text contrast 4.5:1.
- Real buttons and inputs, visible focus ring.
- Persistence `mosaic.rooms.v1`, validated, in try/catch. Scenes, guest and safe startup write nothing.
- No timers in 6a: a started room holds queued tasks.
- Gate per task: `npx eslint --ignore-pattern ".claude/**" && npm run typecheck && npm test`.

## Review Focus

- Tampered or old `mosaic.rooms.v1`: samples, no crash (Task 2).
- A secret in a room name, objective, task field or new project name: refused, not stored (Tasks 1 and 2).
- An agent disconnected or sharing turned off between picking it and Start: Start refuses, names it (Task 1).
- A guest or safe visit, or a scene: saved rooms unchanged (Task 2).
- Removing the open room, or a stored selection that no longer exists: the list, not a blank window (Tasks 2 and 3).

---

### Task 1: Room rules

**Files:** Create `src/features/rooms/engine.ts`, `scripts.ts`, `engine.test.ts`.

**Produces:**
```ts
type TaskState = 'queued'|'working'|'waiting'|'paused'|'done'|'stopped'|'failed'
type Gate = { limits: AgentData['limits']; ready(a: AgentId): boolean; share(a: AgentId): boolean }
type Task, Room, RoomFile, Draft, Slot, Project
makeRoom(data, id, projectId, name, agents, more?): Room
advance(projects, room, tid, gate): { room; ask?; finished?; conflicts? }
answer(projects, room, tid, 'deny'|'once'|'room', gate): Room
run(projects, room, caps, answers, gate): Room
filesOf(projects, room): RoomFile[]     testsOf(projects, room, files)
gateOf(room, files, tests): 'working'|'empty'|'conflict'|'incomplete'|'nothing'|'tests'|'ready'
statusOf(room, files): [word, tone]     reviewWord(room, files, gate): string
sampleRooms(): Room[]
newDraft(projectId): Draft
startDraft(data, draft, gate): { data; room } | { error; step }
toggleDep(draft, key, dep): Draft
```
`data` is `{ rooms: Room[]; projects: Project[]; seq: number }`.

- [ ] Failing tests: samples give r1 'Review required' with a conflict in `src/api/pulse.ts`, r3 'Working', r5 'Needs attention', r4 'Empty', r2 'Completed'; start refuses no name, agent not ready, sharing off, blank task, equal branches, secret text; an empty room is allowed; a cycle is refused; `advance` asks, `answer` 'room' grants only that task; command limit off skips the step; read, edit or share off stops the task with the reason; gate reasons in order and a failing test.
- [ ] Run `npx vitest run src/features/rooms`: fails.
- [ ] Port `rm*` into the two files.
- [ ] Tests pass; commit.

### Task 2: Room store

**Files:** Create `src/features/rooms/store.ts`, `store.test.ts`; `serialize`/`parse` in `engine.ts`.

**Produces:** `useRooms` with `rooms, projects, seq, view: 'list'|'setup'|'room', sel, tab, draft, filter`; actions `load(scene), open(id), list(), create(project?), cancel(), edit(change), newProject(), start(), empty(), stop(), rename(name), remove(), reset(), visit(), leave()`; `createRoomStore(storage, deps)` like `createAgentStore`.

- [ ] Failing tests: round trip; tampered and non-JSON text give samples; secret draft text is not serialized; scene, guest and safe write nothing; `remove` returns to the list; start and stop record History; `reset` restores samples.
- [ ] Implement; pass; commit.

### Task 3: Window, screens, entry points

**Files:** Create `src/apps/room/{App,List,Setup,Room}.tsx`, `Room.module.css`, `e2e/phase6a.spec.ts`. Modify `shell/types.ts`, `apps.ts`, `appBody.tsx`, `scenes.ts`, `app/page.tsx`, `apps/hub/Rooms.tsx` (becomes `List`), `layers/Command.tsx`, `features/agents/fixtures.ts` (drop `ROOMS`), the guest/safe and reset-demo callers, `docs/prototype-notes.md`, `src/styles/tokens.css` if a colour is missing.

**Behaviour:** window `room`, "Agent Rooms", 1344×860, AI-blind. Scenes `rooms`, `roomsetup` (step 4), `roomempty` (r4). Tabs and a non-empty overview say "Arrives in Phase 6b" or "6c". Hub tab, MOSAIC AI's room command and Command layer open the window.

- [ ] Failing e2e: the three scenes; keyboard-only run from list to a started room; disconnected agent blocks Start; axe on the three scenes in both themes; no `input[type=password]`.
- [ ] Implement; pass; compare the three scenes with `design/screens/` by eye; commit.

### Task 4: Full check

- [ ] `npx eslint --ignore-pattern ".claude/**"`, `npm run typecheck`, `npm test`, `npm run build`, `npm run test:e2e`; fix; commit.

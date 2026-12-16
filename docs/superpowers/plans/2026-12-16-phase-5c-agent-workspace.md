# Phase 5c (Agent workspace and approvals) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A session opens as a workspace (Project, Agent Terminal, Changes, Session, file view, Browser), live sessions sit on the Spine, Modes can prefer an agent, and scenes `agentwork` and `agentapproval` match their screenshots.

**Architecture:** Two new windows (`project`, `session`) and two existing ones (`git`, `code`) that show the focused session's data, as the source does. Views are derived from `useAgents` by pure helpers; nothing new is stored in a session. The approval sheet and engine from 5b are reused unchanged.

**Tech Stack:** Next.js, TypeScript strict, Zustand, CSS modules, Vitest, Playwright, axe.

**Spec:** `docs/superpowers/specs/2026-12-10-phase-5-agents-design.md`
**Source:** `design/source/Desktop.dc.html` (`preset`, `agOpen`, `agView`, `agSource`, line 2899 window switching, `spineAgents` ~2951, `modePlan` ~1377), `AgentTerm`, `AgentExplorer`, `AgentChanges`, `AgentOverview`, `AgentFile`, screenshots `design/screens/SceneAgentWork.jpg`, `SceneAgentApproval.jpg`.

## Global Constraints

- Everything simulated: no process, network, Git or file change. Keep a visible "simulated"/"sample" label on every new window, with the source's wording.
- No input anywhere may ask for a password, API key or token. No new dependency. TypeScript strict.
- Tokens through CSS variables only; radius 0; one cut corner per element; amber = approval/caution, red = destructive, "Deleted"/"Blocked" markers follow 5b (amber, never state by colour alone: keep the A/M/D letters and words).
- One window node per app: motion never remounts, and switching a window between own and session content keeps the own content's local state.
- A mode never starts an agent or sends it anything. No gesture, timer, background event or lock screen approves a request.
- Real buttons with visible focus ring; 4.5:1 in both themes; Reduce motion and Reduce transparency work.
- Gate per task: `npx eslint --ignore-pattern ".claude/**" && npm run typecheck && npm test` plus that task's e2e. Full `npm run build && npm run e2e -- --workers=2` once at the end (about 30 minutes; on OneDrive `EPERM` delete `.next` and retry).
- Branch `phase-5c` from `main` (`34ca1dc`). Leave `.claude/` and `HANDOFF-*.md` untracked. Commits end with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.

## My calls (correct any)

1. As in the source, Changes shows the session's changes whenever a session is focused, and Code shows the session's file until you press "Your editor". With no focused session both show your own content.
2. The workspace arrangement is applied only from a click that opens a session, only when the preference is on and the terminal and Session window are not both already there. It goes through `setLayout`, so it can be undone like other layouts.
3. `project` and `session` are hidden from the launcher (they open from a session) and are AI-blind like the other agent windows.

## Review Focus

- Focused session removed, disconnected, reset, or a guest visit begins while the workspace is open: every window shows its own or empty state, no crash (Task 1).
- A file path with no sample source, or a file the session deleted or added: the view says what it is, never blank (Task 1).
- Arranging a session whose project has no space (MoodMenu, ParallelLives) while the person's windows are open: others are minimised, none closed, Undo restores (Task 2).
- Six or more open apps plus three live sessions on a 900 px Spine: every tile stays reachable, nothing overflows (Task 3).
- A mode preferring an agent that is disconnected, removed or a stored unknown id: blocked with a way to Agent Hub, default unchanged (Task 4).

---

### Task 1: Workspace windows

**Files:**
- Create: `src/features/agents/view.ts`, `view.test.ts`, `source.ts` (the `agSource` table, verbatim), `src/apps/workspace/Project.tsx`, `Changes.tsx`, `Overview.tsx`, `File.tsx`, `Workspace.module.css`
- Modify: `src/shell/types.ts` (+`'project' | 'session'`), `apps.ts` (entries, `AI_BLIND`), `appBody.tsx`, `src/layers/launcherApps.ts` (`HIDDEN`), `src/features/agents/store.ts` (view state `file: Record<string,string>`, `fileView: boolean`, `picked` change per session, actions below)

**Interfaces — Produces:**

```ts
// view.ts, pure
focusOf(d: { sessions: Session[]; focus: string | null }): Session | null
tree(s: Session): { path: string; mark: 'A' | 'M' | 'D' | null; read: boolean }[]   // project tree plus added paths, source order
fileOf(s: Session, chosen?: string): { path: string; change: Change | null; lines: string[] }  // chosen ?? first change ?? first read ?? first tree path
totals(s: Session): { added: number; modified: number; deleted: number }
// source.ts
sourceOf(project: ProjectId, path: string): string[]   // falls back to ['// Sample file: <path>', '// Its contents are not part of this prototype.']
// store actions
showFile(path: string): void   // sets file for the focused session, fileView true, opens 'code'
ownEditor(): void              // fileView false
pickChange(path: string): void // toggles the open diff in Changes
```

Window bodies: `appBody` wraps `git` and `code` so that with `focusOf` set (and `fileView` for code) the session view is shown and the own app stays mounted but `hidden`. `project` and `session` with no focus show "No session selected" and a button to Agent Hub. Layout and copy follow `AgentExplorer`, `AgentChanges`, `AgentOverview` (including its Editor, Browser, Terminal, Files, Sessions buttons) and `AgentFile`.

- [ ] **Step 1: Write the failing tests** in `view.test.ts`, on a devpulse session advanced to the `npm test` request: `tree` marks `src/api/trend.ts` `A`, `src/api/pulse.ts` `M`, `src/api/legacyScore.ts` `D`; `totals` is `{added:1, modified:1, deleted:1}`; `fileOf(s).path === 'src/api/trend.ts'`; `fileOf(s, 'src/api/legacyScore.ts').change!.st === 'D'`; `fileOf(s, 'src/ui/Dashboard.tsx').change === null` with 3 lines; `sourceOf('moodmenu', 'package.json')[0]` starts `// Sample file:`; `focusOf({ sessions: [], focus: 's4' }) === null`.
- [ ] **Step 2: Run** `npx vitest run src/features/agents/view.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement `view.ts`, `source.ts`, store actions and the four views**; re-run, expected PASS.
- [ ] **Step 4: Gate, then commit** `feat: agent workspace windows`.

### Task 2: Workspace layout and terminal

**Files:**
- Modify: `src/shell/engine.ts`, `engine.test.ts`, `src/features/agents/store.ts` (`openSession`, `start`), `store.test.ts`, `src/apps/agent/App.tsx`, `App.module.css`, `src/apps/hub/Sessions.tsx`, window title code in `src/shell/Window.tsx`
- Test: `e2e/phase5c.spec.ts`

**Interfaces — Produces:**

```ts
applyPreset(kind: 'build' | 'review' | 'focus' | 'workspace', wins: Win[]): Win[]
// workspace: { project: [16,16,220,868,2], agent: [248,16,660,596,7], git: [248,624,660,260,3], session: [920,16,436,392,4], code: [920,420,436,252,5], web: [920,684,436,200,1] }
openSession(id: string, sheet?: boolean, show?: 'git' | 'session'): void  // `show` is raised after arranging
```

`openSession` follows `agOpen`: arranges when `opts.layout` and not (`session` and `agent` both present in the space), else opens `agent`; Hub minimised; for a project other than `devpulse` a Browser that was not already open starts minimised. A started session goes through `openSession`. "View summary" and "View changes" call it with `show`. Delete both `Not built yet (Phase 5c)` toasts. Terminal gains what `AgentTerm` has and 5b left out ("+ New session", "Open beside editor" if the arrangement is off) and applies `opts.text`. Titles: the agent, project, session, git and code windows take the source's dynamic subtitles (screenshot: `Claude Code · Score trend`, status word, `3 changes · DevPulse`, file path).

- [ ] **Step 1: Write the failing tests.** `engine.test.ts`: `applyPreset('workspace', wins)` places `agent` at `248,16,660,596`, minimises `notes`, closes nothing. `store.test.ts`: `openSession` with `opts.layout` false opens only `agent`; with a moodmenu session a new `web` window is `min: true`; a second call does not move a window the person moved. `phase5c.spec.ts`: start a session from the Hub, all five windows visible; "View changes" from Session manager raises Changes; the Arrange panel's undo restores the earlier layout.
- [ ] **Step 2: Run** them; expected FAIL (`workspace` not a preset).
- [ ] **Step 3: Implement**; re-run, expected PASS.
- [ ] **Step 4: Gate, then commit** `feat: agent workspace layout`.

### Task 3: Spine agent tiles

**Files:** Modify `src/shell/Spine.tsx`, `Spine.module.css`, `e2e/phase5c.spec.ts`

Source ~2951: when `opts.spine`, up to 3 sessions with `isOpen`, as buttons before the running-app tiles; the tile is the agent's two letters on its tone plus a state square. `rh` divides the same 288 px over app tiles and agent tiles together. `session` and `project` get no app tile. Label: `<agent> · <state> · <session name>`; state is in the label and in the square's shape or outline, not only its colour. Click: `openSession(id, phase === 'waiting')`. Sample sessions that are not open get no tile.

- [ ] **Step 1: Write the failing e2e:** `?scene=agentwork` shows two tiles named `Claude Code · waiting for approval · Score trend` and `Codex · running · Scoring review`; clicking the first opens the sheet; with the preference off there are none; with six apps and three sessions every Spine button lies inside the 900 px stage.
- [ ] **Step 2: Run** it (needs the `agentwork` scene: add its `AGENT_SCENES` entry and store seed here; arrangement and screenshot check stay in Task 5). Expected FAIL.
- [ ] **Step 3: Implement**; re-run, expected PASS.
- [ ] **Step 4: Gate, then commit** `feat: agent tiles on the Spine`.

### Task 4: Modes integration

**Files:**
- Modify: `src/features/modes/fixtures.ts` (`Mode.agent: AgentId | ''`, default `''`), `engine.ts` (+`engine.test.ts`), `form.ts`, `store.ts` (+`store.test.ts`), `src/apps/modes/*` (editor group, `hub` action), `src/features/agents/sessions.ts` (+`sessions.test.ts`), `src/apps/hub/Prefs.tsx`, `AgentTile`/Home card ("Preferred in …")

**Interfaces — Produces:**

```ts
World.agents: { def: AgentId; name(id: AgentId): string; ready(id: AgentId): boolean; busy: AgentId[] }
Item.kind 'setting', key 'agent', step 4, op { v: AgentId }
Blocked.act gains 'hub' (v: AgentId) → openHub('detail', id)
newForm(d, space, agent?, project?, mode?: { agent: AgentId | ''; name: string }): Form   // why: `preferred in <name> mode`, wins over space and default when ready
```

Copy verbatim from source lines 1377-1381, 1593, 1631 (block, item, busy-agents note, summary row, editor group "Preferred coding agent"). Undo of a mode run restores the earlier default agent. A stored mode with an unknown `agent` parses as `''`. Preferences gain the per-mode selects from `HubPrefs`, saved by `savePrefs` into the modes store.

- [ ] **Step 1: Write the failing tests:** plan for a mode with `agent: 'codex'`, ready and `def: 'claude'`, has item `agent`; not ready gives a block with `act: 'hub'` and no item; `agent === def` gives neither; running then undoing restores `def === 'claude'`; applying starts no session and sends no notification; `newForm` returns codex with `preferred in Developer mode`; parse turns `agent: 'nope'` into `''`.
- [ ] **Step 2: Run** `npx vitest run src/features/modes src/features/agents`; expected FAIL.
- [ ] **Step 3: Implement**; re-run, expected PASS. Update the existing assertion that no `agent` item exists only where the mode under test has no agent.
- [ ] **Step 4: Gate, then commit** `feat: modes can prefer a coding agent`.

### Task 5: Scenes, approval check and acceptance

**Files:** Modify `src/shell/scenes.ts`, `scenes.test.ts`, `src/features/agents/store.ts` (`SCENES`), `scene.test.ts`, `src/apps/hub/Prefs.tsx` (drop `Saved now, used by the agent workspace in a later part.`), `src/panels/AgentSheet.tsx` only if the screenshot differs, `README.md`, `e2e/phase5c.spec.ts`

Scenes (source ~1785): `s4` advanced 9 steps with answers `['once']` for `agentwork` and `[]` for `agentapproval`; `s5` Codex advanced 2; both apply the `workspace` preset in `dev`; `agentapproval` opens the sheet for `s4`. A scene writes nothing.

- [ ] **Step 1: Write the failing tests:** `?scene=agentwork` shows step 5 of 9 waiting on `npm test`; `?scene=agentapproval` shows the sheet titled `Claude Code wants to read another folder` with focus on "Decide later", and Esc leaves the session waiting; `localStorage` unchanged by both; keyboard-only run: open a tile, review, allow once, open a changed file, "Your editor", stop; axe clean in both themes with both Reduce settings; no `input[type=password]` on the page.
- [ ] **Step 2: Run** `npx playwright test e2e/phase5c.spec.ts`; expected FAIL.
- [ ] **Step 3: Implement**; re-run, expected PASS.
- [ ] **Step 4: Compare** both scenes with their screenshots at 1440×900, motion off; list differences by severity and fix them.
- [ ] **Step 5: Full gate**, then commit `test: phase 5c acceptance`.
